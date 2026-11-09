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
    assertTrue(inbox.claim(item("b", 70), onChat = false))
    assertFalse(inbox.claim(item("a", 50), onChat = false))
    val fetched = inbox.pending("inbox")!!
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
    assertTrue(afterDeath.claim(item("new", 91), onChat = false))
    assertFalse(ChittiInbox(store).claim(item("new", 91), onChat = false))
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
}
