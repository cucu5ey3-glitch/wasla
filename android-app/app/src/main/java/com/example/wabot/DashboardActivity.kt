package com.example.wabot

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.example.wabot.databinding.ActivityDashboardBinding
import kotlinx.coroutines.launch

class DashboardActivity : AppCompatActivity() {

    private lateinit var binding: ActivityDashboardBinding
    private lateinit var prefs: AppPreferences
    private lateinit var api: ApiService
    private var currentToken: String? = null
    private val pollJob = mutableListOf<kotlinx.coroutines.Job>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityDashboardBinding.inflate(layoutInflater)
        setContentView(binding.root)
        prefs = AppPreferences(this)
        api = ApiService(this)
        supportActionBar?.setDisplayHomeAsUpEnabled(true)
        setupUI(); verifySession()
    }

    override fun onResume() { super.onResume(); startPolling() }
    override fun onPause() { super.onPause(); stopPolling() }

    private fun setupUI() {
        binding.tvUser.text = prefs.userName ?: ""
        binding.cardBot.root.findViewById<View>(R.id.btnStart)?.setOnClickListener { doStart() }
        binding.cardBot.root.findViewById<View>(R.id.btnStop)?.setOnClickListener { doStop() }
        binding.cardBot.root.findViewById<View>(R.id.btnRestart)?.setOnClickListener { doRestart() }
        binding.cardBot.root.findViewById<View>(R.id.btnLogoutSession)?.setOnClickListener { doLogoutSession() }
        binding.cardBot.root.findViewById<View>(R.id.btnRequestCode)?.setOnClickListener { requestPairingCode() }
        binding.cardControls.root.findViewById<View>(R.id.btnToggleFloating)?.setOnClickListener { toggleFloating() }
        binding.cardControls.root.findViewById<View>(R.id.btnLogout)?.setOnClickListener { doLogout() }
    }

    private fun verifySession() {
        val token = prefs.token
        if (token.isNullOrEmpty()) { startActivity(LoginActivity.newIntent(this)); finish(); return }
        currentToken = token
        binding.tvUser.text = "${prefs.userName ?: ""}"
        loadSessionStatus(); loadBotStats(); loadActivities()
    }

    private fun loadSessionStatus() {
        val token = currentToken ?: return
        binding.cardSession.root.findViewById<View>(R.id.pbSession)?.visibility = View.VISIBLE
        lifecycleScope.launch {
            val r = api.getSessionStatus(token)
            r.onSuccess { updateSessionUI(it) }
            r.onFailure { showError(it.message) }
            binding.cardSession.root.findViewById<View>(R.id.pbSession)?.visibility = View.GONE
        }
    }

    private fun updateSessionUI(info: SessionInfo) {
        val s = when (info.status) {
            "connected" -> getString(R.string.status_connected)
            "qr" -> getString(R.string.status_qr)
            "pairing" -> getString(R.string.status_pairing)
            "starting" -> getString(R.string.status_starting)
            "disconnected" -> getString(R.string.status_disconnected)
            "logged_out" -> getString(R.string.status_logged_out)
            else -> info.status
        }
        binding.cardSession.root.findViewById<TextView>(R.id.tvSessionStatus)?.text = "$s ${if (info.connected) "\u2713" else ""}"
        binding.cardSession.root.findViewById<TextView>(R.id.tvSessionDetail)?.text = "Connected: ${info.connected}, Exists: ${info.exists}"
        binding.cardSession.root.findViewById<View>(R.id.layoutQr)?.visibility = if (info.status == "qr") View.VISIBLE else View.GONE
        binding.cardSession.root.findViewById<View>(R.id.layoutPairing)?.visibility = if (info.status == "pairing") View.VISIBLE else View.GONE
        binding.cardSession.root.findViewById<TextView>(R.id.tvSessionStatus)?.setTextColor(if (info.connected) getColor(R.color.success) else getColor(R.color.text_primary))
        if (info.status == "qr") showQR()
    }

    private fun showQR() {
        val token = currentToken ?: return
        lifecycleScope.launch {
            val r = api.getQR(token)
            r.onSuccess { if (!it.qrDataUrl.isNullOrEmpty()) binding.cardSession.root.findViewById<ImageView>(R.id.ivQr)?.setImageURI(android.net.Uri.parse(it.qrDataUrl)) }
        }
    }

    private fun requestPairingCode() {
        val phone = binding.cardSession.root.findViewById<EditText>(R.id.etPairingPhone)?.text.toString().trim()
        if (phone.isEmpty()) { Toast.makeText(this, R.string.dashboard_enter_phone, Toast.LENGTH_SHORT).show(); return }
        val token = currentToken ?: return
        lifecycleScope.launch {
            val r = api.requestPairingCode(token, phone)
            r.onSuccess {
                if (!it.pairingCode.isNullOrEmpty()) {
                    binding.cardSession.root.findViewById<TextView>(R.id.tvPairingCode)?.text = it.pairingCode
                    binding.cardSession.root.findViewById<TextView>(R.id.tvPairingCode)?.visibility = View.VISIBLE
                    Toast.makeText(this@DashboardActivity, "Code: ${it.pairingCode}", Toast.LENGTH_LONG).show()
                }
            }
            r.onFailure { Toast.makeText(this@DashboardActivity, R.string.err_network, Toast.LENGTH_SHORT).show() }
        }
    }

    private fun doStart() = doAction { api.startSession(currentToken ?: "") }
    private fun doStop() = doAction { api.stopSession(currentToken ?: "") }
    private fun doRestart() = doAction { api.restartSession(currentToken ?: "") }
    private fun doLogoutSession() = doAction { api.logoutSession(currentToken ?: "") }

    private fun doAction(action: suspend () -> Result<ApiResponse>) {
        val token = currentToken ?: return
        lifecycleScope.launch {
            val r = action()
            r.onSuccess { runOnUiThread { loadSessionStatus() } }
            r.onFailure { showError(it.message) }
        }
    }

    private fun loadBotStats() {
        val token = currentToken ?: return
        lifecycleScope.launch {
            val r = api.getBotStats(token)
            r.onSuccess {
                binding.cardStats.root.findViewById<TextView>(R.id.tvMsgCount)?.text = it.messagesReceived.toString()
                binding.cardStats.root.findViewById<TextView>(R.id.tvReplyCount)?.text = it.messagesReplied.toString()
            }
        }
    }

    private fun loadActivities() {
        val token = currentToken ?: return
        lifecycleScope.launch {
            val r = api.getActivities(token)
            r.onSuccess { list ->
                binding.cardActivities.root.findViewById<RecyclerView>(R.id.rvActivities)?.layoutManager = LinearLayoutManager(this@DashboardActivity)
                binding.cardActivities.root.findViewById<RecyclerView>(R.id.rvActivities)?.adapter = ActivityAdapter(list)
                binding.cardActivities.root.findViewById<View>(R.id.tvNoActivities)?.visibility = if (list.isEmpty()) View.VISIBLE else View.GONE
            }
        }
    }

    private fun toggleFloating() {
        val v = prefs.floatingVisible; prefs.floatingVisible = !v
        binding.cardControls.root.findViewById<Button>(R.id.btnToggleFloating)?.text = if (prefs.floatingVisible) getString(R.string.dashboard_hide_floating) else getString(R.string.dashboard_show_floating)
        Toast.makeText(this, if (!v) "Floating shown" else "Floating hidden", Toast.LENGTH_SHORT).show()
    }

    private fun doLogout() {
        val token = currentToken ?: return
        lifecycleScope.launch { api.logout(token); prefs.clearAll(); startActivity(LoginActivity.newIntent(this@DashboardActivity)); finish() }
    }

    private fun startPolling() {
        stopPolling()
        pollJob.add(lifecycleScope.launch { while (true) { kotlinx.coroutines.delay(10000); if (currentToken != null) loadSessionStatus() } })
    }

    private fun stopPolling() { pollJob.forEach { it.cancel() }; pollJob.clear() }

    private fun showError(msg: String?) {
        if (msg == "Unauthorized" || msg?.contains("401") == true) {
            Toast.makeText(this, R.string.err_unauthorized, Toast.LENGTH_SHORT).show()
            prefs.clearAll(); startActivity(LoginActivity.newIntent(this)); finish()
        }
    }

    companion object { fun newIntent(ctx: Context) = Intent(ctx, DashboardActivity::class.java) }
}