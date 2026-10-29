package dev.kausthubh.chitti.notifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

object ChittiNotifications {
  private const val PREFS = "chitti-notifications"
  const val CHANNEL_ALERTS = "chitti-alerts"
  const val CHANNEL_ACTIVITY = "chitti-activity"
  const val CHANNEL_REPLIES = "chitti-replies"
  const val ACTIVITY_ID = 7301
  private const val ACTIVITY_TAG = "chitti-activity"
  private const val ALERT_TAG = "chitti-alert"
  private const val REPLY_TAG = "chitti-reply"

  @Volatile var botOnScreen: String? = null
  @Volatile var latestActivity: android.app.Notification? = null

  fun configure(context: Context, server: String, scheme: String) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("server", server).putString("scheme", scheme).apply()
    channels(context)
  }

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  fun server(context: Context): String? = prefs(context).getString("server", null)
  private fun scheme(context: Context): String = prefs(context).getString("scheme", null) ?: "chitti"

  private fun channels(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ALERTS, "Needs you", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "A bot needs you: an approval, a question, or help on the Mac"
      }
    )
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_REPLIES, "Replies", NotificationManager.IMPORTANCE_DEFAULT).apply {
        description = "A bot replied to one of your messages"
      }
    )
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ACTIVITY, "Live status", NotificationManager.IMPORTANCE_LOW).apply {
        description = "What your bots are doing right now"
        setShowBadge(false)
      }
    )
  }

  fun receive(context: Context, data: Map<String, String>) {
    channels(context)
    when (data["chitti_kind"]) {
      "alert" -> showAlert(context, data)
      "alert-closed" -> data["item_id"]?.let { cancelAlert(context, it) }
      "message" -> showMessage(context, data)
      "activity" -> showActivity(context, data)
      "call" -> ChittiRing.show(context, data)
      "phone" -> ChittiPhoneWorker.enqueue(context)
      "call-answered" -> data["call_id"]?.let { ChittiRing.cancel(context, it) }
      "call-ended" -> data["call_id"]?.let {
        ChittiRing.cancel(context, it)
        ChittiCalls.endedRemotely(context, it)
        if (data["status"] == "missed") ChittiRing.showMissed(context, data)
      }
    }
  }

  fun openIntent(context: Context, path: String, requestCode: Int): PendingIntent {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent()
    launch.action = Intent.ACTION_VIEW
    launch.data = Uri.parse("${scheme(context)}:/${if (path.startsWith("/")) path else "/$path"}")
    launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    return PendingIntent.getActivity(context, requestCode, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  fun appInForeground() =
    ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)

  fun showAlert(context: Context, data: Map<String, String>) {
    channels(context)
    val botId = data["bot_id"] ?: return
    val itemId = data["item_id"] ?: return
    if (appInForeground() && botOnScreen == botId) return
    val code = itemId.hashCode()
    val builder = NotificationCompat.Builder(context, CHANNEL_ALERTS)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle(data["title"] ?: "$botId needs you")
      .setContentText(data["body"] ?: "")
      .setStyle(NotificationCompat.BigTextStyle().bigText(data["body"] ?: ""))
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setGroup("chitti-alerts")
      .setContentIntent(openIntent(context, data["path"] ?: "/b/$botId", code))
    if (data["approve"] == "true") {
      builder.addAction(0, "Approve", openIntent(context, "/approve/$botId/$itemId", code + 1))
      val deny = Intent(context, ChittiActionReceiver::class.java)
        .setAction(ChittiActionReceiver.ACTION_DENY)
        .putExtra("bot_id", botId)
        .putExtra("item_id", itemId)
      builder.addAction(0, "Deny", PendingIntent.getBroadcast(context, code + 2, deny, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
    } else {
      builder.addAction(0, if (data["card_kind"] == "question") "Answer" else "Open", openIntent(context, data["path"] ?: "/b/$botId", code + 3))
    }
    notify(context, ALERT_TAG, code, builder)
  }

  fun showMessage(context: Context, data: Map<String, String>) {
    channels(context)
    val botId = data["bot_id"] ?: return
    val itemId = data["item_id"] ?: return
    if (appInForeground() && botOnScreen == botId) return
    val code = itemId.hashCode()
    val builder = NotificationCompat.Builder(context, CHANNEL_REPLIES)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle(data["title"] ?: "$botId replied")
      .setContentText(data["body"] ?: "")
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setAutoCancel(true)
      .setGroup("chitti-replies")
      .setContentIntent(openIntent(context, data["path"] ?: "/b/$botId", code))
    notify(context, REPLY_TAG, code, builder)
  }

  fun cancelAlert(context: Context, itemId: String) {
    NotificationManagerCompat.from(context).cancel(ALERT_TAG, itemId.hashCode())
  }

  private val handler = android.os.Handler(android.os.Looper.getMainLooper())
  @Volatile private var pendingActivity: Map<String, String>? = null
  private const val ACTIVITY_SETTLE_MS = 700L

  fun showActivity(context: Context, data: Map<String, String>) {
    val first = pendingActivity == null
    pendingActivity = data
    if (!first) return
    val app = context.applicationContext
    handler.postDelayed({
      val latest = pendingActivity
      pendingActivity = null
      if (latest != null) postActivity(app, latest)
    }, ACTIVITY_SETTLE_MS)
  }

  private fun postActivity(context: Context, data: Map<String, String>) {
    channels(context)
    val manager = NotificationManagerCompat.from(context)
    if (data["active"] != "true") {
      latestActivity = null
      context.stopService(Intent(context, ChittiLiveService::class.java))
      manager.cancel(ACTIVITY_TAG, ACTIVITY_ID)
      manager.cancel(ACTIVITY_ID)
      return
    }
    val lines = (0 until 5).mapNotNull { data["line_$it"] }.map { it.split("\t") }.filter { it.size >= 3 }
    val body = lines.joinToString("\n") { "${it[1]}: ${it[2]}" }
    val builder = NotificationCompat.Builder(context, CHANNEL_ACTIVITY)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle(data["title"] ?: "Chitti")
      .setContentText(lines.firstOrNull()?.let { "${it[1]}: ${it[2]}" } ?: "")
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setColorized(false)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setRequestPromotedOngoing(true)
      .setContentIntent(openIntent(context, data["path"] ?: "/", ACTIVITY_ID))
    data["chip"]?.takeIf { it.isNotBlank() }?.let { builder.setShortCriticalText(it) }
    val notification = builder.build()
    latestActivity = notification
    try {
      androidx.core.content.ContextCompat.startForegroundService(context, Intent(context, ChittiLiveService::class.java))
    } catch (_: Exception) {
      try {
        manager.notify(ACTIVITY_ID, notification)
      } catch (_: SecurityException) {
      }
    }
  }

  fun clear(context: Context) {
    NotificationManagerCompat.from(context).cancelAll()
  }

  private fun notify(context: Context, tag: String, id: Int, builder: NotificationCompat.Builder) {
    try {
      NotificationManagerCompat.from(context).notify(tag, id, builder.build())
    } catch (_: SecurityException) {
    }
  }

  fun answer(context: Context, botId: String, itemId: String, answerType: String): Boolean {
    val server = server(context) ?: return false
    val body = JSONObject()
      .put("commandId", "notif-${UUID.randomUUID()}")
      .put(
        "command",
        JSONObject()
          .put("type", "card.answer")
          .put("botId", botId)
          .put("itemId", itemId)
          .put("answer", JSONObject().put("type", answerType))
      )
    return try {
      val connection = (URL("${server.trimEnd('/')}/api/commands").openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 10_000
        readTimeout = 10_000
        doOutput = true
        setRequestProperty("content-type", "application/json")
      }
      connection.outputStream.use { it.write(body.toString().toByteArray()) }
      val ok = connection.responseCode in 200..299 && JSONObject(connection.inputStream.bufferedReader().readText()).optBoolean("ok")
      connection.disconnect()
      ok
    } catch (_: Exception) {
      false
    }
  }
}
