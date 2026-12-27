package com.noven.novex

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.view.Gravity
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit

private const val ENTRY = "https://appassets.androidplatform.net/assets/web/index.html"

class MainActivity : ComponentActivity() {
    private lateinit var container: FrameLayout
    private lateinit var documents: HostDocuments
    private lateinit var stageBundles: StageBundleStore
    private lateinit var vault: NativeVault
    private lateinit var assetLoader: WebViewAssetLoader
    private var page: WebView? = null
    private var streams: NativeStreams? = null
    private var pageReady = false
    private var darkBars = false
    private var launchVeil: FrameLayout? = null
    private var veilDismissed = false
    private var renderCrashCount = 0
    private var lastRenderCrashMs = 0L
    private var safeModeNextAttach = false
    private var insets: WindowInsetsCompat? = null
    private val updateHttp = OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .build()
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        pushNotificationPermission()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        documents = HostDocuments(this)
        stageBundles = StageBundleStore(this)
        vault = NativeVault(this, stageBundles)
        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        container = FrameLayout(this)
        val lastDark = getPreferences(MODE_PRIVATE).getBoolean("last_dark_theme", false)
        val initialBg = getPreferences(MODE_PRIVATE).getInt("last_canvas", fallbackCanvas(lastDark))
        window.decorView.setBackgroundColor(initialBg)
        container.setBackgroundColor(initialBg)
        applyBarContrast(lastDark)
        ViewCompat.setOnApplyWindowInsetsListener(container) { _, values ->
            insets = values
            applyInsets()
            // The page already pads its own controls. Don't inset the WebView a second time.
            WindowInsetsCompat.CONSUMED
        }
        setContentView(container)
        attachPage()
        page?.setBackgroundColor(initialBg)
        attachLaunchVeil(initialBg)
        ViewCompat.requestApplyInsets(container)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val current = page ?: return finish()
                current.evaluateJavascript("window.__novexHandleBack && window.__novexHandleBack()") { handled ->
                    if (current === page && handled != "true") finish()
                }
            }
        })
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            !getPreferences(MODE_PRIVATE).getBoolean("asked_notifications", false)
        ) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("asked_notifications", true).apply()
            askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    override fun onResume() {
        super.onResume()
        pushSystemMode()
        pushNotificationPermission()
    }

    // [设计意图] 日夜变化不能重建页面，避免丢失章节、对话草稿和正在运行的互动卡。
    // 系统提供当前明暗，是否跟随由应用入口统一决定。手动模式也要保持原来的系统栏对比度。
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applyBarContrast(darkBars)
        pushSystemMode()
    }

    private fun pushSystemMode() {
        if (pageReady) page?.evaluateJavascript("window.dispatchEvent(new Event('novex:system-theme'))", null)
    }

    private fun pushNotificationPermission() {
        if (!pageReady) return
        val status = if (NovexKeepAliveService.canNotify(this)) "granted" else "denied"
        page?.evaluateJavascript(
            "window.__novexNativeNotificationPermission && window.__novexNativeNotificationPermission(${quoteJsString(status)})",
            null,
        )
    }

    @Suppress("DEPRECATION")
    @SuppressLint("SetJavaScriptEnabled")
    private fun attachPage() {
        val view = WebView(this)
        if (Build.VERSION.SDK_INT >= 29) view.isForceDarkAllowed = false
        page = view
        val requests = NativeStreams { id, event, payload ->
            runOnUiThread {
                if (view === page) {
                    val args = listOf(id, event, payload).joinToString(",") { quoteJsString(it) }
                    view.evaluateJavascript("window.__novexNativeStreamEvent && window.__novexNativeStreamEvent($args)", null)
                }
            }
        }
        streams = requests
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
        }
        view.addJavascriptInterface(NovexHost(requests) { action ->
            runOnUiThread { if (page === view && !isFinishing) action() }
        }, "NovexHost")
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(
                view,
                "NovexVaultBridge",
                setOf("https://appassets.androidplatform.net"),
            ) { _, message, sourceOrigin, isMainFrame, replyProxy ->
                if (!isMainFrame || sourceOrigin.toString() != "https://appassets.androidplatform.net") {
                    return@addWebMessageListener
                }
                val raw = message.data ?: return@addWebMessageListener
                vault.executeAsync(raw) { respJson ->
                    runOnUiThread {
                        if (page === view && !isFinishing) {
                            try {
                                replyProxy.postMessage(respJson)
                            } catch (_: Throwable) {
                                // ignore if frame detached or payload rejected
                            }
                        }
                    }
                }
            }
        }
        view.webViewClient = PageClient()
        view.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean = documents.choose(filePathCallback, fileChooserParams)
        }
        container.addView(view, FrameLayout.LayoutParams(-1, -1))
        val targetUrl = if (safeModeNextAttach) "$ENTRY#safe=1" else ENTRY
        safeModeNextAttach = false
        view.loadUrl(targetUrl)
    }

    // [设计意图] 网页的全局色表是唯一来源。首次启动和旧版迁移前才使用原来的兜底色。
    // 原生容器记住应用底色，让下次启动遮罩与已选风格相接。
    // 互动卡与阅读页可暂时选择系统栏图标对比度。
    // 临时明暗不写入启动偏好，退出后由同一套外观接管。
    private fun fallbackCanvas(dark: Boolean) = if (dark) 0xFF0E1114.toInt() else android.graphics.Color.WHITE

    private fun applyAppearance(dark: Boolean, canvas: Int, darkBars: Boolean) {
        getPreferences(MODE_PRIVATE).edit()
            .putBoolean("last_dark_theme", dark)
            .putInt("last_canvas", canvas)
            .apply()
        applyBarContrast(darkBars)
        window.decorView.setBackgroundColor(canvas)
        container.setBackgroundColor(canvas)
        page?.setBackgroundColor(canvas)
    }

    private fun applyBarContrast(dark: Boolean) {
        darkBars = dark
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    private inner class NovexHost(
        private val requests: NativeStreams,
        private val onPage: (() -> Unit) -> Unit
    ) {
        @JavascriptInterface fun startStream(requestId: String, requestJson: String) = requests.startStream(requestId, requestJson)
        @JavascriptInterface fun abortStream(requestId: String) = requests.abortStream(requestId)
        @JavascriptInterface fun saveExportFile(filename: String, mime: String, content: String) =
            onPage { documents.save(filename, mime, content) }
        @JavascriptInterface fun setKeepAlive(enabled: Boolean) =
            onPage { NovexKeepAliveService.setKeepAlive(this@MainActivity, enabled) }
        @JavascriptInterface fun notifyReplyDone(title: String, body: String) =
            onPage { NovexKeepAliveService.notifyReplyDone(this@MainActivity, title, body) }
        @JavascriptInterface fun getNotificationPermission(): String =
            if (NovexKeepAliveService.canNotify(this@MainActivity)) "granted" else "denied"
        @JavascriptInterface fun requestNotificationPermission() =
            onPage {
                if (NovexKeepAliveService.canNotify(this@MainActivity)) {
                    pushNotificationPermission()
                    return@onPage
                }
                if (Build.VERSION.SDK_INT >= 33 &&
                    (!getPreferences(MODE_PRIVATE).getBoolean("asked_notifications", false) ||
                        shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))
                ) {
                    getPreferences(MODE_PRIVATE).edit().putBoolean("asked_notifications", true).apply()
                    askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
                } else {
                    try {
                        val intent = Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                            putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName)
                        }
                        startActivity(intent)
                    } catch (_: ActivityNotFoundException) {
                        // Settings activity unavailable
                    }
                }
            }
        @JavascriptInterface fun isSystemDark(): Boolean =
            (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        @JavascriptInterface fun setAppearance(dark: Boolean, canvas: String?, darkBars: Boolean) =
            onPage {
                val color = if (canvas != null && canvas.matches(Regex("#[0-9a-fA-F]{6}"))) {
                    android.graphics.Color.parseColor(canvas)
                } else fallbackCanvas(dark)
                applyAppearance(dark, color, darkBars)
            }
        @JavascriptInterface fun setSystemTheme(dark: Boolean) =
            onPage { applyAppearance(dark, fallbackCanvas(dark), dark) }
        @JavascriptInterface fun notifyFirstFrameReady() =
            onPage { dismissLaunchVeil() }
        @JavascriptInterface fun openExternalUrl(url: String) =
            onPage {
                val parsed = Uri.parse(url)
                if (parsed.scheme in setOf("https", "http")) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, parsed).addCategory(Intent.CATEGORY_BROWSABLE))
                    } catch (_: ActivityNotFoundException) {
                        // No browser installed
                    }
                }
            }
        @JavascriptInterface fun downloadAndInstallApk(url: String) {
            val parsed = Uri.parse(url)
            if (parsed.scheme !in setOf("https", "http")) {
                emitUpdateProgress("error", 0, "Invalid URL")
                return
            }
            Thread {
                try {
                    emitUpdateProgress("downloading", 0, "")
                    val req = Request.Builder()
                        .url(url)
                        .header("User-Agent", "Novex-Android-Updater")
                        .build()
                    updateHttp.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) {
                            emitUpdateProgress("error", 0, "HTTP ${resp.code}")
                            return@use
                        }
                        val body = resp.body ?: run {
                            emitUpdateProgress("error", 0, "Empty body")
                            return@use
                        }
                        val total = body.contentLength()
                        val dir = File(cacheDir, "updates").apply { mkdirs() }
                        val apkFile = File(dir, "novex-update.apk")
                        var readTotal = 0L
                        var lastPct = -1
                        body.byteStream().use { input ->
                            FileOutputStream(apkFile).use { output ->
                                val buf = ByteArray(16 * 1024)
                                while (true) {
                                    val n = input.read(buf)
                                    if (n <= 0) break
                                    output.write(buf, 0, n)
                                    readTotal += n
                                    if (total > 0) {
                                        val pct = ((readTotal * 100L) / total).toInt().coerceIn(0, 99)
                                        if (pct != lastPct) {
                                            lastPct = pct
                                            emitUpdateProgress("downloading", pct, "")
                                        }
                                    }
                                }
                            }
                        }
                        emitUpdateProgress("installing", 100, "")
                        runOnUiThread { installDownloadedApk(apkFile) }
                    }
                } catch (err: Exception) {
                    emitUpdateProgress("error", 0, err.message ?: "Download failed")
                }
            }.start()
        }
    }

    private fun emitUpdateProgress(status: String, progress: Int, detail: String) {
        val js = "window.__novexNativeUpdateProgress?.(${JSONObject.quote(status)}, $progress, ${JSONObject.quote(detail)});"
        runOnUiThread { page?.evaluateJavascript(js, null) }
    }

    private fun installDownloadedApk(apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            try {
                startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:$packageName")
                    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
                emitUpdateProgress("permission_needed", 100, "")
                return
            } catch (_: Exception) {
                // fall through and try direct install
            }
        }
        try {
            val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", apkFile)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        } catch (err: Exception) {
            emitUpdateProgress("error", 0, err.message ?: "Install failed")
        }
    }

    private inner class PageClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) {
                val raw = request.url.toString()
                if (raw == "about:srcdoc" || raw == "about:blank") return false
                if (stageBundles.isStageBundleUri(request.url)) return false
                return true
            }
            if (isEntry(request.url)) return false
            if (request.hasGesture() && request.url.scheme in setOf("https", "http")) {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, request.url).addCategory(Intent.CATEGORY_BROWSABLE))
                } catch (_: ActivityNotFoundException) {
                    // No browser is installed.
                }
            }
            return true
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            if (stageBundles.isStageBundleUri(request.url)) {
                return if (request.isForMainFrame) missing() else stageBundles.interceptRequest(request.url)
            }
            if (request.isForMainFrame && !isEntry(request.url)) return missing()
            val local = assetLoader.shouldInterceptRequest(request.url)
                ?: return if (request.url.host == WebViewAssetLoader.DEFAULT_DOMAIN) missing() else null
            if (isEntry(request.url)) {
                // Allow isolated sandboxed srcdoc & multi-file stage bundle iframes
                // while keeping object/base locked down.
                local.responseHeaders = mapOf(
                    "Content-Security-Policy" to
                        "script-src 'self' 'unsafe-inline'; frame-src 'self' https://*.stage.novex.local data: blob:; object-src 'none'; base-uri 'none'",
                    "X-Content-Type-Options" to "nosniff"
                )
            }
            return local
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (page === view && isEntry(Uri.parse(url))) {
                pageReady = true
                pushSystemMode()
                applyInsets()
            }
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (view === page) {
                val now = System.currentTimeMillis()
                renderCrashCount = if (now - lastRenderCrashMs < 15_000L) renderCrashCount + 1 else 1
                lastRenderCrashMs = now
                if (renderCrashCount >= 2) {
                    safeModeNextAttach = true
                }
                releasePage()
                if (!isFinishing && !isDestroyed && renderCrashCount <= 3) container.post {
                    if (page == null && !isFinishing && !isDestroyed) attachPage()
                }
            }
            return true
        }
    }

    private fun isEntry(uri: Uri) = uri.buildUpon().fragment(null).build().toString() == ENTRY
    private fun missing() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), null)

    private fun applyInsets() {
        val values = insets ?: return
        if (!pageReady) return
        val safe = values.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val ime = WindowInsetsCompat.Type.ime()
        val density = resources.displayMetrics.density
        val top = safe.top / density
        val bottom = safe.bottom / density
        val keyboard = values.getInsets(ime).bottom / density
        val open = values.isVisible(ime)
        // The bundled web app also writes viewport estimates on resize. Keep the measured
        // values authoritative, including after a delayed React mount or keyboard animation.
        page?.evaluateJavascript("""
            (() => {
              const root = document.documentElement;
              if (!root.__novexInsets) {
                const apply = () => {
                  const {size, open} = root.__novexInsets;
                  for (const [key, value] of Object.entries(size)) {
                    if (root.style.getPropertyValue(key) !== value) root.style.setProperty(key, value);
                  }
                  if (root.dataset.imeOpen !== open) root.dataset.imeOpen = open;
                };
                new MutationObserver(apply).observe(root, {attributes:true, attributeFilter:['style','data-ime-open']});
                root.__novexInsets = {apply};
              }
              root.__novexInsets.size = {'--nv-safe-top':'${top}px','--nv-safe-bottom':'${bottom}px','--nv-ime-bottom':'${keyboard}px'};
              root.__novexInsets.open = '$open';
              root.__novexInsets.apply();
            })()
        """.trimIndent(), null)
    }

    private fun releasePage() {
        val old = page ?: return
        page = null
        pageReady = false
        documents.cancelChooser()
        streams?.close()
        streams = null
        container.removeView(old)
        old.destroy()
    }

    private fun attachLaunchVeil(bgColor: Int) {
        val density = resources.displayMetrics.density
        val iconPx = (72 * density).toInt()
        val veil = FrameLayout(this).apply {
            setBackgroundColor(bgColor)
            isClickable = false
            isFocusable = false
            addView(
                ImageView(this@MainActivity).apply {
                    setImageResource(R.mipmap.ic_launcher)
                },
                FrameLayout.LayoutParams(iconPx, iconPx, Gravity.CENTER),
            )
        }
        launchVeil = veil
        veilDismissed = false
        container.addView(veil, FrameLayout.LayoutParams(-1, -1))
        container.postDelayed({ dismissLaunchVeil() }, 1400)
    }

    private fun dismissLaunchVeil() {
        if (veilDismissed) return
        veilDismissed = true
        val veil = launchVeil ?: return
        launchVeil = null
        veil.animate()
            .alpha(0f)
            .setDuration(180)
            .withEndAction { container.removeView(veil) }
            .start()
    }

    override fun onDestroy() {
        releasePage()
        super.onDestroy()
    }
}

// Older engines also need the two JavaScript line separator characters escaped.
private fun quoteJsString(value: String): String =
    JSONObject.quote(value).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
