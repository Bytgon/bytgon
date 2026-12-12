package com.bytgon.app.ui

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.bytgon.app.R
import com.bytgon.app.data.Prefs
import com.bytgon.app.databinding.ActivityOnboardingBinding
import com.bytgon.app.net.Api
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Asistente nativo de 3 pasos: URL → emparejar → Bytgon principal (opcional).
 *  También atiende el deep link bytgon://pair?u=…&c=… de /mobile-pair.html. */
class OnboardingActivity : AppCompatActivity() {

    private lateinit var b: ActivityOnboardingBinding
    private lateinit var prefs: Prefs
    private var chosenPrimary = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        b = ActivityOnboardingBinding.inflate(layoutInflater)
        setContentView(b.root)

        if (prefs.baseUrl.isNotBlank()) b.inUrl.setText(prefs.baseUrl)

        b.btnTest.setOnClickListener { testUrl() }
        b.btnNext1.setOnClickListener { b.flipper.displayedChild = 1 }
        b.btnBack2.setOnClickListener { b.flipper.displayedChild = 0 }
        b.btnOpenPairPage.setOnClickListener {
            val base = b.inUrl.text.toString().trim().trimEnd('/')
            if (base.isNotBlank()) startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$base/mobile-pair.html")))
        }
        b.btnPair.setOnClickListener { pair() }
        b.btnBack3.setOnClickListener { b.flipper.displayedChild = 1 }

        val chips = mapOf(b.pMobile to "mobile", b.pVps to "vps", b.pDesktop to "desktop", b.pGithub to "github", b.pAuto to "")
        chips.forEach { (chip, value) ->
            chip.setOnClickListener {
                chips.keys.forEach { it.isChecked = false }
                chip.isChecked = true
                chosenPrimary = value
            }
        }
        b.pAuto.isChecked = true

        b.btnFinish.setOnClickListener { finishSetup() }

        handleDeepLink(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleDeepLink(intent)
    }

    private fun handleDeepLink(i: Intent?) {
        val data = i?.data ?: return
        if (data.scheme != "bytgon") return
        data.getQueryParameter("u")?.let { b.inUrl.setText(it) }
        data.getQueryParameter("c")?.let { b.inCode.setText(it) }
        if (!b.inUrl.text.isNullOrBlank() && !b.inCode.text.isNullOrBlank()) {
            b.flipper.displayedChild = 1
            pair()
        }
    }

    private fun setBusy(busy: Boolean) {
        b.progress.visibility = if (busy) View.VISIBLE else View.GONE
    }

    private fun testUrl() {
        val base = b.inUrl.text.toString().trim().trimEnd('/')
        if (!base.startsWith("http")) { b.outTest.text = getString(R.string.url_invalid); return }
        setBusy(true); b.outTest.text = getString(R.string.testing)
        lifecycleScope.launch {
            val r = runCatching { Api.ping(base) }
            setBusy(false)
            if (r.isSuccess) {
                prefs.baseUrl = base
                b.outTest.text = getString(R.string.url_ok)
                b.btnNext1.isEnabled = true
            } else {
                b.outTest.text = getString(R.string.url_fail, r.exceptionOrNull()?.message ?: "")
            }
        }
    }

    private fun pair() {
        val base = (b.inUrl.text.toString().trim().trimEnd('/')).ifBlank { prefs.baseUrl }
        val code = b.inCode.text.toString().trim()
        if (base.isBlank() || code.isBlank()) { b.outPair.text = getString(R.string.pair_need_code); return }
        setBusy(true); b.outPair.text = getString(R.string.pairing)
        lifecycleScope.launch {
            val r = runCatching {
                prefs.baseUrl = base
                prefs.pairCode = code
                Api.ensureToken(prefs, force = true)
            }
            setBusy(false)
            if (r.isSuccess) {
                b.outPair.text = getString(R.string.pair_ok, prefs.nodeKind.ifBlank { "bytgon" })
                b.btnPairNext.visibility = View.VISIBLE
                b.btnPairNext.setOnClickListener { b.flipper.displayedChild = 2 }
                b.flipper.postDelayed({ b.flipper.displayedChild = 2 }, 700)
            } else {
                prefs.clearSession()
                b.outPair.text = getString(R.string.pair_fail, r.exceptionOrNull()?.message ?: "")
            }
        }
    }

    private fun finishSetup() {
        setBusy(true)
        lifecycleScope.launch {
            if (chosenPrimary.isNotBlank()) {
                runCatching { Api.syncAction(prefs, JSONObject().put("action", "set_primary").put("primary", chosenPrimary)) }
            }
            runCatching { Api.syncAction(prefs, JSONObject().put("action", "mark_asked")) }
            prefs.setupDone = true
            setBusy(false)
            startActivity(Intent(this@OnboardingActivity, MainActivity::class.java))
            finish()
        }
    }
}
