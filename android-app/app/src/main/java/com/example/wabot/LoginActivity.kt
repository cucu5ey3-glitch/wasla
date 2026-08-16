package com.example.wabot

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.example.wabot.databinding.ActivityLoginBinding
import kotlinx.coroutines.launch

class LoginActivity : AppCompatActivity() {

    private lateinit var binding: ActivityLoginBinding
    private lateinit var prefs: AppPreferences

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityLoginBinding.inflate(layoutInflater)
        setContentView(binding.root)
        prefs = AppPreferences(this)

        // If already logged in, go straight to dashboard
        if (prefs.isLoggedIn) {
            startActivity(DashboardActivity.newIntent(this))
            finish()
            return
        }

        binding.tvRegister.setOnClickListener {
            startActivity(RegisterActivity.newIntent(this))
        }

        binding.btnLogin.setOnClickListener {
            val phone = binding.etPhone.text.toString().trim()
            val password = binding.etPassword.text.toString().trim()
            if (phone.isEmpty() || password.isEmpty()) {
                binding.tvError.text = getString(R.string.login_error)
                binding.tvError.visibility = View.VISIBLE
                return@setOnClickListener
            }
            binding.tvError.visibility = View.GONE
            setLoading(true)
            lifecycleScope.launch {
                val result = ApiService(this@LoginActivity).login(phone, password)
                setLoading(false)
                result.onSuccess { auth ->
                    prefs.token = auth.token
                    prefs.userId = auth.user.id
                    prefs.userName = auth.user.name
                    startActivity(DashboardActivity.newIntent(this@LoginActivity))
                    finish()
                }.onFailure {
                    binding.tvError.text = getString(R.string.err_network)
                    binding.tvError.visibility = View.VISIBLE
                }
            }
        }
    }

    private fun setLoading(on: Boolean) {
        binding.pbLogin.visibility = if (on) View.VISIBLE else View.GONE
        binding.btnLogin.isEnabled = !on
    }

    companion object {
        fun newIntent(ctx: Context) = Intent(ctx, LoginActivity::class.java)
    }
}