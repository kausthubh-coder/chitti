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

  private fun notice(
    key: String,
    seq: Long,
    op: String = "show",
    loud: Boolean = op == "show",
    ledger: String = "mac",
  ) = ChittiInbox.Notice.from(mapOf("ledger_id" to ledger, "key" to key, "seq" to "$seq", "op" to op, "loud" to "$loud"))!!

  private class Tray {
    val showing = mutableMapOf<String, Long>()
    var buzzes = 0

    fun apply(notice: ChittiInbox.Notice) {
      if (notice.op == "close") showing.remove(notice.key)
      else showing[notice.key] = notice.seq
      if (notice.loud) buzzes++
    }
  }

  @Test
  fun ClosedAlertNeverShows() {
    val inbox = ChittiInbox(MapStore())
    val tray = Tray()
    inbox.notice(notice("card:question", 12, "close"), tray::apply)
    inbox.notice(notice("reminder:question", 10), tray::apply)
    inbox.notice(notice("card:question", 10), tray::apply)
    assertEquals(emptyMap<String, Long>(), tray.showing)
    assertEquals(0, tray.buzzes)
  }

  @Test
  fun ClosedAlertNeverShowsAfterSyncWhenTheCloseWasDropped() {
    val inbox = ChittiInbox(MapStore())
    val tray = Tray()
    inbox.notice(notice("card:old", 10), tray::apply)
    inbox.notice(notice("card:new", 13), tray::apply)
    inbox.sync("mac", 12, emptyList(), {}, tray::apply)
    inbox.notice(notice("card:old", 10), tray::apply)
    inbox.notice(notice("reminder:old", 10), tray::apply)
    inbox.notice(notice("card:never-seen", 11), tray::apply)
    assertEquals(mapOf("card:new" to 13L), tray.showing)
    assertEquals(2, tray.buzzes)
  }

  @Test
  fun LiveShowsNow() {
    val store = MapStore()
    val tray = Tray()
    ChittiInbox(store).notice(notice("live", 12, "update"), tray::apply)
    ChittiInbox(store).notice(notice("live", 10, "update"), tray::apply)
    ChittiInbox(store).sync("mac", 11, listOf(notice("live", 11, "update")), {}, tray::apply)
    assertEquals(mapOf("live" to 12L), tray.showing)
    assertEquals(0, tray.buzzes)
  }

  @Test
  fun OneBuzzPerAlert() {
    val store = MapStore()
    val tray = Tray()
    val show = notice("card:question", 10)
    ChittiInbox(store).notice(show, tray::apply)
    ChittiInbox(store).notice(show, tray::apply)
    ChittiInbox(store).sync("mac", 12, listOf(notice("card:question", 12)), {}, tray::apply)
    assertEquals(mapOf("card:question" to 12L), tray.showing)
    assertEquals(1, tray.buzzes)
  }

  @Test
  fun SwipedStaysGone() {
    val store = MapStore()
    val tray = Tray()
    val inbox = ChittiInbox(store)
    val show = notice("card:question", 10)
    inbox.notice(show, tray::apply)
    inbox.dismissCard("question") { tray.showing.remove(show.key) }
    val restarted = ChittiInbox(store)
    restarted.notice(show, tray::apply)
    restarted.notice(notice("reminder:question", 10), tray::apply)
    restarted.sync("mac", 12, listOf(notice("card:question", 12)), {}, tray::apply)
    assertEquals(emptyMap<String, Long>(), tray.showing)
    assertEquals(1, tray.buzzes)
  }

  @Test
  fun NoBuzzWhileWatchingWhenTheFirstCopyIsASync() {
    val inbox = ChittiInbox(MapStore())
    val tray = Tray()
    inbox.sync("mac", 10, listOf(notice("card:question", 10)), {}, tray::apply)
    assertEquals(mapOf("card:question" to 10L), tray.showing)
    assertEquals(0, tray.buzzes)
  }

  @Test
  fun anUpdateBeforeTheInitialShowStillDisplaysTheNewerCardQuietly() {
    val inbox = ChittiInbox(MapStore())
    val tray = Tray()
    inbox.notice(notice("card:question", 12, "update"), tray::apply)
    inbox.notice(notice("card:question", 10), tray::apply)
    assertEquals(mapOf("card:question" to 12L), tray.showing)
    assertEquals(0, tray.buzzes)
  }

  @Test
  fun aDifferentMacHasItsOwnSeqsAndSwitchingBackKeepsADismissedCardGone() {
    val inbox = ChittiInbox(MapStore())
    val tray = Tray()
    inbox.sync("mac", 900, listOf(notice("card:one", 900)), tray.showing::clear, tray::apply)
    inbox.dismissCard("one") { tray.showing.remove("card:one") }
    inbox.sync("dev", 10, listOf(notice("card:two", 10)), tray.showing::clear, tray::apply)
    inbox.notice(notice("card:three", 11, ledger = "dev"), tray::apply)
    inbox.notice(notice("card:late", 901), tray::apply)
    assertEquals(mapOf("card:two" to 10L, "card:three" to 11L), tray.showing)
    inbox.sync("mac", 900, listOf(notice("card:one", 900)), tray.showing::clear, tray::apply)
    assertEquals(emptyMap<String, Long>(), tray.showing)
    assertEquals(1, tray.buzzes)
  }

  private fun item(itemId: String, seq: Long) = ChittiInbox.Item("inbox", itemId, "inbox", seq)

  @Test
  fun openingTheChatWhileTheWorkerFetchesKeepsTheNotificationOff() {
    val inbox = ChittiInbox(MapStore())
    val posted = mutableListOf<String>()
    assertTrue(inbox.claim(item("m1", 40), onChat = false))
    val fetched = inbox.pending("inbox")!!
    inbox.read("inbox", 41) {}
    assertFalse(inbox.publish(fetched, hidden = { false }, showing = { null }) { posted.add(fetched.itemId) })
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
    assertTrue(inbox.publish(fetched, hidden = { false }, showing = { null }) { posted.add(fetched.itemId) })
    assertEquals(listOf("b"), posted)
  }

  @Test
  fun aWorkerHoldingAnOlderItemStandsDownAndTheNextRunPostsTheNewest() {
    val inbox = ChittiInbox(MapStore())
    val posted = mutableListOf<String>()
    assertTrue(inbox.claim(item("a", 50), onChat = false))
    val stale = inbox.pending("inbox")!!
    assertTrue(inbox.claim(item("b", 70), onChat = false))
    assertFalse(inbox.publish(stale, hidden = { false }, showing = { null }) { posted.add(stale.itemId) })
    val next = inbox.pending("inbox")!!
    assertTrue(inbox.publish(next, hidden = { false }, showing = { null }) { posted.add(next.itemId) })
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
    assertTrue(ChittiInbox(store).publish(pending, hidden = { false }, showing = { null }) { posted.add(pending.itemId) })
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
    assertFalse(inbox.publish(fetched, hidden = { true }, showing = { null }) { posted++ })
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
    assertTrue(restarted.publish(pending, hidden = { false }, showing = { null }) { posted.add(pending.itemId) })
    assertEquals(listOf("m1"), posted)
  }

  @Test
  fun aNewerMessageKilledBeforeItsPostBuzzesOnRestartEvenWithAnOlderOneShowing() {
    val store = MapStore()
    val tray = HashMap<String, Long>()
    val buzzed = mutableListOf<Long>()
    val first = ChittiInbox(store)
    first.claim(item("old", 50), onChat = false)
    first.publish(first.pending("inbox")!!, hidden = { false }, showing = { tray["inbox"] }) { tray["inbox"] = 50; buzzed.add(50) }
    first.claim(item("new", 70), onChat = false)
    val fetched = first.pending("inbox")!!
    try {
      first.publish(fetched, hidden = { false }, showing = { tray["inbox"] }) { throw IllegalStateException("app killed before notify") }
    } catch (_: IllegalStateException) {
    }
    val restarted = ChittiInbox(store)
    val retry = restarted.pending("inbox")!!
    assertTrue(restarted.publish(retry, hidden = { false }, showing = { tray["inbox"] }) { tray["inbox"] = 70; buzzed.add(70) })
    assertEquals(listOf(50L, 70L), buzzed)
    assertNull(restarted.pending("inbox"))
  }

  @Test
  fun aPostThatLandedBeforeTheAppDiedNeverBuzzesAgainWhetherItIsShowingDismissedOrRecorded() {
    for (afterCrash in listOf("still showing", "dismissed", "recorded")) {
      val store = MapStore()
      val tray = HashMap<String, Long>()
      val buzzed = mutableListOf<Long>()
      val dying = ChittiInbox(store)
      dying.claim(item("m1", 40), onChat = false)
      val fetched = dying.pending("inbox")!!
      if (afterCrash == "recorded") {
        dying.publish(fetched, hidden = { false }, showing = { tray["inbox"] }) { tray["inbox"] = 40; buzzed.add(40) }
        store.write(mapOf("pending:inbox:item" to "m1", "pending:inbox:name" to "inbox", "pending:inbox:seq" to 40L))
      } else {
        try {
          dying.publish(fetched, hidden = { false }, showing = { tray["inbox"] }) {
            tray["inbox"] = 40
            buzzed.add(40)
            throw IllegalStateException("app killed right after notify")
          }
        } catch (_: IllegalStateException) {
        }
      }
      if (afterCrash == "dismissed") {
        tray.remove("inbox")
        dying.dismissed("inbox", 40)
      }
      val restarted = ChittiInbox(store)
      val retry = restarted.pending("inbox")!!
      assertFalse(restarted.publish(retry, hidden = { false }, showing = { tray["inbox"] }) { buzzed.add(40) })
      assertEquals("after the crash it was $afterCrash", listOf(40L), buzzed)
      assertNull(restarted.pending("inbox"))
    }
  }

  @Test
  fun aPostLostToAKillAndARebootBeforeItWasRecordedPostsOnceMoreAndThenNever() {
    val store = MapStore()
    val buzzed = mutableListOf<Long>()
    val dying = ChittiInbox(store)
    dying.claim(item("m1", 40), onChat = false)
    try {
      dying.publish(dying.pending("inbox")!!, hidden = { false }, showing = { null }) {
        buzzed.add(40)
        throw IllegalStateException("app killed right after notify, then the phone rebooted")
      }
    } catch (_: IllegalStateException) {
    }
    val restarted = ChittiInbox(store)
    assertTrue(restarted.publish(restarted.pending("inbox")!!, hidden = { false }, showing = { null }) { buzzed.add(40) })
    assertFalse(restarted.claim(item("m1", 40), onChat = false))
    assertEquals(listOf(40L, 40L), buzzed)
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

  @Test
  fun swipingTheOlderNotificationWhileANewerOneIsBuiltRecordsOnlyTheOlderAndTheNewerStillBuzzes() {
    val store = MapStore()
    val tray = HashMap<String, Long>()
    val buzzed = mutableListOf<Long>()
    val inbox = ChittiInbox(store)
    inbox.claim(item("old", 50), onChat = false)
    inbox.publish(inbox.pending("inbox")!!, hidden = { false }, showing = { tray["inbox"] }) { tray["inbox"] = 50; buzzed.add(50) }
    val oldDismissal = ChittiInbox.dismissUri("inbox", 50)
    inbox.claim(item("new", 70), onChat = false)
    val building = inbox.pending("inbox")!!
    val newDismissal = ChittiInbox.dismissUri("inbox", building.seq)
    assertFalse(oldDismissal == newDismissal)
    tray.remove("inbox")
    val (bot, seq) = ChittiInbox.dismissedFrom(oldDismissal)!!
    inbox.dismissed(bot, seq)
    assertTrue(inbox.publish(building, hidden = { false }, showing = { tray["inbox"] }) { tray["inbox"] = 70; buzzed.add(70) })
    assertEquals(listOf(50L, 70L), buzzed)
  }

  @Test
  fun clearAllWithSeveralBotsRecordsEachNotificationsOwnSeq() {
    val store = MapStore()
    val inbox = ChittiInbox(store)
    val shown = mapOf("inbox" to 50L, "school" to 51L, "build-bot" to 52L)
    for ((bot, seq) in shown) {
      val (dismissedBot, dismissedSeq) = ChittiInbox.dismissedFrom(ChittiInbox.dismissUri(bot, seq))!!
      inbox.dismissed(dismissedBot, dismissedSeq)
    }
    for ((bot, seq) in shown) {
      inbox.claim(ChittiInbox.Item(bot, "next-$bot", bot, seq + 10), onChat = false)
      val posted = mutableListOf<Long>()
      assertTrue(inbox.publish(inbox.pending(bot)!!, hidden = { false }, showing = { null }) { posted.add(seq + 10) })
      assertEquals(listOf(seq + 10), posted)
    }
    assertNull(ChittiInbox.dismissedFrom("chitti-dismiss://inbox/not-a-seq"))
    assertNull(ChittiInbox.dismissedFrom("https://inbox/50"))
  }
}
