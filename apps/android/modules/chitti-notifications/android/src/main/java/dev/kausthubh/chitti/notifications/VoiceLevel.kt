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

internal class VoiceMeter {
  data class Sample(val you: Double, val bot: Double, val mic: Boolean)

  private var input = 0.0
  private var output = 0.0
  private var inputAt: Long? = null
  private var sentAt: Long? = null

  @Synchronized
  fun update(now: Long, you: Double? = null, bot: Double? = null): Sample? {
    if (sentAt?.let { now - it >= 150 } == true) {
      input = 0.0
      output = 0.0
    }
    if (you != null) {
      inputAt = now
      input = maxOf(input, you)
    }
    if (bot != null) output = maxOf(output, bot)
    if (sentAt?.let { now - it < 33 } == true) return null
    val sample = Sample(input, output, inputAt?.let { now - it < 150 } == true)
    input = 0.0
    output = 0.0
    sentAt = now
    return sample
  }
}
