package dev.kausthubh.chitti.notifications

import android.app.KeyguardManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.activity.ComponentActivity
import com.facebook.react.modules.network.NetworkingModule
import com.facebook.react.modules.websocket.WebSocketModule
import java.io.IOException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ChittiNotificationsModule : Module() {
  private val screenPip = ChittiScreenPip { visible, active ->
    sendEvent("onScreenPipChanged", mapOf("visible" to visible, "active" to active))
  }

  override fun definition() = ModuleDefinition {
    Name("ChittiNotifications")

    Events("onCallState", "onUpdateProgress", "onUpdateStatus", "onDeviceRemoved", "onAssist", "onScreenPipChanged")

    AsyncFunction("setScreenPip") { width: Int, height: Int ->
      val activity = appContext.currentActivity as? ComponentActivity ?: return@AsyncFunction
      screenPip.configure(activity, width, height)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("drawScreenPip") { jpeg: String -> screenPip.draw(jpeg) }

    Function("takeAssistRequest") {
      val activity = appContext.currentActivity ?: return@Function null
      if (activity.getSystemService(KeyguardManager::class.java).isKeyguardLocked) null else ChittiAssistCapture.take()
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
      ChittiAssistCapture.listener = { sendEvent("onAssist", emptyMap<String, Any>()) }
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
      ChittiCalls.listener = { state -> sendEvent("onCallState", state.toMap()) }
      ChittiUpdater.progressListener = { received, total ->
        sendEvent("onUpdateProgress", mapOf("received" to received.toDouble(), "total" to total.toDouble()))
      }
      ChittiUpdater.statusListener = { status -> sendEvent("onUpdateStatus", mapOf("status" to status)) }
      ChittiUpdater.currentActivity = { appContext.currentActivity }
    }

    OnDestroy {
      ChittiAssistCapture.listener = null
      Handler(Looper.getMainLooper()).post { screenPip.dispose() }
      ChittiDevice.onRemoved = null
      ChittiCalls.listener = null
      ChittiUpdater.progressListener = null
      ChittiUpdater.statusListener = null
      ChittiUpdater.currentActivity = null
    }

    Function("startCall") { botId: String, color: String, blob: Int ->
      appContext.reactContext?.let {
        ChittiRing.remember(it, botId, color, blob)
        ChittiCalls.start(it, botId)
      }
    }

    Function("answerCall") { botId: String, callId: String ->
      appContext.reactContext?.let { ChittiCalls.answer(it, botId, callId) }
    }

    Function("endCall") {
      appContext.reactContext?.let { ChittiCalls.end(it) }
    }

    Function("setCallMuted") { muted: Boolean ->
      ChittiCalls.setMuted(muted)
    }

    Function("setCallSpeaker") { speaker: Boolean ->
      appContext.reactContext?.let { ChittiCalls.setSpeaker(it, speaker) }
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
    }

    Function("configure") { server: String, scheme: String, enrollmentServer: String? ->
      appContext.reactContext?.let { ChittiNotifications.configure(it, server, scheme, enrollmentServer) }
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
    }

    AsyncFunction("deviceSession") { enrollmentServer: String, rejected: String?, server: String ->
      val context = appContext.reactContext ?: return@AsyncFunction null
      ChittiDevice.session(context, enrollmentServer, rejected, server)
    }

    Function("showActivity") { data: Map<String, String> ->
      appContext.reactContext?.let { ChittiNotifications.showActivity(it, data) }
    }

    Function("cancelAlert") { itemId: String ->
      appContext.reactContext?.let { ChittiNotifications.cancelAlert(it, itemId) }
    }

    Function("showAlert") { data: Map<String, String> ->
      appContext.reactContext?.let { ChittiNotifications.showAlert(it, data) }
    }

    Function("showMessage") { data: Map<String, String> ->
      appContext.reactContext?.let { ChittiNotifications.showMessage(it, data) }
    }

    Function("clear") {
      appContext.reactContext?.let { ChittiNotifications.clear(it) }
    }

    Function("setBotOnScreen") { botId: String? ->
      ChittiNotifications.onScreen(appContext.reactContext, botId)
    }

    Function("markRead") { botId: String, seq: Double ->
      appContext.reactContext?.let { ChittiNotifications.markRead(it, botId, seq.toLong()) }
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

    AsyncFunction("downloadUpdate") { url: String, sha256: String ->
      val context = appContext.reactContext ?: return@AsyncFunction "no-context"
      ChittiUpdater.download(context, url, sha256)
    }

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
