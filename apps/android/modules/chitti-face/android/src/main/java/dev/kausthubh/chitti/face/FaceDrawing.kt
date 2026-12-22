package dev.kausthubh.chitti.face

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import androidx.core.graphics.PathParser
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sign

class Mark(
  @Field val d: String = "",
  @Field val fill: Int? = null,
  @Field val stroke: Int? = null,
  @Field val width: Float = 0f,
  @Field val opacity: Float = 1f,
) : Record

class FaceDrawing {
  var values = FloatArray(0)
  var color = Color.GRAY
  var small = false
  var follows = "body"
  private var shape = Path()
  private var marks = listOf<Pair<Path, Mark>>()
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val path = Path()

  fun setShape(d: String) {
    shape = PathParser.createPathFromPathData(d)
  }

  fun setMarks(list: List<Mark>) {
    marks = list.map { PathParser.createPathFromPathData(it.d) to it }
  }

  fun draw(canvas: Canvas) {
    if (values.size < 24) return
    val v = values
    val (px, py) = v
    val fx = v[2]
    val fy = v[3]
    val brow = v[4]
    val worry = v[5]
    val mw = v[6]
    val mc = v[7]
    val mo = v[8]
    val mx = v[9]
    val lid = v[10]
    val arc = v[11]
    val blink = v[12]
    val es = v[13]
    val browOn = v[14]
    canvas.save()
    canvas.translate(12 + v[15], 22 + v[16])
    canvas.rotate(v[17])
    canvas.scale(v[18], v[19])
    canvas.translate(-12f, -22f)
    fill(canvas, shape, color)

    val y0 = fy + if (small) 0.5f else 0f
    val closing = min(1f, abs(arc) * 2)
    val bend = max(0f, abs(arc) - 0.5f) * 2 * sign(arc)
    val gap = if (small) 3.75f else 3.2f
    val open = max(0.07f, (1 - closing) * (1 - 0.93f * blink.coerceIn(0f, 1f)))
    val top = -2.5f + lid * 5.5f
    val big = es * if (small) 1.34f else 1f
    val pupil = if (small) 1.4f else 1.25f
    for (side in intArrayOf(-1, 1)) {
      val away = max(0f, side * fx)
      if (closing > 0.96f) {
        path.rewind()
        path.moveTo(12 + side * gap + fx - 1.95f, 11.4f + bend * 0.75f + y0)
        path.rQuadTo(1.95f, -3 * bend, 3.9f, 0f)
        stroke(canvas, path, 1.6f)
      } else {
        val x = 12 + side * (gap - away * 0.22f) + fx
        val y = 11 + y0
        val sx = big * (1 - away * 0.085f)
        val sy = big * open
        oval(canvas, x, y, 2.3f * sx, 2.7f * sy, Color.WHITE)
        oval(canvas, x + px * 0.95f * sx, y + py * 1.05f * sy, pupil * sx, pupil * sy, INK)
        path.rewind()
        path.moveTo(x - 2.7f * sx, y - 3.3f * sy)
        path.lineTo(x + 2.7f * sx, y - 3.3f * sy)
        path.lineTo(x + 2.7f * sx, y + top * sy)
        path.quadTo(x, y + (top - 1.6f) * sy, x - 2.7f * sx, y + top * sy)
        path.close()
        fill(canvas, path, color)
      }
      if (!small && browOn > 0) {
        val x = 12 + side * 3.35f + fx
        val y = 6.9f - brow * 0.75f - worry * 0.1f + y0
        val inner = y - worry * 0.75f
        val outer = y + worry * 0.55f
        path.rewind()
        path.moveTo(x - side * 1.75f, inner)
        path.quadTo(x, (inner + outer) / 2 - 0.75f * (1 - 0.7f * worry), x + side * 1.75f, outer)
        stroke(canvas, path, 1.2f, min(1f, browOn))
      }
    }
    if (!small) {
      val x = 12 + mx + fx
      val y = 16.5f - mc * 0.3f + y0
      val up = y + mc * 1.35f - mo * 0.9f
      val down = y + mc * 1.35f + mo * 2.3f
      path.rewind()
      path.moveTo(x - mw, y)
      path.cubicTo(x - mw * 0.6f, up, x + mw * 0.6f, up, x + mw, y)
      path.cubicTo(x + mw * 0.9f, down, x - mw * 0.9f, down, x - mw, y)
      path.close()
      fill(canvas, path, INK)
      stroke(canvas, path, 1.15f)
    }
    if (marks.isNotEmpty()) drawMarks(canvas)
    canvas.restore()
  }

  private fun drawMarks(canvas: Canvas) {
    val v = values
    val fx = v[2]
    val fy = v[3]
    val late = v[22] - v[17]
    val tip = v[23]
    when (follows) {
      "eyes" -> canvas.translate(fx, fy + if (small) 0.5f else 0f)
      "brow" -> {
        val up = 1 - v[11].coerceIn(0f, 1f)
        canvas.translate(fx * (1 - up * 0.5f), fy + 0.4f - up * 8.2f)
        canvas.rotate(up * late, 12f, 5f)
      }
      "body" -> canvas.rotate(late * 0.2f, 12f, 5f)
      else -> {
        canvas.translate(v[20] - v[15] + fx * 0.3f, min(0.6f, v[21] - v[16]) + fy * 0.3f - tip * 2)
        canvas.rotate(late + tip * 14, 12f, 5f)
      }
    }
    for ((shape, mark) in marks) {
      mark.fill?.let { fill(canvas, shape, it, mark.opacity) }
      mark.stroke?.let { stroke(canvas, shape, mark.width, mark.opacity, it) }
    }
  }

  private fun oval(canvas: Canvas, x: Float, y: Float, rx: Float, ry: Float, tint: Int) {
    paint.style = Paint.Style.FILL
    paint.color = tint
    canvas.drawOval(x - rx, y - ry, x + rx, y + ry, paint)
  }

  private fun fill(canvas: Canvas, shape: Path, tint: Int, opacity: Float = 1f) {
    paint.style = Paint.Style.FILL
    paint.color = tint
    paint.alpha = (255 * opacity).toInt()
    canvas.drawPath(shape, paint)
  }

  private fun stroke(canvas: Canvas, shape: Path, width: Float, opacity: Float = 1f, tint: Int = INK) {
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = width
    paint.color = tint
    paint.alpha = (255 * opacity).toInt()
    canvas.drawPath(shape, paint)
  }

  companion object {
    const val OVERHANG = 9f
    const val ROOM = 24 + 2 * OVERHANG
    private val INK = Color.parseColor("#17140F")
  }
}
