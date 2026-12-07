package dev.kausthubh.chitti.notifications

import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Path
import android.graphics.RenderEffect
import android.graphics.Shader
import android.os.Build
import android.widget.ImageView
import androidx.core.graphics.PathParser
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

class AssistantBackdrop(context: android.content.Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val image = ImageView(context)
  private var path: Path? = null

  init {
    setWillNotDraw(false)
    image.scaleType = ImageView.ScaleType.MATRIX
    addView(image)
    if (Build.VERSION.SDK_INT >= 31) {
      val radius = resources.displayMetrics.density * 30
      image.setRenderEffect(RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP))
    }
  }

  fun capture(id: String?) {
    image.setImageBitmap(if (Build.VERSION.SDK_INT >= 31) id?.let(ChittiAssistCapture::backdrop) else null)
    invalidate()
  }

  fun shape(value: String) {
    val density = resources.displayMetrics.density
    path = PathParser.createPathFromPathData(value)?.apply {
      transform(Matrix().apply { setScale(density, density) })
    }
    invalidate()
  }

  override fun dispatchDraw(canvas: Canvas) {
    val shape = path ?: return
    val bitmap = image.drawable ?: return
    val root = rootView
    val origin = IntArray(2)
    getLocationOnScreen(origin)
    if (root.width <= 0 || root.height <= 0) return
    val scale = root.width.toFloat() / bitmap.intrinsicWidth
    image.imageMatrix = Matrix().apply {
      setScale(scale, scale)
      postTranslate(-origin[0].toFloat(), -origin[1].toFloat())
    }
    image.layout(0, 0, width, height)
    val save = canvas.save()
    canvas.clipPath(shape)
    super.dispatchDraw(canvas)
    canvas.restoreToCount(save)
  }
}
