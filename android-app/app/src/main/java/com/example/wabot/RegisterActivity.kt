package com.example.wabot

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.View
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.example.wabot.databinding.ActivityRegisterBinding
import kotlinx.coroutines.launch

class RegisterActivity : AppCompatActivity() {

    private lateinit var binding: ActivityRegisterBinding
    private lateinit var prefs: AppPreferences

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityRegisterBinding.inflate(layoutInflater)
        setContentView(binding.root)
        prefs = AppPreferences(this)

        binding.tvLogin.setOnClickListener { finish() }

        binding.btnRegister.setOnClickListener {
            val name = binding.etName.text.toString().trim()
            val phone = binding.etPhone.text.toString().trim()
            val password = binding.etPassword.text.toString().trim()

            if (name.isEmpty() || phone.isEmpty() || password.isEmpty()) {
                binding.tvError.text = getString(R.string.register_error_all_fields)
                binding.tvError.visibility = View.VISIBLE
                binding.tvSuccess.visibility = View.GONE
                return@setOnClickListener
            }

            binding.tvError.visibility = View.GONE
            binding.tvSuccess.visibility = View.GONE
            setLoading(true)

            lifecycleScope.launch {
                val result = ApiService(this@RegisterActivity).register(name, phone, password)
                setLoading(false)
                result.onSuccess { auth ->
                    prefs.token = auth.token
                    prefs.userId = auth.user.id
                    prefs.userName = auth.user.name
                    binding.tvSuccess.text = getString(R.string.register_success)
                    binding.tvSuccess.visibility = View.VISIBLE
                    setTimeoutFinish(1500)
                }.onFailure {
                    binding.tvError.text = getString(R.string.err_network)
                    binding.tvError.visibility = View.VISIBLE
                }
            }
        }
    }

    private fun setLoading(on: Boolean) {
        binding.pbRegister.visibility = if (on) View.VISIBLE else View.GONE
        binding.btnRegister.isEnabled = !on
    }

    private fun setTimeoutFinish(ms: Long) {
        binding.tvLogin.isEnabled = false
        binding.btnRegister.isEnabled = false
        lifecycleScope.launch {
            kotlinx.coroutines.delay(ms)
            startActivity(DashboardActivity.newIntent(this@RegisterActivity))
            finish()
        }
    }

    companion object {
        fun newIntent(ctx: Context) = Intent(ctx, RegisterActivity::class.java)
    }
}