package dev.kausthubh.chitti.notifications

import android.Manifest
import android.animation.ObjectAnimator
import android.animation.PropertyValuesHolder
import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.graphics.ColorUtils
import java.lang.ref.WeakReference

class ChittiRingActivity : Activity() {
  companion object {
    private var shown: WeakReference<ChittiRingActivity>? = null
    private const val MIC_REQUEST = 41

    fun close(callId: String) {
      val activity = shown?.get() ?: return
      if (activity.callId == callId) activity.runOnUiThread { activity.finish() }
    }
  }

  private var botId = ""
  private var callId = ""

  private fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    shown = WeakReference(this)
    if (Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    val again = savedInstanceState != null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    if (again && intent.getBooleanExtra("answer", false)) return finish()
    ring()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    ring()
  }

  private fun ring() {
    botId = intent.getStringExtra("bot_id") ?: return finish()
    callId = intent.getStringExtra("call_id") ?: return finish()
    if (intent.getBooleanExtra("answer", false)) answer()
    else setContentView(layout(intent.getStringExtra("reason")))
  }

  override fun onDestroy() {
    if (shown?.get() === this) shown = null
    super.onDestroy()
  }

  private fun layout(reason: String?): View {
    val dark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    val bg = if (dark) Color.parseColor("#121110") else Color.WHITE
    val ink = if (dark) Color.parseColor("#EDEAE5") else Color.parseColor("#1C1A17")
    val ink2 = if (dark) Color.parseColor("#B9B4AC") else Color.parseColor("#4A4741")
    val face = ChittiRing.faceOf(this, botId)
    val wash = ColorUtils.blendARGB(bg, ChittiFace.color(face) ?: bg, 0.3f)
    window.statusBarColor = Color.TRANSPARENT
    val root = FrameLayout(this).apply {
      background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(wash, bg, bg))
    }
    val column = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(dp(24f).toInt(), dp(56f).toInt(), dp(24f).toInt(), dp(40f).toInt())
    }
    column.addView(text("Chitti call", 13f, ink2, false), LinearLayout.LayoutParams(-2, -2).apply { gravity = Gravity.CENTER_HORIZONTAL })
    val blob = ImageView(this).apply {
      setImageBitmap(ChittiFace.plain(face, dp(224f).toInt()))
      contentDescription = botId
    }
    column.addView(blob, LinearLayout.LayoutParams(dp(224f).toInt(), dp(224f).toInt()))
    ObjectAnimator.ofPropertyValuesHolder(
      blob,
      PropertyValuesHolder.ofFloat(View.SCALE_X, 1f, 1.06f, 0.96f, 1f),
      PropertyValuesHolder.ofFloat(View.SCALE_Y, 1f, 0.92f, 1.05f, 1f),
    ).apply {
      duration = 900
      startDelay = 600
      repeatCount = ObjectAnimator.INFINITE
      repeatMode = ObjectAnimator.RESTART
      start()
    }
    column.addView(text(botId, 30f, ink, true), LinearLayout.LayoutParams(-2, -2))
    if (!reason.isNullOrBlank())
      column.addView(
        text("“$reason”", 16f, ink2, false).apply { gravity = Gravity.CENTER },
        LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(8f).toInt() },
      )
    column.addView(View(this), LinearLayout.LayoutParams(1, 0, 1f))
    val instead = text("Text me instead", 13f, ink2, false).apply {
      setPadding(dp(14f).toInt(), dp(10f).toInt(), dp(14f).toInt(), dp(10f).toInt())
      background = GradientDrawable().apply {
        cornerRadius = dp(18f)
        setColor(ColorUtils.setAlphaComponent(bg, 200))
        setStroke(dp(1f).toInt(), ColorUtils.setAlphaComponent(ink, 30))
      }
      setOnClickListener { decline(openChat = true) }
    }
    column.addView(instead, LinearLayout.LayoutParams(-2, -2).apply { bottomMargin = dp(28f).toInt() })
    val buttons = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
    }
    buttons.addView(round("Decline", Color.parseColor("#C2181D"), true, ink2) { decline(openChat = false) }, LinearLayout.LayoutParams(0, -2, 1f))
    buttons.addView(round("Answer", Color.parseColor("#006E30"), false, ink2) { answer() }, LinearLayout.LayoutParams(0, -2, 1f))
    column.addView(buttons, LinearLayout.LayoutParams(-1, -2))
    root.addView(column, FrameLayout.LayoutParams(-1, -1))
    return root
  }

  private fun text(value: String, size: Float, color: Int, bold: Boolean) = TextView(this).apply {
    text = value
    setTextColor(color)
    setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
    if (bold) typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
  }

  private fun round(label: String, color: Int, hangUp: Boolean, ink: Int, onTap: () -> Unit): View {
    val box = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      contentDescription = label
      setOnClickListener { onTap() }
    }
    val circle = ImageView(this).apply {
      setImageResource(R.drawable.chitti_phone)
      setColorFilter(Color.WHITE)
      rotation = if (hangUp) 135f else 0f
      scaleType = ImageView.ScaleType.CENTER
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(color)
      }
    }
    box.addView(circle, LinearLayout.LayoutParams(dp(68f).toInt(), dp(68f).toInt()))
    box.addView(text(label, 13f, ink, false), LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(8f).toInt() })
    return box
  }

  private fun decline(openChat: Boolean) {
    ChittiRing.cancel(this, callId)
    val app = applicationContext
    val bot = botId
    val call = callId
    Thread { ChittiCalls.command(app, "call.decline", bot, call) }.start()
    if (openChat) open("/b/$bot")
    finish()
  }

  private fun answer() {
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), MIC_REQUEST)
      return
    }
    ChittiCalls.answer(this, botId, callId)
    val keyguard = getSystemService(KeyguardManager::class.java)
    if (Build.VERSION.SDK_INT >= 26 && keyguard?.isKeyguardLocked == true) {
      keyguard.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
        override fun onDismissSucceeded() {
          open("/call")
          finish()
        }
        override fun onDismissCancelled() {
          finish()
        }
      })
      return
    }
    open("/call")
    finish()
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, results: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, results)
    if (requestCode != MIC_REQUEST) return
    if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
      answer()
      return
    }
    Toast.makeText(applicationContext, "Chitti needs your microphone. Allow it in Settings.", Toast.LENGTH_LONG).show()
    decline(openChat = true)
  }

  private fun open(path: String) {
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
    launch.action = Intent.ACTION_VIEW
    launch.data = Uri.parse("chitti:/$path")
    launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    startActivity(launch)
  }
}
