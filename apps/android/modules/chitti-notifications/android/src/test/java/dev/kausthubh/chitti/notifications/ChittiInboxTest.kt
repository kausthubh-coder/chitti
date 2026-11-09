package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChittiInboxTest {
  private class MapStore : InboxStore {
    val values = HashMap<String, Any?>()
    override fun long(key: String) = values[key] as? Long ?: 0L
    override fun string(key: String) = values[key] as? String
    override fun write(values: Map<String, Any?>) {
      for ((k, v) in values) if (v == null) this.values.remove(k) else this.values[k] = v
    }
    override fun keys(): Set<String> = values.keys.toSet()
  }

  private fun item(itemId: String, seq: Long) = ChittiInbox.Item("inbox", itemId, "inbox", seq)

  @Test
  fun openingTheChatWhileTheWorkerFetchesKeepsTheNotificationOff() {
    val inbox = ChittiInbox(MapStore())
    val posted = mutableListOf<String>()
    assertTrue(inbox.claim(item("m1", 40), onChat = false))
    val fetched = inbox.pending("inbox")!!
    inbox.read("inbox", 41) {}
    assertFalse(inbox.publish(fetched, hidden = { false }) { posted.add(fetched.itemId) })
    assertEquals(emptyList<String>(), posted)
  }

  @Test
  fun anOlderDeliveryThatClaimsLateNeverReplacesTheNewerOne() {
    val inbox = ChittiInbox(MapStore())
    val posted = mutableListOf<String>()
    inbox.claim(item("b", 70), onChat = false)
    inbox.claim(item("a", 50), onChat = false)
    val fetched = inbox.pending("inbox")!!
    assertEquals("b", fetched.itemId)
    assertTrue(inbox.publish(fetched, hidden = { false }) { posted.add(fetched.itemId) })
    assertEquals(listOf("b"), posted)
  }

  @Test
  fun aWorkerHoldingAnOlderItemStandsDownAndTheNextRunPostsTheNewest() {
    val inbox = ChittiInbox(MapStore())
    val posted = mutableListOf<String>()
    assertTrue(inbox.claim(item("a", 50), onChat = false))
    val stale = inbox.pending("inbox")!!
    assertTrue(inbox.claim(item("b", 70), onChat = false))
    assertFalse(inbox.publish(stale, hidden = { false }) { posted.add(stale.itemId) })
    val next = inbox.pending("inbox")!!
    assertTrue(inbox.publish(next, hidden = { false }) { posted.add(next.itemId) })
    assertEquals(listOf("b"), posted)
    assertNull(inbox.pending("inbox"))
  }

  @Test
  fun whatHeReadStaysReadAfterTheAppDiesAndOrderComesFromTheMacsSeqNotAClock() {
    val store = MapStore()
    ChittiInbox(store).read("inbox", 90) {}
    val afterDeath = ChittiInbox(store)
    assertFalse(afterDeath.claim(item("old", 89), onChat = false))
    assertFalse(afterDeath.claim(item("read", 90), onChat = false))
    assertNull(afterDeath.pending("inbox"))
    afterDeath.claim(item("new", 91), onChat = false)
    val posted = mutableListOf<String>()
    val pending = ChittiInbox(store).pending("inbox")!!
    assertTrue(ChittiInbox(store).publish(pending, hidden = { false }) { posted.add(pending.itemId) })
    assertFalse(ChittiInbox(store).claim(item("new", 91), onChat = false))
    assertNull(ChittiInbox(store).pending("inbox"))
    assertEquals(listOf("new"), posted)
  }

  @Test
  fun aMessageThatArrivesWithTheChatOpenIsReadAndNeverPostsLater() {
    val inbox = ChittiInbox(MapStore())
    assertFalse(inbox.claim(item("m1", 10), onChat = true))
    assertNull(inbox.pending("inbox"))
    assertFalse(inbox.claim(item("m1", 10), onChat = false))
  }

  @Test
  fun hiddenAtPublishTimeDropsItWithoutPosting() {
    val inbox = ChittiInbox(MapStore())
    var posted = 0
    inbox.claim(item("m1", 10), onChat = false)
    val fetched = inbox.pending("inbox")!!
    assertFalse(inbox.publish(fetched, hidden = { true }) { posted++ })
    assertEquals(0, posted)
    assertNull(inbox.pending("inbox"))
  }

  @Test
  fun anAppKilledAfterTheClaimButBeforeTheJobWasQueuedStillPostsOnTheNextCopy() {
    val store = MapStore()
    assertTrue(ChittiInbox(store).claim(item("m1", 40), onChat = false))
    val restarted = ChittiInbox(store)
    assertTrue(restarted.claim(item("m1", 40), onChat = false))
    val posted = mutableListOf<String>()
    val pending = restarted.pending("inbox")!!
    assertTrue(restarted.publish(pending, hidden = { false }) { posted.add(pending.itemId) })
    assertEquals(listOf("m1"), posted)
  }

  @Test
  fun anAppKilledMidPostKeepsTheMessageAndThePostAfterRestartIsQuiet() {
    val store = MapStore()
    ChittiInbox(store).claim(item("m1", 40), onChat = false)
    val dying = ChittiInbox(store)
    val fetched = dying.pending("inbox")!!
    try {
      dying.publish(fetched, hidden = { false }) { throw IllegalStateException("app killed mid-post") }
    } catch (_: IllegalStateException) {
    }
    val restarted = ChittiInbox(store)
    val retries = mutableListOf<Boolean>()
    val pending = restarted.pending("inbox")
    assertEquals("m1", pending?.itemId)
    assertTrue(restarted.publish(pending!!, hidden = { false }) { retries.add(it) })
    assertEquals(listOf(true), retries)
    assertNull(restarted.pending("inbox"))
  }

  @Test
  fun onStartTheAppFindsEveryBotWithAMessageStillToPost() {
    val store = MapStore()
    val inbox = ChittiInbox(store)
    inbox.claim(ChittiInbox.Item("inbox", "m1", "inbox", 40), onChat = false)
    inbox.claim(ChittiInbox.Item("school", "s1", "school", 41), onChat = false)
    inbox.claim(ChittiInbox.Item("errands", "e1", "errands", 42), onChat = true)
    assertEquals(setOf("inbox", "school"), ChittiInbox(store).pendingBots().toSet())
  }
}
