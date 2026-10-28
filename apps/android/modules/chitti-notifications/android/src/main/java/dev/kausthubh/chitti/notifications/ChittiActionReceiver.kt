package dev.kausthubh.chitti.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class ChittiActionReceiver : BroadcastReceiver() {
  companion object {
    const val ACTION_DENY = "dev.kausthubh.chitti.DENY"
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
    if (intent.action != ACTION_DENY) return
    val botId = intent.getStringExtra("bot_id") ?: return
    val itemId = intent.getStringExtra("item_id") ?: return
    val pending = goAsync()
    Thread {
      try {
        if (ChittiNotifications.answer(context.applicationContext, botId, itemId, "decline")) {
          ChittiNotifications.cancelAlert(context.applicationContext, itemId)
        }
      } finally {
        pending.finish()
      }
    }.start()
  }
}
