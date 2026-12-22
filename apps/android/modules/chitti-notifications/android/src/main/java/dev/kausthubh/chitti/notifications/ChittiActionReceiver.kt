package dev.kausthubh.chitti.notifications

import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.RemoteInput
import org.json.JSONObject

class ChittiActionReceiver : BroadcastReceiver() {
  companion object {
    const val ACTION_ANSWER = "dev.kausthubh.chitti.ANSWER"
    const val ACTION_DECLINE_CALL = "dev.kausthubh.chitti.DECLINE_CALL"
    const val ACTION_HANG_UP = "dev.kausthubh.chitti.HANG_UP"
    const val ACTION_MUTE = "dev.kausthubh.chitti.MUTE"
    const val ACTION_REPLY = "dev.kausthubh.chitti.REPLY"
    const val REPLY_KEY = "reply"
    const val ACTION_CARD_DISMISSED = "dev.kausthubh.chitti.CARD_DISMISSED"
    const val ACTION_DISMISSED = "dev.kausthubh.chitti.MESSAGE_DISMISSED"
  }

  private fun needsUnlock(context: Context) =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.S &&
      context.getSystemService(KeyguardManager::class.java).isDeviceLocked

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == ACTION_HANG_UP) {
      ChittiCalls.end(context.applicationContext, intent.getIntExtra(ChittiCallService.GENERATION, -1))
      return
    }
    if (intent.action == ACTION_MUTE) {
      ChittiCalls.mute(
        context.applicationContext,
        intent.getIntExtra(ChittiCallService.GENERATION, -1),
        intent.getBooleanExtra(ChittiCallService.MUTED, false),
      )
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
    if (intent.action == ACTION_CARD_DISMISSED) {
      intent.getStringExtra("item_id")?.let { ChittiNotifications.dismissAlert(context.applicationContext, it) }
      return
    }
    if (intent.action == ACTION_DISMISSED) {
      val (botId, seq) = ChittiInbox.dismissedFrom(intent.dataString) ?: return
      ChittiNotifications.inbox(context.applicationContext).dismissed(botId, seq)
      return
    }
    if (intent.action == ACTION_REPLY) {
      val botId = intent.getStringExtra("bot_id") ?: return
      val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(REPLY_KEY)?.toString()?.trim().orEmpty()
      if (text.isEmpty()) return
      val app = context.applicationContext
      if (needsUnlock(app)) {
        ChittiNotifications.replyLocked(app, botId, text)
        return
      }
      val pending = goAsync()
      Thread {
        try {
          ChittiNotifications.replied(app, botId, ChittiNotifications.reply(app, botId, text))
        } finally {
          pending.finish()
        }
      }.start()
      return
    }
    val botId = intent.getStringExtra("bot_id") ?: return
    val itemId = intent.getStringExtra("item_id") ?: return
    val app = context.applicationContext
    if (needsUnlock(app)) {
      ChittiNotifications.answerFailed(app, itemId, "Unlock your phone, then tap your answer again.")
      return
    }
    val pending = goAsync()
    Thread {
      try {
        val failed = when (intent.action) {
          ACTION_ANSWER -> ChittiNotifications.answer(app, botId, itemId, JSONObject(intent.getStringExtra("answer") ?: "{}"))
          else -> return@Thread
        }
        if (failed == null) ChittiNotifications.dismissAlert(app, itemId)
        else ChittiNotifications.answerFailed(app, itemId, failed)
      } finally {
        pending.finish()
      }
    }.start()
  }
}
