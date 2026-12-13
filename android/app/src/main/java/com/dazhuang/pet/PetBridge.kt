package com.dazhuang.pet

import android.content.Context
import android.content.Intent
import android.webkit.JavascriptInterface
import android.webkit.WebView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * 原生 JS Bridge：悬浮桌宠服务和独立设置页 Activity 共用同一份配置（SharedPreferences）。
 * 两者各有独立的 WebView 实例，各自持有一个 PetBridge。
 * - closeAction：Activity 场景传入 { finish() }；Service 场景传入 null（走 setPanel 关闭）。
 */
class PetBridge(
    private val ctx: Context,
    private val web: WebView,
    private val closeAction: (() -> Unit)? = null
) {

    companion object {
        const val VERSION = "2.1.7"

        fun emit(web: WebView, event: String, payload: String) {
            val msg = JSONObject()
                .put("event", event)
                .put("payload", JSONObject(payload))
                .toString()
            val js = "window.__petEmit && window.__petEmit(" + JSONObject.quote(msg) + ")"
            web.post { web.evaluateJavascript(js, null) }
        }
    }

    private val prefs = ctx.getSharedPreferences("pet", Context.MODE_PRIVATE)

    @JavascriptInterface
    fun getEnv(): String = JSONObject()
        .put("version", VERSION)
        .put("platform", "android")
        .put("config", prefs.getString("ini", "") ?: "")
        .toString()

    @JavascriptInterface
    fun loadConfig(): String = prefs.getString("ini", "") ?: ""

    @JavascriptInterface
    fun saveConfig(text: String) {
        prefs.edit().putString("ini", text).commit()
    }

    @JavascriptInterface
    fun setWindowRect(x: Int, y: Int, w: Int, h: Int) {
        if (ctx is PetOverlayService) ctx.setWindowRect(x, y, w, h)
    }

    @JavascriptInterface
    fun getScreen(): String {
        val dm = ctx.resources.displayMetrics
        val d = if (dm.density > 0f) dm.density else 1f
        return JSONObject()
            .put("w", (dm.widthPixels / d).toInt())
            .put("h", (dm.heightPixels / d).toInt())
            .toString()
    }

    @JavascriptInterface
    fun setHitMask(w: Int, h: Int, cells: String) { /* 安卓悬浮窗无需透明穿透 */ }

    @JavascriptInterface
    fun showPet(show: Boolean) {
        if (ctx is PetOverlayService) ctx.showPet(show)
    }

    @JavascriptInterface
    fun openPanel(page: String) {
        // 设置页统一走独立 Activity：原生支持返回手势、不会锁死屏幕
        PanelActivity.launch(ctx, page)
    }

    @JavascriptInterface
    fun closePanel() {
        closeAction?.invoke()
        if (ctx is PetOverlayService) ctx.setPanel(false, "home")
    }

    @JavascriptInterface
    fun registerHotkey(accel: String): Boolean = false

    @JavascriptInterface
    fun setAutostart(on: Boolean): Boolean = false

    @JavascriptInterface
    fun quit() {
        if (ctx is PetOverlayService) ctx.quit()
    }

    @JavascriptInterface
    fun checkUpdate(): String {
        return try {
            val url = iniGet(loadConfig(), "pet", "update_url") ?: return "null"
            if (url.isBlank()) return "null"
            val text = httpGet(url)
            val manifest = JSONObject(text)
            val remote = manifest.optString("version", "")
            if (!newer(remote, VERSION)) return "null"
            val platforms = manifest.optJSONObject("platforms") ?: return "null"
            val asset = platforms.optJSONObject("android") ?: return "null"
            JSONObject()
                .put("version", remote)
                .put("notes", manifest.optString("notes", ""))
                .put("url", asset.optString("url", ""))
                .put("sha256", asset.optString("sha256", ""))
                .put("size", asset.optLong("size", 0))
                .toString()
        } catch (e: Exception) {
            "null"
        }
    }

    /**
     * 异步下载 APK：协程跑在 IO 线程，JsInterface 立即返回。
     * 完成/失败分别 emit download-done / download-failed，进度靠 update-progress 事件。
     * 下载到 .part，写完 + SHA256 校验通过才 rename 成 .apk。
     */
    @JavascriptInterface
    fun downloadUpdate(): String {
        val ini = loadConfig()
        val url = iniGet(ini, "pet", "update_url")
        if (url.isNullOrBlank()) return ""
        val context = ctx.applicationContext
        CoroutineScope(Dispatchers.IO).launch {
            val part = File(context.filesDir, "update.apk.part")
            val final = File(context.filesDir, "update.apk")
            try {
                part.delete()
                final.delete()
                val manifest = JSONObject(httpGet(url))
                val asset = manifest.optJSONObject("platforms")?.optJSONObject("android")
                    ?: throw Exception("更新清单缺少 android 字段")
                val apkUrl = asset.optString("url", "")
                if (apkUrl.isBlank()) throw Exception("更新清单缺少下载地址")
                val total = asset.optLong("size", 0)
                val sha = asset.optString("sha256", "")

                val conn = (URL(apkUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 20000
                    readTimeout = 120000
                }
                conn.inputStream.use { input ->
                    part.outputStream().use { output ->
                        val buf = ByteArray(64 * 1024)
                        var got = 0L
                        var last = 0L
                        while (true) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            output.write(buf, 0, n)
                            got += n
                            if (got - last > 128 * 1024) {
                                last = got
                                val pct = if (total > 0) got * 100 / total else 0
                                emit(web, "update-progress",
                                    "{\"received\":$got,\"total\":${if (total > 0) total else got},\"pct\":$pct}")
                            }
                        }
                    }
                }

                if (sha.isNotBlank()) {
                    val digest = MessageDigest.getInstance("SHA-256")
                    part.inputStream().use { input ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            digest.update(buf, 0, n)
                        }
                    }
                    val hex = digest.digest().joinToString("") { "%02x".format(it) }
                    if (!hex.equals(sha, ignoreCase = true)) {
                        throw Exception("SHA256 校验失败")
                    }
                }

                if (!part.renameTo(final)) {
                    part.copyTo(final, overwrite = true)
                    part.delete()
                }
                emit(web, "update-progress",
                    "{\"received\":${final.length()},\"total\":${final.length()},\"pct\":100}")
                emit(web, "download-done", "{\"path\":\"${final.absolutePath}\"}")
            } catch (e: Exception) {
                part.delete()
                final.delete()
                emit(web, "download-failed",
                    "{\"msg\":${JSONObject.quote(e.message ?: "未知错误")}}")
            }
        }
        return "ok"
    }

    @JavascriptInterface
    fun installUpdate(path: String) {
        if (ctx is PetOverlayService) {
            ctx.installApk(path)
        } else {
            // Activity 场景：自己拿 FileProvider intent 启动安装器
            val file = File(path)
            if (!file.exists()) return
            val uri = androidx.core.content.FileProvider.getUriForFile(
                ctx, "${ctx.packageName}.fileprovider", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            ctx.startActivity(intent)
        }
    }

    private fun httpGet(url: String): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000
            readTimeout = 20000
            requestMethod = "GET"
        }
        return conn.inputStream.bufferedReader().use { it.readText() }
    }

    private fun iniGet(text: String, section: String, key: String): String? {
        var cur = ""
        for (raw in text.lines()) {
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

    private fun newer(remote: String, local: String): Boolean {
        val a = remote.trimStart('v').split('.', '-', '+').map { it.toIntOrNull() ?: 0 }
        val b = local.trimStart('v').split('.', '-', '+').map { it.toIntOrNull() ?: 0 }
        for (i in 0 until maxOf(a.size, b.size)) {
            val x = a.getOrElse(i) { 0 }
            val y = b.getOrElse(i) { 0 }
            if (x != y) return x > y
        }
        return false
    }
}
