package dev.kausthubh.chitti.notifications

import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat

class ChittiCallService : Service() {
  companion object {
    const val NOTIFICATION_ID = 7302
    const val GENERATION = "call_generation"
  }

  private var owner = -1
  private var audioThread: HandlerThread? = null
  private var cpu: PowerManager.WakeLock? = null
  private var abandonFocus: (() -> Unit)? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val mine = intent?.getIntExtra(GENERATION, -1) ?: -1
    if (!ChittiCalls.awaitingService(mine)) {
      if (owner == -1) stopSelf(startId)
      return START_NOT_STICKY
    }
    release()
    owner = mine
    try {
      promote(mine, requireNotNull(intent?.getStringExtra("bot_id")))
      cpu = getSystemService(PowerManager::class.java)!!.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Chitti:call")
      cpu!!.acquire()
      val callbacks = if (Build.VERSION.SDK_INT >= 26) {
        val thread = HandlerThread("ChittiCallAudio")
        audioThread = thread
        thread.start()
        Handler(thread.looper)
      } else Handler(mainLooper)
      takeFocus(mine, callbacks)
      ChittiCalls.serviceReady(applicationContext, mine, callbacks)
    } catch (error: Exception) {
      ChittiCalls.fail(applicationContext, mine, error.message ?: "Can't start call audio.")
      stopSelf(startId)
    }
    return START_NOT_STICKY
  }

  private fun promote(mine: Int, botId: String) {
    ChittiRing.channels(this)
    val notifications = getSystemService(NotificationManager::class.java)!!
    if (!notifications.areNotificationsEnabled() || (Build.VERSION.SDK_INT >= 26 &&
        notifications.getNotificationChannel(ChittiRing.CHANNEL_ONGOING)?.importance == NotificationManager.IMPORTANCE_NONE)) {
      throw IllegalStateException("Allow Chitti's ongoing call notification in Settings to make calls.")
    }
    val hangUp = PendingIntent.getBroadcast(
      this,
      mine,
      Intent(this, ChittiActionReceiver::class.java).setAction(ChittiActionReceiver.ACTION_HANG_UP).putExtra(GENERATION, mine),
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
    val type = when {
      Build.VERSION.SDK_INT >= 30 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
      Build.VERSION.SDK_INT >= 29 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
      else -> 0
    }
    ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
  }

  @Suppress("DEPRECATION")
  private fun takeFocus(mine: Int, callbacks: Handler) {
    val audio = getSystemService(AudioManager::class.java)!!
    val listener = AudioManager.OnAudioFocusChangeListener { change ->
      when (change) {
        AudioManager.AUDIOFOCUS_LOSS -> ChittiCalls.fail(applicationContext, mine, "Another app took over call audio.", focusLost = true)
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> ChittiCalls.interrupt(applicationContext, mine, true, callbacks)
        AudioManager.AUDIOFOCUS_GAIN -> ChittiCalls.interrupt(applicationContext, mine, false, callbacks)
      }
    }
    val gain = AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
    val result = if (Build.VERSION.SDK_INT >= 26) {
      val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
      val request = AudioFocusRequest.Builder(gain)
        .setAudioAttributes(attributes)
        .setWillPauseWhenDucked(true)
        .setOnAudioFocusChangeListener(listener, callbacks)
        .build()
      abandonFocus = { audio.abandonAudioFocusRequest(request) }
      audio.requestAudioFocus(request)
    } else {
      abandonFocus = { audio.abandonAudioFocus(listener) }
      audio.requestAudioFocus(listener, AudioManager.STREAM_VOICE_CALL, gain)
    }
    if (result != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) throw IllegalStateException("Call audio is busy. Try again.")
  }

  private fun release() {
    cpu?.let { if (it.isHeld) it.release() }
    cpu = null
    abandonFocus?.invoke()
    abandonFocus = null
    audioThread?.quitSafely()
    audioThread = null
  }

  override fun onDestroy() {
    release()
    ChittiCalls.fail(applicationContext, owner, "Android stopped call audio.", focusLost = true)
    super.onDestroy()
  }
}
