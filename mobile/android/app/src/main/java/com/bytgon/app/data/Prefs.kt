package com.bytgon.app.data

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject

/** Configuración persistente de la app (URL del Bytgon, credencial de
 *  emparejamiento y sesión vigente). */
class Prefs(ctx: Context) {
    private val sp: SharedPreferences = ctx.getSharedPreferences("bytgon", Context.MODE_PRIVATE)

    var baseUrl: String
        get() = sp.getString("baseUrl", "") ?: ""
        set(v) { sp.edit().putString("baseUrl", v.trimEnd('/')).apply() }

    /** Credencial del dispositivo: "id.secreto" (api/mobile-pair.js). */
    var pairCode: String
        get() = sp.getString("pairCode", "") ?: ""
        set(v) { sp.edit().putString("pairCode", v.trim()).apply() }

    var token: String
        get() = sp.getString("token", "") ?: ""
        set(v) { sp.edit().putString("token", v).apply() }

    /** Caducidad del token en epoch-segundos. */
    var tokenExp: Long
        get() = sp.getLong("tokenExp", 0L)
        set(v) { sp.edit().putLong("tokenExp", v).apply() }

    var email: String
        get() = sp.getString("email", "local@bytgon") ?: "local@bytgon"
        set(v) { sp.edit().putString("email", v).apply() }

    var nodeKind: String
        get() = sp.getString("nodeKind", "") ?: ""
        set(v) { sp.edit().putString("nodeKind", v).apply() }

    var notifyPending: Boolean
        get() = sp.getBoolean("notifyPending", true)
        set(v) { sp.edit().putBoolean("notifyPending", v).apply() }

    var setupDone: Boolean
        get() = sp.getBoolean("setupDone", false)
        set(v) { sp.edit().putBoolean("setupDone", v).apply() }

    val configured: Boolean get() = setupDone && baseUrl.isNotBlank() && pairCode.isNotBlank()

    fun clearSession() { sp.edit().remove("token").remove("tokenExp").apply() }
    fun clearAll() { sp.edit().clear().apply() }

    /** Lo que lee assets/local-session.js a través del bridge. */
    fun sessionJson(): String {
        if (token.isBlank()) return ""
        return JSONObject()
            .put("token", token)
            .put("exp", tokenExp)
            .put("email", email)
            .put("node", nodeKind)
            .toString()
    }
}
