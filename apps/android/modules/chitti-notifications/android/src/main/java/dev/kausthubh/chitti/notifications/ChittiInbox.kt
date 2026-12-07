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

  @Synchronized
  fun notice(notice: Notice, apply: (Notice) -> Unit) = acceptNotice(notice, false, apply)

  private fun acceptNotice(notice: Notice, syncing: Boolean, apply: (Notice) -> Unit) {
    val (key, seq, op) = notice
    val isCard = key.startsWith("card:")
    val newestKey = "newest:$key"
    val onTrayKey = "open:$key"
    if (seq <= store.long(newestKey) && store.keys().contains(newestKey)) return
    if (isCard && !syncing && seq <= store.long("noticeAsOf")) return
    if (key.startsWith("reminder:")) {
      val card = "card:" + key.removePrefix("reminder:")
      val open = store.string("open:$card")
      if (open == "closed" || open == null && seq <= store.long("noticeAsOf") || store.string("dismissed:$card") != null)
        return
      val previous = store.long("newest:$card")
      if (seq > previous) store.write(mapOf("newest:$card" to seq, "open:$card" to "open"))
    }
    val hadCard = isCard && store.string(onTrayKey) == "open"
    store.write(
      if (isCard) mapOf(newestKey to seq, onTrayKey to if (op == "close") "closed" else "open")
      else mapOf(newestKey to seq)
    )
    if (isCard && op != "close" && store.string("dismissed:$key") != null) return
    if (isCard && op == "update" && !hadCard) return
    apply(if (syncing) notice.copy(loud = false) else notice)
  }

  @Synchronized
  fun sync(asOf: Long, latest: List<Notice>, apply: (Notice) -> Unit) {
    if (asOf < store.long("noticeAsOf")) return
    store.write(mapOf("noticeAsOf" to asOf))
    val keys = latest.mapTo(mutableSetOf()) { it.key }
    val knownCards = store.keys().filter { it.startsWith("open:card:") }.map { it.removePrefix("open:") }
    for (key in knownCards) {
      if (key in keys || store.long("newest:$key") > asOf) continue
      if (store.string("open:$key") == "open")
        apply(Notice(key, asOf, "close", false, mapOf("item_id" to key.removePrefix("card:"))))
      store.write(mapOf(
        "newest:$key" to null, "open:$key" to null,
        "newest:reminder:${key.removePrefix("card:")}" to null, "dismissed:$key" to null,
      ))
    }
    for (notice in latest) acceptNotice(notice, true, apply)
  }

  @Synchronized
  fun dismissCard(itemId: String, cancel: () -> Unit) {
    store.write(mapOf("dismissed:card:$itemId" to "dismissed"))
    cancel()
  }

  @Synchronized
  fun whileCardOpen(itemId: String, refresh: () -> Unit) {
    if (store.string("open:card:$itemId") == "open" && store.string("dismissed:card:$itemId") == null) refresh()
  }

  @Synchronized
  fun whileNoticeCurrent(key: String, seq: Long?, refresh: () -> Unit) {
    if (seq != null && store.long("newest:$key") == seq) refresh()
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
