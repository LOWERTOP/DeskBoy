package com.dazhuang.pet

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Region
import android.graphics.drawable.GradientDrawable
import android.util.Base64
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.TextView
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONObject

class PetOverlayService : Service() {
    private lateinit var wm: WindowManager
    private lateinit var web: WebView
    // 根容器：窗口按裁切矩形（人物不透明范围）定大小，WebView 保持整画布大小并用 translation 平移，
    // 这样改裁切只改窗口矩形 + 平移（主线程同一帧完成），不会让 WebView 重排/闪跳
    private lateinit var root: FrameLayout
    private lateinit var params: WindowManager.LayoutParams
    private lateinit var audio: AudioManager
    private var petHidden = false
    private var lastAudioPlaying: Boolean? = null
    private var powerManager: PowerManager? = null
    // 电源互动数据源（安卓补齐，与桌面 Rust power-state 同形状）：
    // 动态注册插拔+电量广播，跃迁判定仍在前端 shared/power_react，不改 JS 逻辑
    private var batteryReceiver: BroadcastReceiver? = null
    private var lastPowerPayload: String? = null
    // 输入法（软键盘）当前高度；桌宠据此避让
    private var imePx = 0
    private var imeAutoHidden = false
    private val main = Handler(Looper.getMainLooper())

    // 画布几何（逻辑 dp，与前端 S.x/S.y/W/H 同坐标系）与裁切矩形（相对画布左上角）
    private var canvasX = 40
    private var canvasY = 160
    private var canvasW = 220
    private var canvasH = 520
    private var cropX = 0
    private var cropY = 0
    private var cropW = 220
    private var cropH = 520
    // 透明区域穿透：前端命中掩膜 → 原生 TouchableRegion（窗口尺寸固定，换动作不弹跳）
    private var hitMaskW = 0
    private var hitMaskH = 0
    private var hitMaskCells: ByteArray? = null
    @Volatile private var touchRegion: Region? = null
    private var touchRegionApi = false
    // 可见时窗口必须可触摸：Android 12+ 会限制"可穿透点击"的悬浮窗不透明度（≤0.8），
    // 设 FLAG_NOT_TOUCHABLE 会被系统压成半透明、人物透字。透明区穿透交给 TouchableRegion，
    // 隐藏 API 不可用时退回整窗可触摸（窗口已紧贴当前动作可见范围，挡点击范围≈人物）。
    private fun petWindowFlags(): Int {
        var f = petFlags()
        if (petHidden) f = f or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        return f
    }
    // 布局更新合并：setWindowRect 高频调用时只排一个待执行更新（params 已是最新值）
    private var layoutUpdateScheduled = false
    private var lastAppliedRect = IntArray(9) { Int.MIN_VALUE }

    private fun scheduleLayoutUpdate() {
        if (layoutUpdateScheduled) return
        layoutUpdateScheduled = true
        main.post {
            layoutUpdateScheduled = false
            if (!running) return@post
            applyGeometryOnMain()
        }
    }

    /** 主线程统一应用窗口矩形 + WebView 大小/平移（同一帧生效，避免画面跳动） */
    private fun applyGeometryOnMain() {
        if (!running) return
        val d = density()
        params.x = kotlin.math.round((canvasX + cropX) * d).toInt()
        params.y = kotlin.math.round((canvasY + cropY) * d).toInt()
        params.width = kotlin.math.round(cropW * d).toInt()
        params.height = kotlin.math.round(cropH * d).toInt()
        val wpx = kotlin.math.round(canvasW * d).toInt()
        val hpx = kotlin.math.round(canvasH * d).toInt()
        val lp0 = web.layoutParams
        if (lp0 != null && (lp0.width != wpx || lp0.height != hpx)) {
            lp0.width = wpx
            lp0.height = hpx
            web.layoutParams = lp0
        }
        web.translationX = -kotlin.math.round(cropX * d).toFloat()
        web.translationY = -kotlin.math.round(cropY * d).toFloat()
        val lp = web.layoutParams
        // flags 也要参与比较：隐藏/显示只改 flags 不改矩形，漏掉会导致窗口一直不可触摸
        val cur = intArrayOf(
            params.x, params.y, params.width, params.height,
            lp?.width ?: 0, lp?.height ?: 0,
            web.translationX.toInt(), web.translationY.toInt(), params.flags
        )
        if (!cur.contentEquals(lastAppliedRect)) {
            lastAppliedRect = cur
            try {
                wm.updateViewLayout(root, params)
            } catch (_: Exception) {
            }
        }
    }

    /** 立即按当前几何更新窗口（主线程） */
    private fun applyParamsNow() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            applyGeometryOnMain()
        } else {
            main.post { applyGeometryOnMain() }
        }
    }

    /** 统一可见性/可触摸判定：只在未隐藏/未被键盘收起时显示（设置页是独立 Activity，不动悬浮窗） */
    private fun applyOverlayVisibility() {
        if (!running) return
        // 喂食中隐藏桌宠（feed6）：食物小窗立即清场，不留在最上层挡触摸/拖喂计数
        if (petHidden || imeAutoHidden) clearFeedForHidden()
        web.visibility = if (petHidden || imeAutoHidden) View.GONE else View.VISIBLE
        params.flags = petWindowFlags()
        applyParamsNow()
    }

    // 安卓没有系统级的“扬声器采样”接口，用 AudioManager.isMusicActive 判断
    // 当前是否有媒体在出声，等价于原版“有声音就戴耳机”的判定
    private val audioTick = object : Runnable {
        override fun run() {
            if (!running) return
            val interactive = try {
                powerManager?.isInteractive != false
            } catch (_: Exception) {
                true
            }
            if (!interactive || petHidden) {
                if (lastAudioPlaying == true) {
                    lastAudioPlaying = false
                    PetBridge.emit(web, "audio", "{\"peak\":0.0}")
                }
                main.postDelayed(this, 2000L)
                return
            }
            val playing = try {
                audio.isMusicActive
            } catch (e: Exception) {
                false
            }
            if (playing || lastAudioPlaying != false) {
                val peak = if (playing) 0.06 else 0.0
                PetBridge.emit(web, "audio", "{\"peak\":$peak}")
            }
            lastAudioPlaying = playing
            main.postDelayed(this, AUDIO_POLL_MS)
        }
    }

    private fun ui(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            block()
        } else {
            main.post(block)
        }
    }

    /** 采集屏幕原始触摸坐标防窗口跟随漂移 */
    private inner class PetWebView(ctx: android.content.Context) : WebView(ctx) {
        override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
            val d = density()
            rawTouchX = ev.rawX / d
            rawTouchY = ev.rawY / d
            rawTouchTs = System.currentTimeMillis()
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE -> rawTouchDown = true
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    rawTouchDown = false
                    main.post {
                        try {
                            evaluateJavascript("window.__petNativeTouchEnd && window.__petNativeTouchEnd()", null)
                        } catch (_: Exception) {}
                    }
                }
            }
            return super.dispatchTouchEvent(ev)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    /** 桌宠常规窗口标志：不抢焦点、可超出屏幕边界、触摸不阻塞窗口外的应用 */
    private fun petFlags(): Int = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL

    override fun onCreate() {
        super.onCreate()
        running = true
        startForegroundNotification()
        wm = getSystemService(WINDOW_SERVICE) as WindowManager
        // 部分机型/系统组件被禁用时 PetWebView 构造会抛异常，
        // 这里兜住并停掉服务，避免整个进程闪退
        web = try {
            PetWebView(this)
        } catch (e: Exception) {
            running = false
            stopSelf()
            return
        }
        web.configurePetWebView(Color.TRANSPARENT)
        val density = resources.displayMetrics.density
        val width = (220 * density).toInt()
        val height = (520 * density).toInt()
        params = WindowManager.LayoutParams(
            width, height,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            petFlags(),
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = (40 * density).toInt()
            y = (160 * density).toInt()
        }
        web.webViewClient = petAssetWebViewClient(this)
        web.addJavascriptInterface(PetBridge(this, web, closeAction = null), "PetBridge")
        installImeWatcher()
        web.loadUrl("https://appassets.androidplatform.net/assets/pet/pet.html")
        root = FrameLayout(this)
        root.addView(web, FrameLayout.LayoutParams(width, height))
        try {
            wm.addView(root, params)
            // 必须挂在窗口根视图且 addView 之后：挂在未 attach 的 WebView 上
            // 监听进的是 floating observer，窗口的 internal insets 计算不一定走它
            installTouchRegionListener()
        } catch (e: Exception) {
            // 无悬浮窗权限等情况下 addView 抛错：停掉自己而不是崩溃，
            // 用户授权后从首页「启动悬浮桌宠」再拉起
            running = false
            stopSelf()
            return
        }
        audio = getSystemService(AUDIO_SERVICE) as AudioManager
        powerManager = getSystemService(POWER_SERVICE) as? PowerManager
        lastAudioPlaying = null
        main.postDelayed(audioTick, AUDIO_POLL_MS)
        registerBatteryWatcher()
    }

    /** 注册电池广播并延迟发一次基线（等 JS 监听就绪；前端首次采样不报插/拔，只低电量提醒一次） */
    private fun registerBatteryWatcher() {
        if (batteryReceiver != null) return
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                intent?.let { emitPowerState(it) }
            }
        }
        batteryReceiver = receiver
        try {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_POWER_CONNECTED)
                addAction(Intent.ACTION_POWER_DISCONNECTED)
                addAction(Intent.ACTION_BATTERY_CHANGED)
            }
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
            } else {
                registerReceiver(receiver, filter)
            }
        } catch (_: Exception) {
            batteryReceiver = null
            return
        }
        main.postDelayed({
            // 粘性广播取当前电量作基线；与注册时回调重复也无妨，前端去重跃迁
            try {
                registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
                    ?.let { emitPowerState(it) }
            } catch (_: Exception) {
            }
        }, 3000L)
    }

    private fun emitPowerState(intent: Intent) {
        if (!::web.isInitialized) return
        // 插拔广播不带电量 extras，回查粘性电量广播补 pct，ac 以本次动作为准
        val batt = if (intent.action == Intent.ACTION_BATTERY_CHANGED) intent else try {
            registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        } catch (_: Exception) {
            null
        }
        val level = batt?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batt?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val plugged = batt?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
        val status = batt?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val present = level >= 0 && scale > 0
        val ac = when (intent.action) {
            Intent.ACTION_POWER_CONNECTED -> true
            Intent.ACTION_POWER_DISCONNECTED -> false
            else -> plugged != 0
        }
        val payload = JSONObject()
            .put("present", present)
            .put("ac", ac)
            .put("charging", status == BatteryManager.BATTERY_STATUS_CHARGING)
            .put("pct", if (present) level * 100.0 / scale else JSONObject.NULL)
            .toString()
        if (payload == lastPowerPayload) return
        lastPowerPayload = payload
        PetBridge.emit(web, "power-state", payload)
    }

    /** 监听软键盘：键盘弹出时面板上移、桌宠自动让开，不会被输入法压住 */
    private fun installImeWatcher() {
        web.setOnApplyWindowInsetsListener { _, insets ->
            val ime = if (Build.VERSION.SDK_INT >= 30) {
                insets.getInsets(WindowInsets.Type.ime()).bottom
            } else {
                @Suppress("DEPRECATION")
                insets.systemWindowInsetBottom
            }
            onImeChanged(ime)
            insets
        }
    }

    private fun onImeChanged(ime: Int) {
        if (ime == imePx) return
        imePx = ime
        ui { applyImeState() }
    }

    private fun applyImeState() {
        val dm = resources.displayMetrics
        // 人物被键盘盖住时先收起来，键盘收起再放出来
        val covered = imePx > 0 && (params.y + params.height) > dm.heightPixels - imePx
        if (covered && !imeAutoHidden) {
            imeAutoHidden = true
            clearFeedForHidden() // 键盘盖住人物同隐藏口径：食物窗清场（feed6）
            if (!petHidden) web.visibility = View.GONE
        } else if (!covered && imeAutoHidden) {
            imeAutoHidden = false
            if (!petHidden) web.visibility = View.VISIBLE
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_RELOAD -> PetBridge.emit(web, "panel-cmd", "{\"cmd\":\"reload\"}")
            ACTION_BROADCAST -> {
                val ev = intent.getStringExtra("event") ?: ""
                val pl = intent.getStringExtra("payload") ?: "{}"
                if (ev.isNotEmpty()) PetBridge.emit(web, ev, pl)
            }
            ACTION_SHOW_PET -> {
                getSharedPreferences("pet", Context.MODE_PRIVATE)
                    .edit().putBoolean("user_closed", false).apply()
                showPet(true)
                PetBridge.emit(web, "panel-cmd", "{\"cmd\":\"set-hidden\",\"hidden\":false}")
            }
            ACTION_QUIT -> quit()
        }
        return START_STICKY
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
        running = false
        main.removeCallbacks(audioTick)
        batteryReceiver?.let {
            try {
                unregisterReceiver(it)
            } catch (_: Exception) {
            }
        }
        batteryReceiver = null
        lastPowerPayload = null
        super.onDestroy()
        // onCreate 可能在创建 WebView / startForeground 阶段就失败（部分机型
        // WebView 被禁用/无悬浮窗权限），此时 web、wm 仍是未初始化的 lateinit，
        // 直接访问会抛 UninitializedPropertyAccessException，把"启动失败"变成闪退
        feedGen++
        if (::wm.isInitialized) clearFeedWindowsOnMain()
        feedBitmaps.clear()
        if (::web.isInitialized) {
            if (::root.isInitialized) {
                try {
                    wm.removeView(root)
                } catch (e: Exception) {
                    // 忽略
                }
            } else if (::wm.isInitialized) {
                try {
                    wm.removeView(web)
                } catch (e: Exception) {
                    // 忽略
                }
            }
            try {
                web.destroy()
            } catch (e: Exception) {
                // 忽略
            }
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // 竖屏切横屏后，WindowManager 仍按旧方向锚定悬浮窗，
        // 窗口可能被挤到屏幕角落（看起来像是卡住/消失）。
        // 这里先按当前参数重新 apply 一次，随后前端会用新视口尺寸重新下发矩形。
        ui {
            applyParamsNow()
            // 食物小窗按归一化落点随新屏幕尺寸重排（拖动中的不抢，判定中心前端低频补发）
            val dm = resources.displayMetrics
            for (w in feedWindows.values.toList()) {
                if (w.dragging) continue
                w.targetCx = w.item.normX * dm.widthPixels
                w.targetCy = w.item.normY * dm.heightPixels
                w.flightDone = true
                w.place(w.targetCx, w.targetCy, w.item.sizeDp * density())
                try { wm.updateViewLayout(w.view, w.params) } catch (_: Exception) {}
            }
            updateFeedHint()
            // 悬浮窗尺寸不随屏幕旋转变化，WebView 不会收到 resize，
            // 显式通知前端重新夹取坐标，避免旋转后人物卡在屏幕外
            try {
                web.evaluateJavascript(
                    "window.__petViewportChanged && window.__petViewportChanged()",
                    null
                )
            } catch (e: Exception) {
                // 忽略
            }
        }
    }

    /** 前端命中掩膜（w×h 网格，字节值 0/1）→ 窗口可触摸区域；窗口本身尺寸位置不变 */
    fun setHitMask(w: Int, h: Int, cells: String) {
        if (w <= 0 || h <= 0 || cells.length < w * h) return
        val bytes = ByteArray(w * h)
        for (i in 0 until w * h) bytes[i] = if (cells[i].code != 0) 1 else 0
        val reg = synchronized(this) {
            hitMaskW = w
            hitMaskH = h
            hitMaskCells = bytes
            if (!running) return@synchronized null
            Pair(currentTouchDims(), density())
        }
        val built = if (reg != null) buildTouchRegion(bytes, w, h, reg.first, reg.second) else null
        synchronized(this) {
            if (!running) return
            touchRegion = built
        }
        main.post {
            try {
                if (touchRegionApi && ::root.isInitialized) root.requestLayout()
            } catch (_: Exception) {
            }
        }
    }

    private fun density(): Float =
        resources.displayMetrics.density.let { if (it > 0f) it else 1f }

    /** 触摸区换算尺寸：画布/裁切恒 >0（初值与 setWindowRect/setCropRect 钳制保证），无 fallback */
    private fun currentTouchDims(): IntArray =
        intArrayOf(canvasW, canvasH, cropW, cropH, cropX, cropY)

    private fun buildTouchRegion(
        cells: ByteArray, w: Int, h: Int, dims: IntArray, d: Float
    ): Region? {
        val cwDp = dims[0]; val chDp = dims[1]; val cW = dims[2]; val cH = dims[3]
        val cx = dims[4]; val cy = dims[5]
        val winW = kotlin.math.round(cW * d).toInt()
        val winH = kotlin.math.round(cH * d).toInt()
        if (winW <= 0 || winH <= 0) return null
        val cw = cwDp * d; val ch = chDp * d
        val offX = cx * d; val offY = cy * d
        val reg = Region()
        var any = false
        for (r in 0 until h) {
            val base = r * w
            var c = 0
            while (c < w) {
                if (cells[base + c].toInt() == 0) { c++; continue }
                val c0 = c
                while (c < w && cells[base + c].toInt() != 0) c++
                val l = kotlin.math.max(0, kotlin.math.floor(c0 * cw / w - offX).toInt() - 1)
                val rr = kotlin.math.min(winW, kotlin.math.ceil(c * cw / w - offX).toInt() + 1)
                val t = kotlin.math.max(0, kotlin.math.floor(r * ch / h - offY).toInt() - 1)
                val b = kotlin.math.min(winH, kotlin.math.ceil((r + 1) * ch / h - offY).toInt() + 1)
                if (rr > l && b > t) {
                    @Suppress("DEPRECATION")
                    reg.op(l, t, rr, b, Region.Op.UNION)
                    any = true
                }
            }
        }
        return if (any) reg else null
    }

    /** 掩膜网格 → 窗口坐标系的可触摸 Region（先按画布比例缩放到像素，再减去裁切偏移） */
    private fun rebuildTouchRegionLocked() {
        if (!running) return
        val cells = hitMaskCells
        val w = hitMaskW
        val h = hitMaskH
        if (cells == null || w <= 0 || h <= 0) {
            touchRegion = null
            return
        }
        touchRegion = buildTouchRegion(cells, w, h, currentTouchDims(), density())
    }

    /** 反射注册隐藏 API OnComputeInternalInsetsListener：把窗口可触摸区域收缩为人物像素范围，
     *  窗口内其余透明区域完全不挡下层应用（触摸直接落到桌面/其他 App） */
    /** OnComputeInternalInsetsListener 整套是 @hide 隐藏 API，Android 9+ 反射访问会被
     *  hidden API 策略拦截（getMethod/getField 直接抛错），旧代码 catch 后静默退回
     *  整窗可触摸——这正是「边缘透明区点不穿」的根因。先用 meta-reflection 仅给
     *  ViewTreeObserver 申请豁免（不加全局 "L" 前缀）。 */
    private fun exemptHiddenApi() {
        try {
            val forName = Class::class.java.getDeclaredMethod("forName", String::class.java)
            val getDeclaredMethod = Class::class.java.getDeclaredMethod(
                "getDeclaredMethod", String::class.java, arrayOf<Class<*>>()::class.java)
            val vmRuntimeCls = forName.invoke(null, "dalvik.system.VMRuntime") as Class<*>
            val getRuntime = getDeclaredMethod.invoke(
                vmRuntimeCls, "getRuntime", arrayOf<Class<*>>()) as java.lang.reflect.Method
            val setExemptions = getDeclaredMethod.invoke(
                vmRuntimeCls, "setHiddenApiExemptions",
                arrayOf<Class<*>>(Array<String>::class.java)) as java.lang.reflect.Method
            // 前缀不能带结尾分号：InternalInsetsInfo / OnComputeInternalInsetsListener 是
            // 嵌套类，签名是 Landroid/view/ViewTreeObserver$Xxx;，带 ';' 的前缀匹配不到。
            // 仅豁免 ViewTreeObserver，不申请全局 "L"。
            setExemptions.invoke(
                getRuntime.invoke(null),
                arrayOf("Landroid/view/ViewTreeObserver"))
        } catch (_: Throwable) {
            // 个别 ROM 连豁免也拦：保持原回退（整窗可触摸），不影响其他功能
        }
    }

    private fun installTouchRegionListener(): Boolean {
        exemptHiddenApi()
        try {
            val vtoCls = Class.forName("android.view.ViewTreeObserver")
            val listenerCls = Class.forName("android.view.ViewTreeObserver\$OnComputeInternalInsetsListener")
            val infoCls = Class.forName("android.view.ViewTreeObserver\$InternalInsetsInfo")
            val addM = vtoCls.getMethod("addOnComputeInternalInsetsListener", listenerCls)
            val setInsetsM = infoCls.getMethod("setTouchableInsets", Int::class.javaPrimitiveType)
            val regionField = infoCls.getField("touchableRegion")
            val listener = java.lang.reflect.InvocationHandler { proxy, method, args ->
                // Proxy 的 equals/hashCode/toString 必须给真值：返回 null 会在
                // 监听列表的集合操作里 NPE，把监听悄悄弄失效
                when (method?.name) {
                    "hashCode" -> return@InvocationHandler System.identityHashCode(proxy)
                    "equals" -> return@InvocationHandler proxy === args?.firstOrNull()
                    "toString" -> return@InvocationHandler "PetTouchRegionListener"
                }
                if (method != null && method.name == "onComputeInternalInsets"
                    && args != null && args.isNotEmpty()) {
                    try {
                        val info = args[0]
                        val reg = touchRegion
                        if (reg != null && !reg.isEmpty) {
                            (regionField.get(info) as? Region)?.set(reg)
                            setInsetsM.invoke(info, 3) // TOUCHABLE_INSETS_REGION
                        } else {
                            setInsetsM.invoke(info, 0) // TOUCHABLE_INSETS_FRAME
                        }
                    } catch (_: Throwable) {
                    }
                }
                null
            }
            val proxy = java.lang.reflect.Proxy.newProxyInstance(
                listenerCls.classLoader, arrayOf(listenerCls), listener)
            addM.invoke(root.viewTreeObserver, proxy)
            touchRegionApi = true
            return true
        } catch (_: Throwable) {
            // 部分系统/机型屏蔽隐藏 API：退回整窗可触摸（不影响其他功能）
            touchRegionApi = false
            return false
        }
    }

    // ---------- 喂食散落（feed5）：每件食物一个独立小悬浮窗，窗口即食物大小 ----------
    // 食物外没有窗口、天然穿透到下层应用/桌宠，不依赖隐藏 API TouchableRegion
    // （feed4 全屏食物层靠它穿透，实机 touchRegionApi 不可用仍回退画布内散落，已删除）。
    // 桌宠自身透明区穿透仍走上面的命中掩膜，不受影响。
    private class FeedItem(
        val id: Int, var kind: String,
        var normX: Float, var normY: Float, // 屏幕归一化中心（落点，拖动后更新）
        var sizeDp: Float
    )
    private class FeedSpec(val item: FeedItem, val ageMs: Long)

    private inner class FeedWindow(val item: FeedItem) {
        lateinit var view: FeedItemView
        lateinit var params: WindowManager.LayoutParams
        var targetCx = 0f // 落点中心 px
        var targetCy = 0f
        var startCx = 0f // 喷出起点（身体中心）px
        var startCy = 0f
        var bornMs = 0L
        var flightDone = true
        var dragging = false
        fun centerX(): Float = params.x + params.width / 2f
        fun centerY(): Float = params.y + params.height / 2f
        fun place(cx: Float, cy: Float, sizePx: Float) {
            val s = maxOf(1, kotlin.math.round(sizePx).toInt())
            params.width = s
            params.height = s
            params.x = kotlin.math.round(cx - s / 2f).toInt()
            params.y = kotlin.math.round(cy - s / 2f).toInt()
        }
    }

    private val feedWindows = LinkedHashMap<Int, FeedWindow>()
    private val feedBitmaps = ConcurrentHashMap<String, Bitmap>()
    private var feedPetX = 0f // dp
    private var feedPetY = 0f
    private var feedPetR = 0f
    private var feedHintText = ""
    private var feedHintView: TextView? = null
    private var feedHintParams: WindowManager.LayoutParams? = null
    private var draggingFeed: FeedWindow? = null
    @Volatile private var feedGen = 0
    // 极端个数分批建窗（feed6）：>FEED_SYNC_MAX 件时每帧建一批，gen 变化即中止，
    // 超时/隐藏/关开关的清场能打断建窗，主线程不冻结不 ANR；个数上限仍用户自设不钳
    private val feedBuildQueue = ArrayDeque<FeedSpec>()
    private var feedBuildGen = -1
    private var feedBuildTotal = 0

    private fun feedOverlayParams(w: Int, h: Int, touchable: Boolean = true) =
        WindowManager.LayoutParams(
            w, h,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                (if (touchable) 0 else WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE),
            PixelFormat.TRANSLUCENT
        ).apply { gravity = Gravity.TOP or Gravity.START }

    private fun overPet(w: FeedWindow): Boolean {
        if (feedPetR <= 0f) return false
        val d = density()
        return kotlin.math.hypot(w.centerX() - feedPetX * d, w.centerY() - feedPetY * d) <= feedPetR * d
    }

    private inner class FeedItemView(private val win: FeedWindow) : View(this@PetOverlayService) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        private var downRawX = 0f
        private var downRawY = 0f
        private var downWinX = 0
        private var downWinY = 0

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val bmp = feedBitmaps[win.item.kind]
            if (bmp != null) {
                canvas.drawBitmap(bmp, null, RectF(0f, 0f, width.toFloat(), height.toFloat()), paint)
            } else {
                paint.color = 0xFFF2A541.toInt()
                canvas.drawCircle(width / 2f, height / 2f, minOf(width, height) / 2f, paint)
            }
        }

        override fun onTouchEvent(ev: MotionEvent): Boolean {
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    // 抓住即停喷出动画并恢复食物原大小，拖动直接移动本窗口
                    win.dragging = true
                    win.flightDone = true
                    draggingFeed = win
                    win.place(win.centerX(), win.centerY(), win.item.sizeDp * density())
                    try { wm.updateViewLayout(this, win.params) } catch (_: Exception) {}
                    downRawX = ev.rawX
                    downRawY = ev.rawY
                    downWinX = win.params.x
                    downWinY = win.params.y
                    updateFeedHint()
                    return true
                }
                MotionEvent.ACTION_MOVE -> {
                    if (!win.dragging) return false
                    val dm = resources.displayMetrics
                    val halfW = win.params.width / 2f
                    val halfH = win.params.height / 2f
                    win.params.x = kotlin.math.round(downWinX + ev.rawX - downRawX).toInt()
                        .coerceIn(
                            kotlin.math.round(0.02f * dm.widthPixels - halfW).toInt(),
                            kotlin.math.round(0.98f * dm.widthPixels - halfW).toInt()
                        )
                    win.params.y = kotlin.math.round(downWinY + ev.rawY - downRawY).toInt()
                        .coerceIn(
                            kotlin.math.round(0.02f * dm.heightPixels - halfH).toInt(),
                            kotlin.math.round(0.98f * dm.heightPixels - halfH).toInt()
                        )
                    try { wm.updateViewLayout(this, win.params) } catch (_: Exception) {}
                    if (dm.widthPixels > 0) win.item.normX = win.centerX() / dm.widthPixels
                    if (dm.heightPixels > 0) win.item.normY = win.centerY() / dm.heightPixels
                    win.targetCx = win.centerX()
                    win.targetCy = win.centerY()
                    updateFeedHint()
                    return true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    val wasDragging = win.dragging
                    win.dragging = false
                    if (draggingFeed === win) {
                        draggingFeed = null
                        hideFeedHint()
                    }
                    if (wasDragging && ev.actionMasked == MotionEvent.ACTION_UP && overPet(win)) {
                        // 喂到身体：先本地移除防重复触发，再回调前端结算计数/台词/清场
                        removeFeedWindow(win)
                        try {
                            web.evaluateJavascript(
                                "window.__petFeedDrop && window.__petFeedDrop(${win.item.id})", null)
                        } catch (_: Exception) {}
                    }
                    // 没喂到：窗口停在松手处、其余不动，只有喂完/超时/关开关才清场
                    if (draggingFeed != null) updateFeedHint()
                    return wasDragging
                }
            }
            return super.onTouchEvent(ev)
        }
    }

    /** 喷出动画：食物窗从身体中心飞到落点 0.45 秒 ease-out，与桌面/画布版同口径 */
    private val feedFlightTick = object : Runnable {
        override fun run() {
            if (!running) return
            val nowMs = System.currentTimeMillis()
            var animating = false
            for (w in feedWindows.values.toList()) {
                if (w.flightDone || w.dragging) continue
                val k = ((nowMs - w.bornMs) / 450f).coerceIn(0f, 1f)
                val e = 1 - (1 - k) * (1 - k)
                w.place(
                    w.startCx + (w.targetCx - w.startCx) * e,
                    w.startCy + (w.targetCy - w.startCy) * e,
                    w.item.sizeDp * density() * (0.5f + 0.5f * e)
                )
                try { wm.updateViewLayout(w.view, w.params) } catch (_: Exception) {}
                if (k >= 1f) w.flightDone = true else animating = true
            }
            if (animating) main.postDelayed(this, 16L)
        }
    }

    /** 「爸爸喂我」提示小窗：只在拖着食物到身上时显示，本身不吃触摸 */
    private fun updateFeedHint() {
        val w = draggingFeed
        if (w == null || feedHintText.isEmpty() || !overPet(w)) {
            hideFeedHint()
            return
        }
        val d = density()
        val dm = resources.displayMetrics
        val view = feedHintView ?: TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 15f
            gravity = Gravity.CENTER
            setPadding(
                kotlin.math.round(14 * d).toInt(), kotlin.math.round(7 * d).toInt(),
                kotlin.math.round(14 * d).toInt(), kotlin.math.round(7 * d).toInt()
            )
            background = GradientDrawable().apply {
                cornerRadius = 999f
                setColor(0xE63A2C22.toInt())
            }
        }.also { feedHintView = it }
        if (view.text.toString() != feedHintText) view.text = feedHintText
        view.measure(
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        )
        val hw = maxOf(1, view.measuredWidth)
        val hh = maxOf(1, view.measuredHeight)
        val margin = kotlin.math.round(4 * d).toInt()
        val params = feedHintParams ?: feedOverlayParams(hw, hh, touchable = false)
            .also { feedHintParams = it }
        params.width = hw
        params.height = hh
        params.x = kotlin.math.round(feedPetX * d - hw / 2f).toInt()
            .coerceIn(margin, maxOf(margin, dm.widthPixels - hw - margin))
        params.y = kotlin.math.round(feedPetY * d - feedPetR * d - hh - 8 * d).toInt()
            .coerceAtLeast(margin)
        try {
            if (view.parent == null) wm.addView(view, params) else wm.updateViewLayout(view, params)
        } catch (e: Exception) {
            Log.w("DaZhuangFeed", "hint window failed: ${e.message}")
            hideFeedHint()
        }
    }

    private fun hideFeedHint() {
        val view = feedHintView ?: return
        if (view.parent != null) {
            try { wm.removeView(view) } catch (_: Exception) {}
        }
    }

    private fun removeFeedWindow(w: FeedWindow) {
        feedWindows.remove(w.item.id)
        if (draggingFeed === w) {
            draggingFeed = null
            hideFeedHint()
        }
        try { wm.removeView(w.view) } catch (_: Exception) {}
    }

    private fun clearFeedWindowsOnMain() {
        main.removeCallbacks(feedFlightTick)
        main.removeCallbacks(feedBuildTick)
        feedBuildQueue.clear()
        for (w in feedWindows.values.toList()) {
            try { wm.removeView(w.view) } catch (_: Exception) {}
        }
        feedWindows.clear()
        draggingFeed = null
        hideFeedHint()
    }

    /** 隐藏/键盘收起时清食物窗并同步前端中止本局（feed6）：不结算不计数，
     *  恢复不续局，间隔从中止重计（口径在 feed_logic）。主线程调用。 */
    private fun clearFeedForHidden() {
        if (feedWindows.isEmpty() && feedBuildQueue.isEmpty()) return
        feedGen++
        clearFeedWindowsOnMain()
        notifyFeedAbort()
    }

    private fun notifyFeedAbort() {
        if (!::web.isInitialized) return
        try {
            web.evaluateJavascript("window.__petFeedAbort && window.__petFeedAbort()", null)
        } catch (_: Exception) {}
    }

    private fun feedFail(reason: String): Boolean {
        lastFeedError = reason
        Log.w("DaZhuangFeed", "feedScreenShow unavailable: $reason")
        return false
    }

    /** 前端下发一局食物（JSON）：每件食物建/更新独立小窗。
     *  仅服务未运行/无悬浮窗权限/数据无效/建窗失败等确不可用时返回 false，前端退回画布；
     *  原因记 lastFeedError + 日志。不再因 TouchableRegion 隐藏 API 不可用回退。 */
    fun feedScreenShow(json: String): Boolean {
        if (!running) return feedFail("not-running")
        if (!Settings.canDrawOverlays(this)) return feedFail("no-overlay-permission")
        val obj = try { JSONObject(json) } catch (e: Exception) {
            return feedFail("bad-json: ${e.message}")
        }
        val arr = obj.optJSONArray("items") ?: return feedFail("no-items")
        if (arr.length() == 0) {
            feedScreenClear()
            lastFeedError = null
            return true
        }
        val pet = obj.optJSONObject("pet")
        val petX = pet?.optDouble("x", 0.0)?.toFloat() ?: feedPetX
        val petY = pet?.optDouble("y", 0.0)?.toFloat() ?: feedPetY
        val petR = pet?.optDouble("r", 0.0)?.toFloat() ?: feedPetR
        val hint = obj.optString("hint", "")
        val images = obj.optJSONObject("images")
        if (images != null) {
            val keys = images.keys()
            while (keys.hasNext()) {
                val kind = keys.next()
                val b64 = images.optString(kind, "").substringAfter("base64,", "")
                if (b64.isEmpty()) continue
                try {
                    val bytes = Base64.decode(b64, Base64.DEFAULT)
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                        ?.let { feedBitmaps[kind] = it }
                } catch (_: Exception) {}
            }
        }
        val specs = ArrayList<FeedSpec>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            specs.add(
                FeedSpec(
                    FeedItem(
                        o.optInt("id", i), o.optString("kind", ""),
                        o.optDouble("x", 0.5).toFloat().coerceIn(0.02f, 0.98f),
                        o.optDouble("y", 0.5).toFloat().coerceIn(0.02f, 0.98f),
                        o.optDouble("size", 64.0).toFloat().coerceIn(40f, 96f)
                    ),
                    // age 是食物已存在秒数（前端 performance 时钟），换算毫秒做喷出动画
                    (o.optDouble("age", 1.0) * 1000).toLong().coerceIn(0, 450)
                )
            )
        }
        if (specs.isEmpty()) return feedFail("no-items")
        val gen = ++feedGen
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return applyFeedShowOnMain(specs, petX, petY, petR, hint, gen)
        }
        // 桥线程同步等主线程建窗结果：建不成如实返回 false 让前端退回画布，
        // 不像 feed4 异步 addView 失败也报成功、食物凭空消失。超时则作废本次并清窗防双份。
        var ok = false
        val latch = CountDownLatch(1)
        main.post {
            try {
                ok = if (gen == feedGen && running) {
                    applyFeedShowOnMain(specs, petX, petY, petR, hint, gen)
                } else {
                    feedFail("superseded")
                }
            } finally {
                latch.countDown()
            }
        }
        if (!latch.await(1000L, TimeUnit.MILLISECONDS)) {
            feedGen++
            main.post { clearFeedWindowsOnMain() }
            return feedFail("show-timeout")
        }
        return ok
    }

    /** 单件食物建/更新窗：已存在的 id 保位置（拖过的不被重发打回原点），新 id 喷出。 */
    private fun applyFeedSpec(spec: FeedSpec, dm: android.util.DisplayMetrics, d: Float, nowMs: Long) {
        val existing = feedWindows[spec.item.id]
        if (existing != null) {
            existing.item.kind = spec.item.kind
            existing.item.sizeDp = spec.item.sizeDp
            if (existing.flightDone || existing.dragging) {
                existing.targetCx = existing.centerX()
                existing.targetCy = existing.centerY()
                existing.place(existing.centerX(), existing.centerY(), existing.item.sizeDp * d)
                wm.updateViewLayout(existing.view, existing.params)
            }
            existing.view.invalidate()
        } else {
            val w = FeedWindow(spec.item)
            w.targetCx = spec.item.normX * dm.widthPixels
            w.targetCy = spec.item.normY * dm.heightPixels
            w.startCx = feedPetX * d
            w.startCy = feedPetY * d
            w.bornMs = nowMs - spec.ageMs
            w.flightDone = spec.ageMs >= 450L
            w.view = FeedItemView(w)
            w.params = feedOverlayParams(1, 1)
            val k = (spec.ageMs / 450f).coerceIn(0f, 1f)
            val e = 1 - (1 - k) * (1 - k)
            w.place(
                w.startCx + (w.targetCx - w.startCx) * e,
                w.startCy + (w.targetCy - w.startCy) * e,
                w.item.sizeDp * d * (0.5f + 0.5f * e)
            )
            wm.addView(w.view, w.params)
            feedWindows[w.item.id] = w
        }
    }

    private fun finishFeedShow() {
        lastFeedError = null
        if (feedWindows.values.any { !it.flightDone && !it.dragging }) {
            main.removeCallbacks(feedFlightTick)
            main.post(feedFlightTick)
        }
        updateFeedHint()
    }

    /** 极端个数分批建窗（feed6）：每帧一批、批间查 gen，超时/隐藏/关开关清场
     *  （feedGen++）即中止剩余建窗；建窗失败整局清掉并通知前端中止，不双份。 */
    private val feedBuildTick = object : Runnable {
        override fun run() {
            if (feedBuildGen != feedGen || !running) {
                feedBuildQueue.clear()
                return
            }
            val dm = resources.displayMetrics
            val d = density()
            val nowMs = System.currentTimeMillis()
            var n = 0
            try {
                while (feedBuildQueue.isNotEmpty() && n < FEED_BUILD_BATCH) {
                    if (feedBuildGen != feedGen) { feedBuildQueue.clear(); return }
                    applyFeedSpec(feedBuildQueue.removeFirst(), dm, d, nowMs)
                    n++
                }
            } catch (e: Exception) {
                feedBuildQueue.clear()
                clearFeedWindowsOnMain()
                feedFail("addView: ${e.javaClass.simpleName}: ${e.message}")
                notifyFeedAbort()
                return
            }
            if (feedBuildQueue.isNotEmpty()) {
                Log.i("DaZhuangFeed", "feed build ${feedBuildTotal - feedBuildQueue.size}/$feedBuildTotal")
                main.postDelayed(this, 16L)
            } else {
                Log.i("DaZhuangFeed", "feed build done $feedBuildTotal")
                finishFeedShow()
            }
        }
    }

    /** 主线程建/更新食物窗：不在名单里的移除（已喂掉的）。常规个数同步建完、
     *  失败返回 false 前端退回画布；极端个数（>FEED_SYNC_MAX）分批异步建、
     *  先返回 true 受理，失败清场+通知前端中止本局（不退画布防 1000 件挤盒内）。 */
    private fun applyFeedShowOnMain(
        specs: List<FeedSpec>, petX: Float, petY: Float, petR: Float, hint: String, gen: Int
    ): Boolean {
        feedPetX = petX
        feedPetY = petY
        feedPetR = petR
        feedHintText = hint
        val dm = resources.displayMetrics
        val d = density()
        val keepIds = specs.mapTo(HashSet()) { it.item.id }
        for (w in feedWindows.values.toList()) {
            if (w.item.id !in keepIds) removeFeedWindow(w)
        }
        main.removeCallbacks(feedBuildTick)
        feedBuildQueue.clear()
        if (specs.size > FEED_SYNC_MAX) {
            feedBuildGen = gen
            feedBuildTotal = specs.size
            feedBuildQueue.addAll(specs)
            lastFeedError = null
            feedBuildTick.run() // 首批立即建，其余每帧一批
            return true
        }
        val nowMs = System.currentTimeMillis()
        try {
            for (spec in specs) applyFeedSpec(spec, dm, d, nowMs)
        } catch (e: Exception) {
            clearFeedWindowsOnMain()
            return feedFail("addView: ${e.javaClass.simpleName}: ${e.message}")
        }
        finishFeedShow()
        return true
    }

    /** 桌宠移动/旋转后更新喂食判定中心（dp，低频）；拖动中提示跟随 */
    fun feedScreenPet(x: Int, y: Int, r: Int) {
        feedPetX = x.toFloat()
        feedPetY = y.toFloat()
        feedPetR = r.toFloat()
        if (draggingFeed != null) main.post { updateFeedHint() }
    }

    /** 清场：移除全部食物窗与提示窗，桌宠原悬浮窗全程未动、天然恢复 */
    fun feedScreenClear() {
        feedGen++
        ui { clearFeedWindowsOnMain() }
    }

    /** 前端下发静态裁切矩形（相对画布左上角，逻辑 dp）：窗口收缩到该区域，透明留白不挡点击。
     *  只在换缩放/换皮肤/换角色时变化，换动作/换帧窗口尺寸不变 */
    fun setCropRect(x: Int, y: Int, w: Int, h: Int) {
        synchronized(this) {
            if (!running) return
            cropX = kotlin.math.max(0, x)
            cropY = kotlin.math.max(0, y)
            cropW = kotlin.math.max(1, w)
            cropH = kotlin.math.max(1, h)
            rebuildTouchRegionLocked()
            scheduleLayoutUpdate()
        }
        main.post {
            try {
                if (touchRegionApi && ::root.isInitialized) root.requestLayout()
            } catch (_: Exception) {
            }
        }
    }

    fun setWindowRect(xIn: Int, yIn: Int, wIn: Int, hIn: Int) {
        val dm = resources.displayMetrics
        val d0 = if (dm.density > 0f) dm.density else 1f
        val sw = (dm.widthPixels / d0).toInt()
        val sh = (dm.heightPixels / d0).toInt()
        val w = wIn.coerceIn(16, maxOf(16, sw * 2))
        val h = hIn.coerceIn(16, maxOf(16, sh * 2))
        val x = xIn.coerceIn(-sw, sw * 2)
        val y = yIn.coerceIn(-sh, sh * 2)
        // 桥线程只更新几何字段并排一个 main post（scheduleLayoutUpdate），不再 ui{} 叠一层
        synchronized(this) {
            if (!running) return
            canvasX = x
            canvasY = y
            canvasW = w
            canvasH = h
            rebuildTouchRegionLocked()
            scheduleLayoutUpdate()
        }
    }

    fun showPet(show: Boolean) {
        ui {
            if (!running) return@ui
            petHidden = !show
            if (show) imeAutoHidden = false
            applyOverlayVisibility()
        }
    }

    fun installApk(path: String): Boolean {
        return try {
            val file = java.io.File(path)
            if (!file.isFile) return false
            val uri = androidx.core.content.FileProvider.getUriForFile(
                this, "$packageName.fileprovider", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
            true
        } catch (e: Exception) {
            false
        }
    }

    fun quit() {
        // 用户主动退出：记下状态，打开 APP 首页时不自动复活
        getSharedPreferences("pet", Context.MODE_PRIVATE)
            .edit().putBoolean("user_closed", true).apply()
        // 「退出」语义是退出整个程序，不只是停掉悬浮服务：
        // 设置页是独立 Activity、首页也还存活，只 stopSelf 会留下一个还在运行的壳。
        // 先走正常 onDestroy 释放悬浮窗，再结束进程，所有 Activity 随进程一起退出。
        stopSelf()
        main.postDelayed({
            android.os.Process.killProcess(android.os.Process.myPid())
        }, 200L)
    }

    companion object {
        const val ACTION_RELOAD = "com.dazhuang.pet.RELOAD"
        const val ACTION_BROADCAST = "com.dazhuang.pet.BROADCAST"
        const val ACTION_SHOW_PET = "com.dazhuang.pet.SHOW_PET"
        const val ACTION_QUIT = "com.dazhuang.pet.QUIT"

        const val AUDIO_POLL_MS = 500L

        // 喂食建窗（feed6）：常规个数同步建、极端个数分批异步建防主线程冻结/ANR
        const val FEED_SYNC_MAX = 64
        const val FEED_BUILD_BATCH = 24

        @Volatile
        var running = false
            private set

        /** feedScreenShow 最近一次不可用原因（成功清 null），供诊断回退画布的原因 */
        @Volatile
        var lastFeedError: String? = null
            private set

        @Volatile private var rawTouchX = Float.NaN
        @Volatile private var rawTouchY = Float.NaN
        @Volatile private var rawTouchDown = false
        @Volatile private var rawTouchTs = 0L

        fun getRawTouchJson(): String {
            val o = JSONObject()
                .put("down", rawTouchDown)
                .put("ts", rawTouchTs)
            val x = rawTouchX
            val y = rawTouchY
            if (!x.isNaN() && !x.isInfinite()) o.put("x", x.toDouble())
            if (!y.isNaN() && !y.isInfinite()) o.put("y", y.toDouble())
            return o.toString()
        }

        fun requestReload(ctx: Context) {
            if (!running) return
            try {
                ctx.startService(Intent(ctx, PetOverlayService::class.java)
                    .setAction(ACTION_RELOAD))
            } catch (_: Exception) {}
        }

        /** 设置页（独立 WebView）把自己的命令转给悬浮桌宠，避免改完不生效 */
        fun broadcast(ctx: Context, event: String, payload: String) {
            if (!running) return
            try {
                ctx.startService(Intent(ctx, PetOverlayService::class.java)
                    .setAction(ACTION_BROADCAST)
                    .putExtra("event", event)
                    .putExtra("payload", payload))
            } catch (_: Exception) {}
        }

    }
}
