package dev.kausthubh.chitti.glass

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.os.Build
import android.view.View
import android.view.ViewTreeObserver
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.ceil
import kotlin.math.max

private const val REFRACT = """
uniform shader image;
uniform float4 rect;
uniform float radius;
uniform float bezel;
uniform float thickness;
uniform float ior;
uniform float curve;
uniform float gain;
uniform float zoom;
uniform float split;

float bendAt(float t) {
  float u = 1.0 - t;
  float height = 1.0 - pow(u, curve);
  float slope = curve * pow(u, curve - 1.0);
  float incidence = atan(thickness / bezel * slope);
  float refracted = asin(sin(incidence) / ior);
  return (height * thickness + thickness * 0.5) * tan(incidence - refracted);
}

half4 main(float2 p) {
  float2 size = rect.zw * 0.5;
  float2 v = p - (rect.xy + size);
  float r = min(radius, min(size.x, size.y));
  float2 q = abs(v) - (size - r);
  float2 s = float2(v.x < 0.0 ? -1.0 : 1.0, v.y < 0.0 ? -1.0 : 1.0);
  float d;
  float2 n;
  if (q.x > 0.0 && q.y > 0.0) {
    d = length(q) - r;
    n = normalize(q) * s;
  } else if (q.x > q.y) {
    d = q.x - r;
    n = float2(s.x, 0.0);
  } else {
    d = q.y - r;
    n = float2(0.0, s.y);
  }
  if (d > 0.0) return image.eval(p);
  float t = clamp(-d / bezel, 0.0, 1.0);
  float2 off = -n * bendAt(t) * gain - v * zoom;
  half4 mid = image.eval(p + off);
  if (split <= 0.0) return mid;
  half red = image.eval(p + off * (1.0 - split)).r;
  half blue = image.eval(p + off * (1.0 + split)).b;
  return half4(red, mid.g, blue, mid.a);
}
"""

@SuppressLint("ViewConstructor")
class ChittiGlassView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var radius = 0f
  var bezel = 16f
  var thickness = 0f
  var ior = 1.5f
  var curve = 3f
  var gain = 0f
  var zoom = 0f
  var split = 0f
  var blur = 0f
  var saturate = 1f
  var tint = Color.TRANSPARENT
  var edge = "none"
  var edgeSolid = 0.4f

  private var targetId: Int? = null
  private var target: View? = null
  private var targetNode: RenderNode? = null
  private val node = if (Build.VERSION.SDK_INT >= 29) RenderNode("chittiGlass") else null
  private val refract = if (Build.VERSION.SDK_INT >= 33) RuntimeShader(REFRACT) else null
  private val here = IntArray(2)
  private val there = IntArray(2)
  private var dx = 0
  private var dy = 0
  private val mask = Paint().apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN) }
  private val follow = ViewTreeObserver.OnPreDrawListener {
    if (target != null && moved()) invalidate()
    true
  }

  init {
    setWillNotDraw(false)
  }

  fun setTargetId(id: Int?) {
    if (id == targetId) return
    targetId = id
    connect()
  }

  private fun connect() {
    target = null
    targetNode = null
    val id = targetId ?: return
    val host = appContext.findView<View>(id) ?: return
    val blurTarget = fieldOf(host, "blurTargetView") as? View ?: return
    targetNode = fieldOf(blurTarget, "renderNode") as? RenderNode ?: return
    target = blurTarget
    moved()
    invalidate()
  }

  private fun fieldOf(owner: Any, name: String): Any? {
    var type: Class<*>? = owner.javaClass
    while (type != null) {
      val field = runCatching { type.getDeclaredField(name) }.getOrNull()
      if (field != null) {
        field.isAccessible = true
        return field.get(owner)
      }
      type = type.superclass
    }
    return null
  }

  private fun moved(): Boolean {
    val t = target ?: return false
    getLocationInWindow(here)
    t.getLocationInWindow(there)
    val x = here[0] - there[0]
    val y = here[1] - there[1]
    if (x == dx && y == dy) return false
    dx = x
    dy = y
    return true
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    viewTreeObserver.addOnPreDrawListener(follow)
    if (target == null) connect()
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnPreDrawListener(follow)
    super.onDetachedFromWindow()
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val w = width
    val h = height
    if (w == 0 || h == 0) return
    val bounds = canvas.save()
    canvas.clipRect(0, 0, w, h)
    paint(canvas, w, h)
    canvas.restoreToCount(bounds)
  }

  private fun paint(canvas: Canvas, w: Int, h: Int) {
    val content = targetNode
    val glass = node
    if (content == null || glass == null || Build.VERSION.SDK_INT < 31 || !canvas.isHardwareAccelerated) {
      if (tint != Color.TRANSPARENT) canvas.drawColor(tint)
      return
    }
    val density = resources.displayMetrics.density
    val blurPx = blur * density
    val pad = ceil(max(blurPx * 3f, 4f)).toInt()
    glass.setPosition(-pad, -pad, w + pad, h + pad)
    val recording = glass.beginRecording(w + 2 * pad, h + 2 * pad)
    recording.translate((pad - dx).toFloat(), (pad - dy).toFloat())
    recording.drawRenderNode(content)
    glass.endRecording()
    glass.setRenderEffect(effect(w, h, pad, density, blurPx))
    if (edge == "none") {
      canvas.drawRenderNode(glass)
      if (tint != Color.TRANSPARENT) canvas.drawColor(tint)
      return
    }
    val layer = canvas.saveLayer(0f, 0f, w.toFloat(), h.toFloat(), null)
    canvas.drawColor(tint or (0xFF shl 24))
    canvas.drawRenderNode(glass)
    if (tint != Color.TRANSPARENT) canvas.drawColor(tint)
    val top = edge == "top"
    mask.shader = LinearGradient(
      0f,
      if (top) 0f else h.toFloat(),
      0f,
      if (top) h.toFloat() else 0f,
      intArrayOf(Color.BLACK, Color.BLACK, Color.TRANSPARENT),
      floatArrayOf(0f, edgeSolid, 1f),
      Shader.TileMode.CLAMP,
    )
    canvas.drawRect(0f, 0f, w.toFloat(), h.toFloat(), mask)
    canvas.restoreToCount(layer)
  }

  private fun effect(w: Int, h: Int, pad: Int, density: Float, blurPx: Float): RenderEffect? {
    if (Build.VERSION.SDK_INT < 31) return null
    var chain: RenderEffect? = if (blurPx > 0f) RenderEffect.createBlurEffect(blurPx, blurPx, Shader.TileMode.CLAMP) else null
    if (saturate != 1f) {
      val tone = RenderEffect.createColorFilterEffect(ColorMatrixColorFilter(ColorMatrix().apply { setSaturation(saturate) }))
      chain = chain?.let { RenderEffect.createChainEffect(tone, it) } ?: tone
    }
    val shader = refract
    if (Build.VERSION.SDK_INT >= 33 && shader != null && edge == "none" && (gain > 0f || zoom > 0f)) {
      shader.setFloatUniform("rect", pad.toFloat(), pad.toFloat(), w.toFloat(), h.toFloat())
      shader.setFloatUniform("radius", radius * density)
      shader.setFloatUniform("bezel", max(1f, bezel * density))
      shader.setFloatUniform("thickness", thickness * density)
      shader.setFloatUniform("ior", ior)
      shader.setFloatUniform("curve", curve)
      shader.setFloatUniform("gain", gain)
      shader.setFloatUniform("zoom", zoom)
      shader.setFloatUniform("split", split)
      val bend = RenderEffect.createRuntimeShaderEffect(shader, "image")
      chain = chain?.let { RenderEffect.createChainEffect(bend, it) } ?: bend
    }
    return chain
  }
}
