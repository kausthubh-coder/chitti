package dev.kausthubh.chitti.notifications

import java.util.concurrent.ConcurrentHashMap

interface InboxStore {
  fun long(key: String): Long
  fun string(key: String): String?
  fun write(values: Map<String, Any?>)
  fun keys(): Set<String>
}

class ChittiInbox(private val store: InboxStore) {
  data class Item(val botId: String, val itemId: String, val name: String, val seq: Long)

  companion object {
    fun dismissUri(botId: String, seq: Long) = "chitti-dismiss://${java.net.URLEncoder.encode(botId, "UTF-8")}/$seq"

    fun dismissedFrom(uri: String?): Pair<String, Long>? {
      val rest = uri?.removePrefix("chitti-dismiss://")?.takeIf { it != uri } ?: return null
      val bot = rest.substringBeforeLast('/', "").takeIf { it.isNotEmpty() } ?: return null
      val seq = rest.substringAfterLast('/').toLongOrNull() ?: return null
      return java.net.URLDecoder.decode(bot, "UTF-8") to seq
    }
  }

  data class Notice(val key: String, val seq: Long, val op: String, val loud: Boolean, val data: Map<String, String>) {
    companion object {
      fun from(data: Map<String, String>): Notice? {
        val key = data["key"] ?: return null
        val seq = data["seq"]?.toLongOrNull() ?: return null
        val op = data["op"]?.takeIf { it == "show" || it == "update" || it == "close" } ?: return null
        return Notice(key, seq, op, op == "show" && data["loud"] == "true", data)
      }
    }
  }

  private fun noticeStore(ledger: String): InboxStore = object : InboxStore {
    val prefix = "ledger:$ledger:"
    override fun long(key: String) = store.long(prefix + key)
    override fun string(key: String) = store.string(prefix + key)
    override fun write(values: Map<String, Any?>) = store.write(values.mapKeys { prefix + it.key })
    override fun keys() = store.keys().filter { it.startsWith(prefix) }.mapTo(mutableSetOf()) { it.removePrefix(prefix) }
  }

  @Synchronized
  fun fromActiveLedger(ledger: String?): Boolean {
    if (ledger == null) return false
    val active = store.string("noticeLedger")
    if (active == null) store.write(mapOf("noticeLedger" to ledger))
    return active == null || active == ledger
  }

  @Synchronized
  fun notice(notice: Notice, apply: (Notice) -> Unit) {
    val ledger = notice.data["ledger_id"] ?: return
    if (fromActiveLedger(ledger)) acceptNotice(noticeStore(ledger), notice, syncing = false, restoring = false, apply)
  }

  private fun acceptNotice(
    notices: InboxStore,
    notice: Notice,
    syncing: Boolean,
    restoring: Boolean,
    apply: (Notice) -> Unit,
  ) {
    val (key, seq, op) = notice
    val isCard = key.startsWith("card:")
    val newestKey = "newest:$key"
    val onTrayKey = "open:$key"
    val newest = notices.long(newestKey)
    if (seq < newest || seq == newest && !restoring && (seq > 0 || newestKey in notices.keys())) return
    if (isCard && !syncing && seq <= notices.long("noticeAsOf")) return
    if (key.startsWith("reminder:")) {
      val card = "card:" + key.removePrefix("reminder:")
      val open = notices.string("open:$card")
      if (open == "closed" || open == null && seq <= notices.long("noticeAsOf") || notices.string("dismissed:$card") != null)
        return
      val previous = notices.long("newest:$card")
      if (seq > previous) notices.write(mapOf("newest:$card" to seq, "open:$card" to "open"))
    }
    notices.write(
      if (isCard) mapOf(newestKey to seq, onTrayKey to if (op == "close") "closed" else "open")
      else mapOf(newestKey to seq)
    )
    if (isCard && op != "close" && notices.string("dismissed:$key") != null) return
    apply(if (syncing) notice.copy(loud = false) else notice)
  }

  @Synchronized
  fun sync(
    ledger: String,
    asOf: Long,
    latest: List<Notice>,
    resetTray: () -> Unit,
    apply: (Notice) -> Unit,
  ) {
    val active = store.string("noticeLedger")
    val switching = active != null && active != ledger
    val notices = noticeStore(ledger)
    if (asOf < notices.long("noticeAsOf")) return
    if (switching) resetTray()
    store.write(mapOf("noticeLedger" to ledger))
    notices.write(mapOf("noticeAsOf" to asOf))
    val keys = latest.mapTo(mutableSetOf()) { it.key }
    val knownCards = notices.keys().filter { it.startsWith("open:card:") }.map { it.removePrefix("open:") }
    for (key in knownCards) {
      if (key in keys || notices.long("newest:$key") > asOf) continue
      if (notices.string("open:$key") == "open")
        apply(Notice(key, asOf, "close", false, mapOf("item_id" to key.removePrefix("card:"))))
      notices.write(mapOf(
        "newest:$key" to null, "open:$key" to null,
        "newest:reminder:${key.removePrefix("card:")}" to null, "dismissed:$key" to null,
      ))
    }
    for (notice in latest) acceptNotice(notices, notice, syncing = true, restoring = switching, apply)
  }

  @Synchronized
  fun dismissCard(itemId: String, cancel: () -> Unit) {
    store.string("noticeLedger")?.let {
      noticeStore(it).write(mapOf("dismissed:card:$itemId" to "dismissed"))
    }
    cancel()
  }

  @Synchronized
  fun whileCardOpen(itemId: String, refresh: () -> Unit) {
    val ledger = store.string("noticeLedger") ?: return
    val notices = noticeStore(ledger)
    if (notices.string("open:card:$itemId") == "open" && notices.string("dismissed:card:$itemId") == null) refresh()
  }

  @Synchronized
  fun whileNoticeCurrent(key: String, seq: Long?, refresh: () -> Unit) {
    val ledger = store.string("noticeLedger") ?: return
    if (seq != null && noticeStore(ledger).long("newest:$key") == seq) refresh()
  }

  private val locks = ConcurrentHashMap<String, Any>()

  private fun <T> locked(botId: String, block: () -> T): T = synchronized(locks.getOrPut(botId) { Any() }) { block() }

  private fun handled(botId: String) = maxOf(store.long("claimed:$botId"), store.long("read:$botId"))

  private fun clearPending(bot: String) =
    store.write(mapOf("pending:$bot:item" to null, "pending:$bot:name" to null, "pending:$bot:seq" to null))

  fun claim(item: Item, onChat: Boolean): Boolean = locked(item.botId) {
    val bot = item.botId
    if (item.seq > handled(bot) && onChat) {
      store.write(mapOf("claimed:$bot" to item.seq, "read:$bot" to item.seq))
      if (store.long("pending:$bot:seq") <= item.seq) clearPending(bot)
    } else if (item.seq > handled(bot)) {
      store.write(
        mapOf(
          "claimed:$bot" to item.seq,
          "pending:$bot:item" to item.itemId,
          "pending:$bot:name" to item.name,
          "pending:$bot:seq" to item.seq,
        )
      )
    }
    store.string("pending:$bot:item") != null
  }

  fun pendingBots(): List<String> =
    store.keys().filter { it.startsWith("pending:") && it.endsWith(":item") }.map { it.removePrefix("pending:").removeSuffix(":item") }

  fun pending(botId: String): Item? = locked(botId) {
    val itemId = store.string("pending:$botId:item") ?: return@locked null
    Item(botId, itemId, store.string("pending:$botId:name") ?: botId, store.long("pending:$botId:seq"))
  }

  fun publish(item: Item, hidden: () -> Boolean, showing: () -> Long?, post: () -> Unit): Boolean = locked(item.botId) {
    val bot = item.botId
    if (store.string("pending:$bot:item") != item.itemId) return@locked false
    if (item.seq <= store.long("read:$bot") || hidden() || item.seq <= store.long("posted:$bot")) {
      clearPending(bot)
      return@locked false
    }
    val landed = showing() == item.seq
    if (!landed) post()
    store.write(mapOf("posted:$bot" to item.seq))
    clearPending(bot)
    !landed
  }

  fun dismissed(botId: String, seq: Long) = locked(botId) {
    if (seq > store.long("posted:$botId")) store.write(mapOf("posted:$botId" to seq))
  }

  fun read(botId: String, seq: Long, cancel: () -> Unit) = locked(botId) {
    if (seq > store.long("read:$botId")) store.write(mapOf("read:$botId" to seq))
    if (store.long("pending:$botId:seq") <= seq) clearPending(botId)
    cancel()
  }

  fun cancel(botId: String, cancel: () -> Unit) = locked(botId) { cancel() }
}
