package dev.kausthubh.chitti.notifications

import android.accessibilityservice.AccessibilityService
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Point
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.SystemClock
import android.text.TextUtils
import android.util.TypedValue
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.view.animation.PathInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.graphics.ColorUtils
import androidx.core.graphics.PathParser
import com.facebook.react.common.assets.ReactFontManager
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

private val EASE_OUT = PathInterpolator(0.23f, 1f, 0.32f, 1f)
private const val FACE = "M12 1.8c5.6 0 10.2 3.9 10.2 10.1 0 6.1-4.4 10.3-10.2 10.3S1.8 18 1.8 11.9C1.8 5.7 6.4 1.8 12 1.8z"
private const val SPOKE_MS = 700L
private const val HEARD_MS = 320L
private const val TALKING_LEVEL = 0.1

private fun View.dp(value: Float) = value * resources.displayMetrics.density
private fun View.dp(value: Int) = Math.round(dp(value.toFloat()))

internal fun cradle(width: Float, height: Float): String {
  val corner = 32f
  val notch = 36f
  val blend = 10f
  val reach = sqrt((notch + blend) * (notch + blend) - (corner - blend) * (corner - blend))
  val centerY = height - corner
  val ratio = notch / (notch + blend)
  val first = "${corner + (blend - corner) * ratio},${centerY - reach * ratio}"
  val second = "${corner + reach * ratio},${centerY + (corner - blend) * ratio}"
  return "M32,0 L${width - corner},0 A32,32 0 0 1 $width,32 L$width,${height - corner} " +
    "A32,32 0 0 1 ${width - corner},$height L${corner + reach},$height A10,10 0 0 1 $second " +
    "A36,36 0 0 0 $first A10,10 0 0 1 0,${centerY - reach} L0,32 A32,32 0 0 1 32,0 Z"
}

internal class PhoneUseVoice {
  enum class Turn { NOBODY, HIM, BOT }

  @Volatile private var level = 0.0
  @Volatile private var at = 0L
  @Volatile private var turn = Turn.NOBODY
  @Volatile private var until = 0L

  fun heard(sample: VoiceMeter.Sample, now: Long) {
    level = max(if (sample.mic) sample.you else 0.0, sample.bot)
    at = now
    if (sample.mic && sample.you >= TALKING_LEVEL && sample.you > sample.bot) {
      turn = Turn.HIM
      until = now + HEARD_MS
    } else if (sample.bot >= TALKING_LEVEL) {
      turn = Turn.BOT
      until = now + SPOKE_MS
    }
  }

  fun turn(now: Long) = if (now < until) turn else Turn.NOBODY
  fun loud(now: Long) = if (now - at > 250) 0f else sqrt(min(1.0, max(0.0, level - 0.035) * 1.3)).toFloat()
}

internal class PhoneUseBar(
  private val service: AccessibilityService,
  private val look: PhoneUseLook,
  private val botName: String,
  private val voice: PhoneUseVoice,
  private val onStop: () -> Unit,
  private val onSwipeAway: () -> Unit,
) {
  private val windows = service.getSystemService(WindowManager::class.java)
  private val moves = ValueAnimator.areAnimatorsEnabled()
  private val root = Root(service)
  private val touches = Touches(service)
  private var working = true
  private var thinking = false
  private val bottom = windows.currentWindowMetrics.windowInsets.getInsetsIgnoringVisibility(WindowInsets.Type.navigationBars()).bottom
  private val place = overlay(
    min(windows.currentWindowMetrics.bounds.width(), windows.currentWindowMetrics.bounds.height()),
    WindowManager.LayoutParams.WRAP_CONTENT,
    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
  ).apply {
    gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
    y = if (bottom <= root.dp(32)) max(0, bottom - root.dp(24)) else bottom
    title = "Chitti is using your phone"
  }
  private val everywhere = overlay(
    WindowManager.LayoutParams.MATCH_PARENT,
    WindowManager.LayoutParams.MATCH_PARENT,
    WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
  ).apply { title = "Where Chitti taps" }

  private fun overlay(width: Int, height: Int, flags: Int) = WindowManager.LayoutParams(
    width,
    height,
    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
      WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or flags,
    PixelFormat.TRANSLUCENT,
  ).apply {
    setFitInsetsTypes(0)
    layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
  }

  fun work(words: String?) {
    working = true
    thinking = words == null
    root.say(words ?: "Thinking", null, null)
    root.stop.show("Stop $botName", closes = false)
    attach()
  }

  fun listen(words: String, heard: String?, saying: String?, thinks: Boolean) {
    working = false
    thinking = thinks
    root.say(words, heard, saying)
    root.stop.show("Hang up", closes = true)
    attach()
  }

  fun finished() {
    thinking = false
    working = false
    root.say("Finished", null, null)
    root.stop.show("Close", closes = true)
  }

  private fun attach() {
    if (root.isAttachedToWindow) return
    windows.addView(touches, everywhere)
    windows.addView(root, place)
  }

  fun touching(at: Point) {
    touches.at(at)
    root.face.lookAt(at)
  }

  fun touchable(on: Boolean) = update {
    val off = WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
    place.flags = if (on) place.flags and off.inv() else place.flags or off
  }

  fun visible(on: Boolean) {
    touches.visibility = if (on) View.VISIBLE else View.INVISIBLE
    update { place.alpha = if (on) 1f else 0f }
  }

  fun hidden(on: Boolean) {
    root.visibility = if (on) View.INVISIBLE else View.VISIBLE
  }

  fun leave() {
    if (!root.isAttachedToWindow) return
    if (!moves) return remove()
    root.animate().alpha(0f).translationY(root.dp(12f)).setDuration(160).setInterpolator(EASE_OUT).withEndAction(::remove).start()
  }

  fun remove() {
    if (root.isAttachedToWindow) windows.removeViewImmediate(root)
    if (touches.isAttachedToWindow) windows.removeViewImmediate(touches)
  }

  private fun update(change: () -> Unit) {
    change()
    if (root.isAttachedToWindow) windows.updateViewLayout(root, place)
  }

  private fun font(name: String): Typeface =
    ReactFontManager.getInstance().getTypeface(name, Typeface.NORMAL, service.assets)

  private fun tint() = when {
    voice.turn(SystemClock.elapsedRealtime()) == PhoneUseVoice.Turn.HIM -> look.hearing
    working || thinking || voice.turn(SystemClock.elapsedRealtime()) == PhoneUseVoice.Turn.BOT -> look.face
    else -> look.hearing
  }

  private inner class Root(context: Context) : FrameLayout(context) {
    private val prompt = words("Inter_400Regular", 15f, look.ink3, 2)
    private val caption = words("Inter_500Medium", 20f, look.ink, 6)
    private val label = words("Inter_600SemiBold", 16f, look.ink, 1).apply { accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE }
    val stop = Stop(context)
    val face = Face(context)
    private val captions = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      visibility = GONE
      setPadding(dp(4), dp(24), dp(4), dp(12))
      addView(prompt)
      addView(caption, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) })
    }
    private val bar = LinearLayout(context).apply {
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(16), 0, dp(4), 0)
      addView(label, LinearLayout.LayoutParams(-2, -2))
      addView(Pills(context), LinearLayout.LayoutParams(0, dp(44), 1f).apply { marginStart = dp(8); marginEnd = dp(8) })
      addView(stop, LinearLayout.LayoutParams(dp(44), dp(44)))
    }
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val shape = Path()
    private var open = false
    private var rise = 1f
    private var rising: ValueAnimator? = null
    private val swipes = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
      override fun onDown(event: MotionEvent) = true
      override fun onFling(from: MotionEvent?, to: MotionEvent, velocityX: Float, velocityY: Float): Boolean {
        if (working || velocityY < dp(400f) || velocityY < abs(velocityX)) return false
        onSwipeAway()
        return true
      }
    })

    init {
      setWillNotDraw(false)
      clipChildren = false
      label.maxWidth = dp(208)
      clipToPadding = false
      setPadding(dp(8), dp(16), dp(8), dp(8))
      val column = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(12), 0, dp(12), dp(6))
        addView(captions, LinearLayout.LayoutParams(-1, -2))
        addView(bar, LinearLayout.LayoutParams(-1, dp(52)).apply { marginStart = dp(64) })
      }
      addView(column, LayoutParams(-1, -2, Gravity.BOTTOM))
      addView(face, LayoutParams(dp(64), dp(64), Gravity.BOTTOM or Gravity.START))
    }

    private fun words(font: String, size: Float, color: Int, lines: Int) = TextView(context).apply {
      typeface = font(font)
      includeFontPadding = false
      setTextColor(color)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
      setLineSpacing(0f, 1.12f)
      maxLines = lines
      ellipsize = TextUtils.TruncateAt.END
    }

    fun say(words: String, heard: String?, saying: String?) {
      write(label, words)
      write(prompt, heard)
      write(caption, saying)
      val opens = heard != null || saying != null
      if (opens == open) return
      open = opens
      captions.visibility = if (opens) VISIBLE else GONE
      rising?.cancel()
      rise = 1f
      if (!opens || !moves) return
      rise = 0f
      rising = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 240
        interpolator = EASE_OUT
        addUpdateListener {
          rise = it.animatedValue as Float
          captions.alpha = rise
          captions.translationY = (1 - rise) * dp(16f)
          this@Root.invalidate()
        }
        start()
      }
    }

    private fun write(view: TextView, words: String?) {
      if (view.text.toString() == words.orEmpty()) return
      view.text = words.orEmpty()
      view.visibility = if (words == null) GONE else VISIBLE
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean = swipes.onTouchEvent(event) && event.actionMasked == MotionEvent.ACTION_UP
    override fun onTouchEvent(event: MotionEvent): Boolean = swipes.onTouchEvent(event) || true

    override fun onDraw(canvas: Canvas) {
      if (open) panel(canvas)
      val left = paddingLeft + dp(76f)
      val right = width - paddingRight - dp(12f)
      val end = height - paddingBottom - dp(6f)
      val tinted = ColorUtils.blendARGB(look.bg, tint(), 0.14f)
      fill(tinted, if (open) 0f else dp(12f))
      canvas.drawRoundRect(left, end - dp(52f), right, end, dp(26f), dp(26f), paint)
      if (open) return
      line()
      canvas.drawRoundRect(left, end - dp(52f), right, end, dp(26f), dp(26f), paint)
    }

    private fun panel(canvas: Canvas) {
      val tall = (height - paddingTop - paddingBottom).toFloat()
      val wide = (width - paddingLeft - paddingRight).toFloat()
      val scale = resources.displayMetrics.density
      shape.set(PathParser.createPathFromPathData(cradle(wide / scale, tall / scale)))
      shape.transform(Matrix().apply {
        setScale(scale, scale)
        postTranslate(paddingLeft.toFloat(), paddingTop + (1 - rise) * dp(16f))
      })
      fill(look.bg, dp(14f))
      paint.alpha = (255 * rise).toInt()
      canvas.drawPath(shape, paint)
      line()
      paint.alpha = (Color.alpha(look.edge) * rise).toInt()
      canvas.drawPath(shape, paint)
      fill(ColorUtils.setAlphaComponent(look.ink, (36 * rise).toInt()), 0f)
      val top = paddingTop + dp(8f) + (1 - rise) * dp(16f)
      canvas.drawRoundRect(width / 2 - dp(18f), top, width / 2 + dp(18f), top + dp(4f), dp(2f), dp(2f), paint)
    }

    private fun fill(color: Int, shadow: Float) {
      paint.style = Paint.Style.FILL
      paint.color = color
      if (shadow > 0) paint.setShadowLayer(shadow, 0f, dp(3f), Color.argb(56, 0, 0, 0)) else paint.clearShadowLayer()
    }

    private fun line() {
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = dp(1f)
      paint.clearShadowLayer()
      paint.color = look.edge
    }
  }

  private inner class Pills(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var level = 0f
    private var phase = 0f
    private var before = 0L
    private var tinted = 0

    override fun onDraw(canvas: Canvas) {
      val now = SystemClock.elapsedRealtime()
      val passed = if (before == 0L) 16f else min(64, now - before).toFloat()
      before = now
      val target = voice.loud(now)
      level += (target - level) * (1 - exp(-passed / if (target > level) 40f else 210f))
      phase += passed * 0.0017f * (1 + level * 3.5f)
      val sweeps = moves && level < 0.02f && (working || thinking)
      val sweep = -4.5f + 9 * (now % 1100) / 1100f
      val tint = tint()
      if (tint != tinted) {
        tinted = tint
        root.invalidate()
      }
      paint.color = tint
      val step = dp(12f)
      val shown = min(3, ((width / step - 1) / 2).toInt())
      if (shown > 0) for (position in -shown..shown) {
        val lift = if (sweeps) max(0f, 1 - abs(sweep - position) / 1.6f) * 0.3f else {
          val out = abs(position) / 3f
          level * (1 - 0.38f * out * out) * (0.8f + 0.2f * sin(phase * 2.3f + position * 1.9f))
        }
        val tall = dp(6 + 26 * lift.coerceIn(0f, 1f))
        val x = width / 2f + position * step
        paint.alpha = if (sweeps) (255 * (0.3f + lift / 0.3f * 0.7f)).toInt() else 230
        canvas.drawRoundRect(x - dp(3.5f), (height - tall) / 2, x + dp(3.5f), (height + tall) / 2, dp(3.5f), dp(3.5f), paint)
      }
      root.face.halo(level)
      if (moves) postInvalidateOnAnimation() else postInvalidateDelayed(120)
    }
  }

  private inner class Stop(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND }
    private var closes = false

    init {
      background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(look.bg) }
      setOnClickListener { onStop() }
    }

    fun show(says: String, closes: Boolean) {
      contentDescription = says
      this.closes = closes
      invalidate()
    }

    override fun drawableStateChanged() {
      super.drawableStateChanged()
      val size = if (isPressed) 0.94f else 1f
      if (moves) animate().scaleX(size).scaleY(size).setDuration(100).setInterpolator(EASE_OUT).start()
    }

    override fun getAccessibilityClassName(): CharSequence = "android.widget.Button"

    override fun onDraw(canvas: Canvas) {
      val x = width / 2f
      val y = height / 2f
      paint.color = look.ink
      if (closes) {
        paint.strokeWidth = dp(2f)
        val arm = dp(5.5f)
        canvas.drawLine(x - arm, y - arm, x + arm, y + arm, paint)
        canvas.drawLine(x - arm, y + arm, x + arm, y - arm, paint)
      } else canvas.drawRoundRect(x - dp(7f), y - dp(7f), x + dp(7f), y + dp(7f), dp(3f), dp(3f), paint)
    }
  }

  private inner class Face(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val shape = PathParser.createPathFromPathData(FACE)
    private var level = 0f
    private var eyeX = 0f
    private var eyeY = 0f
    private var glance: ValueAnimator? = null
    private val rest = Runnable { look(0f, 0f) }

    fun halo(level: Float) {
      if (level == this.level) return
      this.level = level
      invalidate()
    }

    fun lookAt(at: Point) {
      val mine = IntArray(2).also(::getLocationOnScreen)
      val x = at.x - mine[0] - width / 2f
      val y = at.y - mine[1] - height / 2f
      val far = max(1f, hypot(x, y))
      look(x / far, y / far)
      removeCallbacks(rest)
      postDelayed(rest, 900)
    }

    private fun look(x: Float, y: Float) {
      glance?.cancel()
      if (!moves) return
      val fromX = eyeX
      val fromY = eyeY
      glance = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 140
        interpolator = EASE_OUT
        addUpdateListener {
          val part = it.animatedValue as Float
          eyeX = fromX + (x - fromX) * part
          eyeY = fromY + (y - fromY) * part
          this@Face.invalidate()
        }
        start()
      }
    }

    override fun onDraw(canvas: Canvas) {
      val x = width / 2f
      val y = height / 2f
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = dp(3f)
      paint.color = tint()
      paint.alpha = (255 * (0.4f + 0.6f * level)).toInt()
      canvas.drawCircle(x, y, dp(33.5f) * (1 + level * 0.16f), paint)
      paint.style = Paint.Style.FILL
      paint.color = look.face
      canvas.save()
      val scale = width / 20.4f
      canvas.translate(x - 12 * scale, y - 12 * scale)
      canvas.scale(scale, scale)
      canvas.drawPath(shape, paint)
      for (eye in floatArrayOf(8.8f, 15.2f)) {
        paint.color = Color.WHITE
        canvas.drawOval(eye - 2.2f, 8.3f, eye + 2.2f, 13.7f, paint)
        paint.color = Color.rgb(23, 20, 15)
        canvas.drawCircle(eye + 0.4f + eyeX * 0.6f, 11.4f + eyeY * 1.1f, 1.15f, paint)
      }
      canvas.restore()
    }
  }

  private inner class Touches(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var spot: Point? = null
    private var part = 1f
    private var ripple: ValueAnimator? = null

    init {
      importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun at(point: Point) {
      ripple?.cancel()
      if (!moves) return
      spot = point
      ripple = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 420
        interpolator = EASE_OUT
        addUpdateListener {
          part = it.animatedValue as Float
          this@Touches.invalidate()
        }
        start()
      }
    }

    override fun onDraw(canvas: Canvas) {
      val at = spot ?: return
      if (part >= 1f) return
      val origin = IntArray(2).also(::getLocationOnScreen)
      val x = (at.x - origin[0]).toFloat()
      val y = (at.y - origin[1]).toFloat()
      val fade = sin((1 - part) * PI / 2).toFloat()
      paint.style = Paint.Style.FILL
      paint.color = ColorUtils.setAlphaComponent(look.face, (96 * fade).toInt())
      canvas.drawCircle(x, y, dp(14 + 18 * part), paint)
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = dp(2f)
      paint.color = ColorUtils.setAlphaComponent(look.face, (255 * fade).toInt())
      canvas.drawCircle(x, y, dp(14 + 18 * part), paint)
    }
  }
}
