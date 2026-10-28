package dev.kausthubh.chitti.notifications

import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat

class ChittiCallService : Service() {
  companion object {
    const val NOTIFICATION_ID = 7302
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    ChittiRing.channels(this)
    val botId = intent?.getStringExtra("bot_id") ?: ChittiCalls.state.botId ?: "Chitti"
    val hangUp = PendingIntent.getBroadcast(
      this,
      NOTIFICATION_ID,
      Intent(this, ChittiActionReceiver::class.java).setAction(ChittiActionReceiver.ACTION_HANG_UP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val caller = Person.Builder().setName(botId).setIcon(ChittiRing.blobIcon(this, botId)).setImportant(true).build()
    val notification = NotificationCompat.Builder(this, ChittiRing.CHANNEL_ONGOING)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle(botId)
      .setContentText("On a call")
      .setOngoing(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setStyle(NotificationCompat.CallStyle.forOngoingCall(caller, hangUp))
      .setContentIntent(ChittiNotifications.openIntent(this, "/call", NOTIFICATION_ID + 1))
      .build()
    val type = if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
    try {
      ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
    } catch (_: Exception) {
      stopSelf()
    }
    return START_NOT_STICKY
  }
}
