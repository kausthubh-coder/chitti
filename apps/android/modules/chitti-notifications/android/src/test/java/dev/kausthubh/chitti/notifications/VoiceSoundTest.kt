package dev.kausthubh.chitti.notifications

import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class VoiceSoundTest {
  private fun wavOf(gain: Float, vararg samples: Float): ByteBuffer {
    val raw = File.createTempFile("voice", ".f32")
    val wav = File.createTempFile("voice", ".wav")
    try {
      val bytes = ByteBuffer.allocate(samples.size * 4).order(ByteOrder.LITTLE_ENDIAN)
      samples.forEach { bytes.putFloat(it) }
      raw.writeBytes(bytes.array())
      VoiceSound.writeWav(raw, wav, gain)
      return ByteBuffer.wrap(wav.readBytes()).order(ByteOrder.LITTLE_ENDIAN)
    } finally {
      raw.delete()
      wav.delete()
    }
  }

  private fun soundIn(wav: ByteBuffer) = List(wav.getInt(40) / 3) { i ->
    val at = 44 + i * 3
    (wav.get(at + 2).toInt() shl 16) or ((wav.get(at + 1).toInt() and 0xff) shl 8) or (wav.get(at).toInt() and 0xff)
  }

  @Test
  fun aTakeIsA24BitMono48kWav() {
    val wav = wavOf(1f, 0f, 0.5f, -0.5f)
    assertEquals(44 + 9 + 1, wav.capacity())
    assertEquals(wav.capacity() - 8, wav.getInt(4))
    assertEquals(1, wav.getShort(20).toInt())
    assertEquals(1, wav.getShort(22).toInt())
    assertEquals(48_000, wav.getInt(24))
    assertEquals(144_000, wav.getInt(28))
    assertEquals(3, wav.getShort(32).toInt())
    assertEquals(24, wav.getShort(34).toInt())
    assertEquals(listOf(0, 4_194_304, -4_194_303), soundIn(wav))
  }

  @Test
  fun detailTooQuietFor16BitsIsKept() {
    assertEquals(listOf(84, -84), soundIn(wavOf(1f, 0.00001f, -0.00001f)))
  }

  @Test
  fun quietSpeechIsRaisedJustBelowFullScale() {
    assertEquals(0.891f, 0.02f * VoiceSound.gainFor(0.02f), 0.0001f)
    assertEquals(0.891f, 1f * VoiceSound.gainFor(1f), 0.0001f)
  }

  @Test
  fun aSilentRoomIsNotRaised() {
    assertEquals(1f, VoiceSound.gainFor(0.0002f), 0f)
    assertEquals(1f, VoiceSound.gainFor(0f), 0f)
  }

  @Test
  fun theTapThatStopsTheRecordingDoesNotSetTheVolume() {
    val speech = List(100) { 0.05f }
    assertEquals(0.05f, VoiceSound.loudestBeforeTap(speech + List(10) { 0.9f }), 0f)
    assertEquals(0.3f, VoiceSound.loudestBeforeTap(listOf(0.1f, 0.3f)), 0f)
    assertEquals(0f, VoiceSound.loudestBeforeTap(emptyList()), 0f)
  }

  @Test
  fun aTapLouderThanTheSpeechStaysInRange() {
    assertArrayEquals(intArrayOf(8_388_607, -8_388_607), soundIn(wavOf(20f, 0.9f, -0.9f)).toIntArray())
  }
}
