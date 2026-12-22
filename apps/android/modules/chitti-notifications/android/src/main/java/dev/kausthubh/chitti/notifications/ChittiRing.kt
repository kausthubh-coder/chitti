package dev.kausthubh.chitti.notifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.graphics.drawable.IconCompat

object ChittiRing {
  const val CHANNEL_CALLS = "chitti-calls"
  const val CHANNEL_ONGOING = "chitti-on-a-call"
  private const val OLD_CHANNEL_ONGOING = "chitti-ongoing-call"
  const val CHANNEL_MISSED = "chitti-missed-calls"
  private const val TAG = "chitti-call"
  private const val MISSED_TAG = "chitti-missed-call"
  private const val PREFS = "chitti-bots"
  const val RING_MS = 35_000L

  fun channels(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.deleteNotificationChannel(OLD_CHANNEL_ONGOING)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_CALLS, "Calls", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "A bot is calling you"
        setSound(
          RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build(),
        )
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 800, 600, 800, 600)
      }
    )
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ONGOING, "Ongoing call", NotificationManager.IMPORTANCE_DEFAULT).apply {
        description = "The call you're on, also on the lock screen"
        setSound(null, null)
        enableVibration(false)
        lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
        setShowBadge(false)
      }
    )
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_MISSED, "Missed calls", NotificationManager.IMPORTANCE_DEFAULT).apply {
        description = "A bot called and you didn't pick up"
      }
    )
  }

  fun remember(context: Context, botId: String, color: String?, blob: Int?) {
    val edit = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
    if (color != null) edit.putString("$botId.color", color)
    if (blob != null) edit.putInt("$botId.blob", blob)
    edit.apply()
  }

  fun colorOf(context: Context, botId: String): Int =
    ChittiFaces.color(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("$botId.color", "blue"))

  fun blobBitmap(context: Context, botId: String, size: Int): Bitmap {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    return ChittiFaces.face(Face(prefs.getString("$botId.color", "blue") ?: "blue", prefs.getInt("$botId.blob", 0), "need"), size)
  }

  fun blobIcon(context: Context, botId: String): IconCompat =
    IconCompat.createWithBitmap(blobBitmap(context, botId, 192))

  private fun ringIntent(context: Context, data: Map<String, String>, answer: Boolean, code: Int): PendingIntent {
    val intent = Intent(context, ChittiRingActivity::class.java)
      .putExtra("bot_id", data["bot_id"])
      .putExtra("call_id", data["call_id"])
      .putExtra("reason", data["body"])
      .putExtra("answer", answer)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
    return PendingIntent.getActivity(context, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  fun show(context: Context, data: Map<String, String>) {
    channels(context)
    val botId = data["bot_id"] ?: return
    val callId = data["call_id"] ?: return
    remember(context, botId, data["bot_color"], data["bot_blob"]?.toIntOrNull())
    if (ChittiCalls.state.callId == callId) return
    if (ChittiNotifications.appInForeground()) return
    val code = callId.hashCode()
    val decline = PendingIntent.getBroadcast(
      context,
      code + 1,
      Intent(context, ChittiActionReceiver::class.java)
        .setAction(ChittiActionReceiver.ACTION_DECLINE_CALL)
        .putExtra("bot_id", botId)
        .putExtra("call_id", callId),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val caller = Person.Builder().setName(botId).setIcon(blobIcon(context, botId)).setImportant(true).build()
    val builder = NotificationCompat.Builder(context, CHANNEL_CALLS)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle(botId)
      .setContentText(data["body"] ?: "Calling you")
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setOngoing(true)
      .setTimeoutAfter(RING_MS)
      .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, ringIntent(context, data, true, code + 2)))
      .setContentIntent(ringIntent(context, data, false, code + 3))
      .setFullScreenIntent(ringIntent(context, data, false, code + 4), true)
    try {
      NotificationManagerCompat.from(context).notify(TAG, code, builder.build())
    } catch (_: SecurityException) {
    }
  }

  fun showMissed(context: Context, data: Map<String, String>) {
    channels(context)
    val botId = data["bot_id"] ?: return
    val callId = data["call_id"] ?: return
    if (ChittiNotifications.appInForeground() && ChittiNotifications.botOnScreen == botId) return
    val code = callId.hashCode()
    val builder = NotificationCompat.Builder(context, CHANNEL_MISSED)
      .setSmallIcon(R.drawable.chitti_mark)
      .setLargeIcon(blobBitmap(context, botId, 192))
      .setContentTitle(data["title"] ?: "Missed call from $botId")
      .setContentText(data["body"] ?: "")
      .setStyle(NotificationCompat.BigTextStyle().bigText(data["body"] ?: ""))
      .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
      .setAutoCancel(true)
      .setContentIntent(ChittiNotifications.openIntent(context, data["path"] ?: "/b/$botId", code + 5))
    try {
      NotificationManagerCompat.from(context).notify(MISSED_TAG, code, builder.build())
    } catch (_: SecurityException) {
    }
  }

  fun cancel(context: Context, callId: String) {
    NotificationManagerCompat.from(context).cancel(TAG, callId.hashCode())
    ChittiRingActivity.close(callId)
  }
}
