package com.example.wabot

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == "android.intent.action.QUICKBOOT_POWERON") {
            val prefs = AppPreferences(ctx)
            if (prefs.isLoggedIn && prefs.floatingVisible) {
                FloatingBotService.start(ctx, FloatingBotService.ACTION_SHOW)
            }
        }
    }
}