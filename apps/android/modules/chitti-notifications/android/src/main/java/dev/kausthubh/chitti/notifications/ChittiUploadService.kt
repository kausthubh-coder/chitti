package dev.kausthubh.chitti.notifications

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

class ChittiUploadService : Service() {
  companion object {
    private const val NOTIFICATION_ID = 7303
    private const val CHANNEL = "chitti-uploads"
    private const val BOT = "bot"
    private const val TEXT = "text"
    private const val LONGEST_MS = 6 * 60 * 60_000L

    fun show(context: Context, botId: String, text: String) {
      try {
        context.startService(Intent(context, ChittiUploadService::class.java).putExtra(BOT, botId).putExtra(TEXT, text))
      } catch (_: IllegalStateException) {}
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, ChittiUploadService::class.java))
    }
  }

  private var cpu: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val botId = intent?.getStringExtra(BOT)
    val text = intent?.getStringExtra(TEXT)
    if (botId == null || text == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
      ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(botId, text), type)
      if (cpu == null) {
        cpu = getSystemService(PowerManager::class.java)!!.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Chitti:upload")
        cpu!!.acquire(LONGEST_MS)
      }
    } catch (_: IllegalStateException) {
      stopSelf()
    }
    return START_NOT_STICKY
  }

  private fun notification(botId: String, text: String): Notification {
    if (Build.VERSION.SDK_INT >= 26) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL, "Uploads", NotificationManager.IMPORTANCE_LOW).apply {
          description = "Files on their way to your bots"
          setShowBadge(false)
        }
      )
    }
    return NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle(text)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setContentIntent(ChittiNotifications.openIntent(this, "/b/$botId", NOTIFICATION_ID))
      .build()
  }

  override fun onTimeout(startId: Int, fgsType: Int) = stopSelf()

  override fun onDestroy() {
    cpu?.let { if (it.isHeld) it.release() }
    super.onDestroy()
  }
}
