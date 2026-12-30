package dev.kausthubh.chitti.notifications

import android.app.KeyguardManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import com.facebook.react.modules.network.NetworkingModule
import com.facebook.react.modules.websocket.WebSocketModule
import java.io.File
import java.io.IOException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.plus

class ChittiNotificationsModule : Module() {
  private val onCallState: (ChittiCalls.State) -> Unit = { state -> sendEvent("onCallState", state.toMap()) }
  private val onVoiceLevel: (VoiceMeter.Sample) -> Unit = { level ->
    sendEvent("onVoiceLevel", mapOf("you" to level.you, "bot" to level.bot, "mic" to level.mic))
  }
  private val screenPip = ChittiScreenPip { visible, active ->
    sendEvent("onScreenPipChanged", mapOf("visible" to visible, "active" to active))
  }

  @Volatile private var voiceTake: VoiceTake? = null

  private fun keepScreenOn(on: Boolean) {
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
  }

  override fun definition() = ModuleDefinition {
    val networkQueue = appContext.backgroundCoroutineScope
    val voiceQueue = appContext.backgroundCoroutineScope + Dispatchers.IO.limitedParallelism(1)

    Name("ChittiNotifications")

    Events("onCallState", "onVoiceLevel", "onUpdateProgress", "onUpdateStatus", "onDeviceRemoved", "onScreenPipChanged")

    AsyncFunction("setScreenPip") { width: Int, height: Int ->
      val activity = appContext.currentActivity as? ComponentActivity ?: return@AsyncFunction
      screenPip.configure(activity, width, height)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("drawScreenPip") { jpeg: String -> screenPip.draw(jpeg) }

    Function("assistantHasMicrophone") {
      appContext.reactContext?.let {
        androidx.core.content.ContextCompat.checkSelfPermission(it, android.Manifest.permission.RECORD_AUDIO) ==
          android.content.pm.PackageManager.PERMISSION_GRANTED
      } ?: false
    }

    Function("chooseLook") { theme: String ->
      appContext.reactContext?.let { PhoneUseLook.choose(it, theme) }
    }

    Function("assistantStartsInText") {
      val context = appContext.reactContext ?: return@Function true
      val audio = context.getSystemService(android.media.AudioManager::class.java)
      val headphones = audio.getDevices(android.media.AudioManager.GET_DEVICES_OUTPUTS).any {
        it.type in setOf(
          android.media.AudioDeviceInfo.TYPE_WIRED_HEADPHONES, android.media.AudioDeviceInfo.TYPE_WIRED_HEADSET,
          android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
          android.media.AudioDeviceInfo.TYPE_USB_HEADSET, android.media.AudioDeviceInfo.TYPE_BLE_HEADSET,
          android.media.AudioDeviceInfo.TYPE_HEARING_AID,
        )
      }
      audio.ringerMode != android.media.AudioManager.RINGER_MODE_NORMAL && !headphones
    }

    AsyncFunction("assistantCalendarPermission") { promise: expo.modules.kotlin.Promise ->
      expo.modules.interfaces.permissions.Permissions.askForPermissionsWithPermissionsManager(
        appContext.permissions, promise,
        android.Manifest.permission.READ_CALENDAR, android.Manifest.permission.WRITE_CALENDAR,
      )
    }

    AsyncFunction("assistantCalendarAdd") { title: String, start: Double, end: Double, allDay: Boolean ->
      val context = appContext.reactContext ?: return@AsyncFunction null
      val args = org.json.JSONObject().put("title", title).put("start", start.toLong())
        .put("end", end.toLong()).put("allDay", allDay)
      val result = PhoneActions.run(context, "calendar", "add", args, "") as org.json.JSONObject
      result.getString("id")
    }

    AsyncFunction("assistantCalendarUndo") { id: String, title: String ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      val args = org.json.JSONObject().put("eventId", id).put("expectTitle", title)
      val result = PhoneActions.run(context, "calendar", "delete", args, "") as org.json.JSONObject
      result.getBoolean("deleted")
    }

    AsyncFunction("assistantCalendarOpen") { id: String ->
      val activity = ChittiAssistantActivity.open ?: return@AsyncFunction false
      val eventId = id.toLongOrNull() ?: return@AsyncFunction false
      val uri = android.content.ContentUris.withAppendedId(android.provider.CalendarContract.Events.CONTENT_URI, eventId)
      try {
        activity.startActivity(Intent(Intent.ACTION_VIEW, uri))
        activity.finish()
        true
      } catch (_: ActivityNotFoundException) {
        false
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("assistantClose") { botId: String? ->
      val activity = ChittiAssistantActivity.open ?: return@AsyncFunction
      if (botId == null) activity.finish() else activity.openChat(botId)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("assistantVoice") { requestId: String, botId: String?, context: String? ->
      val activity = ChittiAssistantActivity.open ?: return@AsyncFunction
      if (activity.speech.requestId != requestId) return@AsyncFunction
      if (botId == null) activity.speech.endBriefVoice(activity) else activity.speech.arm(activity, botId, context)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("assistantKeepTalking") { generation: Int ->
      val activity = ChittiAssistantActivity.open
        ?: return@AsyncFunction "Open the assistant again to keep talking."
      activity.speech.keepTalking(activity, generation)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("assistantSay") { text: String, promise: expo.modules.kotlin.Promise ->
      val activity = ChittiAssistantActivity.open
      if (activity == null) promise.resolve(false)
      else activity.say(text) { spoken -> promise.resolve(spoken) }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("assistantSilence") {
      ChittiAssistantActivity.open?.silence()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("assistantFeedback") { action: String, strength: Double ->
      val activity = ChittiAssistantActivity.open ?: return@AsyncFunction
      activity.feedback.play(activity.window.decorView, action, strength.toFloat().coerceIn(0f, 1f))
    }.runOnQueue(Queues.MAIN)

    View(AssistantBackdrop::class) {
      Prop("captureId") { view: AssistantBackdrop, id: String? -> view.capture(id) }
      Prop("shapePath") { view: AssistantBackdrop, path: String -> view.shape(path) }
    }

    Function("takeAssistRequest") {
      val activity = ChittiAssistantActivity.open ?: return@Function null
      if (activity.getSystemService(KeyguardManager::class.java).isKeyguardLocked) return@Function null
      ChittiAssistCapture.take()?.also { activity.speech.requestId = it["id"] as String }
    }

    Function("discardAssistRequest") { id: String -> ChittiAssistCapture.clear(id) }

    AsyncFunction("takeAssistScreenshot") { id: String ->
      val activity = appContext.currentActivity ?: return@AsyncFunction null
      if (activity.getSystemService(KeyguardManager::class.java).isKeyguardLocked) null
      else ChittiAssistCapture.takeScreenshot(id)
    }

    View(ChittiScreenView::class) {
      Events("onClose", "onUnavailable")
      Prop("url") { view: ChittiScreenView, url: String -> view.load(url) }
      OnViewDestroys { view -> view.dispose() }
    }

    OnCreate {
      NetworkingModule.setCustomClientBuilder { builder ->
        builder.addNetworkInterceptor { chain ->
          val original = chain.call().request()
          val request = chain.request()
          if (original.header(ChittiDevice.HEADER) != null &&
            (original.url.scheme != request.url.scheme || original.url.host != request.url.host || original.url.port != request.url.port)
          ) throw IOException("Chitti requests cannot change server")
          chain.proceed(request)
        }
      }
      WebSocketModule.setCustomClientBuilder { builder -> builder.followRedirects(false).followSslRedirects(false) }
      ChittiDevice.onRemoved = { server -> sendEvent("onDeviceRemoved", mapOf("server" to server)) }
      ChittiCalls.listener = onCallState
      ChittiCalls.levelListener = onVoiceLevel
      ChittiUpdater.progressListener = { received, total ->
        sendEvent("onUpdateProgress", mapOf("received" to received.toDouble(), "total" to total.toDouble()))
      }
      ChittiUpdater.statusListener = { status -> sendEvent("onUpdateStatus", mapOf("status" to status)) }
      ChittiUpdater.currentActivity = { appContext.currentActivity }
    }

    OnDestroy {
      voiceTake?.close(keepSound = true)
      voiceTake = null
      Handler(Looper.getMainLooper()).post { screenPip.dispose() }
      ChittiDevice.onRemoved = null
      if (ChittiCalls.listener === onCallState) ChittiCalls.listener = null
      if (ChittiCalls.levelListener === onVoiceLevel) ChittiCalls.levelListener = null
      ChittiUpdater.progressListener = null
      ChittiUpdater.statusListener = null
      ChittiUpdater.currentActivity = null
    }

    Function("startCall") { botId: String, face: String ->
      appContext.reactContext?.let {
        ChittiRing.remember(it, botId, face)
        ChittiCalls.start(it, botId)
      }
    }

    Function("answerCall") { botId: String, callId: String ->
      appContext.reactContext?.let { ChittiCalls.answer(it, botId, callId) }
    }

    Function("endCall") { generation: Int ->
      appContext.reactContext?.let { ChittiCalls.end(it, generation) }
    }

    Function("resumeCall") { generation: Int -> ChittiCalls.resume(generation) }

    Function("interruptCall") { generation: Int -> ChittiCalls.interruptSpeech(generation) }

    Function("setCallMuted") { generation: Int, muted: Boolean ->
      appContext.reactContext?.let { ChittiCalls.mute(it, generation, muted) }
    }

    Function("setCallSound") { generation: Int, id: String -> ChittiCalls.useSound(generation, id) }

    Function("callNeedsBattery") { appContext.reactContext?.let(ChittiCallBattery::ask) ?: false }

    Function("callBatteryAsked") { open: Boolean ->
      appContext.reactContext?.let {
        ChittiCallBattery.asked(it)
        if (open) ChittiCallBattery.open(it)
      }
    }

    Function("callState") {
      ChittiCalls.state.toMap()
    }

    AsyncFunction("requestMicrophone") { promise: expo.modules.kotlin.Promise ->
      expo.modules.interfaces.permissions.Permissions.askForPermissionsWithPermissionsManager(
        appContext.permissions,
        promise,
        android.Manifest.permission.RECORD_AUDIO,
      )
    }.runOnQueue(voiceQueue)

    AsyncFunction("voiceTakeStart") {
      voiceTake?.close(keepSound = true)
      val take = VoiceTake(requireNotNull(appContext.reactContext))
      voiceTake = take
      take.record()
      keepScreenOn(true)
    }.runOnQueue(voiceQueue)

    AsyncFunction("voiceTakePause") {
      keepScreenOn(false)
      requireNotNull(voiceTake).pause()
    }.runOnQueue(voiceQueue)

    AsyncFunction("voiceTakeResume") {
      requireNotNull(voiceTake).record()
      keepScreenOn(true)
    }.runOnQueue(voiceQueue)

    AsyncFunction("voiceTakeClose") { keepSound: Boolean ->
      keepScreenOn(false)
      voiceTake?.close(keepSound)
      voiceTake = null
    }.runOnQueue(voiceQueue)

    AsyncFunction("voiceCopy") { uri: String ->
      "file://${VoiceCopy.write(File(requireNotNull(Uri.parse(uri).path))).path}"
    }

    Function("voiceTakeStatus") {
      voiceTake?.status()?.let { mapOf("recording" to it.recording, "peak" to it.peak, "ms" to it.ms) }
    }

    Function("configure") { server: String, scheme: String, enrollmentServer: String?, fallback: String? ->
      appContext.reactContext?.let { ChittiNotifications.configure(it, server, scheme, enrollmentServer, fallback) }
    }

    Function("enrolledDevice") { server: String ->
      appContext.reactContext?.let { ChittiDevice.deviceId(it, server) }
    }

    Function("deviceRemoved") { server: String ->
      appContext.reactContext?.let { ChittiDevice.removed(it, server) } ?: false
    }

    AsyncFunction("enrolDevice") { server: String, code: String, name: String ->
      val context = appContext.reactContext ?: return@AsyncFunction "unavailable"
      ChittiDevice.enrol(context, server, code, name)
    }.runOnQueue(networkQueue)

    Function("devicePairing") { server: String ->
      appContext.reactContext?.let { ChittiDevice.pairing(it, server) }
    }

    AsyncFunction("pollDevicePairing") { server: String ->
      val context = appContext.reactContext ?: return@AsyncFunction "unavailable"
      ChittiDevice.pollPairing(context, server)
    }.runOnQueue(networkQueue)

    AsyncFunction("cancelDevicePairing") { server: String ->
      val context = appContext.reactContext ?: return@AsyncFunction null
      ChittiDevice.cancelPairing(context, server)
      null
    }.runOnQueue(networkQueue)

    AsyncFunction("deviceSession") { enrollmentServer: String, rejected: String?, server: String ->
      val context = appContext.reactContext ?: return@AsyncFunction null
      ChittiDevice.session(context, enrollmentServer, rejected, server)
    }.runOnQueue(networkQueue)

    Function("showNotices") { notices: String ->
      appContext.reactContext?.let { ChittiNotifications.showLater(it, notices) }
    }

    Function("clear") {
      appContext.reactContext?.let { ChittiNotifications.clear(it) }
    }

    Function("takeSharedText") {
      val activity = appContext.currentActivity
      val intent = activity?.intent
      if (intent?.action == Intent.ACTION_SEND && intent.type?.startsWith("text/") == true) {
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)
        val cleared = Intent(intent).setAction(Intent.ACTION_MAIN)
        cleared.removeExtra(Intent.EXTRA_TEXT)
        activity.intent = cleared
        text
      } else {
        null
      }
    }

    Function("phoneConfigure") { deviceId: String ->
      appContext.reactContext?.let { ChittiPhone.configure(it, deviceId) }
    }

    Function("phonePlugins") {
      appContext.reactContext?.let { ChittiPhone.states(it) } ?: emptyList<Map<String, Any?>>()
    }

    Function("isTestDevice") {
      val fingerprint = Build.FINGERPRINT.lowercase()
      val debuggable = appContext.reactContext?.applicationInfo?.flags?.and(ApplicationInfo.FLAG_DEBUGGABLE) ?: 0
      debuggable != 0 ||
        Build.HARDWARE in setOf("goldfish", "ranchu") ||
        fingerprint.startsWith("generic") ||
        fingerprint.contains("emulator") ||
        Build.PRODUCT.startsWith("sdk_") ||
        Build.MODEL.startsWith("sdk_") ||
        Build.MODEL.contains("Emulator") ||
        Build.MODEL.startsWith("Android SDK built for")
    }

    Function("phoneReady") {
      appContext.reactContext?.let { ChittiPhone.ready(it) } ?: emptyList<String>()
    }

    AsyncFunction("phoneEnable") { id: String, promise: expo.modules.kotlin.Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.resolve("no-context")
        return@AsyncFunction
      }
      ChittiPhone.setEnabled(context, id, true)
      val runtime = ChittiPhone.runtimePermissions(id).filter { !ChittiPhone.granted(context, it) }
      when {
        runtime.isNotEmpty() ->
          expo.modules.interfaces.permissions.Permissions.askForPermissionsWithPermissionsManager(
            appContext.permissions,
            promise,
            *runtime.toTypedArray(),
          )
        ChittiPhone.missing(context, id) == "background" ->
          expo.modules.interfaces.permissions.Permissions.askForPermissionsWithPermissionsManager(
            appContext.permissions,
            promise,
            android.Manifest.permission.ACCESS_BACKGROUND_LOCATION,
          )
        ChittiPhone.missing(context, id) == "special" -> {
          try {
            context.startActivity(ChittiPhone.settingsIntent(context, id))
            promise.resolve("settings")
          } catch (_: ActivityNotFoundException) {
            promise.resolve("no-settings")
          }
        }
        else -> promise.resolve("on")
      }
    }

    Function("phoneDisable") { id: String ->
      appContext.reactContext?.let { ChittiPhone.setEnabled(it, id, false) }
    }

    Function("phoneOpenSettings") { id: String ->
      val context = appContext.reactContext
      if (context == null) {
        false
      } else {
        try {
          context.startActivity(ChittiPhone.settingsIntent(context, id))
          true
        } catch (_: ActivityNotFoundException) {
          false
        }
      }
    }

    Function("phonePull") {
      appContext.reactContext?.let { ChittiPhone.pullSoon(it) }
    }

    Function("versionCode") {
      appContext.reactContext?.let { ChittiUpdater.versionCode(it) } ?: 0L
    }

    Function("showUpload") { botId: String, text: String ->
      appContext.reactContext?.let { ChittiUploadService.show(it, botId, text) }
    }

    Function("stopUpload") {
      appContext.reactContext?.let { ChittiUploadService.stop(it) }
    }

    AsyncFunction("saveFile") { source: String, name: String ->
      ChittiFiles.save(requireNotNull(appContext.reactContext), Uri.parse(source), name)
    }

    AsyncFunction("shareFile") { source: String, name: String ->
      ChittiFiles.share(requireNotNull(appContext.reactContext), Uri.parse(source), name)
    }

    AsyncFunction("downloadUpdate") { url: String, sha256: String ->
      val context = appContext.reactContext ?: return@AsyncFunction "no-context"
      ChittiUpdater.download(context, url, sha256)
    }.runOnQueue(networkQueue)

    AsyncFunction("installUpdate") { sha256: String ->
      val context = appContext.reactContext ?: return@AsyncFunction "no-context"
      ChittiUpdater.install(context, sha256)
    }

    Function("showUpdatePrompt") {
      ChittiUpdater.showPrompt()
    }

    Function("openLiveUpdateSettings") {
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < 36) {
        false
      } else {
        try {
          context.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
              .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          )
          true
        } catch (_: ActivityNotFoundException) {
          false
        }
      }
    }
  }
}
