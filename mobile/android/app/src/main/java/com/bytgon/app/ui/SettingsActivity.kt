package com.bytgon.app.ui

import android.content.Intent
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.bytgon.app.R
import com.bytgon.app.data.Prefs
import com.bytgon.app.databinding.ActivitySettingsBinding
import com.bytgon.app.net.Api
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import kotlinx.coroutines.launch
import org.json.JSONObject

class SettingsActivity : AppCompatActivity() {

    private lateinit var b: ActivitySettingsBinding
    private lateinit var prefs: Prefs
    private val primaries = arrayOf("", "mobile", "vps", "desktop", "github")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        b = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(b.root)
        setSupportActionBar(b.toolbar)
        supportActionBar?.setDisplayHomeAsUpEnabled(true)
        b.toolbar.setNavigationOnClickListener { finish() }

        b.txtBase.text = prefs.baseUrl
        b.swNotify.isChecked = prefs.notifyPending
        b.swNotify.setOnCheckedChangeListener { _, on -> prefs.notifyPending = on }

        b.btnSync.setOnClickListener { doSync() }
        b.btnPending.setOnClickListener { startActivity(Intent(this, PendingActivity::class.java)) }
        b.btnSetPrimary.setOnClickListener { pickPrimary() }
        b.btnRepair.setOnClickListener {
            MaterialAlertDialogBuilder(this)
                .setTitle(R.string.repair_title)
                .setMessage(R.string.repair_msg)
                .setPositiveButton(R.string.yes) { _, _ ->
                    prefs.clearAll()
                    startActivity(Intent(this, OnboardingActivity::class.java)); finishAffinity()
                }
                .setNegativeButton(R.string.no, null)
                .show()
        }

        loadStatus()
    }

    private fun loadStatus() {
        b.txtStatus.text = getString(R.string.loading)
        lifecycleScope.launch {
            val txt = runCatching {
                val s = Api.syncStatus(prefs)
                val gh = s.optBoolean("github_connected", false)
                buildString {
                    append(getString(R.string.st_node, s.optString("node", "?")))
                    append('\n')
                    append(getString(R.string.st_primary, s.optString("primary", "?"), s.optString("primary_via", "")))
                    append('\n')
                    if (gh) {
                        append("GitHub: ⬇ ${s.optInt("remoteNew",0)}+${s.optInt("remoteChanged",0)} · ⬆ ${s.optInt("localNew",0)}+${s.optInt("localChanged",0)}")
                    } else append(s.optString("note", "sin GitHub real"))
                    append('\n')
                    append(getString(R.string.st_pending, s.optInt("pending_count", 0)))
                    if (s.optBoolean("guard_active", false)) append("  🛡")
                }
            }.getOrElse { getString(R.string.st_error, it.message ?: "") }
            b.txtStatus.text = txt
        }
    }

    private fun doSync() {
        b.btnSync.isEnabled = false
        lifecycleScope.launch {
            val msg = runCatching {
                val r = Api.syncAction(prefs, JSONObject().put("action", "sync"))
                val pull = r.optJSONObject("pull") ?: JSONObject()
                val push = r.optJSONObject("push") ?: JSONObject()
                "⬇ ${pull.optInt("applied",0)} · retenidos ${pull.optInt("held",0)} · ⬆ ${push.optInt("pushed",0)}"
            }.getOrElse { it.message ?: "error" }
            b.btnSync.isEnabled = true
            com.google.android.material.snackbar.Snackbar.make(b.root, msg, 5000).show()
            loadStatus()
        }
    }

    private fun pickPrimary() {
        val labels = arrayOf(
            getString(R.string.primary_auto), getString(R.string.primary_this_phone),
            "☁️ VPS", "🖥️ Desktop", "🐙 GitHub + Vercel"
        )
        MaterialAlertDialogBuilder(this)
            .setTitle(R.string.primary_title)
            .setItems(labels) { _, which ->
                lifecycleScope.launch {
                    val v = primaries[which]
                    val r = runCatching {
                        if (v.isBlank()) Api.syncAction(prefs, JSONObject().put("action", "mark_asked"))
                        else Api.syncAction(prefs, JSONObject().put("action", "set_primary").put("primary", v))
                    }
                    com.google.android.material.snackbar.Snackbar.make(
                        b.root,
                        if (r.isSuccess) getString(R.string.primary_saved) else (r.exceptionOrNull()?.message ?: "error"),
                        4000
                    ).show()
                    loadStatus()
                }
            }
            .show()
    }
}
