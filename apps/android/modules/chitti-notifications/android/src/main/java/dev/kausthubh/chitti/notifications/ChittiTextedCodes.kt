package dev.kausthubh.chitti.notifications

import android.Manifest
import android.content.Context
import android.provider.Telephony
import java.util.concurrent.ConcurrentHashMap

object ChittiTextedCodes {
  private const val WATCH_MS = 180_000L
  private const val EARLIEST_MS = 30_000L
  private const val EVERY_MS = 3_000L
  private val CODE = Regex("(?<![A-Za-z0-9])\\d{4,8}(?![A-Za-z0-9])")
  private val WORDS = Regex("code|verif|passcode|one[- ]time|otp|pin|sign[- ]?in|log[- ]?in", RegexOption.IGNORE_CASE)
  private val found = ConcurrentHashMap<String, String>()
  private val watching = ConcurrentHashMap.newKeySet<String>()

  fun codeFor(itemId: String): String? = found[itemId]

  fun forget(itemId: String) {
    found.remove(itemId)
    watching.remove(itemId)
  }

  fun watch(context: Context, itemId: String, onFound: () -> Unit) {
    if (found.containsKey(itemId) || !ChittiPhone.granted(context, Manifest.permission.READ_SMS)) return
    if (!watching.add(itemId)) return
    val app = context.applicationContext
    val since = System.currentTimeMillis() - EARLIEST_MS
    Thread {
      val until = System.currentTimeMillis() + WATCH_MS
      while (System.currentTimeMillis() < until && watching.contains(itemId)) {
        val code = newest(app, since)
        if (code != null) {
          found[itemId] = code
          watching.remove(itemId)
          onFound()
          return@Thread
        }
        Thread.sleep(EVERY_MS)
      }
      watching.remove(itemId)
    }.start()
  }

  private fun newest(context: Context, since: Long): String? =
    try {
      context.contentResolver.query(
        Telephony.Sms.Inbox.CONTENT_URI,
        arrayOf(Telephony.Sms.BODY),
        "${Telephony.Sms.DATE} > ?",
        arrayOf(since.toString()),
        "${Telephony.Sms.DATE} DESC",
      )?.use { c ->
        var code: String? = null
        while (code == null && c.moveToNext()) code = pick(c.getString(0) ?: "")
        code
      }
    } catch (_: SecurityException) {
      null
    }

  fun pick(body: String): String? {
    val codes = CODE.findAll(body).map { it.value }.toList()
    if (codes.isEmpty() || (!WORDS.containsMatchIn(body) && codes.none { it.length == 6 })) return null
    return codes.firstOrNull { it.length == 6 } ?: codes.first()
  }
}
