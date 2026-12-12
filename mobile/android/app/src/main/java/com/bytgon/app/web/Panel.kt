package com.bytgon.app.web

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Environment
import android.webkit.*
import android.widget.Toast
import androidx.core.content.ContextCompat
import com.bytgon.app.data.Prefs
import org.json.JSONObject

/**
 * WebView del panel Bytgon con superpoderes nativos:
 *  · Sesión emparejada inyectada vía bridge SÍNCRONO ("BytgonAndroid"):
 *    assets/local-session.js la lee ANTES de que arranque el panel →
 *    login automático, cero Google-en-WebView (que Google bloquea).
 *  · Micrófono (dictado Whisper del panel v48.1) con permiso runtime.
 *  · Subir archivos (adjuntos del chat, Video/Image Studio).
 *  · Descargas al gestor del sistema. Enlaces externos al navegador.
 */
object Panel {

    const val REQ_FILE = 7801
    const val REQ_MIC = 7802

    interface Host {
        val activity: Activity
        fun onProgress(pct: Int)
        fun onTitle(title: String)
        var filePathCallback: ValueCallback<Array<Uri>>?
        var pendingPermissionRequest: PermissionRequest?
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun setup(web: WebView, prefs: Prefs, host: Host) {
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            loadWithOverviewMode = true
            useWideViewPort = true
            allowFileAccess = false
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = "$userAgentString BytgonApp/48.2"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)

        web.addJavascriptInterface(Bridge(prefs, host), "BytgonAndroid")

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                val scheme = url.scheme ?: ""
                if (scheme != "http" && scheme != "https") {
                    runCatching { host.activity.startActivity(Intent(Intent.ACTION_VIEW, url)) }
                    return true
                }
                val base = runCatching { Uri.parse(prefs.baseUrl) }.getOrNull()
                val sameHost = base != null && url.host == base.host
                if (!sameHost) {
                    runCatching { host.activity.startActivity(Intent(Intent.ACTION_VIEW, url)) }
                    return true
                }
                return false
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) = host.onProgress(newProgress)
            override fun onReceivedTitle(view: WebView?, title: String?) { if (!title.isNullOrBlank()) host.onTitle(title) }

            override fun onPermissionRequest(request: PermissionRequest) {
                host.activity.runOnUiThread {
                    val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                    if (!wantsAudio) { request.deny(); return@runOnUiThread }
                    val granted = ContextCompat.checkSelfPermission(host.activity, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                    if (granted) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    } else {
                        host.pendingPermissionRequest = request
                        host.activity.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC)
                    }
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                host.filePathCallback?.onReceiveValue(null)
                host.filePathCallback = filePathCallback
                return try {
                    val intent = fileChooserParams.createIntent().apply {
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    }
                    host.activity.startActivityForResult(intent, REQ_FILE)
                    true
                } catch (e: Exception) {
                    host.filePathCallback = null
                    false
                }
            }
        }

        web.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            runCatching {
                val req = DownloadManager.Request(Uri.parse(url)).apply {
                    setMimeType(mimetype)
                    addRequestHeader("User-Agent", userAgent)
                    CookieManager.getInstance().getCookie(url)?.let { addRequestHeader("cookie", it) }
                    if (prefs.token.isNotBlank()) addRequestHeader("Authorization", "Bearer ${prefs.token}")
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        URLUtil.guessFileName(url, contentDisposition, mimetype)
                    )
                }
                (host.activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
                Toast.makeText(host.activity, "⬇ Descargando…", Toast.LENGTH_SHORT).show()
            }
        }
    }

    /** Bridge JS nativo. getSession() es SÍNCRONO: existe antes que cualquier
     *  script de la página → assets/local-session.js hace login instantáneo. */
    class Bridge(private val prefs: Prefs, private val host: Host) {
        @JavascriptInterface fun getSession(): String = prefs.sessionJson()
        @JavascriptInterface fun version(): String = "48.2"
        @JavascriptInterface fun platform(): String = "android"
        @JavascriptInterface fun haptic() {
            host.activity.runOnUiThread {
                @Suppress("DEPRECATION")
                (host.activity.getSystemService(Context.VIBRATOR_SERVICE) as? android.os.Vibrator)?.vibrate(18)
            }
        }
        @JavascriptInterface fun share(text: String) {
            val i = Intent(Intent.ACTION_SEND).apply { type = "text/plain"; putExtra(Intent.EXTRA_TEXT, text) }
            host.activity.startActivity(Intent.createChooser(i, "Compartir"))
        }
        @JavascriptInterface fun copy(text: String) {
            host.activity.runOnUiThread {
                val cm = host.activity.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                cm.setPrimaryClip(android.content.ClipData.newPlainText("Bytgon", text))
                Toast.makeText(host.activity, "Copiado", Toast.LENGTH_SHORT).show()
            }
        }
        @JavascriptInterface fun toast(msg: String) {
            host.activity.runOnUiThread { Toast.makeText(host.activity, msg, Toast.LENGTH_SHORT).show() }
        }
        @JavascriptInterface fun info(): String = JSONObject()
            .put("base", prefs.baseUrl).put("node", prefs.nodeKind).put("app", "48.2").toString()
    }
}
