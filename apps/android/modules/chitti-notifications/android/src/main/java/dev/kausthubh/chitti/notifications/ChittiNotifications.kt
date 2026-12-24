package dev.kausthubh.chitti.notifications

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors

object ChittiNotifications {
  private const val PREFS = "chitti-notifications"
  private const val TRAY_PREFS = "chitti-tray"
  private const val CHANNEL_BOTS = "chitti-bots"
  private const val CHANNEL_LIVE = "chitti-live"
  private val OLD_CHANNELS = listOf("chitti-alerts", "chitti-activity", "chitti-messages")
  private const val GROUP = "chitti"
  private const val BOT_TAG = "chitti-bot:"
  private const val GROUP_ID = 7300
  private const val LIVE_ID = 7301
  private const val SHARE_TARGETS = 4
  private const val LIVE_TIMEOUT_MS = 60 * 60_000L
  private const val OFFLINE = "your phone can't reach the Mac right now. The details show up here when it can."
  private val background = Executors.newSingleThreadExecutor()

  fun configure(context: Context, server: String, scheme: String, enrollmentServer: String?, fallback: String?) {
    prefs(context).edit().putString("server", server).putString("scheme", scheme)
      .putString("enrollmentServer", enrollmentServer).putString("fallback", fallback).remove("deviceAuth").apply()
    channels(context)
  }

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  fun server(context: Context): String? = prefs(context).getString("server", null)
  fun servers(context: Context): List<String> =
    listOfNotNull(server(context), prefs(context).getString("fallback", null)).map { it.trimEnd('/') }

  @Synchronized
  fun answeredOn(context: Context, answered: String) {
    val servers = servers(context)
    if (servers.size < 2 || servers[0] == answered || answered !in servers) return
    prefs(context).edit().putString("server", answered).putString("fallback", servers[0]).apply()
  }

  fun deviceServer(context: Context): String? =
    prefs(context).getString("enrollmentServer", null)
      ?: server(context)?.takeIf { prefs(context).getBoolean("deviceAuth", false) }

  private fun scheme(context: Context): String = prefs(context).getString("scheme", null) ?: "chitti"

  private fun channels(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = context.getSystemService(NotificationManager::class.java)
    for (old in OLD_CHANNELS) manager.deleteNotificationChannel(old)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_BOTS, "Bots", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "What your bots tell you and ask you"
      }
    )
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_LIVE, "Live work", NotificationManager.IMPORTANCE_LOW).apply {
        description = "What your bots are doing right now"
        setShowBadge(false)
      }
    )
  }

  @Volatile private var openTray: NoticeTray? = null

  private fun tray(context: Context): NoticeTray = openTray ?: synchronized(this) {
    openTray ?: NoticeTray(object : NoticeStore {
      val prefs = context.applicationContext.getSharedPreferences(TRAY_PREFS, Context.MODE_PRIVATE)
      override fun long(key: String) = prefs.getLong(key, 0L)
      override fun string(key: String) = prefs.getString(key, null)
      override fun clear() {
        prefs.edit().clear().commit()
      }
      override fun write(values: Map<String, Any?>) {
        val edit = prefs.edit()
        for ((key, value) in values) if (value is Long) edit.putLong(key, value) else edit.putString(key, value as String?)
        edit.commit()
      }
    }).also { openTray = it }
  }

  fun receive(context: Context, data: Map<String, String>) {
    val kind = data["chitti_kind"]
    if (kind == "phone") return ChittiPhoneWorker.enqueue(context)
    if (kind == "notices") return ChittiNoticeWorker.enqueue(context, data)
    val callId = data["call_id"] ?: return
    val isNew = tray(context).isNewCall(data["ledger_id"], data["seq"]?.toLongOrNull() ?: return)
    if (kind == "call") {
      if (isNew) ChittiRing.show(context, data)
      return
    }
    ChittiRing.cancel(context, callId)
    if (kind != "call-ended") return
    ChittiCalls.endedRemotely(context, callId, data["status"] == "failed")
    if (isNew && data["status"] == "missed") ChittiRing.showMissed(context, data)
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

  fun refresh(context: Context): Boolean {
    val notices = try {
      val connection = ChittiDevice.connect(context, "/api/notices", readTimeout = 6_000, repeatable = true)
      try {
        if (connection.responseCode != 200) return false
        JSONObject(connection.inputStream.bufferedReader().readText())
      } finally {
        connection.disconnect()
      }
    } catch (_: Exception) {
      return false
    }
    show(context, notices)
    return true
  }

  fun showLater(context: Context, notices: String) = background.execute { show(context, JSONObject(notices)) }

  private fun newsOf(bot: JSONObject) = NoticeTray.News(
    bot.getString("botId"), bot.getLong("at"), bot.getLong("loudAt"), bot.getBoolean("needsHim"), bot.toString(),
  )

  private fun showing(context: Context): Set<String> =
    context.getSystemService(NotificationManager::class.java).activeNotifications
      .mapNotNull { it.tag?.takeIf { tag -> tag.startsWith(BOT_TAG) }?.removePrefix(BOT_TAG) }.toSet()

  @Synchronized
  private fun show(context: Context, notices: JSONObject) {
    channels(context)
    val showing = showing(context)
    val news = notices.getJSONArray("bots").objects().map(::newsOf)
    val change = tray(context).sync(
      notices.getString("ledgerId"), notices.getLong("asOf"), notices.getLong("takenAt"), news, showing,
      System.currentTimeMillis(),
    ) ?: return
    val manager = NotificationManagerCompat.from(context)
    for (botId in change.clear) manager.cancel(BOT_TAG + botId, GROUP_ID)
    group(context, showing - change.clear.toSet() + change.posts.map { it.news.botId })
    for (post in change.posts) draw(context, JSONObject(post.news.content), sound = post.sound, fades = post.fades)
    showLive(context, notices.optJSONObject("live"))
  }

  @Synchronized
  fun showOffline(context: Context, data: Map<String, String>) {
    val tray = tray(context)
    if (!tray.isCurrent(data["ledger_id"])) return
    channels(context)
    val botId = data["bot_id"] ?: return
    val needsHim = data["short"] == "needs you"
    val at = data["loud_at"]?.toLongOrNull() ?: return
    val bot = JSONObject().put("botId", botId).put("name", data["bot_name"] ?: botId).put("short", data["short"])
      .put("face", JSONObject(data["face"] ?: "{}")).put("path", data["path"] ?: "/b/$botId")
      .put("at", at).put("loudAt", at).put("needsHim", needsHim).put("count", 1)
      .put("lines", JSONArray().put(line("bot", (if (needsHim) "I need you, but " else "I have something for you, but ") + OFFLINE)))
    if (tray.hasSeen(botId, at)) return
    val showing = showing(context)
    val post = tray.post(newsOf(bot), botId in showing, System.currentTimeMillis()) ?: return
    group(context, showing + botId)
    draw(context, bot, sound = post.sound)
  }

  private fun line(from: String, text: String) =
    JSONObject().put("from", from).put("text", text).put("at", System.currentTimeMillis())

  private fun group(context: Context, botIds: Set<String>, timeout: Long = 0) {
    if (botIds.isEmpty()) return NotificationManagerCompat.from(context).cancel(GROUP_ID)
    notify(
      context, null, GROUP_ID,
      NotificationCompat.Builder(context, CHANNEL_BOTS)
        .setSmallIcon(R.drawable.chitti_mark)
        .setGroup(GROUP)
        .setGroupSummary(true)
        .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
        .setSilent(true)
        .setAutoCancel(true)
        .setTimeoutAfter(timeout)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setPublicVersion(lockedGroup(context, botIds))
        .setContentIntent(openIntent(context, "/", GROUP_ID)),
    )
  }

  private fun lockedGroup(context: Context, botIds: Set<String>): Notification {
    val bots = botIds.mapNotNull { tray(context).shown(it)?.let(::JSONObject) }.sortedByDescending { it.getBoolean("needsHim") }
    val names = bots.map { it.getString("name") }
    val waiting = bots.count { it.getBoolean("needsHim") }
    return NotificationCompat.Builder(context, CHANNEL_BOTS)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle(if (names.size > 3) "${names.take(2).joinToString(", ")} and ${names.size - 2} more" else names.joinToString(", "))
      .setContentText(if (waiting == 0) "New messages" else if (waiting == 1) "1 needs you" else "$waiting need you")
      .build()
  }

  fun shareTargets(context: Context, bots: String) = background.execute {
    val all = JSONArray(bots).objects()
    val ids = all.map { "bot-${it.getString("botId")}" }
    val gone = ShortcutManagerCompat.getDynamicShortcuts(context).map { it.id }.filter { it.startsWith("bot-") && it !in ids }
    if (gone.isNotEmpty()) ShortcutManagerCompat.removeLongLivedShortcuts(context, gone)
    for (bot in all.take(SHARE_TARGETS).reversed()) {
      val icon = faceIcon(bot)
      pushShortcut(context, bot.getString("botId"), bot.getString("name"), icon, personOf(bot, icon))
    }
  }

  private fun faceIcon(bot: JSONObject) =
    ChittiFace.circle(bot.optJSONObject("face"), 192)?.let(IconCompat::createWithBitmap)

  private fun personOf(bot: JSONObject, icon: IconCompat?) =
    Person.Builder().setKey("bot-${bot.getString("botId")}").setName(bot.getString("name")).setIcon(icon).setImportant(true).build()

  private fun pushShortcut(context: Context, botId: String, name: String, icon: IconCompat?, person: Person) {
    ShortcutManagerCompat.pushDynamicShortcut(
      context,
      ShortcutInfoCompat.Builder(context, "bot-$botId")
        .setShortLabel(name)
        .setLongLived(true)
        .setPerson(person)
        .setIcon(icon)
        .setCategories(setOf(ChittiShare.CATEGORY))
        .setIntent(Intent(Intent.ACTION_VIEW, Uri.parse("${scheme(context)}://b/$botId")).setPackage(context.packageName))
        .build(),
    )
  }

  private fun draw(
    context: Context,
    bot: JSONObject,
    sound: Boolean = false,
    fades: Boolean = false,
    note: String? = null,
    buttons: Boolean = true,
  ) {
    val botId = bot.getString("botId")
    val name = bot.getString("name")
    val icon = faceIcon(bot)
    val person = personOf(bot, icon)
    val open = openIntent(context, bot.getString("path"), botId.hashCode())
    pushShortcut(context, botId, name, icon, person)
    val talk = NotificationCompat.MessagingStyle(Person.Builder().setName("You").build())
    for (line in bot.getJSONArray("lines").objects())
      talk.addMessage(line.getString("text"), line.getLong("at"), person.takeIf { line.getString("from") == "bot" })
    val builder = NotificationCompat.Builder(context, CHANNEL_BOTS)
      .setSmallIcon(R.drawable.chitti_mark)
      .setStyle(talk)
      .setSubText(note)
      .setShortcutId("bot-$botId")
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setNumber(bot.getInt("count"))
      .setSortKey(if (bot.getBoolean("needsHim")) "0" else "1")
      .setAutoCancel(true)
      .setGroup(GROUP)
      .setSilent(!sound)
      .setAllowSystemGeneratedContextualActions(false)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setPublicVersion(
        NotificationCompat.Builder(context, CHANNEL_BOTS)
          .setSmallIcon(R.drawable.chitti_mark)
          .setContentTitle("$name ${bot.getString("short")}")
          .build()
      )
      .setContentIntent(open)
      .setDeleteIntent(
        broadcast(context, ChittiActionReceiver.ACTION_DISMISSED, botId) { putExtra("at", bot.getLong("at")) }
      )
    if (fades) {
      builder.setTimeoutAfter(NoticeTray.SETTLE_MS)
      if ((showing(context) - botId).isEmpty()) group(context, setOf(botId), NoticeTray.SETTLE_MS)
    }
    if (buttons) addButtons(context, builder, bot)
    notify(context, BOT_TAG + botId, GROUP_ID, builder)
  }

  private fun addButtons(context: Context, builder: NotificationCompat.Builder, bot: JSONObject) {
    val botId = bot.getString("botId")
    val actions = bot.optJSONArray("actions")?.objects() ?: return
    for ((index, action) in actions.withIndex()) {
      val label = action.getString("label")
      builder.addAction(
        if (action.has("path")) NotificationCompat.Action(0, label, openIntent(context, action.getString("path"), "$botId $index".hashCode()))
        else NotificationCompat.Action.Builder(
          0, label,
          broadcast(context, ChittiActionReceiver.ACTION_ANSWER, "$botId/${action.getString("itemId")}/$index") {
            putExtra("bot_id", botId).putExtra("choice", action.toString())
          },
        ).setAuthenticationRequired(true).build()
      )
    }
    val choices = bot.optJSONArray("choices") ?: JSONArray()
    val asked = choices.optJSONObject(0)?.getString("itemId").orEmpty()
    if (bot.getBoolean("reply")) builder.addAction(
      NotificationCompat.Action.Builder(
        0, "Reply",
        broadcast(context, ChittiActionReceiver.ACTION_REPLY, "$botId/$asked", mutable = true) {
          putExtra("bot_id", botId).putExtra("choices", choices.toString())
        },
      )
        .addRemoteInput(
          RemoteInput.Builder(ChittiActionReceiver.REPLY_KEY)
            .setLabel("Reply to ${bot.getString("name")}")
            .setChoices(choices.objects().map { it.getString("label") }.toTypedArray())
            .build()
        )
        .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
        .setShowsUserInterface(false)
        .setAllowGeneratedReplies(false)
        .setAuthenticationRequired(true)
        .build()
    )
    if (!bot.getBoolean("needsHim")) builder.addAction(
      NotificationCompat.Action.Builder(
        0, "Mark as read",
        broadcast(context, ChittiActionReceiver.ACTION_READ, botId) {
          putExtra("bot_id", botId).putExtra("at", bot.getLong("at"))
        },
      )
        .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
        .setShowsUserInterface(false)
        .build()
    )
  }

  private fun broadcast(
    context: Context,
    action: String,
    about: String,
    mutable: Boolean = false,
    extras: Intent.() -> Unit,
  ): PendingIntent {
    val intent = Intent(context, ChittiActionReceiver::class.java)
      .setAction(action).setData(Uri.parse("chitti-notice:///$about")).apply(extras)
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (mutable) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE
    return PendingIntent.getBroadcast(context, 0, intent, flags)
  }

  private fun showLive(context: Context, live: JSONObject?) {
    val manager = NotificationManagerCompat.from(context)
    if (live == null || !tray(context).showsLive(live.getLong("startedAt"))) return manager.cancel(LIVE_ID)
    val shown = live.optJSONObject("counted") ?: live
    val title = shown.getString("title")
    val text = shown.getString("text")
    val lines = shown.getJSONArray("lines").let { list -> (0 until list.length()).map(list::getString) }
    val builder = NotificationCompat.Builder(context, CHANNEL_LIVE)
      .setSmallIcon(R.drawable.chitti_face_work)
      .setContentTitle(title)
      .setContentText(text)
      .setStyle(
        if (shown.has("total"))
          NotificationCompat.ProgressStyle()
            .setProgressSegments(listOf(NotificationCompat.ProgressStyle.Segment(shown.getInt("total"))))
            .setProgress(shown.getInt("done"))
        else NotificationCompat.BigTextStyle().bigText(lines.joinToString("\n").ifEmpty { text })
      )
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setRequestPromotedOngoing(true)
      .setShortCriticalText(shown.getString("chip"))
      .setWhen(live.getLong("since"))
      .setUsesChronometer(true)
      .setTimeoutAfter(LIVE_TIMEOUT_MS)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setPublicVersion(
        NotificationCompat.Builder(context, CHANNEL_LIVE).setSmallIcon(R.drawable.chitti_face_work).setContentTitle(title).build()
      )
      .setContentIntent(openIntent(context, live.getString("path"), LIVE_ID))
      .setDeleteIntent(
        broadcast(context, ChittiActionReceiver.ACTION_LIVE_DISMISSED, "live") { putExtra("at", live.getLong("startedAt")) }
      )
    for (stop in live.getJSONArray("stops").objects()) {
      val botId = stop.getString("botId")
      builder.addAction(
        NotificationCompat.Action.Builder(
          0, stop.getString("label"), broadcast(context, ChittiActionReceiver.ACTION_STOP, botId) { putExtra("bot_id", botId) },
        ).setAuthenticationRequired(true).build()
      )
    }
    notify(context, null, LIVE_ID, builder)
  }

  fun dismissed(context: Context, botId: String, at: Long) {
    tray(context).dismissed(botId, at)
    if ((showing(context) - botId).isEmpty()) NotificationManagerCompat.from(context).cancel(GROUP_ID)
  }

  fun liveDismissed(context: Context, startedAt: Long) = tray(context).liveDismissed(startedAt)

  private fun redraw(context: Context, botId: String, extra: JSONObject, note: String?, buttons: Boolean, fades: Boolean) {
    val bot = JSONObject(tray(context).shown(botId) ?: return)
    bot.getJSONArray("lines").put(extra)
    draw(context, bot, note = note, buttons = buttons, fades = fades)
  }

  fun notSent(context: Context, botId: String, why: String) =
    redraw(context, botId, line("bot", why), null, buttons = true, fades = false)

  fun send(
    context: Context, botId: String, said: String, quiet: Boolean, command: JSONObject, failed: (String) -> String,
  ) {
    val tray = tray(context)
    val you = line("you", said)
    tray.settle(botId, quiet, System.currentTimeMillis())
    redraw(context, botId, you, "Sending", buttons = false, fades = false)
    val why = command(context, command)
    if (why == null) return redraw(context, botId, you, null, buttons = false, fades = true)
    tray.unsettle(botId)
    notSent(context, botId, failed(why))
  }

  fun clear(context: Context) = NotificationManagerCompat.from(context).cancelAll()

  private fun notify(context: Context, tag: String?, id: Int, builder: NotificationCompat.Builder) {
    try {
      NotificationManagerCompat.from(context).notify(tag, id, builder.build())
    } catch (_: SecurityException) {
    }
  }

  fun command(context: Context, command: JSONObject): String? {
    if (server(context) == null) return "Chitti doesn't know the Mac's address yet."
    val body = JSONObject().put("commandId", "notif-${UUID.randomUUID()}").put("command", command)
    return try {
      val connection = ChittiDevice.connect(context, "/api/commands", "POST", body, repeatable = true)
      val stream = if (connection.responseCode in 200..299) connection.inputStream else connection.errorStream
      val reply = runCatching { JSONObject(stream?.bufferedReader()?.readText() ?: "{}") }.getOrDefault(JSONObject())
      connection.disconnect()
      if (reply.optBoolean("ok")) null else reply.optString("error").ifBlank { "The Mac didn't take that." }
    } catch (_: Exception) {
      "Your phone couldn't reach the Mac."
    }
  }
}

fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)
