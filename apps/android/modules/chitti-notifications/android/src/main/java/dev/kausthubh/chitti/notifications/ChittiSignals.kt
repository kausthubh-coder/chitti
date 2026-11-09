package dev.kausthubh.chitti.notifications

import android.app.NotificationManager
import android.content.Context
import android.service.notification.NotificationListenerService
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

object ChittiSignals {
  private const val RETRIES = 3
  private const val RETRY_SECONDS = 30L
  private const val SAME_MS = 10 * 60_000L
  private const val KEYS_KEPT = 200
  private val sender = Executors.newSingleThreadScheduledExecutor()
  private val lastSent = LinkedHashMap<String, Pair<String, Long>>()

  fun forward(context: Context, entry: JSONObject, ranking: NotificationListenerService.Ranking?) {
    if (!ChittiPhone.enabled(context, "notifications")) return
    if (ranking != null && (ranking.importance < NotificationManager.IMPORTANCE_DEFAULT || ranking.isAmbient)) return
    val key = entry.getString("key")
    val at = entry.getLong("at")
    val content = "${entry.getString("title")}\n${entry.getString("text")}"
    synchronized(lastSent) {
      val last = lastSent[key]
      if (last != null && last.first == content && at - last.second < SAME_MS) return
      lastSent.remove(key)
      lastSent[key] = content to at
      while (lastSent.size > KEYS_KEPT) lastSent.remove(lastSent.keys.first())
    }
    val server = ChittiNotifications.server(context)?.trimEnd('/') ?: return
    val device = ChittiPhone.deviceId(context) ?: return
    val notification = JSONObject()
      .put("key", key)
      .put("package", entry.getString("package"))
      .put("app", entry.getString("app"))
      .put("title", entry.getString("title").take(2000))
      .put("text", entry.getString("text").take(8000))
      .put("at", at)
    val body = JSONObject().put("device", device).put("notifications", JSONArray().put(notification))
    sender.execute { post("$server/api/phone/signals", body, 0) }
  }

  private fun post(url: String, body: JSONObject, attempt: Int) {
    val delivered = try {
      val connection = (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 10_000
        readTimeout = 15_000
        doOutput = true
        setRequestProperty("content-type", "application/json")
      }
      connection.outputStream.use { it.write(body.toString().toByteArray()) }
      val code = connection.responseCode
      connection.disconnect()
      code in 200..499
    } catch (_: Exception) {
      false
    }
    if (!delivered && attempt < RETRIES)
      sender.schedule({ post(url, body, attempt + 1) }, RETRY_SECONDS * (attempt + 1), TimeUnit.SECONDS)
  }
}
