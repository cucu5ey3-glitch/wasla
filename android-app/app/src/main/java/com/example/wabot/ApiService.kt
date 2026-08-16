package com.example.wabot

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

data class ApiResponse(
    val success: Boolean,
    val message: String? = null,
    val code: String? = null
)

data class AuthUser(
    val id: Int,
    val name: String,
    val phone: String,
    val isAdmin: Boolean
)

data class SessionInfo(
    val userId: Int,
    val exists: Boolean,
    val status: String,
    val connected: Boolean,
    val isLoggedOut: Boolean,
    val reconnectAttempts: Int
)

class ApiService(private val context: Context) {
    companion object {
        const val BASE_URL = BuildConfig.API_URL
    }
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS).build()
    private val mediaType = "application/json".toMediaType()
    private val emptyBody = "".toRequestBody("text/plain".toMediaType())
    suspend fun login(phone: String, password: String): Result<AuthResponse> = withContext(Dispatchers.IO) {
        try {
            val body = JSONObject().apply { put("phone", phone); put("password", password) }.toString().toRequestBody(mediaType)
            val req = Request.Builder().url(BASE_URL + "/api/auth/login").post(body).header("Content-Type", "application/json").build()
            client.newCall(req).execute().use { resp ->
                val str = resp.body?.string() ?: ""
                if (!resp.isSuccessful) return@withContext Result.failure(IOException(str))
                val j = JSONObject(str); val u = j.getJSONObject("user")
                Result.success(AuthResponse(j.getString("token"), AuthUser(u.getInt("id"), u.getString("name"), u.getString("phone"), u.optBoolean("isAdmin"))))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun register(name: String, phone: String, password: String): Result<AuthResponse> = withContext(Dispatchers.IO) {
        try {
            val body = JSONObject().apply { put("name", name); put("phone", phone); put("password", password) }.toString().toRequestBody(mediaType)
            val req = Request.Builder().url(BASE_URL + "/api/auth/register").post(body).header("Content-Type", "application/json").build()
            client.newCall(req).execute().use { resp ->
                var str = resp.body?.string() ?: ""
                if (!resp.isSuccessful) return@withContext Result.failure(IOException(str))
                val j = JSONObject(str); val u = j.getJSONObject("user")
                Result.success(AuthResponse(j.getString("token"), AuthUser(u.getInt("id"), u.getString("name"), u.getString("phone"), u.optBoolean("isAdmin"))))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun getMe(token: String): Result<AuthUser> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/auth/me").get().addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                var str = resp.body?.string() ?: ""
                if (!resp.isSuccessful) return@withContext Result.failure(IOException("Unauthorized"))
                val j = JSONObject(str).getJSONObject("user")
                Result.success(AuthUser(j.getInt("id"), j.getString("name"), j.getString("phone"), j.optBoolean("isAdmin")))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun logout(token: String): Result<ApiResponse> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/auth/logout").post(emptyBody).addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                val j = JSONObject(resp.body?.string() ?: "{}")
                Result.success(ApiResponse(j.optBoolean("success"), j.optString("message")))
            }
        } catch (e: Exception) { Result.failure(e) }
    }
    suspend fun getSessionStatus(token: String): Result<SessionInfo> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/sessions/status").get().addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                var str = resp.body?.string() ?: ""
                if (!resp.isSuccessful) return@withContext Result.failure(IOException("Unauthorized"))
                val j = JSONObject(str).getJSONObject("session")
                Result.success(SessionInfo(j.getInt("userId"), j.optBoolean("exists"), j.optString("status","idle"), j.optBoolean("connected"), j.optBoolean("isLoggedOut"), j.optInt("reconnectAttempts",0)))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun getQR(token: String): Result<QRResponse> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/sessions/qr").get().addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                var str = resp.body?.string() ?: ""
                if (!resp.isSuccessful) return@withContext Result.failure(IOException("Unauthorized"))
                val j = JSONObject(str); val s = j.getJSONObject("session")
                Result.success(QRResponse(j.optString("qrDataUrl"), j.optString("pairingCode"), SessionInfo(s.getInt("userId"), s.optBoolean("exists"), s.optString("status","idle"), s.optBoolean("connected"), s.optBoolean("isLoggedOut"), s.optInt("reconnectAttempts",0))))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun startSession(token: String): Result<ApiResponse> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/sessions/start").post(emptyBody).addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                val j = JSONObject(resp.body?.string() ?: "{}")
                Result.success(ApiResponse(j.optBoolean("success"), j.optString("message")))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun stopSession(token: String): Result<ApiResponse> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/sessions/stop").post(emptyBody).addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                val j = JSONObject(resp.body?.string() ?: "{}")
                Result.success(ApiResponse(j.optBoolean("success"), j.optString("message")))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun restartSession(token: String): Result<ApiResponse> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/sessions/restart").post(emptyBody).addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                val j = JSONObject(resp.body?.string() ?: "{}")
                Result.success(ApiResponse(j.optBoolean("success"), j.optString("message")))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun logoutSession(token: String): Result<ApiResponse> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/sessions/logout").post(emptyBody).addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                val j = JSONObject(resp.body?.string() ?: "{}")
                Result.success(ApiResponse(j.optBoolean("success"), j.optString("message")))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun requestPairingCode(token: String, phone: String): Result<PairingResponse> = withContext(Dispatchers.IO) {
        try {
            val body = JSONObject().put("phone", phone).toString().toRequestBody(mediaType)
            val req = Request.Builder().url(BASE_URL + "/api/sessions/pairing-code").post(body).addHeader("Authorization", "Bearer $token").header("Content-Type", "application/json").build()
            client.newCall(req).execute().use { resp ->
                var str = resp.body?.string() ?: ""
                if (!resp.isSuccessful) return@withContext Result.failure(IOException(str))
                val j = JSONObject(str)
                Result.success(PairingResponse(j.optString("pairingCode"), j.optString("message")))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun botOn(token: String): Result<BotSettingsResponse> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/bot/on").post(emptyBody).addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                val j = JSONObject(resp.body?.string() ?: "{}")
                Result.success(BotSettingsResponse(j.optBoolean("enabled")))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun botOff(token: String): Result<BotSettingsResponse> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/bot/off").post(emptyBody).addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                val j = JSONObject(resp.body?.string() ?: "{}")
                Result.success(BotSettingsResponse(j.optBoolean("enabled")))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun getBotStats(token: String): Result<BotStatsResponse> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/bot/stats").get().addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                var str = resp.body?.string() ?: ""
                if (!resp.isSuccessful) return@withContext Result.failure(IOException("Unauthorized"))
                val j = JSONObject(str).getJSONObject("stats")
                Result.success(BotStatsResponse(j.optInt("messages_received",0), j.optInt("messages_replied",0), j.optInt("ignored_messages",0), j.optString("last_activity", null)))
            }
        } catch (e: Exception) { Result.failure(e) }
    }

    suspend fun getActivities(token: String, limit: Int = 50): Result<List<ActivityItem>> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(BASE_URL + "/api/activities?limit=$limit").get().addHeader("Authorization", "Bearer $token").build()
            client.newCall(req).execute().use { resp ->
                var str = resp.body?.string() ?: ""
                if (!resp.isSuccessful) return@withContext Result.failure(IOException("Unauthorized"))
                val j = JSONObject(str).getJSONArray("activities")
                val list = mutableListOf<ActivityItem>()
                for (i in 0 until j.length()) {
                    val a = j.getJSONObject(i)
                    list.add(ActivityItem(a.optString("title"), a.optString("description",""), a.optString("created_at","")))
                }
                Result.success(list)
            }
        } catch (e: Exception) { Result.failure(e) }
    }
}

data class AuthResponse(val token: String, val user: AuthUser)
data class QRResponse(val qrDataUrl: String?, val pairingCode: String?, val session: SessionInfo)
data class PairingResponse(val pairingCode: String?, val message: String?)
data class BotSettingsResponse(val enabled: Boolean)
data class BotStatsResponse(val messagesReceived: Int, val messagesReplied: Int, val ignoredMessages: Int, val lastActivity: String?)
data class ActivityItem(val title: String, val description: String, val createdAt: String)