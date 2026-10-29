package dev.kausthubh.chitti.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject

class ChittiActionReceiver : BroadcastReceiver() {
  companion object {
    const val ACTION_ANSWER = "dev.kausthubh.chitti.ANSWER"
    const val ACTION_USE_CODE = "dev.kausthubh.chitti.USE_CODE"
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
    val app = context.applicationContext
    val pending = goAsync()
    Thread {
      try {
        val failed = when (intent.action) {
          ACTION_ANSWER -> ChittiNotifications.answer(app, botId, itemId, JSONObject(intent.getStringExtra("answer") ?: "{}"))
          ACTION_USE_CODE -> ChittiNotifications.sendCode(app, botId, itemId, intent.getStringExtra("code") ?: "")
          else -> return@Thread
        }
        if (failed == null) ChittiNotifications.cancelAlert(app, itemId)
        else ChittiNotifications.answerFailed(app, itemId, failed)
      } finally {
        pending.finish()
      }
    }.start()
  }
}
