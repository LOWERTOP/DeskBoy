package com.dazhuang.pet

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(48, 48, 48, 48)
            setBackgroundColor(Color.rgb(248, 250, 255))
        }
        val title = TextView(this).apply {
            text = "大壮桌宠 · 安卓版"
            textSize = 22f
            setTextColor(Color.rgb(30, 41, 59))
        }
        val tip = TextView(this).apply {
            text = "需要「显示在其他应用上层」权限，桌宠会以悬浮窗形式常驻桌面。"
            textSize = 14f
            setTextColor(Color.rgb(100, 116, 139))
            setPadding(0, 24, 0, 32)
        }
        val start = Button(this).apply {
            text = "启动悬浮桌宠"
            setOnClickListener {
                if (!Settings.canDrawOverlays(this@MainActivity)) {
                    startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:$packageName")))
                } else {
                    ContextCompat.startForegroundService(this@MainActivity,
                        Intent(this@MainActivity, PetOverlayService::class.java))
                    finish()
                }
            }
        }
        val stop = Button(this).apply {
            text = "关闭悬浮桌宠"
            setOnClickListener {
                stopService(Intent(this@MainActivity, PetOverlayService::class.java))
            }
        }
        root.addView(title)
        root.addView(tip)
        root.addView(start)
        root.addView(stop)
        setContentView(root)

        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this,
                arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        if (Settings.canDrawOverlays(this)) {
            ContextCompat.startForegroundService(this,
                Intent(this, PetOverlayService::class.java))
        }
    }
}
