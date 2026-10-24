package dev.kausthubh.chitti.notifications

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

class ChittiLiveService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val notification = ChittiNotifications.latestActivity
    if (notification == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(ChittiNotifications.ACTIVITY_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(ChittiNotifications.ACTIVITY_ID, notification)
    }
    return START_NOT_STICKY
  }
}
