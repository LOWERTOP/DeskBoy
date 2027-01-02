package com.dazhuang.pet

import android.content.Context
import android.os.Build
import android.content.Intent
import android.webkit.JavascriptInterface
import android.webkit.WebView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.URI
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 原生 JS Bridge：悬浮桌宠服务和独立设置页 Activity 共用同一份配置（SharedPreferences）。
 * 两者各有独立的 WebView 实例，各自持有一个 PetBridge。
 * - closeAction：Activity 场景传入 { finish() }；Service 场景传入 null（桌宠页无面板可关，closePanel 为空操作）。
 */
class PetBridge(
    private val ctx: Context,
    private val web: WebView,
    private val closeAction: (() -> Unit)? = null,
    private val pickZipAction: ((String) -> Unit)? = null
) {

    companion object {
        const val VERSION = "3.3.2-85-Dev.02"
        // 更新源统计用 UA：DaZhuang/<版本> (android; <架构>)，便于服务端按平台/版本拆分存量
        val USER_AGENT: String by lazy {
            val arch = when (Build.SUPPORTED_ABIS.firstOrNull()) {
                "arm64-v8a" -> "arm64"
                "armeabi-v7a" -> "armv7"
                "x86_64" -> "x86_64"
                "x86" -> "x86"
                else -> Build.SUPPORTED_ABIS.firstOrNull() ?: "unknown"
            }
            "DaZhuang/$VERSION (android; $arch)"
        }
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
        // 官方源故障或超过 10s 无响应才切加速节点；仓库文件优先 jsDelivr，Release 二进制/API 由 gh-proxy / ghfast 兜底
        const val DIRECT_FAST_TIMEOUT_MS = 10000
        val BETA_CDN_PREFIXES = listOf("https://gh-proxy.com/", "https://ghfast.top/")

        // checkUpdate 已选定的更新（版本/地址/校验）：downloadUpdate 直接用它，
        // 不再二次拉清单，避免两次请求之间 release 变化导致下载与提示不一致。
        // 两个 WebView（桌宠/设置页）各有 PetBridge 实例，故放 companion 共享。
        @Volatile
        var pendingUpdate: JSONObject? = null

        @Volatile
        var pendingBeta: Boolean = false

        // 下载单飞：重复点击只允许一个在跑，避免写同一 .part 互相截断
        val downloading = AtomicBoolean(false)

        /**
         * 向 WebView 注入脚本：Service/Activity 关闭后 WebView 已 destroy，
         * 此时再 evaluateJavascript 会抛 IllegalStateException（下载回调、
         * 事件广播常在页面关闭后才回来），统一在这里吞掉，避免闪退。
         */
        private fun postJs(web: WebView, js: String) {
            try {
                web.post {
                    try { web.evaluateJavascript(js, null) } catch (_: Throwable) {}
                }
            } catch (_: Throwable) {}
        }

        fun emit(web: WebView, event: String, payload: String) {
            val payloadObj = try { JSONObject(payload) } catch (e: Exception) { JSONObject() }
            val msg = JSONObject()
                .put("event", event)
                .put("payload", payloadObj)
                .toString()
            val js = "window.__petEmit && window.__petEmit(" + JSONObject.quote(msg) + ")"
            postJs(web, js)
        }

        fun resolveAsync(web: WebView, cbId: String, json: String) {
            val js = "window.__petAsyncResolve && window.__petAsyncResolve(" +
                JSONObject.quote(cbId) + "," + JSONObject.quote(json) + ")"
            postJs(web, js)
        }
    }

    private class ProxyConfigException(msg: String) : Exception(msg)
    private fun optCleanString(obj: JSONObject, key: String): String =
        if (obj.isNull(key)) "" else obj.optString(key, "")

    private val appCtx = ctx.applicationContext
    private val webRef = java.lang.ref.WeakReference(web)
    private val prefs = appCtx.getSharedPreferences("pet", Context.MODE_PRIVATE)
    private fun emitSelf(event: String, payload: String) {
        webRef.get()?.let { emit(it, event, payload) }
    }

    @JavascriptInterface
    fun getEnv(): String = JSONObject()
        .put("version", VERSION)
        .put("platform", "android")
        .put("char_protocol_base", "https://appassets.androidplatform.net/petchar")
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
    fun saveConfig(text: String): Boolean {
        return try {
            prefs.edit().putString("ini", text).commit()
        } catch (_: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun setWindowRect(x: Int, y: Int, w: Int, h: Int) {
        if (ctx is PetOverlayService) ctx.setWindowRect(x, y, w, h)
    }

    @JavascriptInterface
    fun getRawTouch(): String = PetOverlayService.getRawTouchJson()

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
    fun setHitMask(w: Int, h: Int, cells: String) {
        if (ctx is PetOverlayService) ctx.setHitMask(w, h, cells)
    }

    /** 安卓：静态裁切矩形（相对画布左上角，逻辑 dp），窗口收缩到人物范围，透明留白不挡点击 */
    @JavascriptInterface
    fun setCropRect(x: Int, y: Int, w: Int, h: Int) {
        if (ctx is PetOverlayService) ctx.setCropRect(x, y, w, h)
    }

    /** 喂食散落（feed5）：每件食物独立小悬浮窗喷满屏、食物外天然穿透、原生拖喂回调 __petFeedDrop。
     *  返回 false = 服务未运行/无悬浮窗权限等确不可用（原因见 PetOverlayService.lastFeedError），
     *  前端退回画布内散落。 */
    @JavascriptInterface
    fun feedScreenShow(json: String): Boolean =
        if (ctx is PetOverlayService) ctx.feedScreenShow(json) else false

    @JavascriptInterface
    fun feedScreenPet(x: Int, y: Int, r: Int) {
        if (ctx is PetOverlayService) ctx.feedScreenPet(x, y, r)
    }

    @JavascriptInterface
    fun feedScreenClear() {
        if (ctx is PetOverlayService) ctx.feedScreenClear()
    }

    @JavascriptInterface
    fun showPet(show: Boolean) {
        if (ctx is PetOverlayService) ctx.showPet(show)
    }

    @JavascriptInterface
    fun openPanel(page: String) {
        // 设置页统一走独立 Activity：原生支持返回手势、不会锁死屏幕。
        // 此方法运行在 WebView 的 JS 桥线程，宿主已销毁时 startActivity 会抛错，必须兜住
        try {
            PanelActivity.launch(ctx, page)
        } catch (_: Exception) {
            // 忽略：无 Activity 可启动（进程/宿主正在销毁）
        }
    }

    /** 角色助手（feed7）：全屏 WebView Activity 打开 calibrator.html，返回关闭回面板 */
    @JavascriptInterface
    fun openCalibrator(charId: String) {
        try {
            CalibratorActivity.launch(ctx, charId)
        } catch (_: Exception) {
            // 宿主正在销毁时 startActivity 会抛错，忽略不崩
        }
    }

    @JavascriptInterface
    fun closePanel() {
        // JS 桥线程调用 closeAction（Activity.finish）不安全，统一投递到主线程。
        // 不能用 web.post：WebView 已销毁时该回调不会执行，面板就关不掉了
        val act = closeAction
        if (act != null) {
            android.os.Handler(android.os.Looper.getMainLooper()).post {
                try { act() } catch (_: Exception) {}
            }
        }
    }

    @JavascriptInterface
    fun registerHotkey(accel: String): Boolean = false

    @JavascriptInterface
    fun setAutostart(on: Boolean): Boolean = false

    @JavascriptInterface
    fun quit() {
        if (ctx is PetOverlayService) {
            ctx.quit()
            return
        }
        // 从设置页/首页直接退出：走服务的统一退出流程（停服务 + 结束进程），
        // 并先关掉当前 Activity，避免进程结束时还留一个前台页面
        try {
            ctx.startService(
                Intent(ctx, PetOverlayService::class.java).setAction(PetOverlayService.ACTION_QUIT))
        } catch (_: Exception) {
            // 服务未运行或后台启动受限：下面仍直接结束进程
        }
        val act = closeAction
        val handler = android.os.Handler(android.os.Looper.getMainLooper())
        if (act != null) {
            handler.post { try { act() } catch (_: Exception) {} }
        }
        handler.postDelayed({
            android.os.Process.killProcess(android.os.Process.myPid())
        }, 300L)
    }

    // ---------- 角色 / 皮肤管理与动作删除 ----------
    @JavascriptInterface
    fun listCharacters(): String = CharacterStore.listCharactersJson(appCtx)

    @JavascriptInterface
    fun saveCharacterManifest(charId: String, manifestJson: String): String =
        CharacterStore.saveCharacterManifest(appCtx, charId, manifestJson)

    @JavascriptInterface
    fun saveCharacterAsset(charId: String, relPath: String, base64: String): String =
        CharacterStore.saveCharacterAsset(appCtx, charId, relPath, base64)

    @JavascriptInterface
    fun saveCharacterAssetBegin(charId: String, relPath: String): String =
        CharacterStore.saveCharacterAssetBegin(appCtx, charId, relPath)

    @JavascriptInterface
    fun saveCharacterAssetChunk(charId: String, relPath: String, base64: String): String =
        CharacterStore.saveCharacterAssetChunk(appCtx, charId, relPath, base64)

    @JavascriptInterface
    fun saveCharacterAssetCommit(charId: String, relPath: String): String =
        CharacterStore.saveCharacterAssetCommit(appCtx, charId, relPath)

    @JavascriptInterface
    fun saveCharacterAssetAbort(charId: String, relPath: String): String =
        CharacterStore.saveCharacterAssetAbort(appCtx, charId, relPath)

    @JavascriptInterface
    fun deleteCharacterAction(charId: String, actionId: String): String =
        CharacterStore.deleteCharacterAction(appCtx, charId, actionId)

    @JavascriptInterface
    fun deleteCharacterAsset(charId: String, relPath: String): String =
        CharacterStore.deleteCharacterAsset(appCtx, charId, relPath)

    @JavascriptInterface
    fun renameCharacter(charId: String, newName: String): String =
        CharacterStore.renameCharacter(appCtx, charId, newName)

    @JavascriptInterface
    fun deleteCharacter(charId: String): String =
        CharacterStore.deleteCharacter(appCtx, charId)

    @JavascriptInterface
    fun resetBuiltinCharacter(): String =
        CharacterStore.resetBuiltinCharacter(appCtx)

    @JavascriptInterface
    fun importCharacterZip(cbId: String) {
        val picker = pickZipAction
        if (picker != null) {
            picker(cbId)
        } else {
            webRef.get()?.let {
                resolveAsync(it, cbId, JSONObject().put("__error", "当前页面不支持选择文件，请在设置页导入").toString())
            }
        }
    }

    @JavascriptInterface
    fun exportCharacterZip(charId: String, cbId: String) {
        CoroutineScope(Dispatchers.IO).launch {
            val res = CharacterStore.exportCharacterZip(ctx, charId)
            webRef.get()?.let { resolveAsync(it, cbId, res) }
        }
    }

    /** 远程角色包/素材按 pet.ini 内置代理配置抓取（单文件上限 16MB，避免 WebView 绕过自定义代理） */
    @JavascriptInterface
    fun proxyFetch(url: String, maxBytes: Int, timeoutMs: Int, cbId: String) {
        CoroutineScope(Dispatchers.IO).launch {
            val resJson = try {
                val trimmed = url.trim()
                val low = trimmed.lowercase()
                if (!low.startsWith("https://") && !low.startsWith("http://")) {
                    throw Exception("仅支持 http:// 或 https:// 地址")
                }
                val limit = maxBytes.coerceIn(1, 16 * 1024 * 1024)
                val tmo = timeoutMs.coerceIn(1000, 120000)
                val conn = openHttp(trimmed).apply {
                    connectTimeout = tmo
                    readTimeout = tmo
                    setRequestProperty("User-Agent", USER_AGENT)
                }
                try {
                    val code = conn.responseCode
                    if (code !in 200..299) {
                        throw Exception("HTTP $code")
                    }
                    val cl = conn.contentLengthLong
                    if (cl > limit.toLong()) {
                        throw Exception("文件过大（上限 ${limit / (1024 * 1024)}MB）")
                    }
                    val out = java.io.ByteArrayOutputStream()
                    val buf = ByteArray(16 * 1024)
                    conn.inputStream.use { input ->
                        while (true) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            if (out.size() + n > limit) {
                                throw Exception("文件过大（上限 ${limit / (1024 * 1024)}MB）")
                            }
                            out.write(buf, 0, n)
                        }
                    }
                    val b64 = android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
                    JSONObject().put("ok", true).put("status", code).put("b64", b64).toString()
                } finally {
                    conn.disconnect()
                }
            } catch (e: Exception) {
                JSONObject().put("__error", e.message ?: "网络请求失败").toString()
            }
            webRef.get()?.let { resolveAsync(it, cbId, resJson) }
        }
    }

    /** 只认 [pet] 节字段，与桌面 Rust ini_get 按节解析一致（共享 iniGet） */
    private fun readPetIni(key: String): String? =
        iniGet(prefs.getString("ini", "") ?: "", "pet", key)

    private fun betaEnabled(): Boolean = readPetIni("beta_update") == "1"

    private fun openHttp(url: String): HttpURLConnection {
        val mode = (readPetIni("proxy_mode") ?: "system").lowercase()
        return when (mode) {
            "direct" -> URL(url).openConnection(Proxy.NO_PROXY) as HttpURLConnection
            "custom" -> {
                val raw = (readPetIni("proxy_url") ?: "").trim()
                if (raw.isEmpty()) throw ProxyConfigException("已选择自定义代理，但未填写代理地址")
                val norm = if (raw.contains("://")) raw else "http://$raw"
                val uri = try { URI(norm) } catch (_: Exception) { throw ProxyConfigException("代理地址无效") }
                val scheme = (uri.scheme ?: "http").lowercase()
                val host = uri.host?.takeIf { it.isNotBlank() } ?: throw ProxyConfigException("代理地址缺少主机名")
                if (scheme == "https") {
                    throw ProxyConfigException("Android 不支持 https:// 代理协议，请改用 http:// 或 socks5://")
                }
                val type = when (scheme) {
                    "socks", "socks5", "socks5h" -> Proxy.Type.SOCKS
                    "http" -> Proxy.Type.HTTP
                    else -> throw ProxyConfigException("代理地址仅支持 http:// 或 socks5://")
                }
                val rawAuth = uri.rawAuthority ?: ""
                val hostPortPart = rawAuth.substringAfterLast('@')
                val colonIdx = hostPortPart.lastIndexOf(':')
                val port = if (colonIdx > 0 && !hostPortPart.endsWith("]")) {
                    val p = uri.port
                    if (p !in 1..65535) throw ProxyConfigException("代理端口号无效（须在 1~65535 之间）")
                    p
                } else {
                    if (type == Proxy.Type.SOCKS) 1080 else 8080
                }
                val userInfo = uri.userInfo
                if (!userInfo.isNullOrBlank() && type == Proxy.Type.SOCKS) {
                    throw ProxyConfigException("SOCKS 代理暂不支持内嵌账号密码")
                }
                val conn = URL(url).openConnection(Proxy(type, InetSocketAddress(host, port))) as HttpURLConnection
                if (!userInfo.isNullOrBlank() && type == Proxy.Type.HTTP) {
                    val token = android.util.Base64.encodeToString(
                        userInfo.toByteArray(Charsets.UTF_8), android.util.Base64.NO_WRAP
                    )
                    conn.setRequestProperty("Proxy-Authorization", "Basic $token")
                }
                conn
            }
            else -> URL(url).openConnection() as HttpURLConnection
        }
    }

    /** 将 GitHub 仓库文件地址转换为 jsDelivr（Release 二进制与 REST API 不支持，返回 null） */
    private fun toJsDelivrUrl(rawUrl: String): String? {
        return try {
            val u = URL(rawUrl.trim())
            if (!u.protocol.equals("https", ignoreCase = true)) return null
            val host = u.host.lowercase()
            val path = u.path ?: return null
            if (path.isEmpty() || path.contains("..")) return null
            val query = if (u.query.isNullOrEmpty()) "" else "?${u.query}"
            val m = when (host) {
                "raw.githubusercontent.com" ->
                    Regex("^/([^/]+)/([^/]+)/refs/(?:heads|tags)/([^/]+)/(.+)$").find(path)
                        ?: Regex("^/([^/]+)/([^/]+)/([^/]+)/(.+)$").find(path)
                "github.com" ->
                    Regex("^/([^/]+)/([^/]+)/(?:raw|blob)/refs/(?:heads|tags)/([^/]+)/(.+)$").find(path)
                        ?: Regex("^/([^/]+)/([^/]+)/(?:raw|blob)/([^/]+)/(.+)$").find(path)
                else -> null
            } ?: return null
            val owner = m.groupValues[1]
            val repo = m.groupValues[2]
            val ref = m.groupValues[3]
            val rel = m.groupValues[4]
            if (owner.isEmpty() || repo.isEmpty() || ref.isEmpty() || rel.isEmpty()) null
            else "https://cdn.jsdelivr.net/gh/$owner/$repo@$ref/$rel$query"
        } catch (_: Exception) {
            null
        }
    }

    /** GitHub 直连地址的尝试顺序：直连(1s) -> jsDelivr(仅仓库文件) -> gh-proxy -> ghfast */
    private fun betaCandidates(url: String): List<String> {
        val v = mutableListOf(url)
        val jsd = toJsDelivrUrl(url)
        if (jsd != null && !v.contains(jsd)) v.add(jsd)
        if (url.startsWith("https://raw.githubusercontent.com/")
            || url.startsWith("https://github.com/")
            || url.startsWith("https://api.github.com/")) {
            BETA_CDN_PREFIXES.forEach {
                val cand = it + url
                if (!v.contains(cand)) v.add(cand)
            }
        }
        return v
    }

    private fun httpGetFallback(url: String): String {
        val cands = betaCandidates(url)
        var last: Exception? = null
        var directTimedOut = false
        for (i in cands.indices) {
            val u = cands[i]
            val isFastDirect = (i == 0 && cands.size > 1 && u == url)
            try {
                return if (isFastDirect) httpGet(u, DIRECT_FAST_TIMEOUT_MS, DIRECT_FAST_TIMEOUT_MS) else httpGet(u)
            } catch (e: ProxyConfigException) {
                throw e
            } catch (e: java.net.SocketTimeoutException) {
                if (isFastDirect) directTimedOut = true
                last = e
            } catch (e: Exception) {
                last = e
            }
        }
        if (directTimedOut && cands.size > 1) {
            return httpGet(url)
        }
        throw last ?: Exception("网络请求失败")
    }

    /**
     * 测试版：遍历 LOWERTOP/DeskBoy Releases（含预发行版），取第一个
     * 「版本比当前新且 APK 已上传」的；最新一条资产未就绪时回退上一条
     * 可用版本。无更新返回 null；有新版但资产全未就绪抛错（不误报最新）。
     */
    private fun resolveBetaUpdate(): JSONObject? {
        val arr = org.json.JSONArray(httpGetFallback(BETA_REPO_API))
        var anyRelease = false
        var newerWithoutApk: String? = null
        for (i in 0 until arr.length()) {
            val rel = arr.getJSONObject(i)
            if (rel.optBoolean("draft", false)) continue
            anyRelease = true
            val remote = optCleanString(rel, "tag_name").trimStart('v', 'V')
            if (!newer(remote, VERSION)) continue
            val asset = betaApk(rel)
            if (asset == null) {
                if (newerWithoutApk == null) newerWithoutApk = remote
                continue
            }
            val url = optCleanString(asset, "browser_download_url")
            val sha = optCleanString(asset, "digest").removePrefix("sha256:")
            // 元数据可能经 CDN 获取：资产必须在本仓库 Releases 内且带有效 SHA256
            if (!url.startsWith("https://github.com/LOWERTOP/DeskBoy/releases/download/") ||
                sha.length != 64 || !sha.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }
            ) throw Exception("测试版资产来源校验失败，已拒绝")
            return JSONObject()
                .put("version", remote)
                .put("notes", optCleanString(rel, "body"))
                .put("url", url)
                .put("sha256", sha)
                .put("size", asset.optLong("size", 0))
        }
        if (!anyRelease) throw Exception("仓库暂无发行版本")
        if (newerWithoutApk != null) {
            throw Exception("新版本 v$newerWithoutApk 的 Android 安装包尚未上传完成，请稍后再试")
        }
        return null
    }

    /** 正式通道：拉 latest.json 并校验版本/资产；无更新返回 null，异常抛错 */
    private fun resolveStableUpdate(): JSONObject? {
        val manifest = JSONObject(httpGet(UPDATE_URL))
        val remote = optCleanString(manifest, "version").trimStart('v', 'V')
        if (remote.isBlank()) throw Exception("更新清单缺少 version 字段")
        if (!newer(remote, VERSION)) return null
        val asset = manifest.optJSONObject("platforms")?.optJSONObject("android")
            ?: throw Exception("新版本 v$remote 的更新清单缺少 android 安装包")
        val url = optCleanString(asset, "url")
        if (url.isBlank()) throw Exception("更新清单缺少下载地址")
        if (!url.lowercase().startsWith("https://")) throw Exception("安装包地址必须为 HTTPS")
        return JSONObject()
            .put("version", remote)
            .put("notes", optCleanString(manifest, "notes"))
            .put("url", url)
            .put("sha256", optCleanString(asset, "sha256"))
            .put("size", asset.optLong("size", 0))
    }

    private fun resolveUpdate(): JSONObject? =
        if (betaEnabled()) resolveBetaUpdate() else resolveStableUpdate()

    private fun betaApk(rel: JSONObject): JSONObject? {
        val assets = rel.optJSONArray("assets") ?: return null
        for (i in 0 until assets.length()) {
            val a = assets.getJSONObject(i)
            if (optCleanString(a, "name").lowercase().endsWith(".apk")) return a
        }
        return null
    }

    /**
     * 检查更新：有更新返回信息 JSON，无更新返回 "null"，
     * 失败返回 {"error": "..."}（此前所有异常都吞成 "null"，
     * 网络失败/清单损坏/无 APK 全被误报「已是最新版本」）。
     * 前端须把 error 当检查失败显示，不得当新版本。
     */
    @JavascriptInterface
    fun checkUpdate(): String {
        return try {
            val info = resolveUpdate()
            pendingUpdate = info
            pendingBeta = betaEnabled()
            info?.toString() ?: "null"
        } catch (e: Exception) {
            pendingUpdate = null
            JSONObject().put("error", e.message ?: "检查更新失败").toString()
        }
    }

    /**
     * 异步下载 APK：协程跑在 IO 线程，JsInterface 立即返回。
     * 完成/失败分别 emit download-done / download-failed，进度靠 update-progress 事件。
     * 下载到 .part，写完 + SHA256 校验通过才 rename 成 .apk。
     */
    @JavascriptInterface
    fun downloadUpdate(): String {
        if (!downloading.compareAndSet(false, true)) return "busy"
        val context = appCtx
        CoroutineScope(Dispatchers.IO).launch {
            val part = File(context.filesDir, "update.apk.part")
            val metaFile = File(context.filesDir, "update.apk.part.meta")
            val final = File(context.filesDir, "update.apk")
            var conn: HttpURLConnection? = null
            try {
                final.delete()
                // 优先用 checkUpdate 已选定的资产（与提示版本一致）；
                // 无缓存（未先检查）才重新解析，且必须复检确实比当前新。
                // 通道开关已切换时缓存作废，避免关掉测试版还下测试版
                val cached = if (pendingBeta == betaEnabled()) pendingUpdate else null
                val info = cached ?: resolveUpdate()
                    ?: throw Exception("已是最新版本，无需下载")
                val version = optCleanString(info, "version")
                if (!newer(version, VERSION)) {
                    pendingUpdate = null
                    throw Exception("已是最新版本，无需下载")
                }
                val apkUrl = optCleanString(info, "url")
                val total = info.optLong("size", 0)
                val sha = optCleanString(info, "sha256")
                if (apkUrl.isBlank()) throw Exception("更新清单缺少下载地址")

                // 断点续传：通过 .meta 校验 .part 归属（版本/SHA/大小一致才续传，防跨版本混包）
                val expectedMeta = "$version\n$sha\n$total"
                val sameMeta = metaFile.exists() && runCatching { metaFile.readText() }.getOrNull() == expectedMeta
                if (!sameMeta) {
                    part.delete()
                    metaFile.delete()
                }
                var existing = if (part.exists()) part.length() else 0L
                if (total > 0 && existing > total) {
                    part.delete()
                    metaFile.delete()
                    existing = 0L
                }

                val alreadyComplete = total > 0 && existing == total
                if (!alreadyComplete) {
                    // 直连失败或超过 1s 无响应即切加速节点（仓库文件优先 jsDelivr，Release 二进制回退 gh-proxy / ghfast），并携带 Range 头续传
                    val cands = betaCandidates(apkUrl)
                    var picked: HttpURLConnection? = null
                    var isPartial = false
                    var lastErr: Exception? = null
                    var directTimedOut = false
                    fun openAttempt(u: String, connectMs: Int, headerReadMs: Int): Pair<HttpURLConnection?, Boolean> {
                        var c = openHttp(u).apply {
                            connectTimeout = connectMs
                            readTimeout = headerReadMs
                            setRequestProperty("User-Agent", USER_AGENT)
                            if (existing > 0) setRequestProperty("Range", "bytes=$existing-")
                        }
                        if (c.responseCode == 416 && existing > 0) {
                            c.disconnect()
                            part.delete()
                            metaFile.delete()
                            existing = 0L
                            c = openHttp(u).apply {
                                connectTimeout = connectMs
                                readTimeout = headerReadMs
                                setRequestProperty("User-Agent", USER_AGENT)
                            }
                        }
                        val code = c.responseCode
                        if (code in 200..299) {
                            c.readTimeout = 120000
                            return Pair(c, code == 206 && existing > 0)
                        }
                        lastErr = Exception("下载失败：HTTP $code")
                        c.disconnect()
                        return Pair(null, false)
                    }
                    for (i in cands.indices) {
                        val u = cands[i]
                        val isFastDirect = (i == 0 && cands.size > 1 && u == apkUrl)
                        try {
                            val (c, partial) = if (isFastDirect) {
                                openAttempt(u, DIRECT_FAST_TIMEOUT_MS, DIRECT_FAST_TIMEOUT_MS)
                            } else {
                                openAttempt(u, 20000, 120000)
                            }
                            if (c != null) {
                                picked = c
                                isPartial = partial
                                break
                            }
                        } catch (e: ProxyConfigException) {
                            throw e
                        } catch (e: java.net.SocketTimeoutException) {
                            if (isFastDirect) directTimedOut = true
                            lastErr = e
                        } catch (e: Exception) {
                            lastErr = e
                        }
                    }
                    if (picked == null && directTimedOut && cands.size > 1) {
                        try {
                            val (c, partial) = openAttempt(apkUrl, 20000, 120000)
                            if (c != null) {
                                picked = c
                                isPartial = partial
                            }
                        } catch (e: ProxyConfigException) {
                            throw e
                        } catch (e: Exception) {
                            lastErr = e
                        }
                    }
                    conn = picked ?: throw (lastErr ?: Exception("下载失败"))
                    metaFile.writeText(expectedMeta)
                    var got = if (isPartial) existing else 0L
                    if (got > 0) {
                        val pct = if (total > 0) got * 100 / total else 0
                        emitSelf("update-progress",
                            "{\"received\":$got,\"total\":${if (total > 0) total else got},\"pct\":$pct}")
                    }
                    conn.inputStream.use { input ->
                        FileOutputStream(part, isPartial).use { output ->
                            val buf = ByteArray(64 * 1024)
                            var last = got
                            while (true) {
                                val n = input.read(buf)
                                if (n <= 0) break
                                got += n
                                if (got > 512L * 1024 * 1024 || (total > 0 && got > total)) {
                                    part.delete()
                                    metaFile.delete()
                                    throw Exception("更新包大小超出清单声明，已中止")
                                }
                                output.write(buf, 0, n)
                                if (got - last > 128 * 1024) {
                                    last = got
                                    val pct = if (total > 0) got * 100 / total else 0
                                    emitSelf("update-progress",
                                        "{\"received\":$got,\"total\":${if (total > 0) total else got},\"pct\":$pct}")
                                }
                            }
                        }
                    }
                }

                if (total > 0 && part.length() < total) {
                    throw Exception("下载中断（已下载 ${part.length()}/$total 字节），重试将自动断点续传")
                }
                if (part.length() <= 0L) {
                    part.delete()
                    metaFile.delete()
                    throw Exception("下载结果为空文件，请重试")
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
                        part.delete()
                        metaFile.delete()
                        throw Exception("SHA256 校验失败")
                    }
                }

                metaFile.delete()
                if (!part.renameTo(final)) {
                    part.copyTo(final, overwrite = true)
                    part.delete()
                }
                emitSelf("update-progress",
                    "{\"received\":${final.length()},\"total\":${final.length()},\"pct\":100}")
                emitSelf("download-done", JSONObject().put("path", final.absolutePath).toString())
            } catch (e: Exception) {
                // 保留 .part 与 .meta 以便网络中断后重试自动断点续传（校验失败与超界已在前文清理）
                final.delete()
                emitSelf("download-failed",
                    "{\"msg\":${JSONObject.quote(e.message ?: "未知错误")}}")
            } finally {
                try { conn?.disconnect() } catch (_: Exception) {}
                downloading.set(false)
            }
        }
        return "ok"
    }

    @JavascriptInterface
    fun installUpdate(path: String) {
        try {
            // 只安装本应用 filesDir 下下载的 update.apk，任意路径不走 FileProvider
            val file = File(path).canonicalFile
            val base = appCtx.filesDir.canonicalFile
            if (!file.isFile || file.parentFile != base || file.name != "update.apk") {
                throw Exception("安装包不存在，请重新下载")
            }
            if (ctx is PetOverlayService) {
                if (!ctx.installApk(file.absolutePath)) {
                    throw Exception("启动安装器失败")
                }
            } else {
                val launchCtx = if (ctx is android.app.Activity && !ctx.isFinishing && !ctx.isDestroyed) ctx else appCtx
                val uri = androidx.core.content.FileProvider.getUriForFile(
                    launchCtx, "${launchCtx.packageName}.fileprovider", file)
                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                launchCtx.startActivity(intent)
            }
        } catch (e: Exception) {
            // 失败必须让前端看见（panel 的 download-failed 显示），不能吞错/崩溃
            emitSelf("download-failed",
                "{\"msg\":${JSONObject.quote("启动安装失败：" + (e.message ?: "未知错误"))}}")
        }
    }

    /** GET 文本（正式清单/测试版 API 共用）：connect/read 超时可调，
     *  404 等错误页不能当清单 JSON 解析后被吞成「已是最新」 */
    private fun httpGet(url: String, connectMs: Int = 15000, readMs: Int = 20000): String {
        val conn = openHttp(url).apply {
            connectTimeout = connectMs
            readTimeout = readMs
            requestMethod = "GET"
            setRequestProperty("User-Agent", USER_AGENT)
        }
        try {
            if (conn.responseCode !in 200..299) {
                throw Exception("服务器返回 HTTP " + conn.responseCode)
            }
            return conn.inputStream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    /** 与桌面 updater.rs newer() 逐字一致：core + rev + pre 语义，
     *  确保 2.3.0-6 > 2.3.0-5-Dev.21 > 2.3.0-5-Dev > 2.3.0-5 > 2.3.0 同时成立 */
    private fun newer(remote: String, local: String): Boolean {
        fun split(v: String): Triple<List<Long>, Long, List<String>> {
            val clean = v.trim().trimStart('v', 'V').substringBefore('+')
            val idx = clean.indexOf('-')
            val coreStr = if (idx >= 0) clean.substring(0, idx) else clean
            val restStr = if (idx >= 0) clean.substring(idx + 1) else ""
            val core = coreStr.split('.').filter { it.isNotEmpty() }.map { it.toLongOrNull() ?: 0L }
            val parts = if (restStr.isNotEmpty()) {
                restStr.split('.', '-').filter { it.isNotEmpty() }.toMutableList()
            } else mutableListOf()
            val rev = if (parts.isNotEmpty() && parts[0].toLongOrNull() != null) {
                parts.removeAt(0).toLongOrNull() ?: 0L
            } else 0L
            return Triple(core, rev, parts)
        }
        val (ac, arev, ap) = split(remote)
        val (bc, brev, bp) = split(local)
        for (i in 0 until maxOf(ac.size, bc.size)) {
            val x = ac.getOrElse(i) { 0L }
            val y = bc.getOrElse(i) { 0L }
            if (x != y) return x > y
        }
        if (arev != brev) return arev > brev
        if (ap.isEmpty() != bp.isEmpty()) return ap.isNotEmpty() && bp.isEmpty()
        for (i in 0 until maxOf(ap.size, bp.size)) {
            val x = ap.getOrNull(i) ?: return false
            val y = bp.getOrNull(i) ?: return true
            val xn = x.toLongOrNull()
            val yn = y.toLongOrNull()
            val ord = when {
                xn != null && yn != null -> xn.compareTo(yn)
                xn != null -> -1
                yn != null -> 1
                else -> x.lowercase().compareTo(y.lowercase())
            }
            if (ord != 0) return ord > 0
        }
        return false
    }
}
