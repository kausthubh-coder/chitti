package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CallLifetimeTest {
  private val calls = CallLifetime()

  @Test
  fun ordinaryCallAttachesOnceAndIgnoresSheetCleanup() {
    val id = calls.begin(assistant = false)
    assertTrue(calls.awaitingService(id))
    assertEquals(CallLifetime.Attach.OPEN_PEER, calls.serviceReady(id))
    assertNull(calls.serviceReady(id))
    assertFalse(calls.finish(id, sheetOnly = true))
    assertTrue(calls.finish(id))
    assertFalse(calls.finish(id))
  }

  @Test
  fun sheetDismissalStopsBriefVoiceAndCannotStopAnotherSessionWithTheSameBot() {
    val brief = calls.begin(assistant = true)
    assertFalse(calls.usesService)
    assertFalse(calls.awaitingService(brief))
    assertNull(calls.serviceReady(brief))
    assertTrue(calls.finish(brief, sheetOnly = true))
    val next = calls.begin(assistant = false)
    assertFalse(calls.finish(brief, sheetOnly = true))
    assertFalse(calls.keepTalking(brief))
    assertTrue(calls.awaitingService(next))
  }

  @Test
  fun explicitContinuationSurvivesPauseBeforePromotionAndCleanupAfterItWithoutAnotherOffer() {
    val id = calls.begin(assistant = true)
    assertTrue(calls.keepTalking(id))
    assertTrue(calls.usesService)
    assertFalse(calls.keepTalking(id))
    assertFalse(calls.finish(id, sheetOnly = true))
    assertEquals(CallLifetime.Attach.KEEP_PEER, calls.serviceReady(id))
    assertFalse(calls.finish(id, sheetOnly = true))
    assertNull(calls.serviceReady(id))
    assertTrue(calls.finish(id))
    assertFalse(calls.finish(id))
  }

  @Test
  fun stoppedOrColdProcessCannotStartAudioFromAServiceIntent() {
    val id = calls.begin(assistant = true)
    calls.keepTalking(id)
    assertTrue(calls.finish(id))
    assertNull(calls.serviceReady(id))
    val cold = CallLifetime()
    assertNull(cold.serviceReady(id))
    assertNull(cold.serviceReady(-1))
    assertFalse(cold.keepTalking(id))
    assertFalse(cold.finish(cold.generation))
  }

  @Test
  fun blockedNotificationsNeverLeaveAnInvisibleMicrophone() {
    assertTrue(canRunOngoingAudio(assistant = false, visible = true, notifications = false))
    assertFalse(canRunOngoingAudio(assistant = true, visible = true, notifications = false))
    for (assistant in listOf(false, true)) {
      assertFalse(canRunOngoingAudio(assistant, visible = false, notifications = false))
      assertTrue(canRunOngoingAudio(assistant, visible = false, notifications = true))
    }
  }

  @Test
  fun peerCannotPostToTheAudioThreadAfterHangupOrRedial() {
    val first = calls.begin(assistant = false)
    assertEquals(CallLifetime.Attach.OPEN_PEER, calls.serviceReady(first))
    val posted = mutableListOf<String>()
    calls.postPeerChange(first) { posted.add("connected") }
    assertTrue(calls.finish(first))
    calls.postPeerChange(first) { posted.add("closed after hangup") }
    val next = calls.begin(assistant = false)
    assertEquals(CallLifetime.Attach.OPEN_PEER, calls.serviceReady(next))
    calls.postPeerChange(first) { posted.add("failed after redial") }
    calls.postPeerChange(next) { posted.add("connected again") }
    assertEquals(listOf("connected", "connected again"), posted)
  }

  @Test
  fun assistantPeerKeepsPostingThroughServiceHandoffAndReconnect() {
    val id = calls.begin(assistant = true)
    val posted = mutableListOf<String>()
    calls.postPeerChange(id) { posted.add("connected") }
    calls.connected(id)
    assertTrue(calls.keepTalking(id))
    assertFalse(calls.finish(id, sheetOnly = true))
    calls.postPeerChange(id) { posted.add("disconnected") }
    assertTrue(calls.disconnected(id))
    assertEquals(CallLifetime.Attach.KEEP_PEER, calls.serviceReady(id))
    calls.postPeerChange(id) { posted.add("reconnected") }
    assertTrue(calls.finish(id))
    calls.postPeerChange(id) { posted.add("closed") }
    assertEquals(listOf("connected", "disconnected", "reconnected"), posted)
  }

  @Test
  fun staleCallbacksCannotAttachToOrEndTheReplacementCall() {
    val first = calls.begin(assistant = false)
    assertTrue(calls.finish(first))
    val second = calls.begin(assistant = false)
    assertNull(calls.serviceReady(first))
    assertEquals(CallLifetime.Attach.OPEN_PEER, calls.serviceReady(second))
    calls.connected(first)
    assertEquals(60_000L, calls.deadline!!.ms)
    calls.connected(second)
    assertFalse(calls.disconnected(first))
    assertFalse(calls.finish(first))
    assertTrue(calls.active)
    assertTrue(calls.usesService)
    assertTrue(calls.disconnected(second))
    assertTrue(calls.finish(second))
    assertFalse(calls.usesService)
    assertFalse(calls.finish(second))
  }

  @Test
  fun disconnectHasOneDeadlineUntilRecoveryAndOldTimersCannotEndTheNextAttempt() {
    for (assistant in listOf(false, true)) {
      val id = calls.begin(assistant)
      val setup = calls.deadline!!
      assertEquals(60_000L, setup.ms)
      calls.connected(id)
      assertNull(calls.deadline)
      calls.disconnected(id)
      val first = calls.deadline!!
      assertEquals(30_000L, first.ms)
      calls.disconnected(id)
      assertTrue(first === calls.deadline)
      calls.connected(id)
      assertNull(calls.deadline)
      calls.disconnected(id)
      assertFalse(first === calls.deadline)
      calls.finish(id)
      assertNull(calls.deadline)
      calls.disconnected(id)
      assertNull(calls.deadline)
    }
  }
}
