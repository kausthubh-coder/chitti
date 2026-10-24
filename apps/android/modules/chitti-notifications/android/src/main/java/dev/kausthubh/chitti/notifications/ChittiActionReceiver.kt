package dev.kausthubh.chitti.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class ChittiActionReceiver : BroadcastReceiver() {
  companion object {
    const val ACTION_DENY = "dev.kausthubh.chitti.DENY"
  }

  override fun onReceive(context: Context, intent: Intent) {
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
