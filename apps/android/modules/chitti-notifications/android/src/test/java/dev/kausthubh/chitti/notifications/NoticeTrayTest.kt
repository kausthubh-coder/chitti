package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private class MemoryStore : NoticeStore {
  val values = mutableMapOf<String, Any?>()
  override fun long(key: String) = values[key] as? Long ?: 0L
  override fun string(key: String) = values[key] as? String
  override fun write(values: Map<String, Any?>) = this.values.putAll(values)
  override fun clear() = values.clear()
}

class NoticeTrayTest {
  private val store = MemoryStore()
  private val tray = NoticeTray(store)
  private val showing = mutableSetOf<String>()
  private var asOf = 0L

  private fun news(bot: String, at: Long, loudAt: Long = at, needsHim: Boolean = false, content: String = "$bot $at") =
    NoticeTray.News(bot, at, loudAt, needsHim, content)

  private fun sync(now: Long, vararg news: NoticeTray.News, ledger: String = "mac"): NoticeTray.Change {
    asOf += 1
    val change = tray.sync(ledger, asOf, now, news.toList(), showing.toSet(), now)!!
    showing.removeAll(change.clear.toSet())
    showing.addAll(change.posts.map { it.news.botId })
    return change
  }

  private fun sounds(change: NoticeTray.Change) = change.posts.map { it.news.botId to it.sound }

  @Test
  fun soundsOncePerNewsAndUpdatesSilently() {
    assertEquals(listOf("inbox" to true), sounds(sync(1_000, news("inbox", 10))))
    assertEquals(emptyList<Any>(), sync(2_000, news("inbox", 10)).posts)
    assertEquals(listOf("inbox" to false), sounds(sync(3_000, news("inbox", 12, loudAt = 10))))
    assertTrue(tray.hasSeen("inbox", 12))
    assertFalse(tray.hasSeen("inbox", 13))
    assertEquals(listOf("inbox" to true), sounds(sync(4_000, news("inbox", 20))))
  }

  @Test
  fun aRoutineThatFinishedIsSilent() {
    assertEquals(listOf("school" to false), sounds(sync(1_000, news("school", 10, loudAt = 0))))
  }

  @Test
  fun anOldSnapshotChangesNothing() {
    sync(1_000, news("inbox", 10))
    sync(2_000)
    assertNull(tray.sync("mac", 1, 3_000, listOf(news("inbox", 10)), showing, 3_000))
    assertTrue(showing.isEmpty())
  }

  @Test
  fun anAnswerTakenBeforeTheWaitEndedCannotWipeTheAlert() {
    assertEquals(listOf("inbox" to true), sounds(sync(5_000, news("inbox", 10))))
    assertNull(tray.sync("mac", asOf, 4_000, emptyList(), showing, 5_100))
    assertEquals(setOf("inbox"), showing)
  }

  @Test
  fun oneSoundForSeveralBotsInAMinute() {
    val first = sync(100_000, news("infra", 10, needsHim = true), news("research", 11))
    assertEquals(listOf("infra" to true, "research" to false), sounds(first))
    val later = sync(161_000, news("infra", 10, needsHim = true), news("research", 11), news("cto", 90))
    assertEquals(listOf("cto" to true), sounds(later))
  }

  @Test
  fun readElsewhereClearsAndMarkedUnreadStaysAway() {
    sync(1_000, news("inbox", 10))
    assertEquals(listOf("inbox"), sync(2_000).clear)
    assertEquals(emptyList<Any>(), sync(3_000, news("inbox", 10)).posts)
    assertEquals(listOf("inbox" to true), sounds(sync(4_000, news("inbox", 30))))
  }

  @Test
  fun swipedAwayStaysAwayUntilSomethingNew() {
    sync(1_000, news("inbox", 10))
    showing.clear()
    tray.dismissed("inbox", 10)
    assertEquals(emptyList<Any>(), sync(2_000, news("inbox", 10, content = "reworded")).posts)
    assertEquals(listOf("inbox" to true), sounds(sync(3_000, news("inbox", 11))))
  }

  @Test
  fun aRestartPutsBackWhatWasShowingWithoutASound() {
    sync(1_000, news("inbox", 10))
    showing.clear()
    assertEquals(listOf("inbox" to false), sounds(sync(90_000, news("inbox", 10))))
  }

  @Test
  fun anAnswerHoldsItsPlaceThenTheResultArrivesSilentlyAndFades() {
    sync(1_000, news("inbox", 10, needsHim = true))
    tray.settle("inbox", quiet = true, now = 2_000)
    assertEquals(emptyList<Any>(), sync(2_100, news("inbox", 10, needsHim = true, content = "again")).posts)
    assertEquals(emptyList<Any>(), sync(2_200).clear)
    val result = sync(9_000, news("inbox", 20)).posts.single()
    assertFalse(result.sound)
    assertTrue(result.fades)
    showing.clear()
    assertEquals(emptyList<Any>(), sync(80_000, news("inbox", 20)).posts)
  }

  @Test
  fun aReplyHoldsItsPlaceAndTheBotsAnswerSoundsAndStays() {
    sync(1_000, news("inbox", 10))
    tray.settle("inbox", quiet = false, now = 2_000)
    assertEquals(emptyList<Any>(), sync(2_200).clear)
    val answer = sync(9_000, news("inbox", 20)).posts.single()
    assertTrue(answer.sound)
    assertFalse(answer.fades)
  }

  @Test
  fun aNewQuestionRightAfterAnAnswerStillSounds() {
    sync(1_000, news("inbox", 10, needsHim = true))
    tray.settle("inbox", quiet = true, now = 2_000)
    val next = sync(9_000, news("inbox", 20, needsHim = true)).posts.single()
    assertTrue(next.sound)
    assertFalse(next.fades)
  }

  @Test
  fun aFailedAnswerGoesBackToNormal() {
    sync(1_000, news("inbox", 10, needsHim = true))
    tray.settle("inbox", quiet = true, now = 2_000)
    tray.unsettle("inbox")
    assertEquals(listOf("inbox"), sync(3_000).clear)
  }

  @Test
  fun anotherMacStartsClean() {
    sync(1_000, news("inbox", 10))
    asOf = 0
    val change = sync(90_000, news("cto", 5), ledger = "other")
    assertEquals(listOf("inbox"), change.clear)
    assertEquals(listOf("cto" to true), sounds(change))
    assertFalse(tray.isCurrent("mac"))
  }

  @Test
  fun aSwipedLiveCardStaysAwayUntilANewJob() {
    assertTrue(tray.showsLive(100))
    tray.liveDismissed(100)
    assertFalse(tray.showsLive(100))
    assertTrue(tray.showsLive(200))
  }

  @Test
  fun aLateRingIsIgnoredOnceItsCallEnded() {
    sync(1_000)
    assertTrue(tray.isNewCall("mac", 5))
    assertFalse(tray.isNewCall("mac", 4))
    assertFalse(tray.isNewCall("other", 9))
  }
}
