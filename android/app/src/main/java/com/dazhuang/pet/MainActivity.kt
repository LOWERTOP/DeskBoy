package com.dazhuang.pet

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Switch
import android.widget.TextView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

/**
 * APP 首页：把桌宠大小与各类常用配置固定放在首页，不再依赖长按桌宠唤出的面板。
 * 首页整体可滚动，任何屏幕尺寸下都不会出现内容超出/裁切。
 */
class MainActivity : Activity() {
    private val prefs by lazy { getSharedPreferences("pet", Context.MODE_PRIVATE) }
    private lateinit var configHost: LinearLayout
    private var scaleLabel: TextView? = null

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(Color.rgb(246, 248, 252))
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(18), dp(18), dp(26))
        }
        scroll.addView(root, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        setContentView(scroll)

        root.addView(TextView(this).apply {
            text = "大壮桌宠 · 安卓版"
            textSize = 21f
            setTextColor(Color.rgb(30, 41, 59))
        })
        root.addView(TextView(this).apply {
            text = "桌宠以悬浮窗形式常驻桌面；下面的配置随时可调，不需要长按桌宠。"
            textSize = 13f
            setTextColor(Color.rgb(100, 116, 139))
            setPadding(0, dp(6), 0, dp(14))
        })

        configHost = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(configHost)

        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this,
                arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        if (Settings.canDrawOverlays(this)) {
            // 打开 APP 首页即确保桌宠在显示状态（之前可能被「隐藏桌宠」收起来了）
            ContextCompat.startForegroundService(this,
                Intent(this, PetOverlayService::class.java)
                    .setAction(PetOverlayService.ACTION_SHOW_PET))
        }
    }

    override fun onResume() {
        super.onResume()
        rebuild()
    }

    // ---------- 首页 UI ----------
    private fun rebuild() {
        configHost.removeAllViews()
        val p = readPet()

        // 桌宠大小
        val sizeCard = card("桌宠大小")
        scaleLabel = TextView(this).apply {
            text = p.scalePct.toString() + "%"
            textSize = 13f
            setTextColor(Color.rgb(37, 99, 235))
            gravity = Gravity.END
        }
        val scaleHead = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        scaleHead.addView(TextView(this).apply {
            text = "拖动滑杆调整桌宠大小"
            textSize = 13f
            setTextColor(Color.rgb(100, 116, 139))
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        scaleHead.addView(scaleLabel)
        val seek = SeekBar(this).apply {
            max = 385
            progress = (p.scalePct - 15).coerceIn(0, 385)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, value: Int, fromUser: Boolean) {
                    scaleLabel?.text = (value + 15).toString() + "%"
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {}
                override fun onStopTrackingTouch(sb: SeekBar?) {
                    val pct = (sb?.progress ?: 0) + 15
                    writePet("scale", String.format(java.util.Locale.US, "%.3f", pct / 100.0))
                }
            })
        }
        sizeCard.addView(scaleHead)
        sizeCard.addView(seek)
        configHost.addView(sizeCard)

        // 常用开关
        val box = card("常用配置")
        switchRow(box, "顺序播放", "按动作列表顺序循环，关闭则随机", p.seq) {
            writePet("seq", if (it) "1" else "0")
        }
        switchRow(box, "长按打开面板", "长按桌宠也能打开完整设置面板", p.rightClick) {
            writePet("right_click", if (it) "1" else "0")
        }
        switchRow(box, "剪贴板提醒", "复制内容后点桌宠即可加提醒", p.clip) {
            writePet("clip", if (it) "1" else "0")
        }
        switchRow(box, "听歌检测", "有声音时自动戴耳机", p.music) {
            writePet("music", if (it) "1" else "0")
        }
        switchRow(box, "记住位置", "下次启动回到上次的位置", p.remember) {
            writePet("remember", if (it) "1" else "0")
        }
        configHost.addView(box)

        // 操作
        val act = card("操作")
        act.addView(button("启动悬浮桌宠", true) {
            if (!Settings.canDrawOverlays(this)) {
                startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName")))
            } else {
                // 带动作启动：已经在运行时会顺手把被隐藏的桌宠显示回来
                ContextCompat.startForegroundService(this,
                    Intent(this, PetOverlayService::class.java)
                        .setAction(PetOverlayService.ACTION_SHOW_PET))
            }
        })
        act.addView(button("打开完整设置面板", false) {
            if (!Settings.canDrawOverlays(this)) {
                startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName")))
                return@button
            }
            if (PetOverlayService.running) {
                PetOverlayService.requestOpenPanel(this, "home")
            } else {
                ContextCompat.startForegroundService(this,
                    Intent(this, PetOverlayService::class.java))
                handler.postDelayed({
                    PetOverlayService.requestOpenPanel(this, "home")
                }, 1200)
            }
            moveTaskToBack(true)
        })
        act.addView(button("关闭悬浮桌宠", false) {
            stopService(Intent(this, PetOverlayService::class.java))
        })
        configHost.addView(act)
    }

    private val handler = android.os.Handler(android.os.Looper.getMainLooper())

    private fun card(title: String): LinearLayout {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = GradientDrawable().apply {
                cornerRadius = dp(14).toFloat()
                setColor(Color.WHITE)
            }
        }
        val params = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
        params.bottomMargin = dp(12)
        box.layoutParams = params
        box.addView(TextView(this).apply {
            text = title
            textSize = 12f
            setTextColor(Color.rgb(100, 116, 139))
            setPadding(0, 0, 0, dp(6))
        })
        return box
    }

    private fun switchRow(
        parent: LinearLayout, title: String, desc: String, value: Boolean,
        onChange: (Boolean) -> Unit
    ) {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(8), 0, dp(8))
        }
        val texts = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, 0, dp(8), 0)
        }
        texts.addView(TextView(this).apply {
            text = title
            textSize = 15f
            setTextColor(Color.rgb(30, 41, 59))
        })
        texts.addView(TextView(this).apply {
            text = desc
            textSize = 12f
            setTextColor(Color.rgb(120, 132, 150))
            setPadding(0, dp(2), 0, 0)
        })
        val sw = Switch(this).apply {
            isChecked = value
            setOnCheckedChangeListener { _, v -> onChange(v) }
        }
        row.addView(texts, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(sw)
        parent.addView(row)
    }

    private fun button(text: String, primary: Boolean, onClick: () -> Unit): Button {
        val btn = Button(this).apply {
            this.text = text
            textSize = 14f
            setOnClickListener { onClick() }
        }
        if (primary) {
            btn.background = GradientDrawable().apply {
                cornerRadius = dp(10).toFloat()
                setColor(Color.rgb(58, 132, 255))
            }
            btn.setTextColor(Color.WHITE)
        } else {
            btn.background = GradientDrawable().apply {
                cornerRadius = dp(10).toFloat()
                setColor(Color.rgb(238, 243, 252))
            }
            btn.setTextColor(Color.rgb(37, 99, 235))
        }
        val params = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
        params.bottomMargin = dp(8)
        btn.layoutParams = params
        return btn
    }

    // ---------- 配置读写（与桌宠共用 SharedPreferences 里的 pet.ini 文本） ----------
    private class PetValues {
        var scalePct = 40
        var seq = false
        var rightClick = true
        var clip = true
        var music = true
        var remember = true
    }

    private fun iniText(): String = prefs.getString("ini", "") ?: ""

    private fun readPet(): PetValues {
        val v = PetValues()
        val scale = iniGet(iniText(), "pet", "scale")?.toFloatOrNull()
        if (scale != null) v.scalePct = Math.round(scale * 100).coerceIn(15, 400)
        v.seq = iniGet(iniText(), "pet", "seq") == "1"
        v.rightClick = iniGet(iniText(), "pet", "right_click") != "0"
        v.clip = iniGet(iniText(), "pet", "clip") != "0"
        v.music = iniGet(iniText(), "pet", "music") != "0"
        v.remember = iniGet(iniText(), "pet", "remember") != "0"
        return v
    }

    private fun writePet(key: String, value: String) {
        val next = iniSet(iniText(), "pet", key, value)
        prefs.edit().putString("ini", next).commit()
        PetOverlayService.requestReload(this)
    }

    private fun iniGet(text: String, section: String, key: String): String? {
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

    private fun iniSet(text: String, section: String, key: String, value: String): String {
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
}
