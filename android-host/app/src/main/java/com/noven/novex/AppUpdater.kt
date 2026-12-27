package com.noven.novex

import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

// Only tagged Novex installation packages may enter the platform installer.
internal class AppUpdater(private val activity: ComponentActivity) {
    private val client = OkHttpClient.Builder()
        .followSslRedirects(false)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .callTimeout(5, TimeUnit.MINUTES)
        .build()
    private val maxBytes = 128L * 1024 * 1024
    private var listener: ((String) -> Unit)? = null
    private var pending: File? = null
    private var activeUrl: String? = null
    private var state = "downloading"
    private var percentage = 0
    @Volatile private var closed = false

    private val permission = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        val file = pending ?: return@registerForActivityResult
        if (activity.packageManager.canRequestPackageInstalls()) install(file)
        else finish("permission_needed")
    }
    private val installer = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        // After cancellation the verified file remains available for the next tap.
        finish("retry")
    }

    fun request(url: String, reply: (String) -> Unit) {
        val version = allowedVersion(url)
        if (closed || version == null || (activeUrl != null && activeUrl != url)) {
            reply(message("error", 0))
            return
        }
        listener = reply
        if (activeUrl != null) {
            reply(message(state, percentage))
            return
        }
        activeUrl = url
        emit("downloading", 0)
        Thread({
            try {
                val folder = File(activity.cacheDir, "updates").apply { mkdirs() }
                val apk = File(folder, "novex-update.apk")
                if (!verified(apk, version)) {
                    val tmp = File.createTempFile("download", ".apk", folder)
                    try {
                        download(url, tmp)
                        check(verified(tmp, version)) { "Unverified update" }
                        check(tmp.renameTo(apk))
                    } finally {
                        tmp.delete()
                    }
                }
                activity.runOnUiThread {
                    if (closed) return@runOnUiThread
                    pending = apk
                    if (activity.packageManager.canRequestPackageInstalls()) install(apk)
                    else askPermission()
                }
            } catch (_: Exception) {
                activity.runOnUiThread { finish("error") }
            }
        }, "Novex-update").start()
    }

    private fun download(url: String, tmp: File) {
        val request = Request.Builder().url(url).header("Accept", "application/octet-stream").build()
        client.newCall(request).execute().use { response ->
            check(response.code == 200 && response.request.isHttps)
            val body = requireNotNull(response.body)
            val total = body.contentLength()
            check(total <= maxBytes)
            var count = 0L
            var last = 0
            tmp.outputStream().buffered().use { output ->
                val input = body.byteStream()
                val buffer = ByteArray(32768)
                while (true) {
                    val n = input.read(buffer)
                    if (n == -1) break
                    count += n
                    check(!closed && count <= maxBytes)
                    output.write(buffer, 0, n)
                    val pct = if (total > 0) (count * 100 / total).toInt().coerceAtMost(99) else 0
                    if (pct > last) {
                        last = pct
                        activity.runOnUiThread { emit("downloading", pct) }
                    }
                }
            }
            check(count > 0 && (total < 0 || count == total))
        }
    }

    private fun allowedVersion(url: String): String? {
        val prefix = "https://github.com/ccbili30-collab/"
        val version = url.substringAfter("/releases/download/v", "").substringBefore("/")
        if (!version.matches(Regex("""\d{1,8}\.\d{1,8}\.\d{1,8}"""))) return null
        return when (url) {
            prefix + "novex-mobile/releases/download/v$version/Novex.apk",
            prefix + "novex/releases/download/v$version/novex-v$version.apk" -> version
            else -> null
        }
    }

    @Suppress("DEPRECATION")
    private fun verified(file: File, version: String): Boolean {
        if (!file.isFile || file.length() !in 1..maxBytes) return false
        val pm = activity.packageManager
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES
                    else PackageManager.GET_SIGNATURES
        fun signers(info: PackageInfo) = if (Build.VERSION.SDK_INT >= 28) {
            info.signingInfo?.apkContentsSigners.orEmpty().toSet()
        } else info.signatures.orEmpty().toSet()
        val candidate = pm.getPackageArchiveInfo(file.absolutePath, flags) ?: return false
        val current = pm.getPackageInfo(activity.packageName, flags)
        val keys = signers(current)
        return candidate.packageName == activity.packageName && candidate.versionName == version &&
            PackageInfoCompat.getLongVersionCode(candidate) > PackageInfoCompat.getLongVersionCode(current) &&
            keys.isNotEmpty() && keys == signers(candidate)
    }

    private fun askPermission() {
        try {
            emit("installing", 100)
            val uri = Uri.parse("package:" + activity.packageName)
            permission.launch(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, uri))
        } catch (_: Exception) {
            finish("error")
        }
    }

    private fun install(file: File) {
        try {
            emit("installing", 100)
            val uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", file)
            installer.launch(Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            })
        } catch (_: Exception) {
            finish("error")
        }
    }

    private fun message(status: String, value: Int) =
        JSONObject().put("status", status).put("progress", value).toString()

    private fun emit(status: String, value: Int) {
        state = status
        percentage = value
        listener?.invoke(message(status, value))
    }

    private fun finish(status: String) {
        emit(status, 0)
        activeUrl = null
        pending = null
        listener = null
    }

    fun close() {
        closed = true
        listener = null
        client.dispatcher.cancelAll()
    }
}
