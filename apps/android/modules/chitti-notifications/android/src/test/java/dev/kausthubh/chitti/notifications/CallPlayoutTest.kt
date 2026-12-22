package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CallPlayoutTest {
  private val playout = CallPlayout()
  private fun sound(value: Int) = ShortArray(CallPlayout.FRAME) { value.toShort() }

  @Test
  fun playsInOrderAndReportsWhatWasHeardOnlyOnceTheHeadPassesIt() {
    playout.offer(20, sound(1))
    playout.offer(40, sound(2))
    assertArrayEquals(sound(1), playout.take())
    assertArrayEquals(sound(2), playout.take())
    assertNull(playout.playedAt(479))
    assertEquals(20L, playout.playedAt(480))
    assertNull(playout.playedAt(959))
    assertEquals(40L, playout.playedAt(960))
  }

  @Test
  fun aShortBreakInSpeechIsAGapAndAPauseBetweenRepliesIsNot() {
    assertArrayEquals(sound(0), playout.take())
    playout.offer(20, sound(5))
    playout.take()
    playout.take()
    playout.take()
    playout.offer(40, sound(5))
    playout.take()
    assertEquals(1, playout.gaps)
    repeat(26) { playout.take() }
    playout.offer(60, sound(5))
    playout.take()
    assertEquals(1, playout.gaps)
  }

  @Test
  fun aSlowLineDropsTheOldestSoundInsteadOfFallingBehind() {
    for (i in 1..40) playout.offer(i * 20L, sound(i))
    assertEquals(10, playout.dropped)
    assertArrayEquals(sound(11), playout.take())
  }

  @Test
  fun interruptingLeavesNothingToPlayOrReport() {
    playout.offer(20, sound(1))
    playout.take()
    playout.offer(40, sound(2))
    playout.clear()
    assertArrayEquals(sound(0), playout.take())
    assertNull(playout.playedAt(10_000))
    playout.offer(60, sound(3))
    playout.take()
    assertEquals(60L, playout.playedAt(960))
  }
}
