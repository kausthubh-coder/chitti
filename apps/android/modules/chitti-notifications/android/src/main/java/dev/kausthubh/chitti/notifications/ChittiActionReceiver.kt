package dev.kausthubh.chitti.notifications

import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.RemoteInput
import org.json.JSONArray
import org.json.JSONObject

class ChittiActionReceiver : BroadcastReceiver() {
  companion object {
    const val ACTION_ANSWER = "dev.kausthubh.chitti.ANSWER"
    const val ACTION_DECLINE_CALL = "dev.kausthubh.chitti.DECLINE_CALL"
    const val ACTION_HANG_UP = "dev.kausthubh.chitti.HANG_UP"
    const val ACTION_MUTE = "dev.kausthubh.chitti.MUTE"
    const val ACTION_REPLY = "dev.kausthubh.chitti.REPLY"
    const val REPLY_KEY = "reply"
    const val ACTION_READ = "dev.kausthubh.chitti.READ"
    const val ACTION_STOP = "dev.kausthubh.chitti.STOP"
    const val ACTION_DISMISSED = "dev.kausthubh.chitti.DISMISSED"
    const val ACTION_LIVE_DISMISSED = "dev.kausthubh.chitti.LIVE_DISMISSED"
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
      inBackground { ChittiCalls.command(context.applicationContext, "call.decline", botId, callId) }
      return
    }
    val app = context.applicationContext
    if (intent.action == ACTION_DISMISSED) {
      ChittiNotifications.dismissed(app, intent.data?.lastPathSegment ?: return, intent.getLongExtra("at", 0))
      return
    }
    if (intent.action == ACTION_LIVE_DISMISSED) {
      ChittiNotifications.liveDismissed(app, intent.getLongExtra("at", 0))
      return
    }
    val botId = intent.getStringExtra("bot_id") ?: return
    val command = { type: String -> JSONObject().put("type", type).put("botId", botId) }
    val answer = { choice: JSONObject, quiet: Boolean ->
      if (needsUnlock(app)) ChittiNotifications.notSent(app, botId, "Unlock your phone, then tap your answer again.")
      else inBackground {
        ChittiNotifications.send(
          app, botId, choice.getString("label"), quiet,
          command("card.answer").put("itemId", choice.getString("itemId")).put("answer", choice.getJSONObject("answer")),
        ) { why -> "I didn't get your answer. $why Try again." }
      }
    }
    when (intent.action) {
      ACTION_ANSWER -> answer(JSONObject(intent.getStringExtra("choice") ?: return), true)
      ACTION_REPLY -> {
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(REPLY_KEY)?.toString()?.trim().orEmpty()
        val picked = JSONArray(intent.getStringExtra("choices") ?: "[]").objects().find { it.getString("label") == text }
        if (picked != null && RemoteInput.getResultsSource(intent) == RemoteInput.SOURCE_CHOICE) answer(picked, false)
        else if (text.isNotEmpty() && needsUnlock(app))
          ChittiNotifications.notSent(app, botId, "Not sent. Unlock your phone, then send it again: $text")
        else if (text.isNotEmpty()) inBackground {
          ChittiNotifications.send(app, botId, text, false, command("chat.send").put("text", text)) { why ->
            "Not sent. $why You wrote: $text"
          }
        }
      }
      ACTION_READ -> inBackground {
        ChittiNotifications.command(app, command("chat.read").put("readAt", intent.getLongExtra("at", 0)))
        ChittiNotifications.refresh(app)
      }
      ACTION_STOP -> inBackground {
        ChittiNotifications.command(app, command("turn.stop"))
        ChittiNotifications.refresh(app)
      }
    }
  }

  private fun inBackground(work: () -> Unit) {
    val pending = goAsync()
    Thread {
      try {
        work()
      } finally {
        pending.finish()
      }
    }.start()
  }
}
