package dev.kausthubh.chitti.notifications

import android.content.Context
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.telecom.DisconnectCause
import android.util.Log
import androidx.core.telecom.CallAttributesCompat
import androidx.core.telecom.CallControlResult
import androidx.core.telecom.CallControlScope
import androidx.core.telecom.CallEndpointCompat
import androidx.core.telecom.CallsManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

internal class ChittiTelecom(private val context: Context, private val mine: Int) {
  companion object {
    private const val TAG = "ChittiTelecom"
    private const val AFTER_PHONE_CALL_MS = 1_000L
    private const val REFUSED = "Android didn't allow the call. End your other call and try again."
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var registered: CallsManager? = null
    private var latest: Job? = null

    private fun manager(context: Context) = registered ?: CallsManager(context).also {
      it.registerAppWithTelecom(CallsManager.CAPABILITY_BASELINE)
      registered = it
    }

    private fun kindOf(endpoint: CallEndpointCompat) = when (endpoint.type) {
      CallEndpointCompat.TYPE_SPEAKER -> "speaker"
      CallEndpointCompat.TYPE_EARPIECE -> "earpiece"
      CallEndpointCompat.TYPE_BLUETOOTH -> "bluetooth"
      else -> "headset"
    }
  }

  private var registration: Job? = null
  private var controls: CallControlScope? = null
  private var ended = false
  private var held = false
  private var now: CallEndpointCompat? = null
  private var all: List<CallEndpointCompat> = emptyList()
  private val audio = context.getSystemService(AudioManager::class.java)!!
  private val phoneCalls = if (Build.VERSION.SDK_INT >= 31) PhoneCallEnd() else null
  private val ear = context.getSystemService(PowerManager::class.java)!!
    .takeIf { it.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK) }
    ?.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "Chitti:ear")

  fun begin(name: String, incoming: Boolean, ready: () -> Unit) {
    val before = latest
    registration = scope.launch {
      before?.join()
      if (ended) return@launch
      try {
        manager(context).addCall(
          CallAttributesCompat(
            name,
            Uri.fromParts("sip", "chitti", null),
            if (incoming) CallAttributesCompat.DIRECTION_INCOMING else CallAttributesCompat.DIRECTION_OUTGOING,
            CallAttributesCompat.CALL_TYPE_AUDIO_CALL,
            CallAttributesCompat.SUPPORTS_SET_INACTIVE,
          ),
          onAnswer = {},
          onDisconnect = {
            Log.i(TAG, "Android ended the call: ${it.code}")
            ChittiCalls.end(context, mine)
          },
          onSetActive = { hold(false) },
          onSetInactive = { hold(true) },
        ) {
          controls = this
          launch {
            if (ended) return@launch hangUp(this@addCall)
            val result = if (incoming) answer(CallAttributesCompat.CALL_TYPE_AUDIO_CALL) else setActive()
            if (result is CallControlResult.Error) {
              Log.w(TAG, "Android refused the call: $result")
              ChittiCalls.fail(context, mine, REFUSED)
            } else ready()
          }
          launch {
            currentCallEndpoint.collect {
              now = it
              tellSound()
            }
          }
          launch {
            availableEndpoints.collect {
              all = it
              tellSound()
            }
          }
          launch {
            var phoneMuted = false
            isMuted.collect {
              if (it == phoneMuted) return@collect
              phoneMuted = it
              ChittiCalls.setMuted(mine, it)
            }
          }
        }
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        Log.w(TAG, "no call from Android", error)
        ChittiCalls.fail(context, mine, REFUSED)
      } finally {
        controls = null
        keepAtEar(false)
        phoneCalls?.stop()
      }
    }
    latest = registration
  }

  fun resume() {
    scope.launch {
      val result = controls?.setActive() ?: return@launch
      Log.i(TAG, "back from hold: $result")
      if (result is CallControlResult.Success) hold(false)
    }
  }

  fun use(id: String) {
    val endpoint = all.firstOrNull { it.identifier.toString() == id } ?: return
    scope.launch {
      val result = controls?.requestEndpointChange(endpoint)
      if (result is CallControlResult.Error) Log.w(TAG, "sound stayed where it was: $result")
    }
  }

  fun end() {
    scope.launch {
      if (ended) return@launch
      ended = true
      controls?.let { hangUp(it) }
    }
  }

  private suspend fun hangUp(call: CallControlScope) {
    val result = call.disconnect(DisconnectCause(DisconnectCause.LOCAL))
    Log.i(TAG, "call closed: $result")
    registration?.cancel()
  }

  private fun hold(on: Boolean) {
    held = on
    Log.i(TAG, if (on) "on hold for another call" else "active")
    ChittiCalls.hold(mine, on)
    keepAtEar(!on && now?.type == CallEndpointCompat.TYPE_EARPIECE)
    if (on) phoneCalls?.start() else phoneCalls?.stop()
  }

  private fun tellSound() {
    val current = now ?: return
    keepAtEar(!held && current.type == CallEndpointCompat.TYPE_EARPIECE)
    val choices = JSONArray()
    for (endpoint in all) choices.put(
      JSONObject().put("id", endpoint.identifier.toString()).put("name", endpoint.name.toString()).put("kind", kindOf(endpoint)),
    )
    Log.i(TAG, "sound on ${kindOf(current)}, choices ${all.map(::kindOf)}")
    ChittiCalls.sound(mine, JSONObject().put("now", current.identifier.toString()).put("choices", choices).toString())
  }

  private fun keepAtEar(on: Boolean) {
    val lock = ear ?: return
    if (on && !lock.isHeld) lock.acquire()
    if (!on && lock.isHeld) lock.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY)
  }

  @androidx.annotation.RequiresApi(31)
  private inner class PhoneCallEnd : AudioManager.OnModeChangedListener {
    private var listening = false
    private var answered = false

    fun start() {
      if (listening) return
      listening = true
      answered = audio.mode == AudioManager.MODE_IN_CALL
      audio.addOnModeChangedListener(context.mainExecutor, this)
    }

    fun stop() {
      if (listening) audio.removeOnModeChangedListener(this)
      listening = false
      answered = false
    }

    override fun onModeChanged(mode: Int) {
      if (mode == AudioManager.MODE_IN_CALL) answered = true
      else if (answered) scope.launch {
        delay(AFTER_PHONE_CALL_MS)
        if (held && audio.mode != AudioManager.MODE_IN_CALL && audio.mode != AudioManager.MODE_RINGTONE) resume()
      }
    }
  }
}
