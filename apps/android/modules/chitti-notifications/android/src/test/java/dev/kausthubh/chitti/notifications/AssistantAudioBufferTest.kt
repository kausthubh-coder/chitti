package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class AssistantAudioBufferTest {
  @Test
  fun preservesSpeechOnsetAndEveryFrameThroughConnection() {
    val audio = AssistantAudioBuffer(leadBytes = 4, limitBytes = 12)
    audio.record(byteArrayOf(1, 2, 3, 4, 5, 6), 6)
    audio.speechStarted()
    audio.record(byteArrayOf(7, 8, 9, 10), 4)
    assertArrayEquals(byteArrayOf(3, 4, 5, 6, 7, 8, 9, 10), audio.take())
    assertFalse(audio.record(byteArrayOf(11, 12), 2))
    assertNull(audio.take())
  }

  @Test
  fun cancelsThePendingAudioWhenTheAssistantCloses() {
    val audio = AssistantAudioBuffer(leadBytes = 4, limitBytes = 8)
    audio.record(byteArrayOf(1, 2), 2)
    audio.speechStarted()
    audio.record(byteArrayOf(3, 4), 2)
    audio.discard()
    assertFalse(audio.record(byteArrayOf(5, 6), 2))
    assertNull(audio.take())
  }

  @Test
  fun preservesTheOpeningWhenConnectionTakesTooLong() {
    val audio = AssistantAudioBuffer(leadBytes = 4, limitBytes = 8)
    audio.record(byteArrayOf(1, 2, 3, 4), 4)
    audio.speechStarted()
    assertFalse(audio.record(byteArrayOf(5, 6, 7, 8, 9, 10), 6))
    assertArrayEquals(byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8), audio.take())
  }
}
