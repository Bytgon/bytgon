package com.bytgon.app.net

import com.bytgon.app.data.Prefs
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Cliente ligero contra la API de Bytgon (misma API que el panel). */
object Api {
    private val JSON = "application/json; charset=utf-8".toMediaType()
    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(300, TimeUnit.SECONDS)
        .build()

    class ApiException(val code: Int, msg: String) : Exception(msg)

    private fun parse(bodyStr: String?, code: Int): JSONObject {
        val j = try { JSONObject(bodyStr ?: "{}") } catch (_: Exception) { JSONObject() }
        if (code !in 200..299) {
            throw ApiException(code, j.optString("error", "HTTP $code"))
        }
        return j
    }

    suspend fun get(url: String, token: String? = null): JSONObject = withContext(Dispatchers.IO) {
        val rb = Request.Builder().url(url)
        if (!token.isNullOrBlank()) rb.header("Authorization", "Bearer $token")
        http.newCall(rb.build()).execute().use { r -> parse(r.body?.string(), r.code) }
    }

    suspend fun post(url: String, body: JSONObject, token: String? = null): JSONObject = withContext(Dispatchers.IO) {
        val rb = Request.Builder().url(url).post(body.toString().toRequestBody(JSON))
        if (!token.isNullOrBlank()) rb.header("Authorization", "Bearer $token")
        http.newCall(rb.build()).execute().use { r -> parse(r.body?.string(), r.code) }
    }

    /** GET /api/ping → true si ese origen es un Bytgon vivo. */
    suspend fun ping(base: String): JSONObject = get("${base.trimEnd('/')}/api/ping")

    /** Canjea/renueva la sesión del dispositivo emparejado. */
    suspend fun token(base: String, code: String, device: String): JSONObject =
        post("${base.trimEnd('/')}/api/mobile-pair", JSONObject()
            .put("action", "token").put("code", code).put("device", device))

    /** Garantiza un token vigente (renueva si caduca en <30 min). */
    suspend fun ensureToken(p: Prefs, force: Boolean = false): String {
        val now = System.currentTimeMillis() / 1000
        if (!force && p.token.isNotBlank() && p.tokenExp - now > 1800) return p.token
        val j = token(p.baseUrl, p.pairCode, android.os.Build.MODEL ?: "android")
        p.token = j.optString("token")
        p.tokenExp = j.optLong("exp", now + 11 * 3600)
        p.email = j.optString("email", p.email)
        p.nodeKind = j.optString("node", p.nodeKind)
        return p.token
    }

    suspend fun syncStatus(p: Prefs): JSONObject =
        get("${p.baseUrl}/api/sync-primary?action=status", ensureToken(p))

    suspend fun syncAction(p: Prefs, body: JSONObject): JSONObject =
        post("${p.baseUrl}/api/sync-primary", body, ensureToken(p))

    suspend fun pending(p: Prefs): JSONObject =
        get("${p.baseUrl}/api/sync-primary?action=pending", ensureToken(p))
}
