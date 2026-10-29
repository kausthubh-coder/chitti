package dev.kausthubh.chitti.notifications

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import androidx.core.graphics.PathParser

data class Face(val color: String, val blob: Int, val mood: String) {
  companion object {
    fun parse(text: String?): Face? {
      val parts = text?.split("\t") ?: return null
      if (parts.size < 3) return null
      return Face(parts[0], parts[1].toIntOrNull() ?: 0, parts[2])
    }
  }
}

object ChittiFaces {
  private val BLOBS = listOf(
    "M12 1.8c5.6 0 10.2 3.9 10.2 10.1 0 6.1-4.4 10.3-10.2 10.3S1.8 18 1.8 11.9C1.8 5.7 6.4 1.8 12 1.8z",
    "M12.6 2c5.2.3 9.6 4.6 9.4 10.4-.2 5.6-4.6 9.8-10.3 9.6C6 21.8 1.8 17.6 2 11.8 2.2 6 6.9 1.7 12.6 2z",
    "M11.4 2.2c6-.6 10.9 3.6 10.6 9.6-.3 6-4.6 10.4-10.5 10.2C5.8 21.8 2 17.8 2 12.2 2 6.9 5.9 2.8 11.4 2.2z",
  )
  private val COLORS = mapOf(
    "blue" to "#348DCF",
    "teal" to "#289F9F",
    "orange" to "#DF8623",
    "purple" to "#8E62BC",
    "green" to "#48A260",
    "pink" to "#C35C9B",
  )
  private val PUPIL = Color.parseColor("#17140F")
  private val BADGE = Color.parseColor("#2B3330")

  fun color(name: String?): Int = Color.parseColor(COLORS[name] ?: COLORS.getValue("blue"))

  private fun draw(canvas: Canvas, face: Face, left: Float, top: Float, size: Float) {
    val scale = size / 24f
    val path = PathParser.createPathFromPathData(BLOBS[face.blob.coerceIn(0, 2)])
    path.transform(Matrix().apply { setScale(scale, scale); postTranslate(left, top) })
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.color = color(face.color)
    canvas.drawPath(path, paint)
    fun x(v: Float) = left + v * scale
    fun y(v: Float) = top + v * scale
    when (face.mood) {
      "done" -> {
        paint.color = PUPIL
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 1.6f * scale
        paint.strokeCap = Paint.Cap.ROUND
        for (start in listOf(6.6f, 13f)) {
          val arc = Path()
          arc.moveTo(x(start), y(12f))
          arc.quadTo(x(start + 2.2f), y(9.2f), x(start + 4.4f), y(12f))
          canvas.drawPath(arc, paint)
        }
      }
      "work" -> {
        paint.color = Color.WHITE
        canvas.drawOval(RectF(x(6.6f), y(8.3f), x(11f), y(13.7f)), paint)
        canvas.drawOval(RectF(x(13f), y(8.3f), x(17.4f), y(13.7f)), paint)
        paint.color = PUPIL
        canvas.drawCircle(x(9.8f), y(11.4f), 1.15f * scale, paint)
        canvas.drawCircle(x(16.2f), y(11.4f), 1.15f * scale, paint)
      }
      else -> {
        paint.color = Color.WHITE
        canvas.drawCircle(x(8.6f), y(10.6f), 2.9f * scale, paint)
        canvas.drawCircle(x(15.4f), y(10.6f), 2.9f * scale, paint)
        paint.color = PUPIL
        canvas.drawCircle(x(8.6f), y(10.9f), 1.5f * scale, paint)
        canvas.drawCircle(x(15.4f), y(10.9f), 1.5f * scale, paint)
      }
    }
  }

  fun face(face: Face, size: Int, badge: String? = null): Bitmap {
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    if (badge.isNullOrBlank()) {
      draw(canvas, face, 0f, 0f, size.toFloat())
      return bitmap
    }
    draw(canvas, face, 0f, 0f, size * 0.86f)
    val r = size * 0.2f
    val cx = size - r
    val cy = size - r
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.color = BADGE
    canvas.drawCircle(cx, cy, r, paint)
    paint.textSize = r * 1.1f
    paint.textAlign = Paint.Align.CENTER
    val metrics = paint.fontMetrics
    canvas.drawText(badge, cx, cy - (metrics.ascent + metrics.descent) / 2f, paint)
    return bitmap
  }

  fun stack(faces: List<Face>, size: Int): Bitmap {
    if (faces.size <= 1) return face(faces.firstOrNull() ?: Face("blue", 0, "work"), size)
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val s = size.toFloat()
    val spots =
      if (faces.size == 2) listOf(Triple(0f, 0.36f, 0.64f), Triple(0.38f, 0f, 0.6f))
      else listOf(Triple(0f, 0.4f, 0.6f), Triple(0.24f, 0f, 0.54f), Triple(0.46f, 0.42f, 0.54f))
    for (i in faces.indices.take(3).reversed()) {
      val (left, top, side) = spots[i]
      draw(canvas, faces[i], left * s, top * s, side * s)
    }
    return bitmap
  }
}
