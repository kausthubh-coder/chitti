package dev.kausthubh.chitti.notifications

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import android.view.WindowManager
import androidx.core.view.WindowCompat
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class ChittiAssistantActivity : ReactActivity() {
  internal lateinit var feedback: AssistantFeedback
    private set
  internal val speech = AssistantSpeech()
  private var tts: TextToSpeech? = null
  private var ready = false
  private var playback: ((Boolean) -> Unit)? = null
  private var utterance = 0

  override fun getMainComponentName() = "ChittiAssistant"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    open = this
    PhoneUse.sheetShown(true)
    super.onCreate(null)
    Log.i(ChittiCalls.TIMING, "sheet created")
    feedback = AssistantFeedback(this)
    WindowCompat.setDecorFitsSystemWindows(window, false)
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.TRANSPARENT
    window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
  }

  internal fun openChat(botId: String) {
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
    launch.action = Intent.ACTION_VIEW
    launch.data = Uri.Builder().scheme("chitti").authority("b").appendPath(botId).build()
    startActivity(launch)
    finish()
  }

  internal fun say(text: String, done: (Boolean) -> Unit) {
    silence()
    playback = done
    val id = (++utterance).toString()
    fun speak() {
      val engine = tts ?: return
      if (playback !== done) return
      if (engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) == TextToSpeech.ERROR) silence()
    }
    if (ready) {
      speak()
      return
    }
    tts?.shutdown()
    tts = TextToSpeech(this) { status ->
      runOnUiThread {
        if (isFinishing || isDestroyed || playback !== done) return@runOnUiThread
        ready = status == TextToSpeech.SUCCESS
        if (ready) speak() else silence()
      }
    }.apply {
      setOnUtteranceProgressListener(object : UtteranceProgressListener() {
        override fun onStart(utteranceId: String) {}
        override fun onRangeStart(utteranceId: String, start: Int, end: Int, frame: Int) {
          if (utteranceId == utterance.toString()) ChittiCalls.readAloudWord()
        }
        override fun onDone(utteranceId: String) = complete(utteranceId, true)
        @Suppress("OVERRIDE_DEPRECATION")
        override fun onError(utteranceId: String) = complete(utteranceId, false)
      })
    }
  }

  private fun complete(id: String, ok: Boolean) {
    runOnUiThread {
      if (id != utterance.toString()) return@runOnUiThread
      val done = playback
      playback = null
      done?.invoke(ok)
    }
  }

  internal fun silence() {
    val done = playback
    playback = null
    tts?.stop()
    done?.invoke(false)
  }

  override fun onPause() {
    speech.sheetHidden(this)
    silence()
    super.onPause()
  }

  internal fun keepScreenOn(on: Boolean) {
    val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
    if (on) window.addFlags(flag) else window.clearFlags(flag)
  }

  override fun onStop() {
    super.onStop()
    if (!isChangingConfigurations) finish()
  }

  override fun onDestroy() {
    tts?.shutdown()
    feedback.release()
    if (open === this) {
      open = null
      PhoneUse.sheetShown(false)
    }
    super.onDestroy()
  }

  companion object {
    @Volatile internal var open: ChittiAssistantActivity? = null
      private set
  }
}
