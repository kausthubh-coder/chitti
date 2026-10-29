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
import androidx.core.app.RemoteInput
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
    addActions(context, builder, botId, itemId, data["actions"], code, inline = true)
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
    inline: Boolean,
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
        "code" -> if (!inline) NotificationCompat.Action(0, label, openIntent(context, "/b/$botId", requestCode)) else NotificationCompat.Action.Builder(
          0,
          label,
          actionIntent(context, ChittiActionReceiver.ACTION_CODE, botId, itemId, requestCode, mutable = true) {},
        ).addRemoteInput(RemoteInput.Builder(ChittiActionReceiver.KEY_TEXT).setLabel(label).build()).build()
        "choices" -> if (!inline) NotificationCompat.Action(0, label, openIntent(context, "/b/$botId", requestCode)) else {
          val options = action.optJSONArray("options") ?: JSONArray()
          val labels = (0 until options.length()).map { options.getJSONObject(it).optString("label") }
          NotificationCompat.Action.Builder(
            0,
            label,
            actionIntent(context, ChittiActionReceiver.ACTION_CHOICE, botId, itemId, requestCode, mutable = true) {
              putExtra("options", options.toString())
            },
          ).addRemoteInput(
            RemoteInput.Builder(ChittiActionReceiver.KEY_TEXT)
              .setLabel(label)
              .setChoices(labels.toTypedArray())
              .setAllowFreeFormInput(false)
              .build()
          ).build()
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

  fun answeredInline(context: Context, itemId: String, said: String) {
    val data = shownAlerts.remove(itemId) ?: return cancelAlert(context, itemId)
    val face = Face.parse(data["face"]) ?: Face("blue", 0, "need")
    val builder = NotificationCompat.Builder(context, CHANNEL_ALERTS)
      .setSmallIcon(R.drawable.chitti_face_work)
      .setLargeIcon(ChittiFaces.face(face.copy(mood = "done"), 192))
      .setSubText(data["bot_name"] ?: data["bot_id"])
      .setContentTitle(data["title"] ?: "")
      .setContentText("Sent: $said")
      .setOnlyAlertOnce(true)
      .setGroup("chitti-alerts")
      .setTimeoutAfter(2_500)
    notify(context, ALERT_TAG, itemId.hashCode(), builder)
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
    shownAlerts.remove(itemId)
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
    if (botId != null && itemId != null) addActions(context, builder, botId, itemId, data["actions"], ACTIVITY_ID, inline = false)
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
