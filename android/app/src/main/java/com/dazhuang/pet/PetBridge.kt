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
        const val VERSION = "2.3.0-5-Dev.01"
        // 在线更新地址固定内置，不再暴露给用户配置
        const val UPDATE_URL = "https://kejiruanku.cc.cd/dazhuang/latest.json"

        // ================================================================
        // 测试版更新通道（设置里「检查测试版更新」开关，默认关闭）
        // 【重要 / 不得更改】测试版更新只能检查 LOWERTOP/DeskBoy 这一个
        // 仓库的版本（含发行版与预发行版）。本功能是 LOWERTOP 为其
        // DeskBoy 分支单独添加的，与上游源仓库无关；即使本代码被 PR 回
        // 源仓库，也不得把下面的仓库地址改成源仓库或任何其他仓库——
        // 改掉会导致测试版用户被导向错误版本的更新。
        // 如需调整，只能改 CDN 加速前缀，不能改仓库本身。
        // ================================================================
        const val BETA_REPO_API =
            "https://api.github.com/repos/LOWERTOP/DeskBoy/releases?per_page=10"
        // 中国内地 GitHub 加速 CDN 前缀（直连失败时自动切换，顺序即优先级）
        val BETA_CDN_PREFIXES = listOf("https://gh-proxy.com/", "https://ghfast.top/")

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

    /**
     * 设置页（独立 WebView / 独立 Activity）把命令转发给悬浮桌宠：
     * 以前 bridge.emit 在安卓只在当前页面内广播，导致从"应用设置页"改服装、改开关
     * 桌宠收不到，看起来就是"点完不换装"。
     */
    @JavascriptInterface
    fun notifyPet(event: String, payload: String) {
        PetOverlayService.broadcast(ctx, event, payload)
    }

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

    private fun betaEnabled(): Boolean {
        val ini = prefs.getString("ini", "") ?: ""
        return ini.lineSequence().any { it.replace(" ", "") == "beta_update=1" }
    }

    /** GitHub 直连地址的「直连 + CDN 加速」尝试顺序 */
    private fun betaCandidates(url: String): List<String> {
        val v = mutableListOf(url)
        if (url.startsWith("https://github.com/") || url.startsWith("https://api.github.com/")) {
            BETA_CDN_PREFIXES.forEach { v.add(it + url) }
        }
        return v
    }

    private fun httpGetFallback(url: String): String {
        var last: Exception? = null
        for (u in betaCandidates(url)) {
            try { return httpGet(u) } catch (e: Exception) { last = e }
        }
        throw last ?: Exception("网络请求失败")
    }

    /** 测试版：取 LOWERTOP/DeskBoy Releases 最新一条（含预发行版）的 APK 资产 */
    private fun betaRelease(): JSONObject? {
        val arr = org.json.JSONArray(httpGetFallback(BETA_REPO_API))
        for (i in 0 until arr.length()) {
            val rel = arr.getJSONObject(i)
            if (!rel.optBoolean("draft", false)) return rel
        }
        return null
    }

    private fun betaApk(rel: JSONObject): JSONObject? {
        val assets = rel.optJSONArray("assets") ?: return null
        for (i in 0 until assets.length()) {
            val a = assets.getJSONObject(i)
            if (a.optString("name", "").lowercase().endsWith(".apk")) return a
        }
        return null
    }

    @JavascriptInterface
    fun checkUpdate(): String {
        if (betaEnabled()) {
            return try {
                val rel = betaRelease() ?: return "null"
                val remote = rel.optString("tag_name", "").trimStart('v')
                if (!newer(remote, VERSION)) return "null"
                val asset = betaApk(rel) ?: return "null"
                JSONObject()
                    .put("version", remote)
                    .put("notes", rel.optString("body", ""))
                    .put("url", asset.optString("browser_download_url", ""))
                    .put("sha256", asset.optString("digest", "").removePrefix("sha256:"))
                    .put("size", asset.optLong("size", 0))
                    .toString()
            } catch (e: Exception) {
                "null"
            }
        }
        return try {
            val url = UPDATE_URL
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
        val url = UPDATE_URL
        val context = ctx.applicationContext
        CoroutineScope(Dispatchers.IO).launch {
            val part = File(context.filesDir, "update.apk.part")
            val final = File(context.filesDir, "update.apk")
            try {
                part.delete()
                final.delete()
                // 测试版走 LOWERTOP/DeskBoy 仓库最新发行/预发行版，正式版走原清单
                val apkUrl: String
                val total: Long
                val sha: String
                if (betaEnabled()) {
                    val rel = betaRelease() ?: throw Exception("仓库暂无发行版本")
                    val asset = betaApk(rel) ?: throw Exception("该版本没有 Android 安装包")
                    apkUrl = asset.optString("browser_download_url", "")
                    total = asset.optLong("size", 0)
                    sha = asset.optString("digest", "").removePrefix("sha256:")
                } else {
                    val manifest = JSONObject(httpGet(url))
                    val asset = manifest.optJSONObject("platforms")?.optJSONObject("android")
                        ?: throw Exception("更新清单缺少 android 字段")
                    apkUrl = asset.optString("url", "")
                    total = asset.optLong("size", 0)
                    sha = asset.optString("sha256", "")
                }
                if (apkUrl.isBlank()) throw Exception("更新清单缺少下载地址")

                // 直连失败自动切中国内地 CDN 加速地址重试
                var picked: HttpURLConnection? = null
                var lastErr: Exception? = null
                for (u in betaCandidates(apkUrl)) {
                    try {
                        val c = (URL(u).openConnection() as HttpURLConnection).apply {
                            connectTimeout = 20000
                            readTimeout = 120000
                            setRequestProperty("User-Agent", "DeskBoy")
                        }
                        if (c.responseCode in 200..299) { picked = c; break }
                        lastErr = Exception("下载失败：HTTP " + c.responseCode)
                        c.disconnect()
                    } catch (e: Exception) { lastErr = e }
                }
                val conn = picked ?: throw (lastErr ?: Exception("下载失败"))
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

    private fun newer(remote: String, local: String): Boolean {
        val a = remote.trimStart('v').split('.', '-', '+').map { it.toIntOrNull() ?: 0 }
        val b = local.trimStart('v').split('.', '-', '+').map { it.toIntOrNull() ?: 0 }
        for (i in 0 until maxOf(a.size, b.size)) {
            val x = a.getOrElse(i) { 0 }
            val y = b.getOrElse(i) { 0 }
            if (x != y) return x > y
        }
        // 数字段相同：正式版 > Dev/预发布后缀版（与桌面 updater.rs 一致）
        fun pre(v: String): Boolean {
            val l = v.lowercase()
            return l.contains("-dev") || l.contains("-beta") || l.contains("-alpha") || l.contains("-rc")
        }
        return !pre(remote) && pre(local)
    }
}
