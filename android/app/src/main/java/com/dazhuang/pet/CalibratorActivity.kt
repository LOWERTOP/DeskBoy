package com.dazhuang.pet

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import android.webkit.WebView

/**
 * 角色助手全屏 Activity（feed7 安卓补齐）：
 * - 全屏 WebView 加载 calibrator.html?char=<id>，与桌面角色助手同一份页面
 * - 保存走 PetBridge.saveCharacterManifest/Asset 落盘，CharacterStore 广播
 *   characters-changed，悬浮窗桌宠收到后重载锚点/眼框/特效热生效
 * - 返回键/页内「← 返回」先自动保存再 finish 回设置面板
 * - 文件选择与面板共用 PetFileChooser（选图/导入 zip/JSON）
 */
class CalibratorActivity : Activity() {
    private lateinit var web: WebView
    private var bridgeRef: PetBridge? = null
    private var closing = false
    private val fileChooser = PetFileChooser(this)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(false)

        web = WebView(this).apply { configurePetWebView(Color.WHITE) }
        val bridge = PetBridge(this, web, closeAction = { finish() })
        bridgeRef = bridge
        web.addJavascriptInterface(bridge, "PetBridge")
        web.webViewClient = petAssetWebViewClient(this)
        fileChooser.install(web)

        setContentView(web)
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)

        val charId = intent.getStringExtra("char")?.takeIf { it.isNotBlank() } ?: "dazhuang"
        web.loadUrl(
            "https://appassets.androidplatform.net/assets/pet/calibrator.html?char=" +
                Uri.encode(charId)
        )
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        fileChooser.onActivityResult(requestCode, resultCode, data)
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (web.canGoBack()) {
            web.goBack()
            return
        }
        if (closing) {
            super.onBackPressed()
            return
        }
        closing = true
        // 先让页面自动保存（calibrator-close-req 处理器保存后调 destroyCalibrator
        // -> closePanel -> finish）；页面无响应时 3 秒后兜底关闭，不锁死
        val msg = org.json.JSONObject()
            .put("event", "calibrator-close-req")
            .put("payload", org.json.JSONObject())
            .toString()
        try {
            web.evaluateJavascript(
                "window.__petEmit && window.__petEmit(" + org.json.JSONObject.quote(msg) + ")",
                null
            )
        } catch (_: Exception) {
            finish()
            return
        }
        Handler(Looper.getMainLooper()).postDelayed({
            if (!isFinishing && !isDestroyed) finish()
        }, 3000L)
    }

    override fun onDestroy() {
        super.onDestroy()
        fileChooser.cancel()
        bridgeRef = null
        try {
            (web.parent as? android.view.ViewGroup)?.removeView(web)
            web.stopLoading()
            web.destroy()
        } catch (_: Exception) {
            // WebView 未初始化或已销毁：忽略
        }
    }

    companion object {
        fun launch(ctx: Context, charId: String) {
            val intent = Intent(ctx, CalibratorActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                putExtra("char", charId)
            }
            ctx.startActivity(intent)
        }
    }
}
