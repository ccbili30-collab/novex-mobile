package com.noven.novex

import android.content.Context
import android.net.Uri
import android.util.Base64
import android.webkit.WebResourceResponse
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.SecureRandom
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.zip.ZipInputStream

/**
 * Multi-file offline stage bundle manager for `.novex.zip` frontend cards.
 * - Stores extracted `stage/` trees under private `filesDir/stage_bundles/<safeBundleId>/`.
 * - Serves each card on its own isolated virtual origin `https://<safeBundleId>.stage.novex.local/`
 *   with strict offline CSP and zero-pollution `/__novex_bridge.js` handshake injection.
 */
internal class StageBundleStore(context: Context) {
    // 安卓与电脑本机测试平台共用同一份离线策略和桥接脚本。
    private val resources = context.applicationContext.assets
    private val bridge by lazy {
        resources.open("stage/bridge.js").bufferedReader().use { it.readText() }
            .replace("__PARENT_ORIGIN__", JSONObject.quote(PARENT_ORIGIN)).toByteArray(Charsets.UTF_8)
    }
    private val policy by lazy {
        resources.open("stage/policy.txt").bufferedReader().use { it.readText() }
            .trim().replace("__PARENT_ORIGIN__", PARENT_ORIGIN)
    }
    private val rootDir = File(context.applicationContext.filesDir, "stage_bundles").apply { mkdirs() }
    private val tmpDir = File(rootDir, ".tmp").apply { mkdirs() }
    private val random = SecureRandom()

    private data class UploadSession(
        val uploadId: String,
        val bundleId: String,
        val zipFile: File,
        var nextSeq: Int = 0,
        var bytesWritten: Long = 0L,
    )

    private val uploads = ConcurrentHashMap<String, UploadSession>()

    fun uploadBegin(preferredId: String?): JSONObject {
        val bundleId = makeSafeBundleId(preferredId)
        val uploadId = "up-${randomHex(12)}"
        tmpDir.mkdirs()
        val zipFile = File(tmpDir, "$uploadId.zip")
        if (zipFile.exists()) zipFile.delete()
        uploads[uploadId] = UploadSession(uploadId, bundleId, zipFile)
        return JSONObject().put("uploadId", uploadId).put("bundleId", bundleId)
    }

    fun uploadChunk(uploadId: String, seq: Int, base64Data: String): JSONObject {
        val sess = uploads[uploadId] ?: throw IllegalArgumentException("unknown_upload_id")
        if (seq != sess.nextSeq) throw IllegalArgumentException("out_of_order_chunk:$seq!=${sess.nextSeq}")
        val bytes = Base64.decode(base64Data, Base64.DEFAULT)
        if (sess.bytesWritten + bytes.size > MAX_ZIP_BYTES) {
            abortUpload(uploadId)
            throw IllegalArgumentException("bundle_zip_exceeds_128mb")
        }
        FileOutputStream(sess.zipFile, true).use { it.write(bytes) }
        sess.bytesWritten += bytes.size
        sess.nextSeq += 1
        return JSONObject().put("receivedBytes", sess.bytesWritten)
    }

    fun uploadCommit(uploadId: String): JSONObject {
        val sess = uploads.remove(uploadId) ?: throw IllegalArgumentException("unknown_upload_id")
        val extractDir = File(tmpDir, "${uploadId}-extract")
        if (extractDir.exists()) extractDir.deleteRecursively()
        extractDir.mkdirs()
        try {
            val extractCanonical = extractDir.canonicalPath + File.separator
            var fileCount = 0
            var totalBytes = 0L
            val buf = ByteArray(16 * 1024)

            ZipInputStream(FileInputStream(sess.zipFile)).use { zis ->
                while (true) {
                    val entry = zis.nextEntry ?: break
                    try {
                        if (entry.isDirectory) continue
                        val rawName = entry.name.replace('\\', '/').trimStart('/')
                        if (!rawName.startsWith("stage/")) continue
                        val rel = rawName.removePrefix("stage/")
                        if (shouldSkipEntry(rel)) continue
                        if (rel.isEmpty() || rel.contains("..") || rel.contains('\u0000')) {
                            throw SecurityException("unsafe_zip_entry:$rawName")
                        }
                        fileCount += 1
                        if (fileCount > MAX_FILE_COUNT) {
                            throw IllegalArgumentException("bundle_file_count_exceeds_$MAX_FILE_COUNT")
                        }
                        val outFile = File(extractDir, rel)
                        val outCanonical = outFile.canonicalPath
                        if (!outCanonical.startsWith(extractCanonical)) {
                            throw SecurityException("zip_slip_blocked:$rawName")
                        }
                        outFile.parentFile?.mkdirs()
                        var entryBytes = 0L
                        FileOutputStream(outFile).use { fos ->
                            while (true) {
                                val n = zis.read(buf)
                                if (n <= 0) break
                                entryBytes += n
                                totalBytes += n
                                if (entryBytes > MAX_SINGLE_FILE_BYTES) {
                                    throw IllegalArgumentException("bundle_single_file_exceeds_32mb:$rel")
                                }
                                if (totalBytes > MAX_EXTRACTED_BYTES) {
                                    throw IllegalArgumentException("bundle_extracted_exceeds_256mb")
                                }
                                fos.write(buf, 0, n)
                            }
                        }
                    } finally {
                        zis.closeEntry()
                    }
                }
            }

            val indexFile = File(extractDir, "index.html")
            if (!indexFile.isFile) {
                throw IllegalArgumentException("bundle_missing_stage_index_html")
            }

            val finalDir = File(rootDir, sess.bundleId)
            if (finalDir.exists()) finalDir.deleteRecursively()
            if (!extractDir.renameTo(finalDir)) {
                extractDir.copyRecursively(finalDir, overwrite = true)
                extractDir.deleteRecursively()
            }
            return JSONObject()
                .put("bundleId", sess.bundleId)
                .put("entryUrl", "https://${sess.bundleId}$STAGE_HOST_SUFFIX/index.html")
                .put("origin", "https://${sess.bundleId}$STAGE_HOST_SUFFIX")
                .put("fileCount", fileCount)
                .put("extractedBytes", totalBytes)
        } catch (err: Exception) {
            extractDir.deleteRecursively()
            throw err
        } finally {
            sess.zipFile.delete()
        }
    }

    fun deleteBundle(bundleId: String): JSONObject {
        if (!SAFE_BUNDLE_ID_RE.matches(bundleId)) {
            throw IllegalArgumentException("invalid_bundle_id")
        }
        val dir = File(rootDir, bundleId)
        val rootCanonical = rootDir.canonicalPath + File.separator
        if (dir.canonicalPath.startsWith(rootCanonical) && dir.exists()) {
            dir.deleteRecursively()
        }
        return JSONObject().put("deleted", true)
    }

    fun isStageBundleUri(uri: Uri?): Boolean {
        if (uri == null || uri.scheme != "https") return false
        return extractBundleIdFromHost(uri.host) != null
    }

    fun interceptRequest(uri: Uri): WebResourceResponse {
        val bundleId = extractBundleIdFromHost(uri.host) ?: return notFound()
        val bundleDir = File(rootDir, bundleId)
        if (!bundleDir.isDirectory) return notFound()

        val rawPath = uri.path ?: "/"
        if (rawPath == "/__novex_bridge.js") {
            val bytes = bridge
            return WebResourceResponse(
                "application/javascript",
                "utf-8",
                200,
                "OK",
                mapOf(
                    "Cache-Control" to "no-store",
                    "X-Content-Type-Options" to "nosniff",
                ),
                ByteArrayInputStream(bytes),
            )
        }

        val target = resolveStaticFile(bundleDir, rawPath) ?: return notFound()
        val mime = guessMime(target.name)
        val isHtml = mime == "text/html"
        val headers = mutableMapOf(
            "X-Content-Type-Options" to "nosniff",
            "Cache-Control" to if (isHtml) "no-store" else "public, max-age=3600",
        )
        if (isHtml) {
            headers["Content-Security-Policy"] = policy
            val htmlText = target.readText(Charsets.UTF_8)
            val injected = injectBridgeScriptTag(htmlText)
            val bytes = injected.toByteArray(Charsets.UTF_8)
            return WebResourceResponse("text/html", "utf-8", 200, "OK", headers, ByteArrayInputStream(bytes))
        }
        val encoding = if (mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json" || mime == "image/svg+xml") "utf-8" else null
        return WebResourceResponse(mime, encoding, 200, "OK", headers, FileInputStream(target))
    }

    private fun resolveStaticFile(bundleDir: File, rawPath: String): File? {
        val clean = rawPath.replace('\\', '/').trimStart('/')
        if (clean.contains("..") || clean.contains('\u0000')) return null
        val rootCanonical = bundleDir.canonicalPath + File.separator
        val candidates = if (clean.isEmpty()) {
            listOf("index.html")
        } else {
            val trimmed = clean.trimEnd('/')
            listOf(trimmed, "$trimmed/index.html", "$trimmed.html")
        }
        for (rel in candidates) {
            val f = File(bundleDir, rel)
            val canon = try { f.canonicalPath } catch (_: Exception) { continue }
            if (canon.startsWith(rootCanonical) && f.isFile) return f
        }
        return null
    }

    private fun extractBundleIdFromHost(host: String?): String? {
        if (host == null) return null
        val lower = host.lowercase(Locale.US)
        if (!lower.endsWith(STAGE_HOST_SUFFIX)) return null
        val id = lower.removeSuffix(STAGE_HOST_SUFFIX)
        return if (SAFE_BUNDLE_ID_RE.matches(id)) id else null
    }

    private fun makeSafeBundleId(preferredId: String?): String {
        val slug = (preferredId ?: "card")
            .lowercase(Locale.US)
            .replace(Regex("[^a-z0-9-]+"), "-")
            .trim('-')
            .take(36)
            .ifEmpty { "card" }
        val candidate = "$slug-${randomHex(8)}".trim('-')
        return if (SAFE_BUNDLE_ID_RE.matches(candidate)) candidate else "c-${randomHex(10)}"
    }

    private fun randomHex(len: Int): String {
        val bytes = ByteArray((len + 1) / 2)
        random.nextBytes(bytes)
        return bytes.joinToString("") { "%02x".format(it) }.take(len)
    }

    private fun abortUpload(uploadId: String) {
        uploads.remove(uploadId)?.zipFile?.delete()
    }

    private fun shouldSkipEntry(rel: String): Boolean {
        if (rel.startsWith("__MACOSX/") || rel.endsWith("/.DS_Store") || rel == ".DS_Store") return true
        if (rel.endsWith(".map", ignoreCase = true)) return true
        return false
    }

    private fun injectBridgeScriptTag(html: String): String {
        val tag = "<script src=\"/__novex_bridge.js\"></script>"
        val headRe = Regex("<head(\\s[^>]*)?>", RegexOption.IGNORE_CASE)
        val match = headRe.find(html)
        return if (match != null) {
            html.substring(0, match.range.last + 1) + "\n" + tag + html.substring(match.range.last + 1)
        } else {
            tag + "\n" + html
        }
    }

    private fun notFound(): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream("Not Found".toByteArray()))

    private fun guessMime(name: String): String {
        return when (name.substringAfterLast('.', "").lowercase(Locale.US)) {
            "html", "htm" -> "text/html"
            "js", "mjs", "cjs" -> "application/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "ico" -> "image/x-icon"
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "ttf" -> "font/ttf"
            "otf" -> "font/otf"
            "mp3" -> "audio/mpeg"
            "ogg" -> "audio/ogg"
            "wav" -> "audio/wav"
            "mp4" -> "video/mp4"
            "webm" -> "video/webm"
            "wasm" -> "application/wasm"
            "glb" -> "model/gltf-binary"
            "gltf" -> "model/gltf+json"
            "txt", "md" -> "text/plain"
            else -> "application/octet-stream"
        }
    }

    companion object {
        const val MAX_ZIP_BYTES = 134_217_728L
        const val MAX_EXTRACTED_BYTES = 268_435_456L
        const val MAX_FILE_COUNT = 2_000
        const val MAX_SINGLE_FILE_BYTES = 33_554_432L
        const val STAGE_HOST_SUFFIX = ".stage.novex.local"
        const val PARENT_ORIGIN = "https://appassets.androidplatform.net"
        private val SAFE_BUNDLE_ID_RE = Regex("^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$")
    }
}
