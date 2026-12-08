package dev.kausthubh.chitti.notifications

import android.Manifest
import android.content.pm.PackageManager
import android.util.Log
import androidx.core.content.ContextCompat
import org.json.JSONObject

internal class AssistantSpeech {
  private var startedBot: String? = null

  @Synchronized
  fun arm(activity: ChittiAssistantActivity, botId: String, context: String?) {
    if (startedBot == botId && ChittiCalls.state.botId == botId && ChittiCalls.state.phase in setOf("connecting", "live")) return
    if (ChittiCalls.state.phase in setOf("connecting", "live") && ChittiCalls.state.botId != startedBot) return
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return
    startedBot?.let { if (it != botId) ChittiCalls.end(activity) }
    startedBot = botId
    Log.i(ChittiCalls.TIMING, "voice armed for $botId")
    val screen = context?.let { runCatching { JSONObject(it) }.getOrNull() }
    ChittiCalls.start(activity, botId, JSONObject().put("context", screen ?: JSONObject.NULL))
  }

  @Synchronized
  fun end(activity: ChittiAssistantActivity) {
    val botId = startedBot ?: return
    startedBot = null
    if (ChittiCalls.state.botId == botId) ChittiCalls.end(activity)
  }
}
