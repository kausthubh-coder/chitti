package dev.kausthubh.chitti.notifications

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.SpeechRecognizer

class ChittiRecognitionService : RecognitionService() {
  private var recognizer: SpeechRecognizer? = null

  override fun onStartListening(intent: Intent, listener: Callback) {
    if (recognizer != null) return listener.error(SpeechRecognizer.ERROR_RECOGNIZER_BUSY)
    if (Build.VERSION.SDK_INT < 31 || !SpeechRecognizer.isOnDeviceRecognitionAvailable(this))
      return listener.error(SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)

    val next = SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
    recognizer = next
    next.setRecognitionListener(object : RecognitionListener {
      override fun onReadyForSpeech(params: Bundle) = listener.readyForSpeech(params)
      override fun onBeginningOfSpeech() = listener.beginningOfSpeech()
      override fun onRmsChanged(rmsdB: Float) = listener.rmsChanged(rmsdB)
      override fun onBufferReceived(buffer: ByteArray) = listener.bufferReceived(buffer)
      override fun onEndOfSpeech() = listener.endOfSpeech()
      override fun onPartialResults(results: Bundle) = listener.partialResults(results)
      override fun onResults(results: Bundle) {
        close()
        listener.results(results)
      }
      override fun onError(error: Int) {
        close()
        listener.error(error)
      }
      override fun onEvent(eventType: Int, params: Bundle?) = Unit
    })
    next.startListening(intent)
  }

  override fun onStopListening(listener: Callback) {
    recognizer?.stopListening()
  }

  override fun onCancel(listener: Callback) = close()

  override fun onDestroy() {
    close()
    super.onDestroy()
  }

  private fun close() {
    recognizer?.destroy()
    recognizer = null
  }
}
