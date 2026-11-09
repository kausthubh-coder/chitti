package dev.kausthubh.chitti.notifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.StyleSpan
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

object ChittiNotifications {
  private const val PREFS = "chitti-notifications"
  const val CHANNEL_ALERTS = "chitti-alerts"
  const val CHANNEL_ACTIVITY = "chitti-activity"
  const val CHANNEL_MESSAGES = "chitti-replies"
  const val ACTIVITY_ID = 7301
  private const val ACTIVITY_TAG = "chitti-activity"
  private const val ALERT_TAG = "chitti-alert"
  private const val MESSAGE_TAG = "chitti-message"
  private const val MESSAGE_FALLBACK = "Finished something. Tap to see what it said."

  @Volatile var botOnScreen: String? = null
  private val handledMessages = LinkedHashSet<String>()
  private val newestMessage = java.util.concurrent.ConcurrentHashMap<String, Long>()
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
      NotificationChannel(CHANNEL_MESSAGES, "Messages", NotificationManager.IMPORTANCE_DEFAULT).apply {
        description = "A bot finished something or replied to you while you were away"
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

  private val shownAlerts = java.util.concurrent.ConcurrentHashMap<String, Map<String, String>>()

  fun showAlert(context: Context, data: Map<String, String>) {
    channels(context)
    val botId = data["bot_id"] ?: return
    val itemId = data["item_id"] ?: return
    if (appInForeground() && botOnScreen == botId) return
    shownAlerts[itemId] = data
    notify(context, ALERT_TAG, itemId.hashCode(), alertBuilder(context, data, null))
    val picture = data["picture"]?.takeIf { it.isNotBlank() } ?: return
    val app = context.applicationContext
    Thread {
      val bitmap = fetchPicture(app, picture) ?: return@Thread
      if (shownAlerts[itemId] !== data) return@Thread
      notify(app, ALERT_TAG, itemId.hashCode(), alertBuilder(app, data, bitmap).setOnlyAlertOnce(true))
    }.start()
  }

  private fun alertBuilder(context: Context, data: Map<String, String>, picture: Bitmap?): NotificationCompat.Builder {
    val botId = data["bot_id"] ?: ""
    val itemId = data["item_id"] ?: ""
    val code = itemId.hashCode()
    val body = data["body"] ?: ""
    val face = Face.parse(data["face"]) ?: Face("blue", 0, "need")
    val builder = NotificationCompat.Builder(context, CHANNEL_ALERTS)
      .setSmallIcon(R.drawable.chitti_face_need)
      .setLargeIcon(ChittiFaces.face(face, 192, data["badge"]))
      .setSubText(data["bot_name"] ?: botId)
      .setContentTitle(data["title"] ?: "$botId needs you")
      .setContentText(body)
      .setStyle(
        if (picture != null) NotificationCompat.BigPictureStyle().bigPicture(picture).setSummaryText(body)
        else NotificationCompat.BigTextStyle().bigText(body)
      )
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setGroup("chitti-alerts")
      .setContentIntent(openIntent(context, data["path"] ?: "/b/$botId", code))
    addActions(context, builder, botId, itemId, data["actions"], code)
    return builder
  }

  private fun fetchPicture(context: Context, path: String): Bitmap? {
    val server = server(context) ?: return null
    return try {
      val connection = (URL("${server.trimEnd('/')}$path").openConnection() as HttpURLConnection).apply {
        connectTimeout = 8_000
        readTimeout = 8_000
      }
      val bitmap = if (connection.responseCode == 200) BitmapFactory.decodeStream(connection.inputStream) else null
      connection.disconnect()
      bitmap
    } catch (_: Exception) {
      null
    }
  }

  private fun addActions(
    context: Context,
    builder: NotificationCompat.Builder,
    botId: String,
    itemId: String,
    raw: String?,
    code: Int,
  ) {
    val actions = try {
      JSONArray(raw ?: "[]").let { list -> (0 until list.length()).map { list.getJSONObject(it) } }
    } catch (_: Exception) {
      emptyList()
    }
    var added = 0
    for (action in actions) {
      if (added == 3) break
      val label = action.optString("label")
      val requestCode = code + 10 + added
      val built = when (action.optString("type")) {
        "open" -> NotificationCompat.Action(0, label, openIntent(context, action.optString("path", "/b/$botId"), requestCode))
        "app" -> NotificationCompat.Action(0, label, appIntent(context, action.optString("app"), action.optString("path", "/b/$botId"), requestCode))
        "answer" -> NotificationCompat.Action(
          0,
          label,
          actionIntent(context, ChittiActionReceiver.ACTION_ANSWER, botId, itemId, requestCode, mutable = false) {
            putExtra("answer", action.getJSONObject("answer").toString())
          },
        )
        "texted-code" -> {
          ChittiTextedCodes.watch(context, itemId) { refresh(context.applicationContext, itemId) }
          ChittiTextedCodes.codeFor(itemId)?.let { found ->
            NotificationCompat.Action(
              0,
              "Use $found",
              actionIntent(context, ChittiActionReceiver.ACTION_USE_CODE, botId, itemId, requestCode, mutable = false) {
                putExtra("code", found)
              },
            )
          }
        }
        else -> null
      } ?: continue
      builder.addAction(built)
      added++
    }
  }

  private fun actionIntent(
    context: Context,
    action: String,
    botId: String,
    itemId: String,
    requestCode: Int,
    mutable: Boolean,
    extras: Intent.() -> Unit,
  ): PendingIntent {
    val intent = Intent(context, ChittiActionReceiver::class.java)
      .setAction(action)
      .putExtra("bot_id", botId)
      .putExtra("item_id", itemId)
      .apply(extras)
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (mutable) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE
    return PendingIntent.getBroadcast(context, requestCode, intent, flags)
  }

  private fun appIntent(context: Context, app: String, path: String, requestCode: Int): PendingIntent {
    val launch = context.packageManager.getLaunchIntentForPackage(app) ?: return openIntent(context, path, requestCode)
    launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK
    return PendingIntent.getActivity(context, requestCode, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun refresh(context: Context, itemId: String) {
    shownAlerts[itemId]?.let { notify(context, ALERT_TAG, itemId.hashCode(), alertBuilder(context, it, null).setOnlyAlertOnce(true)) }
    lastActivity?.takeIf { it["item_id"] == itemId }?.let { data -> handler.post { postActivity(context, data) } }
  }

  fun answerFailed(context: Context, itemId: String, why: String) {
    val data = shownAlerts[itemId] ?: return
    val next = data + ("body" to why) - "picture"
    shownAlerts[itemId] = next
    notify(context, ALERT_TAG, itemId.hashCode(), alertBuilder(context, next, null).setOnlyAlertOnce(true))
  }

  fun showMessage(context: Context, data: Map<String, String>) {
    channels(context)
    val botId = data["bot_id"] ?: return
    val itemId = data["item_id"] ?: return
    val at = data["updated_at"]?.toLongOrNull() ?: 0L
    synchronized(handledMessages) {
      if (at < (newestMessage[botId] ?: 0L) || !handledMessages.add(itemId)) return
      if (handledMessages.size > 200) handledMessages.remove(handledMessages.first())
      newestMessage[botId] = at
    }
    if (appInForeground() && botOnScreen == botId) return
    val name = data["bot_name"]?.takeIf { it.isNotBlank() } ?: botId
    val app = context.applicationContext
    Thread {
      val notice = fetchNotice(app, botId, itemId)
      if (notice?.optBoolean("watching") == true) return@Thread
      if (appInForeground() && botOnScreen == botId) return@Thread
      if (newestMessage[botId] != at) return@Thread
      val title = notice?.optString("title")?.takeIf { it.isNotBlank() } ?: name
      val body = notice?.optString("body")?.takeIf { it.isNotBlank() } ?: MESSAGE_FALLBACK
      val face = Face.parse(notice?.optString("face")) ?: Face("blue", 0, "done")
      val code = botId.hashCode()
      val builder = NotificationCompat.Builder(app, CHANNEL_MESSAGES)
        .setSmallIcon(R.drawable.chitti_mark)
        .setLargeIcon(ChittiFaces.face(face, 192, null))
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        .setAutoCancel(true)
        .setGroup("chitti-messages")
        .setContentIntent(openIntent(app, "/b/$botId", code))
      notify(app, MESSAGE_TAG, code, builder)
    }.start()
  }

  fun onScreen(context: Context?, botId: String?) {
    botOnScreen = botId
    if (context != null && botId != null) NotificationManagerCompat.from(context).cancel(MESSAGE_TAG, botId.hashCode())
  }

  private fun fetchNotice(context: Context, botId: String, itemId: String): JSONObject? {
    val server = server(context) ?: return null
    return try {
      val connection = (URL("${server.trimEnd('/')}/api/bots/${Uri.encode(botId)}/messages/${Uri.encode(itemId)}/notice").openConnection() as HttpURLConnection).apply {
        connectTimeout = 6_000
        readTimeout = 6_000
      }
      val notice = if (connection.responseCode == 200) JSONObject(connection.inputStream.bufferedReader().readText()) else null
      connection.disconnect()
      notice
    } catch (_: Exception) {
      null
    }
  }

  fun cancelAlert(context: Context, itemId: String) {
    shownAlerts.remove(itemId)
    ChittiTextedCodes.forget(itemId)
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

  @Volatile private var lastActivity: Map<String, String>? = null

  private fun postActivity(context: Context, data: Map<String, String>) {
    channels(context)
    lastActivity = data
    val manager = NotificationManagerCompat.from(context)
    if (data["active"] != "true") {
      latestActivity = null
      context.stopService(Intent(context, ChittiLiveService::class.java))
      manager.cancel(ACTIVITY_TAG, ACTIVITY_ID)
      manager.cancel(ACTIVITY_ID)
      return
    }
    val text = data["text"] ?: ""
    val lines = (0 until 5).mapNotNull { data["line_$it"]?.split("\t")?.takeIf { it.size >= 2 } }
    val faces = (0 until 3).mapNotNull { Face.parse(data["face_$it"]) }
    val big = SpannableStringBuilder()
    if (lines.isEmpty()) big.append(text)
    for ((i, line) in lines.withIndex()) {
      if (i > 0) big.append("\n")
      val start = big.length
      big.append(line[0])
      big.setSpan(StyleSpan(Typeface.BOLD), start, big.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      big.append("  ").append(line[1])
    }
    val builder = NotificationCompat.Builder(context, CHANNEL_ACTIVITY)
      .setSmallIcon(if (data["mood"] == "need") R.drawable.chitti_face_need else R.drawable.chitti_face_work)
      .setLargeIcon(ChittiFaces.stack(faces, 192))
      .setContentTitle(data["title"] ?: "Chitti")
      .setContentText(text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(big))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setColorized(false)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setRequestPromotedOngoing(true)
      .setContentIntent(openIntent(context, data["path"] ?: "/", ACTIVITY_ID))
    data["since"]?.toLongOrNull()?.takeIf { it > 0 }?.let { builder.setWhen(it).setShowWhen(true) }
    data["chip"]?.takeIf { it.isNotBlank() }?.let { builder.setShortCriticalText(it) }
    val botId = data["bot_id"]
    val itemId = data["item_id"]
    if (botId != null && itemId != null) addActions(context, builder, botId, itemId, data["actions"], ACTIVITY_ID)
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

  fun answer(context: Context, botId: String, itemId: String, answer: JSONObject): String? {
    val server = server(context) ?: return "Chitti doesn't know the Mac's address yet."
    val body = JSONObject()
      .put("commandId", "notif-${UUID.randomUUID()}")
      .put(
        "command",
        JSONObject()
          .put("type", "card.answer")
          .put("botId", botId)
          .put("itemId", itemId)
          .put("answer", answer)
      )
    return post("${server.trimEnd('/')}/api/commands", body, emptyMap())
  }

  fun sendCode(context: Context, botId: String, itemId: String, code: String): String? {
    val server = server(context) ?: return "Chitti doesn't know the Mac's address yet."
    val body = JSONObject().put("type", "code").put("botId", botId).put("itemId", itemId).put("code", code)
    return post("${server.trimEnd('/')}/api/sign-in/secret", body, mapOf("x-chitti" to "1"))
  }

  private fun post(url: String, body: JSONObject, headers: Map<String, String>): String? {
    return try {
      val connection = (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 10_000
        readTimeout = 10_000
        doOutput = true
        setRequestProperty("content-type", "application/json")
        for ((key, value) in headers) setRequestProperty(key, value)
      }
      connection.outputStream.use { it.write(body.toString().toByteArray()) }
      val stream = if (connection.responseCode in 200..299) connection.inputStream else connection.errorStream
      val reply = try {
        JSONObject(stream?.bufferedReader()?.readText() ?: "{}")
      } catch (_: Exception) {
        JSONObject()
      }
      connection.disconnect()
      if (reply.optBoolean("ok")) null else reply.optString("error").ifBlank { "The Mac didn't take that." }
    } catch (_: Exception) {
      "Couldn't reach the Mac."
    }
  }
}
