package dev.kausthubh.chitti.notifications

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ChittiNotificationsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ChittiNotifications")

    Events("onCallState")

    OnCreate {
      ChittiCalls.listener = { state -> sendEvent("onCallState", state.toMap()) }
    }

    OnDestroy {
      ChittiCalls.listener = null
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

    Function("configure") { server: String, scheme: String ->
      appContext.reactContext?.let { ChittiNotifications.configure(it, server, scheme) }
    }

    Function("showActivity") { data: Map<String, String> ->
      appContext.reactContext?.let { ChittiNotifications.showActivity(it, data) }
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
      ChittiNotifications.botOnScreen = botId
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

    Function("versionCode") {
      appContext.reactContext?.let { ChittiUpdater.versionCode(it) } ?: 0L
    }

    AsyncFunction("installUpdate") { url: String, sha256: String ->
      val context = appContext.reactContext ?: return@AsyncFunction "no-context"
      ChittiUpdater.install(context, url, sha256)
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
