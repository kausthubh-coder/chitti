package dev.kausthubh.chitti.notifications

import java.io.DataInputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.roundToInt

internal object VoiceSound {
  const val RATE = 48_000
  const val BLOCK = RATE / 50
  const val RAW_BYTES = 4
  private const val WAV_BYTES = 3
  private const val HEADER = 44
  private const val CHUNK = 65_536
  private const val FULL_SCALE = 8_388_607.0
  private const val LOUDEST = 0.891f
  private const val SILENT_BELOW = 0.0005f
  private const val TAP_BLOCKS = 13

  fun peakOf(samples: FloatArray, count: Int): Float {
    var peak = 0f
    for (i in 0 until count) peak = maxOf(peak, abs(samples[i]))
    return peak
  }

  fun loudestBeforeTap(blockPeaks: List<Float>): Float =
    (if (blockPeaks.size > TAP_BLOCKS * 2) blockPeaks.dropLast(TAP_BLOCKS) else blockPeaks).maxOrNull() ?: 0f

  fun gainFor(loudest: Float): Float = if (loudest < SILENT_BELOW) 1f else LOUDEST / loudest

  fun header(samples: Long): ByteArray {
    val bytes = samples * WAV_BYTES
    return ByteBuffer.allocate(HEADER).order(ByteOrder.LITTLE_ENDIAN).apply {
      put("RIFF".toByteArray()).putInt((HEADER - 8 + bytes + bytes % 2).toInt()).put("WAVE".toByteArray())
      put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1)
      putInt(RATE).putInt(RATE * WAV_BYTES).putShort(WAV_BYTES.toShort()).putShort((WAV_BYTES * 8).toShort())
      put("data".toByteArray()).putInt(bytes.toInt())
    }.array()
  }

  fun writeWav(raw: File, wav: File, gain: Float) {
    val samples = raw.length() / RAW_BYTES
    val bytes = ByteArray(CHUNK * RAW_BYTES)
    val sound = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer()
    val chunk = FloatArray(CHUNK)
    val out = ByteArray(CHUNK * WAV_BYTES)
    DataInputStream(raw.inputStream()).use { from ->
      wav.outputStream().use { to ->
        to.write(header(samples))
        var left = samples
        while (left > 0) {
          val count = minOf(left, CHUNK.toLong()).toInt()
          from.readFully(bytes, 0, count * RAW_BYTES)
          sound.position(0)
          sound.get(chunk, 0, count)
          var at = 0
          for (i in 0 until count) {
            val sample = ((chunk[i] * gain).coerceIn(-1f, 1f) * FULL_SCALE).roundToInt()
            out[at++] = sample.toByte()
            out[at++] = (sample shr 8).toByte()
            out[at++] = (sample shr 16).toByte()
          }
          to.write(out, 0, at)
          left -= count
        }
        if (samples * WAV_BYTES % 2 == 1L) to.write(0)
      }
    }
  }
}
