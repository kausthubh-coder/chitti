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
