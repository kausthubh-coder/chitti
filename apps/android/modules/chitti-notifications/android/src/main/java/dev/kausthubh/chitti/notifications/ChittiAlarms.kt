package dev.kausthubh.chitti.notifications

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

object ChittiAlarms {
  private const val PREFS = "chitti-alarms"
  private const val CHANNEL = "chitti-alarms"
  private const val TAG = "chitti-alarm"
  const val ACTION_FIRE = "dev.kausthubh.chitti.ALARM_FIRE"
  const val ACTION_STOP = "dev.kausthubh.chitti.ALARM_STOP"
  const val ACTION_SNOOZE = "dev.kausthubh.chitti.ALARM_SNOOZE"
  private const val SNOOZE_MS = 10 * 60_000L

  private fun stored(context: Context): MutableList<JSONObject> {
    val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("alarms", "[]")
    val list = JSONArray(raw)
    return (0 until list.length()).map { list.getJSONObject(it) }.toMutableList()
  }

  private fun save(context: Context, alarms: List<JSONObject>) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("alarms", JSONArray(alarms).toString()).apply()
  }

  private fun fireIntent(context: Context, id: String) = PendingIntent.getBroadcast(
    context,
    id.hashCode(),
    Intent(context, ChittiAlarmReceiver::class.java).setAction(ACTION_FIRE).putExtra("alarm_id", id),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
  )

  private fun schedule(context: Context, alarm: JSONObject) {
    val manager = context.getSystemService(AlarmManager::class.java)
    if (Build.VERSION.SDK_INT >= 31 && !manager.canScheduleExactAlarms())
      throw PhoneDenied("permission", "Chitti isn't allowed to set exact alarms.")
    val show = ChittiNotifications.openIntent(context, "/phone", alarm.getString("id").hashCode() + 1)
    manager.setAlarmClock(AlarmManager.AlarmClockInfo(alarm.getLong("at"), show), fireIntent(context, alarm.getString("id")))
  }

  fun set(context: Context, at: Long, label: String, botId: String): JSONObject {
    val alarm = JSONObject()
      .put("id", UUID.randomUUID().toString().take(8))
      .put("at", at)
      .put("label", label)
      .put("botId", botId)
    schedule(context, alarm)
    save(context, stored(context).filter { it.getLong("at") > System.currentTimeMillis() } + alarm)
    return alarm
  }

  fun list(context: Context): JSONArray {
    val now = System.currentTimeMillis()
    val future = stored(context).filter { it.getLong("at") > now }.sortedBy { it.getLong("at") }
    save(context, future)
    return JSONArray(future)
  }

  fun cancel(context: Context, id: String): Boolean {
    val alarms = stored(context)
    val found = alarms.any { it.getString("id") == id }
    context.getSystemService(AlarmManager::class.java).cancel(fireIntent(context, id))
    NotificationManagerCompat.from(context).cancel(TAG, id.hashCode())
    save(context, alarms.filter { it.getString("id") != id })
    return found
  }

  fun rescheduleAll(context: Context) {
    val now = System.currentTimeMillis()
    val future = stored(context).filter { it.getLong("at") > now }
    for (alarm in future) {
      try {
        schedule(context, alarm)
      } catch (_: Exception) {
      }
    }
    save(context, future)
  }

  private fun channel(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    context.getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, "Alarms", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "Alarms and timers your bots set"
        setSound(
          RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
          AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
        )
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 600, 400, 600)
      }
    )
  }

  fun ring(context: Context, id: String) {
    val alarms = stored(context)
    val alarm = alarms.firstOrNull { it.getString("id") == id } ?: return
    save(context, alarms.filter { it.getString("id") != id })
    channel(context)
    val code = id.hashCode()
    val action = { name: String, request: Int ->
      PendingIntent.getBroadcast(
        context,
        request,
        Intent(context, ChittiAlarmReceiver::class.java).setAction(name).putExtra("alarm_id", id)
          .putExtra("label", alarm.optString("label")).putExtra("bot_id", alarm.optString("botId")),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
    }
    val botId = alarm.optString("botId")
    val notification = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle(alarm.optString("label", "Alarm"))
      .setContentText(if (botId.isNotBlank()) "Alarm from $botId" else "Alarm")
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setOngoing(true)
      .setAutoCancel(false)
      .setTimeoutAfter(10 * 60_000L)
      .setContentIntent(ChittiNotifications.openIntent(context, if (botId.isNotBlank()) "/b/$botId" else "/", code + 2))
      .setDeleteIntent(action(ACTION_STOP, code + 5))
      .addAction(0, "Stop", action(ACTION_STOP, code + 3))
      .addAction(0, "Snooze 10 min", action(ACTION_SNOOZE, code + 4))
      .build()
    notification.flags = notification.flags or Notification.FLAG_INSISTENT
    try {
      NotificationManagerCompat.from(context).notify(TAG, code, notification)
    } catch (_: SecurityException) {
    }
  }

  fun stop(context: Context, id: String) {
    NotificationManagerCompat.from(context).cancel(TAG, id.hashCode())
  }

  fun snooze(context: Context, id: String, label: String, botId: String) {
    stop(context, id)
    try {
      set(context, System.currentTimeMillis() + SNOOZE_MS, label, botId)
    } catch (_: Exception) {
    }
  }
}

class ChittiAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.getStringExtra("alarm_id") ?: return
    when (intent.action) {
      ChittiAlarms.ACTION_FIRE -> ChittiAlarms.ring(context.applicationContext, id)
      ChittiAlarms.ACTION_STOP -> ChittiAlarms.stop(context.applicationContext, id)
      ChittiAlarms.ACTION_SNOOZE -> ChittiAlarms.snooze(
        context.applicationContext,
        id,
        intent.getStringExtra("label") ?: "Alarm",
        intent.getStringExtra("bot_id") ?: "",
      )
    }
  }
}

class ChittiBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    ChittiAlarms.rescheduleAll(context.applicationContext)
    ChittiNotifications.resumeMessages(context.applicationContext)
  }
}
