package dev.kausthubh.chitti.notifications

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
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
    const val MUTED = "muted"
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
  private var cpu: PowerManager.WakeLock? = null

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
      update(ChittiCalls.state)
      check(audioAllowed()) { NO_NOTIFICATION }
      cpu = getSystemService(PowerManager::class.java)!!.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Chitti:call")
      cpu!!.acquire()
      ChittiCalls.notification = ::update
      ChittiCalls.serviceStarted(applicationContext, mine)
    } catch (error: Exception) {
      ChittiCalls.fail(applicationContext, mine, error.message ?: "Can't start call audio.")
      stopSelf(startId)
    }
    return START_NOT_STICKY
  }

  private fun action(action: String, muted: Boolean = false): PendingIntent = PendingIntent.getBroadcast(
    this,
    owner,
    Intent(this, ChittiActionReceiver::class.java).setAction(action).putExtra(GENERATION, owner).putExtra(MUTED, muted),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  private fun build(state: ChittiCalls.State): Notification {
    val botId = state.botId!!
    val name = if (state.assistant) "Assistant · $botId" else botId
    val caller = Person.Builder().setName(name).setIcon(ChittiRing.faceIcon(this, botId)).setImportant(true).build()
    val line = when {
      state.held -> "On hold"
      state.reconnecting -> "Reconnecting…"
      state.phase == "connecting" -> "Calling…"
      state.muted -> "Muted"
      else -> "On a call"
    }
    val builder = NotificationCompat.Builder(this, ChittiRing.CHANNEL_ONGOING)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle(name)
      .setContentText(line)
      .setOngoing(true)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setOnlyAlertOnce(true)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setStyle(NotificationCompat.CallStyle.forOngoingCall(caller, action(ChittiActionReceiver.ACTION_HANG_UP)))
      .addAction(0, if (state.muted) "Unmute" else "Mute", action(ChittiActionReceiver.ACTION_MUTE, !state.muted))
      .setContentIntent(ChittiNotifications.openIntent(this, "/call", NOTIFICATION_ID + 1))
    if (state.liveSince != null) builder.setUsesChronometer(true).setShowWhen(true).setWhen(state.liveSince)
    return builder.build()
  }

  private fun promote(state: ChittiCalls.State) {
    ChittiRing.channels(this)
    val type = when {
      state.besideWork -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
      Build.VERSION.SDK_INT >= 30 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
      Build.VERSION.SDK_INT >= 29 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
      else -> 0
    }
    ServiceCompat.startForeground(this, NOTIFICATION_ID, build(state), type)
  }

  private data class Shown(val phase: String, val muted: Boolean, val held: Boolean, val reconnecting: Boolean)

  private var shown: Shown? = null

  private fun update(state: ChittiCalls.State) {
    val next = Shown(state.phase, state.muted, state.held, state.reconnecting)
    if (next == shown || state.generation != owner || (state.phase != "connecting" && state.phase != "live")) return
    shown = next
    promote(state)
  }

  private fun release() {
    ChittiCalls.notification = null
    cpu?.let { if (it.isHeld) it.release() }
    cpu = null
  }

  override fun onDestroy() {
    lifecycle.removeObserver(visibility)
    if (Build.VERSION.SDK_INT >= 28) unregisterReceiver(notificationChanges)
    try {
      ChittiCalls.fail(applicationContext, owner, "Android stopped call audio.")
    } finally {
      release()
      super.onDestroy()
    }
  }
}
