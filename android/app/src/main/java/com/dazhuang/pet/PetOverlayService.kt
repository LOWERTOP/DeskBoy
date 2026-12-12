package com.dazhuang.pet

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader

class PetOverlayService : Service() {
    private lateinit var wm: WindowManager
    private lateinit var web: WebView
    private lateinit var params: WindowManager.LayoutParams
    private var fullscreenPanel = false
    private val main = Handler(Looper.getMainLooper())

    private fun ui(block: () -> Unit) {
        main.post(block)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        startForegroundNotification()
        wm = getSystemService(WINDOW_SERVICE) as WindowManager
        web = WebView(this)
        web.setBackgroundColor(Color.TRANSPARENT)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            mediaPlaybackRequiresUserGesture = false
        }
        val density = resources.displayMetrics.density
        val width = (220 * density).toInt()
        val height = (520 * density).toInt()
        params = WindowManager.LayoutParams(
            width, height,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
                or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = (40 * density).toInt()
            y = (160 * density).toInt()
        }
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: android.webkit.WebResourceRequest
            ): android.webkit.WebResourceResponse? {
                return loader.shouldInterceptRequest(request.url)
            }
        }
        web.addJavascriptInterface(PetBridge(this, web), "PetBridge")
        web.loadUrl("https://appassets.androidplatform.net/assets/pet/pet.html")
        wm.addView(web, params)
    }

    private fun startForegroundNotification() {
        val channelId = "dazhuang_pet"
        if (Build.VERSION.SDK_INT >= 26) {
            val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(channelId) == null) {
                nm.createNotificationChannel(NotificationChannel(
                    channelId, "桌宠悬浮窗", NotificationManager.IMPORTANCE_LOW))
            }
        }
        val builder = if (Build.VERSION.SDK_INT >= 26) {
            Notification.Builder(this, channelId)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        val notification = builder
            .setContentTitle("大壮桌宠")
            .setContentText("悬浮桌宠正在运行")
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .build()
        startForeground(1001, notification)
    }

    override fun onDestroy() {
        super.onDestroy()
        try {
            wm.removeView(web)
        } catch (e: Exception) {
            // 忽略
        }
        web.destroy()
    }

    fun setWindowRect(x: Int, y: Int, w: Int, h: Int) {
        val d = resources.displayMetrics.density
        params.x = (x * d).toInt()
        params.y = (y * d).toInt()
        if (!fullscreenPanel) {
            params.width = (w * d).toInt()
            params.height = (h * d).toInt()
        }
        ui {
            try {
                wm.updateViewLayout(web, params)
            } catch (e: Exception) {
                // 忽略
            }
        }
    }

    fun showPet(show: Boolean) {
        ui { web.visibility = if (show) View.VISIBLE else View.GONE }
    }

    fun setPanel(open: Boolean, page: String) {
        fullscreenPanel = open
        if (open) {
            params.width = WindowManager.LayoutParams.MATCH_PARENT
            params.height = WindowManager.LayoutParams.MATCH_PARENT
            params.x = 0
            params.y = 0
            params.flags = WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
        } else {
            params.flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
        }
        ui {
            try {
                wm.updateViewLayout(web, params)
            } catch (e: Exception) {
                // 忽略
            }
        }
        val event = if (open) "panel-open" else "panel-close"
        val payload = if (open) "{\"page\":\"$page\"}" else "{}"
        PetBridge.emit(web, event, payload)
    }

    fun installApk(path: String) {
        val file = java.io.File(path)
        if (!file.exists()) return
        val uri = androidx.core.content.FileProvider.getUriForFile(
            this, "$packageName.fileprovider", file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(intent)
    }

    fun quit() {
        stopSelf()
    }
}
