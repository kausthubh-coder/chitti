package dev.kausthubh.chitti.notifications

import android.app.Notification
import android.content.Context
import android.content.pm.PackageManager
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject

class ChittiNotificationListener : NotificationListenerService() {
  companion object {
    private const val KEPT = 200
    private val recentlyPosted = ArrayDeque<JSONObject>()
    @Volatile private var connected: ChittiNotificationListener? = null

    private fun entry(context: Context, sbn: StatusBarNotification): JSONObject? {
      if (sbn.packageName == context.packageName) return null
      val n = sbn.notification
      if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return null
      if (n.flags and Notification.FLAG_ONGOING_EVENT != 0) return null
      val extras = n.extras
      val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
      val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString() ?: ""
      if (title.isBlank() && text.isBlank()) return null
      val app = try {
        context.packageManager.getApplicationLabel(context.packageManager.getApplicationInfo(sbn.packageName, 0)).toString()
      } catch (_: PackageManager.NameNotFoundException) {
        sbn.packageName
      }
      return JSONObject()
        .put("key", sbn.key)
        .put("package", sbn.packageName)
        .put("app", app)
        .put("title", title)
        .put("text", text)
        .put("at", sbn.postTime)
    }

    fun recent(context: Context, app: String, limit: Int): JSONArray {
      val listener = connected ?: throw PhoneDenied("permission", "Chitti doesn't have notification access right now.")
      val current = try {
        listener.activeNotifications?.mapNotNull { entry(context, it) } ?: emptyList()
      } catch (_: SecurityException) {
        emptyList()
      }
      val all = synchronized(recentlyPosted) { recentlyPosted.toList() } + current
      val picked = all
        .distinctBy { "${it.getString("key")}:${it.getLong("at")}" }
        .filter {
          app.isBlank() || it.getString("app").contains(app, ignoreCase = true) || it.getString("package").contains(app, ignoreCase = true)
        }
        .sortedByDescending { it.getLong("at") }
        .take(limit)
        .map { JSONObject().put("app", it.getString("app")).put("title", it.getString("title")).put("text", it.getString("text")).put("at", it.getLong("at")) }
      return JSONArray(picked)
    }
  }

  override fun onListenerConnected() {
    connected = this
  }

  override fun onListenerDisconnected() {
    if (connected === this) connected = null
  }

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    val e = entry(applicationContext, sbn) ?: return
    synchronized(recentlyPosted) {
      recentlyPosted.addLast(e)
      while (recentlyPosted.size > KEPT) recentlyPosted.removeFirst()
    }
    ChittiSignals.forward(applicationContext, e, rankingOf(sbn))
  }

  private fun rankingOf(sbn: StatusBarNotification): Ranking? =
    try {
      val ranking = Ranking()
      if (currentRanking?.getRanking(sbn.key, ranking) == true) ranking else null
    } catch (_: Exception) {
      null
    }
}
