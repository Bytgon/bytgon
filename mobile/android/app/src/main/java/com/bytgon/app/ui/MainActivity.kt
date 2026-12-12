package com.bytgon.app.ui

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.bytgon.app.R
import com.bytgon.app.data.Prefs
import com.bytgon.app.databinding.ActivityMainBinding
import com.bytgon.app.net.Api
import com.bytgon.app.web.Panel
import com.bytgon.app.work.StatusWorker
import com.google.android.material.bottomsheet.BottomSheetDialog
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class MainActivity : AppCompatActivity(), Panel.Host {

    private lateinit var b: ActivityMainBinding
    private lateinit var prefs: Prefs
    override val activity get() = this
    override var filePathCallback: ValueCallback<Array<Uri>>? = null
    override var pendingPermissionRequest: PermissionRequest? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        if (!prefs.configured) {
            startActivity(Intent(this, OnboardingActivity::class.java)); finish(); return
        }
        b = ActivityMainBinding.inflate(layoutInflater)
        setContentView(b.root)
        setSupportActionBar(b.toolbar)
        supportActionBar?.title = getString(R.string.app_name)
        supportActionBar?.subtitle = prefs.baseUrl.replace(Regex("^https?://"), "")

        Panel.setup(b.web, prefs, this)

        b.swipe.setOnRefreshListener { b.web.reload() }
        b.swipe.setOnChildScrollUpCallback { _, _ -> b.web.scrollY > 0 }

        b.bottomNav.setOnItemSelectedListener { item ->
            when (item.itemId) {
                R.id.nav_panel -> { load("/admin.html"); true }
                R.id.nav_brain -> { load("/brain.html"); true }
                R.id.nav_video -> { load("/video-studio.html"); true }
                R.id.nav_image -> { load("/image-studio.html"); true }
                R.id.nav_more -> { showMore(); false }
                else -> false
            }
        }

        // sesión fresca al abrir + latido del worker de avisos
        lifecycleScope.launch {
            runCatching { Api.ensureToken(prefs) }
            load("/admin.html")
        }
        scheduleWorker()
        if (intent?.getStringExtra("open") == "pending") {
            startActivity(Intent(this, PendingActivity::class.java))
        }
    }

    private fun load(path: String) {
        b.error.visibility = View.GONE
        b.web.loadUrl(prefs.baseUrl + path)
    }

    private fun showMore() {
        val sheet = BottomSheetDialog(this)
        val v = layoutInflater.inflate(R.layout.sheet_more, null)
        sheet.setContentView(v)
        fun item(id: Int, run: () -> Unit) { v.findViewById<View>(id).setOnClickListener { sheet.dismiss(); run() } }
        item(R.id.mFiles) { load("/files-lab.html") }
        item(R.id.mSetup) { load("/setup.html") }
        item(R.id.mPair) { load("/mobile-pair.html") }
        item(R.id.mPending) { startActivity(Intent(this, PendingActivity::class.java)) }
        item(R.id.mSync) { syncNow() }
        item(R.id.mSettings) { startActivity(Intent(this, SettingsActivity::class.java)) }
        item(R.id.mReload) { b.web.reload() }
        item(R.id.mBrowser) { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(b.web.url ?: prefs.baseUrl))) }
        sheet.show()
    }

    private fun syncNow() {
        Toast.makeText(this, "🔄 Sincronizando…", Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            val msg = runCatching {
                val r = Api.syncAction(prefs, JSONObject().put("action", "sync"))
                val pull = r.optJSONObject("pull") ?: JSONObject()
                val push = r.optJSONObject("push") ?: JSONObject()
                val held = pull.optInt("held", 0)
                "⬇ ${pull.optInt("applied", 0)} aplicados" +
                    (if (held > 0) " · $held pendientes de tu OK" else "") +
                    " · ⬆ ${push.optInt("pushed", 0)} subidos"
            }.getOrElse { "Sync: " + (it.message ?: "error") }
            Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show()
        }
    }

    private fun scheduleWorker() {
        if (!prefs.notifyPending) { WorkManager.getInstance(this).cancelUniqueWork("bytgon-status"); return }
        val req = PeriodicWorkRequestBuilder<StatusWorker>(30, TimeUnit.MINUTES).build()
        WorkManager.getInstance(this).enqueueUniquePeriodicWork(
            "bytgon-status", ExistingPeriodicWorkPolicy.KEEP, req
        )
    }

    /* -------- resultados nativos (archivos / permisos del WebView) -------- */

    @Deprecated("WebView file chooser")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == Panel.REQ_FILE) {
            filePathCallback?.onReceiveValue(
                WebChromeClient.FileChooserParams.parseResult(resultCode, data)
            )
            filePathCallback = null
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == Panel.REQ_MIC) {
            val ok = grantResults.isNotEmpty() && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED
            pendingPermissionRequest?.let { req ->
                if (ok) req.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else req.deny()
            }
            pendingPermissionRequest = null
            if (!ok) Toast.makeText(this, getString(R.string.mic_denied), Toast.LENGTH_LONG).show()
        }
    }

    override fun onProgress(pct: Int) {
        b.progress.progress = pct
        b.progress.visibility = if (pct in 1..99) View.VISIBLE else View.GONE
        if (pct == 100) b.swipe.isRefreshing = false
    }

    override fun onTitle(title: String) { /* mantenemos el título nativo */ }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (this::b.isInitialized && b.web.canGoBack()) b.web.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        if (this::b.isInitialized) runCatching { (b.web.parent as? android.view.ViewGroup)?.removeView(b.web); b.web.destroy() }
        super.onDestroy()
    }
}
