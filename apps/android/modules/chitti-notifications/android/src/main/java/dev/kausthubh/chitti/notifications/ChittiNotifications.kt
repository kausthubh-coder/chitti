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
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

object ChittiNotifications {
  private const val PREFS = "chitti-notifications"
  const val CHANNEL_ALERTS = "chitti-alerts"
  const val CHANNEL_ACTIVITY = "chitti-activity"
  const val CHANNEL_MESSAGES = "chitti-messages"
  private const val OLD_CHANNEL_MESSAGES = "chitti-replies"
  const val ACTIVITY_ID = 7301
  private const val ACTIVITY_TAG = "chitti-activity"
  private const val ALERT_TAG = "chitti-alert"
  private const val MESSAGE_TAG = "chitti-message"
  private const val MESSAGE_FALLBACK = "Finished something. Tap to see what it said."
  private const val SEQ_EXTRA = "chitti_seq"

  @Volatile var botOnScreen: String? = null
  private const val MESSAGE_PREFS = "chitti-inbox"
  @Volatile private var inboxInstance: ChittiInbox? = null
  @Volatile var latestActivity: android.app.Notification? = null

  fun configure(context: Context, server: String, scheme: String, enrollmentServer: String?) {
    prefs(context).edit().putString("server", server).putString("scheme", scheme)
      .putString("enrollmentServer", enrollmentServer).remove("deviceAuth").apply()
    channels(context)
    watchStarts(context.applicationContext)
    resumeMessages(context.applicationContext)
  }

  @Volatile private var watchingStarts = false

  private fun watchStarts(app: Context) {
    if (watchingStarts) return
    watchingStarts = true
    handler.post {
      ProcessLifecycleOwner.get().lifecycle.addObserver(
        LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_START) botOnScreen?.let { onScreen(app, it) } }
      )
    }
  }

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  fun server(context: Context): String? = prefs(context).getString("server", null)
  fun deviceServer(context: Context): String? =
    prefs(context).getString("enrollmentServer", null)
      ?: server(context)?.takeIf { prefs(context).getBoolean("deviceAuth", false) }

  private fun scheme(context: Context): String = prefs(context).getString("scheme", null) ?: "chitti"

  private fun channels(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ALERTS, "Needs you", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "A bot needs you: an approval, a question, or help on the Mac"
      }
    )
    manager.deleteNotificationChannel(OLD_CHANNEL_MESSAGES)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_MESSAGES, "Messages", NotificationManager.IMPORTANCE_HIGH).apply {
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
    if (data["chitti_kind"] == "phone") {
      ChittiPhoneWorker.enqueue(context)
      return
    }
    val notice = ChittiInbox.Notice.from(data) ?: return
    val inbox = inbox(context)
    if (data["chitti_kind"] == "message") {
      if (inbox.fromActiveLedger(data["ledger_id"])) showMessage(context, data)
      return
    }
    inbox.notice(notice) { applyNotice(context, it) }
  }

  fun syncNotices(context: Context, ledgerId: String, asOf: Long, latest: List<Map<String, String>>) {
    val manager = context.getSystemService(NotificationManager::class.java)
    inbox(context).sync(
      ledgerId, asOf, latest.mapNotNull { ChittiInbox.Notice.from(it) },
      resetTray = {
        for (shown in manager.activeNotifications)
          if (shown.tag == ALERT_TAG) manager.cancel(ALERT_TAG, shown.id)
        shownAlerts.keys.forEach(ChittiTextedCodes::forget)
        shownAlerts.clear()
        postActivity(context, emptyMap())
      },
    ) { applyNotice(context, it) }
    val current = latest.mapNotNull { it["item_id"]?.hashCode() }.toSet()
    for (shown in manager.activeNotifications) {
      if (shown.tag == ALERT_TAG && !shown.notification.extras.containsKey(SEQ_EXTRA) && shown.id !in current)
        manager.cancel(ALERT_TAG, shown.id)
    }
  }

  private fun applyNotice(context: Context, notice: ChittiInbox.Notice) {
    val data = notice.data
    when {
      notice.key.startsWith("card:") && notice.op == "close" ->
        cancelAlert(context, notice.key.removePrefix("card:"))
      notice.key == "live" -> postActivity(context, data)
      notice.key.startsWith("card:") || notice.key.startsWith("reminder:") || notice.key.startsWith("routine:") ->
        showAlert(context, notice)
      data["chitti_kind"] == "call" -> {
        channels(context)
        ChittiRing.show(context, data)
      }
      data["chitti_kind"] == "call-answered" || data["chitti_kind"] == "call-ended" -> data["call_id"]?.let {
        ChittiRing.cancel(context, it)
        if (data["chitti_kind"] == "call-ended") {
          ChittiCalls.endedRemotely(context, it, data["status"] == "failed")
          if (data["status"] == "missed") ChittiRing.showMissed(context, data)
        }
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

  private fun alertIsShowing(context: Context, itemId: String) =
    context.getSystemService(NotificationManager::class.java).activeNotifications
      .any { it.tag == ALERT_TAG && it.id == itemId.hashCode() }

  private fun showAlert(context: Context, notice: ChittiInbox.Notice) {
    channels(context)
    val data = notice.data
    val botId = data["bot_id"] ?: return
    val itemId = data["item_id"] ?: return
    val routine = notice.key.startsWith("routine:")
    if (!routine && data["urgent"] != "true" && onChat(botId)) return
    shownAlerts[itemId] = data
    notify(context, ALERT_TAG, itemId.hashCode(), alertBuilder(context, data, null)
      .setSilent(!notice.loud)
      .setOnlyAlertOnce(notice.op == "update"))
    val picture = data["picture"]?.takeIf { it.isNotBlank() } ?: return
    val app = context.applicationContext
    Thread {
      val bitmap = fetchPicture(app, picture) ?: return@Thread
      inbox(app).whileCardOpen(itemId) {
        if (shownAlerts[itemId] === data && alertIsShowing(app, itemId))
          notify(app, ALERT_TAG, itemId.hashCode(), alertBuilder(app, data, bitmap).setOnlyAlertOnce(true).setSilent(true))
      }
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
    data["seq"]?.toLongOrNull()?.let { seq ->
      builder.addExtras(android.os.Bundle().apply { putLong(SEQ_EXTRA, seq) })
    }
    if (data["chitti_kind"] == "alert") {
      val dismiss = Intent(context, ChittiActionReceiver::class.java)
        .setAction(ChittiActionReceiver.ACTION_CARD_DISMISSED)
        .setData(Uri.parse("chitti-card-dismiss:///${Uri.encode(itemId)}"))
        .putExtra("item_id", itemId)
      builder.setDeleteIntent(PendingIntent.getBroadcast(context, code, dismiss, PendingIntent.FLAG_IMMUTABLE))
    }
    addActions(context, builder, botId, itemId, data["actions"], code)
    return builder
  }

  private fun fetchPicture(context: Context, path: String): Bitmap? {
    val server = server(context) ?: return null
    return try {
      val connection = ChittiDevice.connect(context, "${server.trimEnd('/')}$path", connectTimeout = 8_000, readTimeout = 8_000)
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
              "Use texted code",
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
    inbox(context).whileCardOpen(itemId) {
      shownAlerts[itemId]?.takeIf { alertIsShowing(context, itemId) }?.let {
        notify(context, ALERT_TAG, itemId.hashCode(), alertBuilder(context, it, null).setOnlyAlertOnce(true).setSilent(true))
      }
    }
    handler.post {
      inbox(context).whileNoticeCurrent("live", lastActivity?.get("seq")?.toLongOrNull()) {
        lastActivity?.takeIf { it["item_id"] == itemId }?.let { postActivity(context, it) }
      }
    }
  }

  fun answerFailed(context: Context, itemId: String, why: String) {
    inbox(context).whileCardOpen(itemId) {
      val data = shownAlerts[itemId]?.takeIf { alertIsShowing(context, itemId) } ?: return@whileCardOpen
      val next = data + ("body" to why) - "picture"
      shownAlerts[itemId] = next
      notify(context, ALERT_TAG, itemId.hashCode(), alertBuilder(context, next, null).setOnlyAlertOnce(true).setSilent(true))
    }
  }

  fun inbox(context: Context): ChittiInbox {
    inboxInstance?.let { return it }
    synchronized(this) {
      inboxInstance?.let { return it }
      val prefs = context.applicationContext.getSharedPreferences(MESSAGE_PREFS, Context.MODE_PRIVATE)
      val made = ChittiInbox(object : InboxStore {
        override fun long(key: String) = prefs.getLong(key, 0L)
        override fun string(key: String) = prefs.getString(key, null)
        override fun keys(): Set<String> = prefs.all.keys
        override fun write(values: Map<String, Any?>) {
          val edit = prefs.edit()
          for ((key, value) in values) when (value) {
            null -> edit.remove(key)
            is Long -> edit.putLong(key, value)
            else -> edit.putString(key, value.toString())
          }
          edit.commit()
        }
      })
      inboxInstance = made
      return made
    }
  }

  private fun onChat(botId: String) =
    botOnScreen == botId && ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

  fun showMessage(context: Context, data: Map<String, String>) {
    channels(context)
    val botId = data["bot_id"] ?: return
    val itemId = data["item_id"] ?: return
    val seq = data["seq"]?.toLongOrNull() ?: return
    val item = ChittiInbox.Item(botId, itemId, data["bot_name"]?.takeIf { it.isNotBlank() } ?: botId, seq)
    if (inbox(context).claim(item, onChat(botId))) ChittiMessageWorker.enqueue(context, botId)
  }

  private fun showingSeq(context: Context, botId: String): Long? {
    if (Build.VERSION.SDK_INT < 23) return null
    val shown = context.getSystemService(NotificationManager::class.java).activeNotifications
      .firstOrNull { it.tag == MESSAGE_TAG && it.id == botId.hashCode() } ?: return null
    return shown.notification.extras.getLong(SEQ_EXTRA, -1L).takeIf { it >= 0 }
  }

  fun resumeMessages(context: Context) {
    for (botId in inbox(context).pendingBots()) ChittiMessageWorker.enqueue(context, botId)
  }

  fun postNewest(context: Context, botId: String) {
    channels(context)
    val inbox = inbox(context)
    val item = inbox.pending(botId) ?: return
    val notice = fetchNotice(context, botId, item.itemId)
    val title = notice?.optString("title")?.takeIf { it.isNotBlank() } ?: item.name
    val body = notice?.optString("body")?.takeIf { it.isNotBlank() } ?: MESSAGE_FALLBACK
    val face = ChittiFaces.face(Face.parse(notice?.optString("face")) ?: Face("blue", 0, "done"), 192, null)
    val code = botId.hashCode()
    val bot = Person.Builder().setKey("bot-$botId").setName(title).setIcon(IconCompat.createWithBitmap(face)).setImportant(true).build()
    val shortcut = "bot-$botId"
    ShortcutManagerCompat.pushDynamicShortcut(
      context,
      ShortcutInfoCompat.Builder(context, shortcut)
        .setShortLabel(title)
        .setLongLived(true)
        .setPerson(bot)
        .setIcon(IconCompat.createWithBitmap(face))
        .setIntent(Intent(Intent.ACTION_VIEW, Uri.parse("${scheme(context)}://b/$botId")).setPackage(context.packageName))
        .build(),
    )
    val reply = NotificationCompat.Action.Builder(
      0,
      "Reply",
      actionIntent(context, ChittiActionReceiver.ACTION_REPLY, botId, "", code + 1, mutable = true) {},
    )
      .addRemoteInput(RemoteInput.Builder(ChittiActionReceiver.REPLY_KEY).setLabel("Reply to $title").build())
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
      .setShowsUserInterface(false)
      .build()
    val builder = NotificationCompat.Builder(context, CHANNEL_MESSAGES)
      .setSmallIcon(R.drawable.chitti_mark)
      .setStyle(
        NotificationCompat.MessagingStyle(Person.Builder().setName("You").build())
          .addMessage(NotificationCompat.MessagingStyle.Message(body, System.currentTimeMillis(), bot))
      )
      .setShortcutId(shortcut)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setGroup("chitti-messages")
      .setContentIntent(openIntent(context, "/b/$botId", code))
      .setDeleteIntent(
        PendingIntent.getBroadcast(
          context,
          code + 2,
          Intent(context, ChittiActionReceiver::class.java)
            .setAction(ChittiActionReceiver.ACTION_DISMISSED)
            .setData(Uri.parse(ChittiInbox.dismissUri(botId, item.seq))),
          PendingIntent.FLAG_IMMUTABLE,
        )
      )
      .addExtras(android.os.Bundle().apply { putLong(SEQ_EXTRA, item.seq) })
      .addAction(reply)
    inbox.publish(
      item,
      hidden = { notice?.optBoolean("watching") == true || onChat(botId) },
      showing = { showingSeq(context, botId) },
    ) {
      notify(context, MESSAGE_TAG, code, builder)
    }
  }

  fun reply(context: Context, botId: String, text: String): String? {
    val server = server(context) ?: return "Chitti doesn't know the Mac's address yet."
    val body = JSONObject()
      .put("commandId", "notif-${UUID.randomUUID()}")
      .put("command", JSONObject().put("type", "chat.send").put("botId", botId).put("text", text))
    return post(context, "${server.trimEnd('/')}/api/commands", body, emptyMap())
  }

  fun replied(context: Context, botId: String, failed: String?) {
    if (failed == null) {
      NotificationManagerCompat.from(context).cancel(MESSAGE_TAG, botId.hashCode())
      return
    }
    val builder = NotificationCompat.Builder(context, CHANNEL_MESSAGES)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle("Your reply didn't send")
      .setContentText(failed)
      .setOnlyAlertOnce(true)
      .setAutoCancel(true)
      .setContentIntent(openIntent(context, "/b/$botId", botId.hashCode()))
    notify(context, MESSAGE_TAG, botId.hashCode(), builder)
  }

  fun onScreen(context: Context?, botId: String?) {
    botOnScreen = botId
    if (context == null || botId == null) return
    inbox(context).cancel(botId) { NotificationManagerCompat.from(context).cancel(MESSAGE_TAG, botId.hashCode()) }
  }

  fun markRead(context: Context, botId: String, seq: Long) {
    inbox(context).read(botId, seq) { NotificationManagerCompat.from(context).cancel(MESSAGE_TAG, botId.hashCode()) }
  }


  private fun fetchNotice(context: Context, botId: String, itemId: String): JSONObject? {
    val server = server(context) ?: return null
    return try {
      val path = "/api/bots/${Uri.encode(botId)}/messages/${Uri.encode(itemId)}/notice"
      val connection = ChittiDevice.connect(context, "${server.trimEnd('/')}$path", connectTimeout = 6_000, readTimeout = 6_000)
      val notice = if (connection.responseCode == 200) JSONObject(connection.inputStream.bufferedReader().readText()) else null
      connection.disconnect()
      notice
    } catch (_: Exception) {
      null
    }
  }

  fun dismissAlert(context: Context, itemId: String) =
    inbox(context).dismissCard(itemId) { cancelAlert(context, itemId) }

  private fun cancelAlert(context: Context, itemId: String) {
    shownAlerts.remove(itemId)
    ChittiTextedCodes.forget(itemId)
    NotificationManagerCompat.from(context).cancel(ALERT_TAG, itemId.hashCode())
  }

  private val handler = android.os.Handler(android.os.Looper.getMainLooper())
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
    return post(context, "${server.trimEnd('/')}/api/commands", body, emptyMap())
  }

  fun sendCode(context: Context, botId: String, itemId: String, code: String): String? {
    val server = server(context) ?: return "Chitti doesn't know the Mac's address yet."
    val body = JSONObject().put("type", "code").put("botId", botId).put("itemId", itemId).put("code", code)
    return post(context, "${server.trimEnd('/')}/api/sign-in/secret", body, mapOf("x-chitti" to "1"))
  }

  private fun post(context: Context, url: String, body: JSONObject, headers: Map<String, String>): String? {
    return try {
      val connection = ChittiDevice.connect(context, url, "POST", body, headers)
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
