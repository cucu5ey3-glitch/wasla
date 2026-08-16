package com.example.wabot

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.example.wabot.databinding.ActivityMainBinding
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private lateinit var prefs: AppPreferences

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        prefs = AppPreferences(this)
        lifecycleScope.launch {
            kotlinx.coroutines.delay(1500)
            if (prefs.isLoggedIn) {
                startActivity(DashboardActivity.newIntent(this@MainActivity))
            } else {
                startActivity(LoginActivity.newIntent(this@MainActivity))
            }
            finish()
        }
    }
}