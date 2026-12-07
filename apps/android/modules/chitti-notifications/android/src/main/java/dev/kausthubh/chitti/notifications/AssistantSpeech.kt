package dev.kausthubh.chitti.notifications

import android.Manifest
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.core.content.ContextCompat
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.json.JSONObject
import kotlin.math.sqrt

internal class AssistantSpeech {
  private var listener: AssistantAudioBuffer? = null
  private var startedBot: String? = null

  fun arm(activity: ChittiAssistantActivity, botId: String, context: String?) {
    if (listener != null || startedBot != null || ChittiCalls.state.phase in setOf("connecting", "live")) return
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return
    val audio = AssistantAudioBuffer()
    listener = audio
    Thread {
      runCatching {
        capture(audio) {
          activity.runOnUiThread {
            if (listener !== audio || activity.isFinishing || ChittiCalls.state.phase in setOf("connecting", "live")) {
              audio.discard()
              return@runOnUiThread
            }
            startedBot = botId
            val screen = context?.let { runCatching { JSONObject(it) }.getOrNull() }
            val assistant = JSONObject().put("context", screen ?: JSONObject.NULL)
            ChittiCalls.start(activity, botId, assistant, audio)
          }
        }
      }
    }.start()
  }

  private fun capture(audio: AssistantAudioBuffer, onSpeech: () -> Unit) {
    val rate = 24_000
    val channel = AudioFormat.CHANNEL_IN_MONO
    val encoding = AudioFormat.ENCODING_PCM_16BIT
    val frame = ByteArray(960)
    val samples = ByteBuffer.wrap(frame).order(ByteOrder.LITTLE_ENDIAN)
    val size = AudioRecord.getMinBufferSize(rate, channel, encoding).coerceAtLeast(frame.size * 2)
    val record = AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, rate, channel, encoding, size)
    try {
      record.startRecording()
      var onset = 0
      var floor = 100.0
      var heard = false
      while (true) {
        val read = record.read(frame, 0, frame.size)
        if (read <= 0 || !audio.record(frame, read)) return
        if (heard) continue
        var energy = 0.0
        for (index in 0 until read / 2) {
          val sample = samples.getShort(index * 2).toDouble()
          energy += sample * sample
        }
        val level = sqrt(energy / (read / 2))
        if (level > maxOf(300.0, floor * 3)) {
          if (++onset >= 4) {
            heard = true
            audio.speechStarted()
            onSpeech()
          }
        } else {
          floor = floor * 0.97 + level * 0.03
          onset = 0
        }
      }
    } finally {
      record.release()
    }
  }

  fun end(activity: ChittiAssistantActivity) {
    listener?.discard()
    listener = null
    val botId = startedBot ?: return
    startedBot = null
    if (ChittiCalls.state.botId == botId) ChittiCalls.end(activity)
  }
}
