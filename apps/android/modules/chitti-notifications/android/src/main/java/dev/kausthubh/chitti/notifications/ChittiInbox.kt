package dev.kausthubh.chitti.notifications

import java.util.concurrent.ConcurrentHashMap

interface InboxStore {
  fun long(key: String): Long
  fun string(key: String): String?
  fun write(values: Map<String, Any?>)
}

class ChittiInbox(private val store: InboxStore) {
  data class Item(val botId: String, val itemId: String, val name: String, val seq: Long)

  private val locks = ConcurrentHashMap<String, Any>()

  private fun <T> locked(botId: String, block: () -> T): T = synchronized(locks.getOrPut(botId) { Any() }) { block() }

  private fun handled(botId: String) = maxOf(store.long("claimed:$botId"), store.long("read:$botId"))

  fun claim(item: Item, onChat: Boolean): Boolean = locked(item.botId) {
    val bot = item.botId
    if (item.seq <= handled(bot)) return@locked false
    if (onChat) {
      store.write(mapOf("claimed:$bot" to item.seq, "read:$bot" to item.seq))
      return@locked false
    }
    store.write(
      mapOf(
        "claimed:$bot" to item.seq,
        "pending:$bot:item" to item.itemId,
        "pending:$bot:name" to item.name,
        "pending:$bot:seq" to item.seq,
      )
    )
    true
  }

  fun pending(botId: String): Item? = locked(botId) {
    val itemId = store.string("pending:$botId:item") ?: return@locked null
    Item(botId, itemId, store.string("pending:$botId:name") ?: botId, store.long("pending:$botId:seq"))
  }

  fun publish(item: Item, hidden: () -> Boolean, post: () -> Unit): Boolean = locked(item.botId) {
    val bot = item.botId
    if (store.string("pending:$bot:item") != item.itemId) return@locked false
    store.write(mapOf("pending:$bot:item" to null, "pending:$bot:name" to null, "pending:$bot:seq" to null))
    if (item.seq <= store.long("read:$bot") || hidden()) return@locked false
    post()
    true
  }

  fun read(botId: String, seq: Long, cancel: () -> Unit) = locked(botId) {
    if (seq > store.long("read:$botId")) store.write(mapOf("read:$botId" to seq))
    if (store.long("pending:$botId:seq") <= seq)
      store.write(mapOf("pending:$botId:item" to null, "pending:$botId:name" to null, "pending:$botId:seq" to null))
    cancel()
  }

  fun cancel(botId: String, cancel: () -> Unit) = locked(botId) { cancel() }
}
