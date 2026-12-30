package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertEquals
import org.junit.Test

class PhoneUseBarTest {
  @Test
  fun `the bar says each step in plain words`() {
    assertEquals("Opening Clock", workWords("open", "Clock", 0))
    assertEquals("Opening a link", workWords("open", "", 0))
    assertEquals("Tapping Network & internet", workWords("tap", "Network & internet · Mobile, Wi-Fi, hotspot", 0))
    assertEquals("Tapping", workWords("tap", "", 0))
    assertEquals("Setting Brightness to 40%", workWords("set", "Brightness", 40))
    assertEquals("Typing", workWords("type", "Message", 0))
    assertEquals("Waiting for Sent", workWords("wait", "Sent", 0))
  }

  @Test
  fun `the bar shows who is talking and goes quiet after`() {
    val voice = PhoneUseVoice()
    voice.heard(VoiceMeter.Sample(you = 0.6, bot = 0.0, mic = true), 1_000)
    assertEquals(PhoneUseVoice.Turn.HIM, voice.turn(1_100))
    voice.heard(VoiceMeter.Sample(you = 0.0, bot = 0.6, mic = true), 1_200)
    assertEquals(PhoneUseVoice.Turn.BOT, voice.turn(1_800))
    assertEquals(PhoneUseVoice.Turn.NOBODY, voice.turn(2_000))
    assertEquals(0f, voice.loud(2_000), 0f)
  }

  @Test
  fun `the question and answer stay after the Mac clears the captions, until he asks again`() {
    val idle = ChittiCalls.State("live", "errands", "call", false, null)
    val answered = idle.caption(true, "Start a timer").caption(true, null).caption(false, "It's running.").caption(false, null)
    assertEquals(listOf("Start a timer", "It's running."), listOf(answered.asked, answered.answer))
    assertEquals(listOf(null, null), listOf(answered.heard, answered.saying))
    val again = answered.caption(true, "Make it five")
    assertEquals(listOf("Make it five", null), listOf(again.asked, again.answer))
  }

  @Test
  fun `sound with the microphone closed is never his`() {
    val voice = PhoneUseVoice()
    voice.heard(VoiceMeter.Sample(you = 0.9, bot = 0.0, mic = false), 1_000)
    assertEquals(PhoneUseVoice.Turn.NOBODY, voice.turn(1_000))
  }
}
