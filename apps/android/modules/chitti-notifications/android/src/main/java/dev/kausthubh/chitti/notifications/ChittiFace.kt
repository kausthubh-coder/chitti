package dev.kausthubh.chitti.notifications

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.util.Log
import androidx.core.graphics.ColorUtils
import dev.kausthubh.chitti.face.FaceDrawing
import dev.kausthubh.chitti.face.Mark
import org.json.JSONObject

private val HEX = Regex("#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})")

internal fun faceColor(text: String?): Int? {
  val hex = text?.let(HEX::matchEntire)?.groupValues?.get(1) ?: return null
  val full = if (hex.length == 3) hex.map { "$it$it" }.joinToString("") else hex
  return full.padStart(8, 'f').toLong(16).toInt()
}

object ChittiFace {
  private const val ACROSS = 36f

  fun color(face: JSONObject?): Int? = faceColor(face?.optString("color"))

  fun circle(face: JSONObject?, size: Int): Bitmap? = drawn(face, size, ACROSS) { canvas, color ->
    canvas.drawCircle(size / 2f, size / 2f, size / 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply {
      this.color = ColorUtils.blendARGB(Color.WHITE, color, 0.24f)
    })
  }

  fun plain(face: JSONObject?, size: Int): Bitmap? = drawn(face, size, FaceDrawing.ROOM) { _, _ -> }

  private fun drawn(face: JSONObject?, size: Int, across: Float, behind: (Canvas, Int) -> Unit): Bitmap? = try {
    draw(face, size, across, behind)
  } catch (error: Exception) {
    Log.w("ChittiFace", "couldn't draw a bot's face", error)
    null
  }

  private fun draw(face: JSONObject?, size: Int, across: Float, behind: (Canvas, Int) -> Unit): Bitmap? {
    if (face == null) return null
    val color = color(face) ?: return null
    val values = face.getJSONArray("values")
    val marks = face.getJSONArray("marks").objects().map {
      Mark(
        d = it.getString("d"),
        fill = faceColor(it.optString("fill")),
        stroke = faceColor(it.optString("stroke")),
        width = it.optDouble("width", 0.0).toFloat(),
        opacity = it.optDouble("opacity", 1.0).toFloat(),
      )
    }
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    behind(canvas, color)
    canvas.scale(size / across, size / across)
    canvas.translate((across - 24) / 2, (across - 24) / 2 + if (marks.isEmpty()) 0f else 2f)
    FaceDrawing().apply {
      this.values = FloatArray(values.length()) { values.getDouble(it).toFloat() }
      this.color = color
      follows = face.getString("follows")
      setShape(face.getString("shape"))
      setMarks(marks)
    }.draw(canvas)
    return bitmap
  }
}
