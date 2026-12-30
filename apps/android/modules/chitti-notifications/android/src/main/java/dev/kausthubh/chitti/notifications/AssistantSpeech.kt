package dev.kausthubh.chitti.notifications

import android.Manifest
import android.content.pm.PackageManager
import android.os.PowerManager
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import org.json.JSONObject

internal class AssistantSpeech {
  @Volatile var requestId: String? = null
  private var owner: Int? = null

  fun arm(activity: ChittiAssistantActivity, botId: String, context: String?) {
    if (activity.isFinishing || activity.lifecycle.currentState != Lifecycle.State.RESUMED) return
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return
    val state = ChittiCalls.state
    if (state.phase == "connecting" || state.phase == "live") {
      if (state.generation != owner || state.ongoing || state.botId == botId) return
      endBriefVoice(activity)
    }
    Log.i(ChittiCalls.TIMING, "voice armed for $botId")
    val screen = context?.let { runCatching { JSONObject(it) }.getOrNull() }
    owner = ChittiCalls.start(activity, botId, JSONObject().put("context", screen ?: JSONObject.NULL))
    activity.keepScreenOn(owner != null)
  }

  fun keepTalking(activity: ChittiAssistantActivity, generation: Int): String? {
    if (owner != generation || activity.isFinishing || activity.lifecycle.currentState != Lifecycle.State.RESUMED)
      return "Open the assistant again to keep talking."
    if (!ChittiCallService.canNotify(activity))
      return "Allow ongoing call notifications so you can hang up from the lock screen."
    if (!ChittiCalls.keepTalking(activity, generation)) return "Couldn't keep voice open. Try again."
    owner = null
    activity.keepScreenOn(false)
    return null
  }

  fun keepBesideWork(activity: ChittiAssistantActivity): Int? {
    val generation = owner ?: return null
    if (!ChittiCallService.canNotify(activity) || !ChittiCalls.keepTalking(activity, generation, besideWork = true)) return null
    owner = null
    activity.keepScreenOn(false)
    return generation
  }

  fun sheetHidden(activity: ChittiAssistantActivity) {
    val generation = owner ?: return
    val screenOff = !activity.getSystemService(PowerManager::class.java).isInteractive
    if (screenOff && ChittiCallService.canNotify(activity) && ChittiCalls.keepTalking(activity, generation)) {
      Log.i(ChittiCalls.TIMING, "screen off, call kept")
      owner = null
    } else endBriefVoice(activity)
  }

  fun endBriefVoice(activity: ChittiAssistantActivity) {
    val generation = owner ?: return
    owner = null
    activity.keepScreenOn(false)
    ChittiCalls.end(activity, generation, sheetOnly = true)
  }
}
