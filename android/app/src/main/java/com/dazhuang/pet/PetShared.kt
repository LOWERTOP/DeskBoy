package com.dazhuang.pet

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader

// stash32：三处 WebView（悬浮桌宠/设置页 Activity/首页内嵌设置）与 INI 解析的共享实现，
// 此前各写一份。行为与原各处一致：设置项相同（builtInZoomControls 默认即 false，
// 悬浮窗原未显式设置，现统一显式关），资源只走本地 assets + /petchar/。

/** 统一 WebView 设置 + 背景色（桌宠透明、设置页白/主题底） */
fun WebView.configurePetWebView(background: Int) {
    setBackgroundColor(background)
    settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        allowFileAccess = true
        mediaPlaybackRequiresUserGesture = false
        // 让 WebView 里的点击不会触发 Activity 的返回栈错误
        builtInZoomControls = false
    }
}

/** 本地资源 WebViewClient：/assets/ 打包前端 + /petchar/ 角色素材；
 *  带 PetBridge 的 WebView 只允许停留在本地 assets 页，外部链接不得在桥内导航到远程页 */
fun petAssetWebViewClient(ctx: Context): WebViewClient {
    val loader = WebViewAssetLoader.Builder()
        .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(ctx))
        .addPathHandler("/petchar/", WebViewAssetLoader.InternalStoragePathHandler(ctx, CharacterStore.charactersDir(ctx)))
        .build()
    return object : WebViewClient() {
        override fun shouldOverrideUrlLoading(
            view: WebView,
            request: WebResourceRequest
        ): Boolean = request.url.host != "appassets.androidplatform.net"

        override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest
        ): WebResourceResponse? = loader.shouldInterceptRequest(request.url)
    }
}

// ---------- pet.ini 文本读写（与桌宠共用 SharedPreferences 里的 ini 文本） ----------

fun iniGet(text: String, section: String, key: String): String? {
    var cur = ""
    for (raw in text.split("\n")) {
        val line = raw.trim()
        if (line.isEmpty() || line.startsWith(";") || line.startsWith("#")) continue
        if (line.startsWith("[") && line.endsWith("]")) {
            cur = line.substring(1, line.length - 1).trim()
            continue
        }
        if (cur != section) continue
        val i = line.indexOf('=')
        if (i > 0 && line.substring(0, i).trim() == key) {
            return line.substring(i + 1).trim()
        }
    }
    return null
}

fun iniSet(text: String, section: String, key: String, value: String): String {
    val lines = text.split("\n").toMutableList()
    var cur = ""
    var sectionAt = -1
    var lastAt = -1
    var keyAt = -1
    for ((i, raw) in lines.withIndex()) {
        val line = raw.trim()
        if (line.isEmpty() || line.startsWith(";") || line.startsWith("#")) continue
        if (line.startsWith("[") && line.endsWith("]")) {
            cur = line.substring(1, line.length - 1).trim()
            if (cur == section) {
                sectionAt = i
                lastAt = i
            }
            continue
        }
        if (cur == section) {
            lastAt = i
            val j = line.indexOf('=')
            if (j > 0 && line.substring(0, j).trim() == key) keyAt = i
        }
    }
    val newLine = "$key = $value"
    when {
        keyAt >= 0 -> lines[keyAt] = newLine
        sectionAt >= 0 -> {
            // 插在本节最后一行之后，保持配置项紧跟所属分区
            val at = if (lastAt >= 0) lastAt + 1 else sectionAt + 1
            lines.add(at, newLine)
        }
        else -> {
            if (lines.isNotEmpty() && lines.last().isNotBlank()) lines.add("")
            lines.add("[$section]")
            lines.add(newLine)
        }
    }
    return lines.joinToString("\n")
}

fun iniRemove(text: String, section: String, key: String): String {
    val out = mutableListOf<String>()
    var cur = ""
    for (raw in text.split("\n")) {
        val line = raw.trim()
        if (line.startsWith("[") && line.endsWith("]")) {
            cur = line.substring(1, line.length - 1).trim()
            out.add(raw)
            continue
        }
        if (cur == section && line.isNotEmpty() && !line.startsWith(";") && !line.startsWith("#")) {
            val j = line.indexOf('=')
            if (j > 0 && line.substring(0, j).trim() == key) continue
        }
        out.add(raw)
    }
    return out.joinToString("\n")
}
