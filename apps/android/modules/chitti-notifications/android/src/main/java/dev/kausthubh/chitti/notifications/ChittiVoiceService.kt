package dev.kausthubh.chitti.notifications

import android.app.KeyguardManager
import android.app.assist.AssistContent
import android.app.assist.AssistStructure
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService

class ChittiVoiceService : VoiceInteractionService() {
  override fun onReady() {
    super.onReady()
    ChittiCalls.prewarm(this)
  }

  override fun onLaunchVoiceAssistFromKeyguard() = showSession(null, 0)
}

class ChittiVoiceSessionService : VoiceInteractionSessionService() {
  override fun onNewSession(args: Bundle?): VoiceInteractionSession = ChittiVoiceSession(this)
}

private class ChittiVoiceSession(private val app: Context) : VoiceInteractionSession(app) {
  private val handler = Handler(Looper.getMainLooper())
  private val keyguard = app.getSystemService(KeyguardManager::class.java)
  private var waitingForAssist = false
  private var waitingForScreenshot = false
  private var showing = false
  private var screen: AssistScreen? = null
  private var screenshot: Bitmap? = null
  private val captureTimeout = Runnable { launch() }

  override fun onCreate() {
    super.onCreate()
    setUiEnabled(false)
  }

  override fun onShow(args: Bundle?, showFlags: Int) {
    Log.i(ChittiCalls.TIMING, "gesture")
    ChittiCalls.prewarm(app)
    reset()
    showing = true
    if (keyguard.isKeyguardLocked) return launch()

    val disabled = disabledShowContext or userDisabledShowContext
    waitingForAssist = showFlags and SHOW_WITH_ASSIST != 0 && disabled and SHOW_WITH_ASSIST == 0
    waitingForScreenshot = waitingForAssist &&
      showFlags and SHOW_WITH_SCREENSHOT != 0 && disabled and SHOW_WITH_SCREENSHOT == 0
    if (waitingForAssist) handler.postDelayed(captureTimeout, 300) else launch()
  }

  override fun onHandleAssist(state: AssistState) {
    if (!state.isFocused) return
    receiveAssist(state.assistStructure, state.assistContent)
  }

  @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
  override fun onHandleAssist(data: Bundle?, structure: AssistStructure?, content: AssistContent?) {
    if (Build.VERSION.SDK_INT < 29) receiveAssist(structure, content)
  }

  private fun receiveAssist(structure: AssistStructure?, content: AssistContent?) {
    if (!showing || !waitingForAssist) return
    screen = runCatching { collectAssistScreen(structure, content) }.getOrNull()
    waitingForAssist = false
    if (screen == null || !waitingForScreenshot) launch()
    else handler.postDelayed(captureTimeout, 60)
  }

  override fun onHandleScreenshot(bitmap: Bitmap?) {
    if (!showing || !waitingForScreenshot) return
    screenshot = bitmap
    waitingForScreenshot = false
    if (!waitingForAssist) launch()
  }

  override fun onHide() = reset()

  override fun onDestroy() {
    reset()
    super.onDestroy()
  }

  private fun launch() {
    if (!showing) return
    val locked = keyguard.isKeyguardLocked
    ChittiAssistCapture.publish(screen.takeUnless { locked }, screenshot.takeUnless { locked })
    val activity = if (locked) ChittiAssistLaunchActivity::class.java else ChittiAssistantActivity::class.java
    startAssistantActivity(Intent(app, activity))
    reset()
    hide()
  }

  private fun reset() {
    handler.removeCallbacks(captureTimeout)
    showing = false
    waitingForAssist = false
    waitingForScreenshot = false
    screen = null
    screenshot = null
  }
}
