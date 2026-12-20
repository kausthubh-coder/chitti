package dev.kausthubh.chitti.notifications

import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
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
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ProcessLifecycleOwner

class ChittiCallService : Service() {
  companion object {
    const val NOTIFICATION_ID = 7302
    const val GENERATION = "call_generation"
    private const val NO_NOTIFICATION = "Allow ongoing call notifications to keep talking in the background."

    fun canNotify(context: Context): Boolean {
      if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
      if (Build.VERSION.SDK_INT < 26) return true
      ChittiRing.channels(context)
      val channel = context.getSystemService(NotificationManager::class.java)
        .getNotificationChannel(ChittiRing.CHANNEL_ONGOING) ?: return false
      return channel.importance != NotificationManager.IMPORTANCE_NONE
    }
  }

  private var owner = -1
  private var audioThread: HandlerThread? = null
  private var cpu: PowerManager.WakeLock? = null
  private var abandonFocus: (() -> Unit)? = null

  private val lifecycle = ProcessLifecycleOwner.get().lifecycle
  private val visibility = LifecycleEventObserver { _, event ->
    if (event == Lifecycle.Event.ON_STOP) checkBackgroundAudio()
  }
  private val notificationChanges = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = checkBackgroundAudio()
  }

  override fun onCreate() {
    super.onCreate()
    lifecycle.addObserver(visibility)
    if (Build.VERSION.SDK_INT >= 28) {
      val filter = IntentFilter(NotificationManager.ACTION_NOTIFICATION_CHANNEL_BLOCK_STATE_CHANGED).apply {
        addAction(NotificationManager.ACTION_APP_BLOCK_STATE_CHANGED)
      }
      ContextCompat.registerReceiver(this, notificationChanges, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
    }
  }

  private fun audioAllowed() = canRunOngoingAudio(
    assistant = ChittiCalls.state.assistant,
    visible = lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED),
    notifications = canNotify(this),
  )

  private fun checkBackgroundAudio() {
    if (!audioAllowed()) ChittiCalls.fail(applicationContext, owner, NO_NOTIFICATION)
  }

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
      check(audioAllowed()) { NO_NOTIFICATION }
      cpu = getSystemService(PowerManager::class.java)!!.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Chitti:call")
      cpu!!.acquire()
      val callbacks = if (Build.VERSION.SDK_INT >= 26) {
        val thread = HandlerThread("ChittiCallAudio")
        audioThread = thread
        thread.start()
        Handler(thread.looper)
      } else Handler(mainLooper)
      val request = if (ChittiCalls.ownsFocus(mine)) focusRequest(mine, callbacks) else null
      if (request != null && !request()) throw IllegalStateException("Call audio is busy. Try again.")
      ChittiCalls.serviceReady(applicationContext, mine, callbacks, request)
    } catch (error: Exception) {
      ChittiCalls.fail(applicationContext, mine, error.message ?: "Can't start call audio.")
      stopSelf(startId)
    }
    return START_NOT_STICKY
  }

  private fun promote(mine: Int, botId: String) {
    ChittiRing.channels(this)
    val hangUp = PendingIntent.getBroadcast(
      this,
      mine,
      Intent(this, ChittiActionReceiver::class.java).setAction(ChittiActionReceiver.ACTION_HANG_UP).putExtra(GENERATION, mine),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val name = if (ChittiCalls.state.assistant) "Assistant · $botId" else botId
    val caller = Person.Builder().setName(name).setIcon(ChittiRing.blobIcon(this, botId)).setImportant(true).build()
    val notification = NotificationCompat.Builder(this, ChittiRing.CHANNEL_ONGOING)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle(name)
      .setContentText("On a call")
      .setOngoing(true)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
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
  private fun focusRequest(mine: Int, callbacks: Handler): () -> Boolean {
    val audio = getSystemService(AudioManager::class.java)!!
    val listener = AudioManager.OnAudioFocusChangeListener { change ->
      when (change) {
        AudioManager.AUDIOFOCUS_LOSS -> ChittiCalls.interrupt(applicationContext, mine, true, callbacks, permanent = true)
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> ChittiCalls.interrupt(applicationContext, mine, true, callbacks)
        AudioManager.AUDIOFOCUS_GAIN -> ChittiCalls.interrupt(applicationContext, mine, false, callbacks)
      }
    }
    val gain = AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
    if (Build.VERSION.SDK_INT >= 26) {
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
      return { audio.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED }
    } else {
      abandonFocus = { audio.abandonAudioFocus(listener) }
      return { audio.requestAudioFocus(listener, AudioManager.STREAM_VOICE_CALL, gain) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED }
    }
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
    lifecycle.removeObserver(visibility)
    if (Build.VERSION.SDK_INT >= 28) unregisterReceiver(notificationChanges)
    try {
      ChittiCalls.fail(applicationContext, owner, "Android stopped call audio.", focusLost = true)
    } finally {
      release()
      super.onDestroy()
    }
  }
}
