package dev.kausthubh.chitti.face

import android.content.Context
import android.graphics.Canvas
import android.graphics.Rect
import android.view.Choreographer
import android.view.ViewTreeObserver
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max

class ChittiFaceView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  val drawing = FaceDrawing()
  var springs = FloatArray(0)
  private val onSeen by EventDispatcher()
  private var target = FloatArray(0)
  private var speeds = FloatArray(0)
  private var last = 0L
  private var running = false
  private var seen = true
  private val visible = Rect()
  private val beforeDraw = ViewTreeObserver.OnPreDrawListener {
    look()
    true
  }
  private val frame = Choreographer.FrameCallback(::step)

  init {
    setWillNotDraw(false)
  }

  fun start(values: FloatArray) {
    if (target.isEmpty()) aim(values, true)
  }

  fun aim(values: FloatArray, jump: Boolean) {
    target = values
    if (jump || speeds.size != values.size || springs.size != values.size * 2) {
      drawing.values = values.copyOf()
      speeds = FloatArray(values.size)
      invalidate()
    } else if (!running && isAttachedToWindow) {
      running = true
      last = System.nanoTime()
      Choreographer.getInstance().postFrameCallback(frame)
    }
  }

  private fun step(now: Long) {
    running = false
    val ms = ((now - last) / 1e6f).coerceIn(0f, 32f)
    last = now
    if (!move(ms)) return
    running = true
    Choreographer.getInstance().postFrameCallback(frame)
  }

  private fun move(ms: Float): Boolean {
    val values = drawing.values
    val steps = max(1, ceil(ms / 4).toInt())
    val dt = ms / steps / 1000
    var moving = false
    for (i in values.indices) {
      if (abs(values[i] - target[i]) < 0.002f && abs(speeds[i]) < 0.02f) {
        values[i] = target[i]
        speeds[i] = 0f
        continue
      }
      moving = true
      repeat(steps) {
        speeds[i] += (springs[i * 2] * (target[i] - values[i]) - springs[i * 2 + 1] * speeds[i]) * dt
        values[i] += speeds[i] * dt
      }
    }
    invalidate()
    return moving
  }

  private fun look() {
    val now = getLocalVisibleRect(visible)
    if (now == seen) return
    seen = now
    onSeen(mapOf("seen" to now))
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    viewTreeObserver.addOnPreDrawListener(beforeDraw)
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnPreDrawListener(beforeDraw)
    Choreographer.getInstance().removeFrameCallback(frame)
    running = false
    if (target.isNotEmpty()) aim(target, true)
    super.onDetachedFromWindow()
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    canvas.save()
    canvas.scale(width / FaceDrawing.ROOM, height / FaceDrawing.ROOM)
    canvas.translate(FaceDrawing.OVERHANG, FaceDrawing.OVERHANG)
    drawing.draw(canvas)
    canvas.restore()
  }
}
