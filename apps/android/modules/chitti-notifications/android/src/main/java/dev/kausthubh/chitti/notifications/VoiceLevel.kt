package dev.kausthubh.chitti.notifications

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.log10
import kotlin.math.sqrt

internal object VoiceLevel {
  const val FLOOR_DB = -50.0
  const val CEILING_DB = -14.0

  fun ofPcm16(data: ByteBuffer): Double {
    val samples = data.duplicate().order(ByteOrder.nativeOrder()).asShortBuffer()
    val count = samples.remaining()
    if (count == 0) return 0.0
    var sum = 0.0
    for (i in 0 until count) {
      val sample = samples.get(i) / 32768.0
      sum += sample * sample
    }
    return fromRms(sqrt(sum / count))
  }

  fun fromRms(rms: Double): Double {
    if (rms <= 0.0) return 0.0
    val db = 20 * log10(rms)
    return ((db - FLOOR_DB) / (CEILING_DB - FLOOR_DB)).coerceIn(0.0, 1.0)
  }
}
