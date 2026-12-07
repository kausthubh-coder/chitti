package dev.kausthubh.chitti.notifications

import android.Manifest
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.core.content.ContextCompat
import kotlin.math.sqrt

internal class AssistantSpeech {
  private var listener: Thread? = null
  private var startedBot: String? = null

  fun arm(activity: ChittiAssistantActivity, botId: String, context: String?) {
    if (listener != null || startedBot != null || ChittiCalls.state.phase in setOf("connecting", "live")) return
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return
    listener = Thread {
      val thread = Thread.currentThread()
      val heard = runCatching { detect() }.getOrDefault(false)
      activity.runOnUiThread {
        if (listener !== thread) return@runOnUiThread
        listener = null
        if (!heard || activity.isFinishing || ChittiCalls.state.phase in setOf("connecting", "live")) return@runOnUiThread
        startedBot = botId
        val screen = context?.let { runCatching { org.json.JSONObject(it) }.getOrNull() }
        val assistant = org.json.JSONObject().put("context", screen ?: org.json.JSONObject.NULL)
        ChittiCalls.start(activity, botId, assistant)
      }
    }.also { it.start() }
  }

  private fun detect(): Boolean {
    val rate = 16_000
    val channel = AudioFormat.CHANNEL_IN_MONO
    val encoding = AudioFormat.ENCODING_PCM_16BIT
    val frame = ShortArray(320)
    val size = AudioRecord.getMinBufferSize(rate, channel, encoding).coerceAtLeast(frame.size * 4)
    val record = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, rate, channel, encoding, size)
    try {
      record.startRecording()
      var onset = 0
      var floor = 100.0
      while (!Thread.currentThread().isInterrupted) {
        val read = record.read(frame, 0, frame.size)
        if (read <= 0) return false
        var energy = 0.0
        for (index in 0 until read) {
          val sample = frame[index].toDouble()
          energy += sample * sample
        }
        val level = sqrt(energy / read)
        if (level > maxOf(300.0, floor * 3)) {
          if (++onset >= 4) return true
        } else {
          floor = floor * 0.97 + level * 0.03
          onset = 0
        }
      }
      return false
    } finally {
      record.release()
    }
  }

  fun stop() {
    listener?.interrupt()
    listener = null
  }

  fun end(activity: ChittiAssistantActivity) {
    stop()
    val botId = startedBot ?: return
    startedBot = null
    if (ChittiCalls.state.botId == botId) ChittiCalls.end(activity)
  }
}
