package com.dazhuang.pet

import android.content.Context
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

class PetBridge(private val service: PetOverlayService, private val web: WebView) {

    companion object {
        const val VERSION = "2.0.6"

        fun emit(web: WebView, event: String, payload: String) {
            val msg = JSONObject()
                .put("event", event)
                .put("payload", JSONObject(payload))
                .toString()
            val js = "window.__petEmit && window.__petEmit(" + JSONObject.quote(msg) + ")"
            web.post { web.evaluateJavascript(js, null) }
        }
    }

    private val prefs = service.getSharedPreferences("pet", Context.MODE_PRIVATE)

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
        service.setWindowRect(x, y, w, h)
    }

    /** 屏幕可用尺寸（换算成 WebView 的 CSS 像素），前端据此把桌宠限制在屏幕内 */
    @JavascriptInterface
    fun getScreen(): String {
        val dm = service.resources.displayMetrics
        val d = if (dm.density > 0f) dm.density else 1f
        return JSONObject()
            .put("w", (dm.widthPixels / d).toInt())
            .put("h", (dm.heightPixels / d).toInt())
            .toString()
    }

    @JavascriptInterface
    fun setHitMask(w: Int, h: Int, cells: String) {
        // 安卓悬浮窗无需透明穿透：透明区域由 WebView 自身处理
    }

    @JavascriptInterface
    fun showPet(show: Boolean) = service.showPet(show)

    @JavascriptInterface
    fun openPanel(page: String) = service.setPanel(true, page)

    @JavascriptInterface
    fun closePanel() = service.setPanel(false, "home")

    @JavascriptInterface
    fun registerHotkey(accel: String): Boolean = false

    @JavascriptInterface
    fun setAutostart(on: Boolean): Boolean = false

    @JavascriptInterface
    fun quit() = service.quit()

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

    @JavascriptInterface
    fun downloadUpdate(): String {
        return try {
            val url = iniGet(loadConfig(), "pet", "update_url") ?: return ""
            val manifest = JSONObject(httpGet(url))
            val asset = manifest.optJSONObject("platforms")?.optJSONObject("android") ?: return ""
            val apkUrl = asset.optString("url", "")
            if (apkUrl.isBlank()) return ""
            val out = File(service.filesDir, "update.apk")
            val total = asset.optLong("size", 0)
            val conn = (URL(apkUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15000
                readTimeout = 60000
            }
            conn.inputStream.use { input ->
                out.outputStream().use { output ->
                    val buf = ByteArray(64 * 1024)
                    var got = 0L
                    var last = 0L
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        output.write(buf, 0, n)
                        got += n
                        if (got - last > 512 * 1024) {
                            last = got
                            val pct = if (total > 0) got * 100 / total else 0
                            emit(web, "update-progress",
                                "{\"received\":$got,\"total\":${if (total > 0) total else got}}")
                        }
                    }
                }
            }
            val expect = asset.optString("sha256", "")
            if (expect.isNotBlank()) {
                val digest = MessageDigest.getInstance("SHA-256")
                out.inputStream().use { input ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        digest.update(buf, 0, n)
                    }
                }
                val hex = digest.digest().joinToString("") { "%02x".format(it) }
                if (!hex.equals(expect, ignoreCase = true)) {
                    out.delete()
                    return ""
                }
            }
            out.absolutePath
        } catch (e: Exception) {
            ""
        }
    }

    @JavascriptInterface
    fun installUpdate(path: String) {
        service.installApk(path)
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
