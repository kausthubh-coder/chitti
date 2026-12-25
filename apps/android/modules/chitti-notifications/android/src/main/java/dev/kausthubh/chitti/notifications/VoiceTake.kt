package dev.kausthubh.chitti.notifications

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Process
import android.util.Log
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import kotlin.concurrent.thread

internal class VoiceTake(context: Context) {
  data class Status(val recording: Boolean, val peak: Double, val ms: Double)

  private class Capture(val recorder: AudioRecord) {
    @Volatile var wanted = true
    lateinit var thread: Thread
  }

  private val audio = context.getSystemService(AudioManager::class.java)
  private val folder = File(context.cacheDir, "voice-messages").apply { mkdirs() }
  private val id = UUID.randomUUID().toString()
  private val raw = File(folder, "$id.f32")
  private var wav: File? = null
  private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
    .setAudioAttributes(
      AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),
    )
    .build()
  private var capture: Capture? = null
  private var loudest = 0f
  private var peakSinceStatus = 0f
  private var samples = 0L

  init {
    val old = System.currentTimeMillis() - KEEP_MS
    folder.listFiles()?.filter { it.lastModified() < old }?.forEach { it.delete() }
  }

  fun record() {
    if (capture != null) return
    audio.requestAudioFocus(focus)
    try {
      val started = Capture(openMicrophone())
      capture = started
      started.thread = thread(name = "chitti-voice-message") { listen(started) }
    } catch (error: Exception) {
      audio.abandonAudioFocusRequest(focus)
      throw error
    }
  }

  fun pause(): Map<String, Any> {
    stopListening()
    check(raw.length() > 0) { "The microphone recorded nothing." }
    val length = raw.length() / VoiceSound.RAW_BYTES
    val made = File(folder, "$id-$length.wav")
    VoiceSound.writeWav(raw, made, VoiceSound.gainFor(loudest))
    if (wav != made) wav?.delete()
    wav = made
    return mapOf("uri" to "file://${made.path}", "ms" to millis(length))
  }

  @Synchronized
  fun status(): Status {
    val status = Status(capture?.thread?.isAlive == true, peakSinceStatus.toDouble(), millis(samples))
    peakSinceStatus = 0f
    return status
  }

  fun close(keepSound: Boolean) {
    stopListening()
    raw.delete()
    if (!keepSound) wav?.delete()
  }

  private fun stopListening() {
    val stopping = capture ?: return
    stopping.wanted = false
    stopping.thread.join()
    capture = null
    audio.abandonAudioFocusRequest(focus)
  }

  private fun openMicrophone(): AudioRecord {
    val sources = listOfNotNull(
      MediaRecorder.AudioSource.UNPROCESSED.takeIf {
        audio.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED) == "true"
      },
      MediaRecorder.AudioSource.VOICE_RECOGNITION,
      MediaRecorder.AudioSource.MIC,
    )
    for (source in sources) {
      val recorder = open(source) ?: continue
      Log.i(TAG, "microphone open, source $source, ${recorder.sampleRate} Hz")
      return recorder
    }
    throw IllegalStateException("No microphone opened.")
  }

  @SuppressLint("MissingPermission")
  private fun open(source: Int): AudioRecord? {
    val recorder = runCatching {
      AudioRecord(
        source,
        VoiceSound.RATE,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_FLOAT,
        VoiceSound.RATE * VoiceSound.RAW_BYTES * BUFFER_SECONDS,
      )
    }.getOrNull() ?: return null
    if (recorder.state == AudioRecord.STATE_INITIALIZED) {
      runCatching { recorder.startRecording() }
      if (recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) return recorder
    }
    recorder.release()
    return null
  }

  private fun listen(mine: Capture) {
    Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
    val block = FloatArray(VoiceSound.BLOCK)
    val bytes = ByteBuffer.allocate(VoiceSound.BLOCK * VoiceSound.RAW_BYTES).order(ByteOrder.LITTLE_ENDIAN)
    val peaks = mutableListOf<Float>()
    try {
      FileOutputStream(raw, true).use { file ->
        while (mine.wanted) {
          val read = mine.recorder.read(block, 0, block.size, AudioRecord.READ_BLOCKING)
          check(read >= 0) { "read $read" }
          bytes.clear()
          bytes.asFloatBuffer().put(block, 0, read)
          file.write(bytes.array(), 0, read * VoiceSound.RAW_BYTES)
          val peak = VoiceSound.peakOf(block, read)
          peaks += peak
          heard(peak, read)
        }
      }
    } catch (error: Exception) {
      Log.w(TAG, "the microphone stopped", error)
    } finally {
      runCatching { mine.recorder.stop() }
      mine.recorder.release()
      loudest = maxOf(loudest, VoiceSound.loudestBeforeTap(peaks))
    }
  }

  @Synchronized
  private fun heard(peak: Float, count: Int) {
    peakSinceStatus = maxOf(peakSinceStatus, peak)
    samples += count
  }

  private fun millis(count: Long) = count * 1000.0 / VoiceSound.RATE

  private companion object {
    const val TAG = "ChittiVoiceMessage"
    const val BUFFER_SECONDS = 2
    const val KEEP_MS = 24 * 60 * 60_000L
  }
}
