package dev.kausthubh.chitti.notifications

interface NoticeStore {
  fun long(key: String): Long
  fun string(key: String): String?
  fun write(values: Map<String, Any?>)
  fun clear()
}

class NoticeTray(private val store: NoticeStore) {
  data class News(val botId: String, val at: Long, val loudAt: Long, val needsHim: Boolean, val content: String)
  data class Post(val news: News, val sound: Boolean, val fades: Boolean)
  data class Change(val clear: List<String>, val posts: List<Post>)

  companion object {
    const val SETTLE_MS = 60_000L
    private const val BURST_MS = 60_000L
  }

  @Synchronized
  fun isCurrent(ledger: String?): Boolean = store.string("ledger").let { it == null || it == ledger }

  @Synchronized
  fun sync(ledger: String, asOf: Long, takenAt: Long, news: List<News>, showing: Set<String>, now: Long): Change? {
    if (!isCurrent(ledger)) store.clear()
    val last = store.long("asOf")
    if (asOf < last || asOf == last && takenAt < store.long("takenAt")) return null
    store.write(mapOf("ledger" to ledger, "asOf" to asOf, "takenAt" to takenAt))
    val waiting = news.map { it.botId }.toSet()
    val clear = showing.filter { it !in waiting && !settling(it, now) }
    for (botId in clear) dismissed(botId, store.long("seen:$botId"))
    return Change(clear, news.mapNotNull { post(it, it.botId in showing, now) })
  }

  @Synchronized
  fun post(news: News, showing: Boolean, now: Long): Post? {
    val (bot, at, loudAt, needsHim, content) = news
    val settling = settling(bot, now)
    val answered = settling && store.string("quiet:$bot") != null && !needsHim
    if (at <= store.long("gone:$bot") || settling && at <= store.long("seen:$bot")) return null
    if (showing && content == store.string("shown:$bot")) return null
    val burst = store.string("soundBot") !in setOf(null, bot) && now - store.long("soundAt") < BURST_MS
    val sound = loudAt > store.long("loud:$bot") && !burst && !answered
    store.write(mapOf("seen:$bot" to at, "loud:$bot" to maxOf(loudAt, store.long("loud:$bot")), "shown:$bot" to content))
    if (sound) store.write(mapOf("soundBot" to bot, "soundAt" to now))
    if (answered) dismissed(bot, at)
    return Post(news, sound, fades = answered)
  }

  private fun settling(botId: String, now: Long) = store.long("settled:$botId") > now

  fun shown(botId: String): String? = store.string("shown:$botId")

  fun hasSeen(botId: String, at: Long) = at <= store.long("seen:$botId")

  @Synchronized
  fun settle(botId: String, quiet: Boolean, now: Long) =
    store.write(mapOf("settled:$botId" to now + SETTLE_MS, "quiet:$botId" to if (quiet) "yes" else null))

  @Synchronized
  fun unsettle(botId: String) = store.write(mapOf("settled:$botId" to 0L))

  @Synchronized
  fun dismissed(botId: String, at: Long) = store.write(mapOf("gone:$botId" to maxOf(at, store.long("gone:$botId"))))

  @Synchronized
  fun showsLive(startedAt: Long) = startedAt > store.long("goneLive")

  @Synchronized
  fun liveDismissed(startedAt: Long) = store.write(mapOf("goneLive" to startedAt))

  @Synchronized
  fun isNewCall(ledger: String?, seq: Long): Boolean {
    if (!isCurrent(ledger) || seq <= store.long("callSeq")) return false
    store.write(mapOf("callSeq" to seq))
    return true
  }
}
