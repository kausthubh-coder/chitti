package dev.kausthubh.chitti.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import org.json.JSONArray
import org.json.JSONObject

class ChittiActionReceiver : BroadcastReceiver() {
  companion object {
    const val ACTION_ANSWER = "dev.kausthubh.chitti.ANSWER"
    const val ACTION_CODE = "dev.kausthubh.chitti.CODE"
    const val ACTION_CHOICE = "dev.kausthubh.chitti.CHOICE"
    const val KEY_TEXT = "chitti_text"
    const val ACTION_DECLINE_CALL = "dev.kausthubh.chitti.DECLINE_CALL"
    const val ACTION_HANG_UP = "dev.kausthubh.chitti.HANG_UP"
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == ACTION_HANG_UP) {
      ChittiCalls.end(context.applicationContext)
      return
    }
    if (intent.action == ACTION_DECLINE_CALL) {
      val botId = intent.getStringExtra("bot_id") ?: return
      val callId = intent.getStringExtra("call_id") ?: return
      ChittiRing.cancel(context.applicationContext, callId)
      val pending = goAsync()
      Thread {
        try {
          ChittiCalls.command(context.applicationContext, "call.decline", botId, callId)
        } finally {
          pending.finish()
        }
      }.start()
      return
    }
    val botId = intent.getStringExtra("bot_id") ?: return
    val itemId = intent.getStringExtra("item_id") ?: return
    val typed = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(KEY_TEXT)?.toString()?.trim()
    val app = context.applicationContext
    val pending = goAsync()
    Thread {
      try {
        val failed = when (intent.action) {
          ACTION_ANSWER -> ChittiNotifications.answer(app, botId, itemId, JSONObject(intent.getStringExtra("answer") ?: "{}"))
          ACTION_CODE ->
            if (typed.isNullOrBlank()) "Type the code first."
            else ChittiNotifications.sendCode(app, botId, itemId, typed)
          ACTION_CHOICE -> {
            val options = JSONArray(intent.getStringExtra("options") ?: "[]")
            val key = (0 until options.length()).map { options.getJSONObject(it) }.firstOrNull { it.optString("label") == typed }?.optString("key")
            if (key == null) "Pick one of the answers."
            else ChittiNotifications.answer(app, botId, itemId, JSONObject().put("type", "option").put("key", key))
          }
          else -> return@Thread
        }
        if (failed == null && typed != null && intent.action == ACTION_CODE) ChittiNotifications.answeredInline(app, itemId, "the code")
        else if (failed == null && typed != null) ChittiNotifications.answeredInline(app, itemId, typed)
        else if (failed == null) ChittiNotifications.cancelAlert(app, itemId)
        else ChittiNotifications.answerFailed(app, itemId, failed)
      } finally {
        pending.finish()
      }
    }.start()
  }
}
