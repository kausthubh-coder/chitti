package dev.kausthubh.chitti.notifications

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.SoundPool
import android.os.Build
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Log
import android.view.HapticFeedbackConstants
import android.view.View

internal class AssistantFeedback(private val context: Context) {
  private val pool = SoundPool.Builder().setMaxStreams(2).setAudioAttributes(
    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION).build(),
  ).build()
  private val tick = pool.load(context, R.raw.assistant_tick, 1)
  private val pick = pool.load(context, R.raw.assistant_pick, 1)
  private val audio = context.getSystemService(AudioManager::class.java)
  private var lastTick = -35L

  @Suppress("DEPRECATION")
  fun play(view: View, action: String, strength: Float) {
    if (action == "open") {
      view.performHapticFeedback(
        if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.GESTURE_START else HapticFeedbackConstants.CLOCK_TICK,
      )
      return
    }
    val now = SystemClock.elapsedRealtime()
    if (action == "tick") {
      if (now - lastTick < 35) return
      lastTick = now
      val vibrator = if (Build.VERSION.SDK_INT >= 31)
        context.getSystemService(VibratorManager::class.java).defaultVibrator
      else context.getSystemService(Vibrator::class.java)
      if (Build.VERSION.SDK_INT >= 33 && vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_TICK)) {
        if (view.isHapticFeedbackEnabled && Settings.System.getInt(context.contentResolver, Settings.System.HAPTIC_FEEDBACK_ENABLED, 1) != 0) {
          vibrator.vibrate(
            VibrationEffect.startComposition().addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, strength).compose(),
            VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH),
          )
          Log.d("ChittiAssistantHaptics", "detent primitive requested")
        }
      } else {
        val applied = view.performHapticFeedback(when {
          Build.VERSION.SDK_INT < 34 -> HapticFeedbackConstants.CLOCK_TICK
          strength >= 0.6f -> HapticFeedbackConstants.SEGMENT_TICK
          else -> HapticFeedbackConstants.SEGMENT_FREQUENT_TICK
        })
        Log.d("ChittiAssistantHaptics", "detent accepted=$applied")
      }
    } else {
      val applied = view.performHapticFeedback(
        if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.LONG_PRESS,
      )
      Log.d("ChittiAssistantHaptics", "snap accepted=$applied")
    }
    if (audio.ringerMode == AudioManager.RINGER_MODE_NORMAL &&
      Settings.System.getInt(context.contentResolver, Settings.System.SOUND_EFFECTS_ENABLED, 0) != 0
    ) {
      val rate = if (action == "tick") 1f + 0.12f * (1f - strength) else 1f
      pool.play(if (action == "tick") tick else pick, strength, strength, 1, 0, rate)
    }
  }

  fun release() = pool.release()
}
