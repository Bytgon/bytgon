package com.bytgon.app.ui

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.bytgon.app.R
import com.bytgon.app.data.Prefs
import com.bytgon.app.databinding.ActivityPendingBinding
import com.bytgon.app.databinding.ItemPendingBinding
import com.bytgon.app.net.Api
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** Revisión NATIVA de los cambios retenidos por la protección del Bytgon
 *  principal (api/sync-primary): aplicar o rechazar con un toque. */
class PendingActivity : AppCompatActivity() {

    private lateinit var b: ActivityPendingBinding
    private lateinit var prefs: Prefs
    private val items = mutableListOf<JSONObject>()
    private lateinit var adapter: Adapter

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        b = ActivityPendingBinding.inflate(layoutInflater)
        setContentView(b.root)
        setSupportActionBar(b.toolbar)
        supportActionBar?.setDisplayHomeAsUpEnabled(true)
        b.toolbar.setNavigationOnClickListener { finish() }

        adapter = Adapter()
        b.list.layoutManager = LinearLayoutManager(this)
        b.list.adapter = adapter
        b.swipe.setOnRefreshListener { load() }
        load()
    }

    private fun load() {
        b.swipe.isRefreshing = true
        lifecycleScope.launch {
            val arr: JSONArray = runCatching { Api.pending(prefs).optJSONArray("items") ?: JSONArray() }
                .getOrElse { JSONArray() }
            items.clear()
            for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { items.add(it) }
            adapter.notifyDataSetChanged()
            b.empty.visibility = if (items.isEmpty()) View.VISIBLE else View.GONE
            b.swipe.isRefreshing = false
        }
    }

    private fun act(action: String, id: String) {
        lifecycleScope.launch {
            runCatching { Api.syncAction(prefs, JSONObject().put("action", action).put("id", id)) }
            load()
        }
    }

    inner class Adapter : RecyclerView.Adapter<Adapter.VH>() {
        inner class VH(val v: ItemPendingBinding) : RecyclerView.ViewHolder(v.root)
        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) =
            VH(ItemPendingBinding.inflate(LayoutInflater.from(parent.context), parent, false))
        override fun getItemCount() = items.size
        override fun onBindViewHolder(h: VH, pos: Int) {
            val it = items[pos]
            val del = it.optString("type") == "delete"
            h.v.txtPath.text = it.optString("path")
            h.v.txtMeta.text = (if (del) "🗑 borrar" else "✏️ modificar") + " · " +
                it.optString("at").take(16).replace('T', ' ')
            h.v.btnApprove.setOnClickListener { _ -> act("approve", it.optString("id")) }
            h.v.btnReject.setOnClickListener { _ -> act("reject", it.optString("id")) }
        }
    }
}
