package dev.kausthubh.chitti.notifications

import android.media.AudioManager
import android.media.ToneGenerator
import android.util.Log

object ChittiTones {
  private const val TAG = "ChittiTones"
  private var tones: ToneGenerator? = null

  private fun generator(): ToneGenerator? {
    tones?.let { return it }
    return try {
      ToneGenerator(AudioManager.STREAM_VOICE_CALL, 70).also { tones = it }
    } catch (error: RuntimeException) {
      Log.w(TAG, "no tone generator: ${error.message}")
      null
    }
  }

  fun stop() {
    tones?.stopTone()
  }

  fun changed(from: String, to: String) {
    if (from == to) return
    val tg = generator() ?: return
    tg.stopTone()
    when {
      to == "connecting" -> tg.startTone(ToneGenerator.TONE_SUP_RINGTONE)
      to == "live" -> tg.startTone(ToneGenerator.TONE_PROP_BEEP, 150)
      from == "connecting" || from == "live" -> tg.startTone(ToneGenerator.TONE_CDMA_CALLDROP_LITE, 600)
    }
  }
}
