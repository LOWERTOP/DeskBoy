package com.dazhuang.pet

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView

/**
 * 独立设置页 Activity（安卓端长按桌宠或点托盘都跳到这里）：
 * - 全屏 WebView 加载 panel.html，所有配置读写与悬浮窗共用 SharedPreferences
 * - Activity 天然支持返回手势/物理返回键，不会像悬浮窗全屏那样锁死整个屏幕
 * - 打开期间悬浮桌宠保持可见可拖动，方便实时预览（stash32 删恒假的隐藏路径）
 */
class PanelActivity : Activity() {
    private lateinit var web: WebView
    private var bridgeRef: PetBridge? = null
    private var pendingZipCbId: String? = null
    private val fileChooser = PetFileChooser(this)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 防止 Activity 被系统回收重建后 WebView 自己处理 savedInstanceState 报错
        WebView.setWebContentsDebuggingEnabled(false)

        web = WebView(this).apply { configurePetWebView(Color.WHITE) }

        // PetBridge 里 closePanel() 调用这个 lambda 会 finish Activity
        val bridge = PetBridge(
            this,
            web,
            closeAction = { finish() },
            pickZipAction = { cbId ->
                runOnUiThread {
                    pendingZipCbId = cbId
                    try {
                        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                            putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("application/zip", "application/x-zip-compressed", "application/octet-stream"))
                        }
                        @Suppress("DEPRECATION")
                        startActivityForResult(intent, REQ_PICK_ZIP)
                    } catch (e: Exception) {
                        pendingZipCbId = null
                        PetBridge.resolveAsync(web, cbId, org.json.JSONObject().put("__error", e.message ?: "无法打开文件选择器").toString())
                    }
                }
            }
        )
        bridgeRef = bridge
        web.addJavascriptInterface(bridge, "PetBridge")

        web.webViewClient = petAssetWebViewClient(this)
        fileChooser.install(web)

        setContentView(web)
        // 设为可接收键盘焦点，否则输入框打不开软键盘
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)

        val page = intent.getStringExtra("page") ?: "look"
        web.loadUrl("https://appassets.androidplatform.net/assets/pet/panel.html?page=$page")
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (fileChooser.onActivityResult(requestCode, resultCode, data)) return
        if (requestCode == REQ_PICK_ZIP) {
            val cbId = pendingZipCbId ?: return
            pendingZipCbId = null
            val uri = if (resultCode == RESULT_OK) data?.data else null
            if (uri == null) {
                PetBridge.resolveAsync(web, cbId, "null")
                return
            }
            Thread {
                val res = CharacterStore.importCharacterZip(this, uri)
                PetBridge.resolveAsync(web, cbId, res)
            }.start()
        }
    }

    override fun onResume() {
        super.onResume()
        // 从角色助手 Activity 返回时通知面板重读角色清单（feed8）：
        // 保存广播只发悬浮窗，面板不重读则新增动作在动作页找不到。
        // 首次 onResume 页面未加载完监听不存在，初始加载本身读最新清单，无副作用。
        if (::web.isInitialized) PetBridge.emit(web, "characters-changed", "{}")
        // 如果 Service 还没启动且用户未主动关闭悬浮窗，尝试拉起；
        // 无悬浮窗权限时不启动（service 里 addView 会抛错），设置页本身可独立用
        val userClosed = getSharedPreferences("pet", Context.MODE_PRIVATE)
            .getBoolean("user_closed", false)
        if (!userClosed && !PetOverlayService.running && Settings.canDrawOverlays(this)) {
            try {
                startForegroundService(Intent(this, PetOverlayService::class.java))
            } catch (_: Exception) { /* Service 没声明 foregroundType 或已运行 */ }
        }
    }

    override fun onBackPressed() {
        // 如果 WebView 内部有历史，优先让它回退（例如子页导航）
        if (web.canGoBack()) {
            web.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        fileChooser.cancel()
        bridgeRef = null
        try {
            // WebView 仍挂在窗口上时直接 destroy 会残留/抛错，先摘下来再销毁
            (web.parent as? android.view.ViewGroup)?.removeView(web)
            web.stopLoading()
            web.destroy()
        } catch (_: Exception) {
            // WebView 未初始化或已销毁：忽略
        }
    }

    companion object {
        private const val REQ_PICK_ZIP = 4021

        fun launch(ctx: Context, page: String = "look") {
            val intent = Intent(ctx, PanelActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                putExtra("page", page)
            }
            ctx.startActivity(intent)
        }
    }
}

/**
 * 面板 WebView 文件选择（feed5）：<input type=file> 在安卓 WebView 里没有
 * WebChromeClient.onShowFileChooser 时点击无任何反应（零食选图/导入 zip 选不了）。
 * PanelActivity 与 MainActivity 内嵌设置页共用本实现，走既有 startActivityForResult 风格：
 * 按 accept 类型过滤、单选（params 多选时才允许多选），取消回 null，选后回 Uri 数组。
 */
internal class PetFileChooser(private val activity: Activity) {
    private var callback: ValueCallback<Array<Uri>>? = null
    private var pendingMultiple = false

    fun install(web: WebView) {
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                if (filePathCallback == null) return false
                return show(filePathCallback, fileChooserParams)
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun show(
        cb: ValueCallback<Array<Uri>>,
        params: WebChromeClient.FileChooserParams?
    ): Boolean {
        // 上一次还没回结果就又点选：先给旧回调 null，否则 WebView 的文件框状态卡死
        callback?.onReceiveValue(null)
        callback = cb
        pendingMultiple =
            params?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
        val mimes = acceptMimes(params?.acceptTypes)
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            if (mimes.size == 1) {
                type = mimes[0]
            } else {
                type = "*/*"
                if (mimes.isNotEmpty()) {
                    putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
                }
            }
            if (pendingMultiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        return try {
            activity.startActivityForResult(intent, REQ_FILE_CHOOSER)
            true
        } catch (_: Exception) {
            // 无可用文件管理器等：回 null 让页面恢复可点，不假装已打开
            callback = null
            cb.onReceiveValue(null)
            true
        }
    }

    /** 处理本选择器的结果；不是本请求返回 false，交给宿主原有 onActivityResult */
    fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        if (requestCode != REQ_FILE_CHOOSER) return false
        val cb = callback
        callback = null
        if (cb == null) return true
        val uris = if (resultCode == Activity.RESULT_OK && data != null) {
            collectUris(data)
        } else {
            emptyList()
        }
        cb.onReceiveValue(
            when {
                uris.isEmpty() -> null // 取消/没选：回 null，页面可再次点击
                pendingMultiple -> uris.toTypedArray()
                else -> arrayOf(uris[0])
            }
        )
        return true
    }

    /** 宿主销毁时给未决回调 null，不泄漏也不让 WebView 卡在选择中状态 */
    fun cancel() {
        callback?.onReceiveValue(null)
        callback = null
    }

    private fun collectUris(data: Intent): List<Uri> {
        val out = LinkedHashSet<Uri>()
        data.clipData?.let { clip ->
            for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { out.add(it) }
        }
        data.data?.let { out.add(it) }
        return out.toList()
    }

    /** accept 列表 → MIME 列表：image/png 等直通，.zip/.png 等扩展名映射；
     *  zip 额外放行 x-zip-compressed/octet-stream（与角色包 pickZip 同口径，
     *  部分文件管理器把 zip 报成 octet-stream，只认 application/zip 会灰掉选不了，
     *  内容合法性前端 parseZip 再校验） */
    private fun acceptMimes(acceptTypes: Array<String>?): List<String> {
        val out = LinkedHashSet<String>()
        for (raw in acceptTypes.orEmpty()) {
            for (token in raw.split(',')) {
                val t = token.trim().lowercase()
                if (t.isEmpty()) continue
                if (t.contains('/')) {
                    out.add(t)
                } else {
                    val ext = t.removePrefix(".")
                    val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
                    if (mime != null) out.add(mime)
                    if (ext == "zip") {
                        out.add("application/x-zip-compressed")
                        out.add("application/octet-stream")
                    } else if (mime == null) {
                        out.add("application/octet-stream")
                    }
                }
            }
        }
        if ("*/*" in out) return listOf("*/*")
        return out.toList()
    }

    companion object {
        private const val REQ_FILE_CHOOSER = 4022
    }
}
