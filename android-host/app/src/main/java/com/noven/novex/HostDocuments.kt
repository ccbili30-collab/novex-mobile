package com.noven.novex

import android.app.Activity
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient.FileChooserParams
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Executors

/** Construct after super.onCreate, before the activity starts. All public calls use the UI thread. */
internal class HostDocuments(private val activity: ComponentActivity) {
    private val app = activity.applicationContext
    private val restored = activity.savedStateRegistry.consumeRestoredStateForKey(STATE)
    private var picking = restored?.getBoolean("picking") == true
    private var selected: ValueCallback<Array<Uri>>? = null
    private var allowMultiple = false
    private var export = restored?.getBundle("export")
    private var checkingDraft = false

    private val openDocument = activity.registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        picking = false
        val callback = selected
        selected = null
        if (callback != null) {
            val uris = linkedSetOf<Uri>()
            if (result.resultCode == Activity.RESULT_OK) {
                val intent = result.data
                intent?.data?.let(uris::add)
                intent?.clipData?.let { clips ->
                    for (i in 0 until clips.itemCount) clips.getItemAt(i).uri?.let(uris::add)
                }
            }
            val documents = uris.filter { it.scheme == ContentResolver.SCHEME_CONTENT }
            val resultUris = if (allowMultiple) documents else documents.take(1)
            callback.onReceiveValue(resultUris.takeIf { it.isNotEmpty() }?.toTypedArray())
        }
    }

    private val createDocument = activity.registerForActivityResult(CreateExport()) { uri ->
        val draft = export ?: return@registerForActivityResult
        export = null
        val file = draftFile(draft)
        io.execute {
            try {
                if (uri?.scheme == ContentResolver.SCHEME_CONTENT) {
                    val resolver = app.contentResolver
                    file.inputStream().use { input ->
                        val output = resolver.openOutputStream(uri, "wt")
                            ?: throw IOException("无法打开目标文件")
                        output.use { input.copyTo(it) }
                    }
                    notice("文件已导出")
                } else if (uri != null) {
                    notice("无法写入此文件位置")
                }
            } catch (_: Exception) {
                notice("导出失败，请重新选择保存位置")
            } finally {
                file.delete()
            }
        }
    }

    init {
        activity.savedStateRegistry.registerSavedStateProvider(STATE) {
            Bundle().apply {
                putBoolean("picking", picking)
                putBundle("export", export)
            }
        }
        activity.lifecycle.addObserver(LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> showSaveDialogWhenReady()
                Lifecycle.Event.ON_DESTROY -> {
                    cancelChooser()
                    if (activity.isFinishing) discardExport()
                }
                else -> Unit
            }
        })
    }

    fun choose(callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
        // Keep the old launch reserved even if its renderer vanished. A late result belongs
        // to that launch and must never deliver its files to a different page.
        if (picking || params.mode !in setOf(FileChooserParams.MODE_OPEN, FileChooserParams.MODE_OPEN_MULTIPLE)) {
            callback.onReceiveValue(null)
            return true
        }
        val types = params.acceptTypes.flatMap { it.split(',') }
            .map { it.trim().lowercase() }
            .filter { it.isNotEmpty() }
            .map { token ->
                when {
                    // DocumentsProvider commonly labels unknown source formats as binary.
                    // Keep explicit filters such as text/* and application/pdf active as well.
                    token.startsWith('.') -> MimeTypeMap.getSingleton()
                        .getMimeTypeFromExtension(token.drop(1)) ?: "application/octet-stream"
                    mimePattern.matches(token) -> token
                    else -> "*/*"
                }
            }.distinct()
        allowMultiple = params.mode == FileChooserParams.MODE_OPEN_MULTIPLE
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = types.singleOrNull() ?: "*/*"
            if (types.size > 1 && "*/*" !in types) {
                putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
            }
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
        }
        selected = callback
        picking = true
        try {
            openDocument.launch(intent)
        } catch (_: RuntimeException) {
            picking = false
            cancelChooser()
            notice("无法打开系统文件选择器")
        }
        return true
    }

    fun cancelChooser() {
        val previous = selected
        selected = null
        previous?.onReceiveValue(null)
    }

    fun save(filename: String, mime: String, content: String) {
        if (export != null) {
            notice("请先完成当前导出")
            return
        }
        val name = filename.substringAfterLast('/').substringAfterLast('\\')
            .filterNot(Char::isISOControl).trim().take(180).ifBlank { "导出.txt" }
        val type = mime.substringBefore(';').trim().lowercase()
            .takeIf { mimePattern.matches(it) && '*' !in it } ?: "application/octet-stream"
        val draft = Bundle().apply {
            putString("id", UUID.randomUUID().toString())
            putString("name", name)
            putString("mime", type)
        }
        export = draft
        val file = draftFile(draft)
        io.execute {
            val part = File(file.parentFile, file.name + ".part")
            try {
                file.parentFile?.mkdirs()
                if (type == "image/png") {
                    val header = "data:image/png;base64,"
                    if (!content.startsWith(header)) throw IOException("Invalid art export")
                    val bytes = try { Base64.decode(content.substring(header.length), Base64.DEFAULT) }
                        catch (e: IllegalArgumentException) { throw IOException(e) }
                    val png = byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10)
                    if (bytes.size < png.size || !bytes.copyOfRange(0, png.size).contentEquals(png)) {
                        throw IOException("Invalid PNG")
                    }
                    part.writeBytes(bytes)
                } else {
                    part.bufferedWriter(Charsets.UTF_8).use { it.write(content) }
                }
                if (!part.renameTo(file)) throw IOException("无法准备导出文件")
            } catch (_: IOException) {
                // The queued readiness check below reports a failed or interrupted write.
            } finally {
                part.delete()
            }
        }
        showSaveDialogWhenReady()
    }

    private fun showSaveDialogWhenReady() {
        val draft = export ?: return
        if (checkingDraft || draft.getBoolean("launched") ||
            !activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
        checkingDraft = true
        // The same serial worker handles staging and checks, including after rotation.
        io.execute {
            val ready = draftFile(draft).isFile
            main.post {
                checkingDraft = false
                if (export !== draft || !activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                    return@post
                }
                if (!ready) {
                    discardExport()
                    notice("无法准备导出文件，请重试")
                    return@post
                }
                draft.putBoolean("launched", true)
                try {
                    createDocument.launch(draft)
                } catch (_: RuntimeException) {
                    discardExport()
                    notice("无法打开系统保存窗口")
                }
            }
        }
    }

    private fun draftFile(draft: Bundle) =
        File(File(app.noBackupFilesDir, "pending-exports"), UUID.fromString(draft.getString("id")).toString())

    private fun discardExport() {
        val draft = export ?: return
        export = null
        io.execute {
            val file = draftFile(draft)
            file.delete()
            File(file.parentFile, file.name + ".part").delete()
        }
    }

    private fun notice(message: String) {
        main.post { Toast.makeText(app, message, Toast.LENGTH_SHORT).show() }
    }

    private class CreateExport : ActivityResultContract<Bundle, Uri?>() {
        override fun createIntent(context: Context, input: Bundle): Intent =
            ActivityResultContracts.CreateDocument(requireNotNull(input.getString("mime")))
                .createIntent(context, requireNotNull(input.getString("name")))

        override fun parseResult(resultCode: Int, intent: Intent?): Uri? =
            if (resultCode == Activity.RESULT_OK) intent?.data else null
    }

    private companion object {
        const val STATE = "novex.documents"
        val mimePattern = Regex("""[a-z0-9!#$&^_.+*-]+/[a-z0-9!#$&^_.+*-]+""")
        val io = Executors.newSingleThreadExecutor()
        val main = Handler(Looper.getMainLooper())
    }
}
