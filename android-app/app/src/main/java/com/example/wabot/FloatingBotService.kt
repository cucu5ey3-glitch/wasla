package com.example.wabot

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.util.Log
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.ImageButton
import android.widget.TextView
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

const val CHANNEL_ID = "wabot_floating_channel"
const val NOTIF_ID = 1001

class FloatingBotService : Service() {

    private var windowManager: WindowManager? = null
    private var floatingView: View? = null
    private var controlVisible = false
    private val scope = CoroutineScope(Dispatchers.Main + Job())

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        startForeground(NOTIF_ID, buildNotification())
        Log.d(TAG, "FloatingBotService created")
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        when (intent?.getStringExtra(EXTRA_ACTION)) {
            ACTION_SHOW -> showFloating()
            ACTION_HIDE -> hideFloating()
            ACTION_START -> executeBotAction("start")
            ACTION_STOP -> executeBotAction("stop")
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        super.onDestroy()
        hideFloating()
    }

    private fun showFloating() {
        if (floatingView != null) return
        val prefs = AppPreferences(this)
        if (!prefs.floatingVisible) return
        try {
            windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                else WindowManager.LayoutParams.TYPE_PHONE,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                android.graphics.PixelFormat.TRANSLUCENT
            ).apply { x = 0; y = 200 }
            floatingView = LayoutInflater.from(this).inflate(R.layout.floating_bot_view, null).also { view ->
                view.findViewById<TextView>(R.id.floatingBtn).setOnClickListener {
                    if (!controlVisible) showControlPanel() else hideControlPanel()
                }
            }
            windowManager!!.addView(floatingView, params)
            Log.d(TAG, "Floating view added")
        } catch (e: Exception) { Log.e(TAG, "showFloating error: ${e.message}") }
    }

    private fun hideFloating() {
        try { windowManager?.removeViewImmediate(floatingView) } catch (_: Exception) {}
        floatingView = null; windowManager = null; hideControlPanel()
    }

    private fun showControlPanel() {
        if (floatingView == null) return
        controlVisible = true
        val panel = LayoutInflater.from(this).inflate(R.layout.dialog_bot_control, null)
        panel.findViewById<ImageButton>(R.id.btnFloatStart).setOnClickListener { executeBotAction("start"); hideControlPanel() }
        panel.findViewById<ImageButton>(R.id.btnFloatStop).setOnClickListener { executeBotAction("stop"); hideControlPanel() }
        panel.findViewById<TextView>(R.id.btnFloatHide).setOnClickListener {
            AppPreferences(this).floatingVisible = false
            hideFloating()
        }
        (floatingView!!.parent as? ViewGroup)?.addView(panel) ?: windowManager?.addView(panel, WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            android.graphics.PixelFormat.TRANSLUCENT
        ))
    }

    private fun hideControlPanel() { controlVisible = false }

    private fun executeBotAction(action: String) {
        val token = AppPreferences(this).token ?: return
        scope.launch {
            when (action) {
                "start" -> ApiService(this@FloatingBotService).startSession(token)
                "stop" -> ApiService(this@FloatingBotService).stopSession(token)
            }
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(CHANNEL_ID, getString(R.string.notif_channel_name), NotificationManager.IMPORTANCE_LOW).apply {
                description = getString(R.string.notif_channel_desc)
            }
            getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
        }
    }

    private fun buildNotification(): Notification {
        val intent = Intent(this, MainActivity::class.java).apply { flags = Intent.FLAG_ACTIVITY_SINGLE_TOP }
        val pi = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(getString(R.string.notif_title))
            .setContentText(getString(R.string.notif_content))
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .setContentIntent(pi).setOngoing(true).build()
    }

    companion object {
        private const val TAG = "FloatingBotService"
        const val EXTRA_ACTION = "extra_action"
        const val ACTION_SHOW = "show"; const val ACTION_HIDE = "hide"
        const val ACTION_START = "start"; const val ACTION_STOP = "stop"

        fun start(ctx: Context, action: String? = null) {
            val intent = Intent(ctx, FloatingBotService::class.java)
            action?.let { intent.putExtra(EXTRA_ACTION, it) }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(intent)
            else ctx.startService(intent)
        }
        fun stop(ctx: Context) = ctx.stopService(Intent(ctx, FloatingBotService::class.java))
        fun showControl(ctx: Context) = start(ctx, ACTION_SHOW)
    }
}