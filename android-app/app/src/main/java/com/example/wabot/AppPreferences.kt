package com.example.wabot

import android.content.Context
import android.content.SharedPreferences

class AppPreferences(context: Context) {
    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    var token: String?
        get() = prefs.getString(KEY_TOKEN, null)
        set(value) = prefs.edit().putString(KEY_TOKEN, value).apply()

    var userId: Int?
        get() = prefs.getInt(KEY_USER_ID, -1).takeIf { it != -1 }
        set(value) = prefs.edit().putInt(KEY_USER_ID, value ?: -1).apply()

    var userName: String?
        get() = prefs.getString(KEY_USER_NAME, null)
        set(value) = prefs.edit().putString(KEY_USER_NAME, value).apply()

    var isLoggedIn: Boolean
        get() = !token.isNullOrEmpty()
        set(value) {
            if (!value) clearAll()
        }

    var floatingVisible: Boolean
        get() = prefs.getBoolean(KEY_FLOAT_VISIBLE, true)
        set(value) = prefs.edit().putBoolean(KEY_FLOAT_VISIBLE, value).apply()

    fun clearAll() {
        prefs.edit().clear().apply()
    }

    companion object {
        private const val PREFS_NAME = "wabot_prefs"
        private const val KEY_TOKEN = "auth_token"
        private const val KEY_USER_ID = "user_id"
        private const val KEY_USER_NAME = "user_name"
        private const val KEY_FLOAT_VISIBLE = "float_visible"
    }
}
