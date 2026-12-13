package dev.kausthubh.chitti.notifications

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.roundToInt
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Test

class VoiceLevelTest {
  private fun tone(amplitude: Double): ByteBuffer {
    val buffer = ByteBuffer.allocateDirect(480 * 2).order(ByteOrder.nativeOrder())
    for (i in 0 until 480) buffer.putShort((sin(2 * PI * 440 * i / 48_000) * amplitude * 32767).roundToInt().toShort())
    buffer.flip()
    return buffer
  }

  @Test
  fun silenceIsZero() {
    assertEquals(0.0, VoiceLevel.ofPcm16(tone(0.0)), 0.0)
    assertEquals(0.0, VoiceLevel.ofPcm16(ByteBuffer.allocateDirect(0)), 0.0)
  }

  @Test
  fun roomHissStaysAtTheFloor() {
    assertEquals(0.0, VoiceLevel.ofPcm16(tone(0.003)), 0.0)
  }

  @Test
  fun speechLevelsSpreadAcrossTheRange() {
    assertEquals(0.415, VoiceLevel.ofPcm16(tone(0.025)), 0.01)
    assertEquals(0.83, VoiceLevel.ofPcm16(tone(0.14)), 0.01)
  }

  @Test
  fun loudSpeechFillsTheBarsButNeverMore() {
    assertEquals(1.0, VoiceLevel.ofPcm16(tone(0.5)), 0.0)
    assertEquals(1.0, VoiceLevel.ofPcm16(tone(1.0)), 0.0)
  }

  @Test
  fun readingDoesNotMoveTheBuffer() {
    val buffer = tone(0.1)
    VoiceLevel.ofPcm16(buffer)
    assertEquals(0, buffer.position())
  }
}

class VoiceMeterTest {
  @Test
  fun resumingAfterAStallDropsThePreviousPeak() {
    val meter = VoiceMeter()
    meter.update(0, you = 0.0)
    meter.update(20, bot = 1.0)
    assertEquals(VoiceMeter.Sample(0.0, 0.0, true), meter.update(800, you = 0.0))
  }

  @Test
  fun stoppedPlaybackDoesNotLatchWhileTheMicrophoneKeepsReportingSilence() {
    val meter = VoiceMeter()
    assertEquals(VoiceMeter.Sample(0.0, 0.6, false), meter.update(0, bot = 0.6))
    assertEquals(VoiceMeter.Sample(0.0, 0.0, true), meter.update(40, you = 0.0))
    assertEquals(VoiceMeter.Sample(0.0, 0.2, false), meter.update(250, bot = 0.2))
  }

  @Test
  fun shortSyllablesBetweenFramesSurviveOnBothChannels() {
    val meter = VoiceMeter()
    meter.update(0, you = 0.0)
    assertEquals(null, meter.update(10, you = 0.9))
    assertEquals(null, meter.update(20, bot = 0.4))
    assertEquals(null, meter.update(30, you = 0.1))
    assertEquals(VoiceMeter.Sample(0.9, 0.4, true), meter.update(40, bot = 0.0))
  }
}
