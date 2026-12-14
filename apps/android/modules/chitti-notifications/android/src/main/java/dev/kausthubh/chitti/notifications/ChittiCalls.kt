package dev.kausthubh.chitti.notifications

import android.content.Context
import android.content.Intent
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import org.json.JSONObject
import org.webrtc.AudioTrack
import org.webrtc.AudioTrackSink
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.audio.JavaAudioDeviceModule
import java.nio.ByteBuffer
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

object ChittiCalls {
  enum class Focus { SESSION, EXTERNAL }

  data class State(
    val phase: String,
    val botId: String?,
    val callId: String?,
    val muted: Boolean,
    val speaker: Boolean,
    val error: String?,
    val assistant: Boolean = false,
    val resumeRequired: Boolean = false,
  ) {
    fun toMap(): Map<String, Any?> =
      mapOf(
        "phase" to phase,
        "botId" to botId,
        "callId" to callId,
        "muted" to muted,
        "speaker" to speaker,
        "error" to error,
        "assistant" to assistant,
        "resumeRequired" to resumeRequired,
      )
  }

  private val IDLE = State("idle", null, null, false, false, null)

  @Volatile var state: State = IDLE
    private set

  @Volatile var listener: ((State) -> Unit)? = null

  @Volatile internal var levelListener: ((VoiceMeter.Sample) -> Unit)? = null
  @Volatile private var meter = VoiceMeter()

  private val worker = Executors.newSingleThreadExecutor()
  private val hangups = Executors.newSingleThreadExecutor()
  private var factory: PeerConnectionFactory? = null
  private var peer: PeerConnection? = null
  @Volatile private var audioOwner = -1
  private var mic: AudioTrack? = null
  private var source: org.webrtc.AudioSource? = null
  private var assistantCall = false
  private var told = false
  private val main by lazy { Handler(Looper.getMainLooper()) }
  private var waitingForService = false
  private var answered = false
  private var timeout: Runnable? = null
  private var interrupted = false
  private var focus = Focus.SESSION
  private var resume: (() -> Unit)? = null
  private var connected = AtomicBoolean()
  private var audioDevice: JavaAudioDeviceModule? = null
  @Volatile private var generation = 0
  private val audioLock = Any()
  @Volatile private var following: AudioDeviceCallback? = null
  private var scoRequested = false

  private const val TAG = "ChittiCalls"
  internal const val TIMING = "ChittiVoice"
  private var startedAt = 0L

  private fun timing(step: String) {
    if (assistantCall) Log.i(TIMING, "$step +${SystemClock.elapsedRealtime() - startedAt}ms")
  }

  fun prewarm(context: Context) {
    worker.execute { runCatching { ensureFactory(context.applicationContext) } }
  }

  private const val READ_ALOUD_WORD_LEVEL = 0.6

  fun readAloudWord() {
    levelListener?.invoke(VoiceMeter.Sample(0.0, READ_ALOUD_WORD_LEVEL, false))
  }

  private fun measure(data: ByteBuffer, input: Boolean) {
    val current = state
    if (!current.assistant || current.phase != "live" || (input && current.muted)) return
    val level = VoiceLevel.ofPcm16(data)
    val now = SystemClock.elapsedRealtime()
    val sample = if (input) meter.update(now, you = level) else meter.update(now, bot = level)
    if (sample != null && current === state) levelListener?.invoke(sample)
  }

  private fun set(next: State) {
    if (focus == Focus.SESSION && !assistantCall && !interrupted && next.phase == "live") ChittiTones.changed(state.phase, next.phase)
    if (next.phase == "idle" || next.phase == "error") assistantCall = false
    if (next.phase != state.phase) Log.i(TAG, "call ${next.callId ?: "-"} with ${next.botId ?: "-"}: ${state.phase} -> ${next.phase}${next.error?.let { " ($it)" } ?: ""}")
    state = next
    listener?.invoke(next)
  }

  @Synchronized
  internal fun start(context: Context, botId: String, assistant: JSONObject? = null, focus: Focus = Focus.SESSION) {
    if (state.phase == "connecting" || state.phase == "live") return
    this.focus = focus
    assistantCall = assistant != null
    startedAt = SystemClock.elapsedRealtime()
    connect(context.applicationContext, botId, null, assistant)
  }

  @Synchronized
  fun answer(context: Context, botId: String, callId: String, focus: Focus = Focus.SESSION) {
    if (state.callId == callId && (state.phase == "connecting" || state.phase == "live")) return
    if (state.phase == "connecting" || state.phase == "live") end(context)
    this.focus = focus
    ChittiRing.cancel(context, callId)
    connect(context.applicationContext, botId, callId)
  }

  @Synchronized
  fun end(context: Context, owner: Int? = null) {
    if (owner != null && generation != owner) return
    val botId = state.botId
    val callId = state.callId.takeIf { answered }
    teardown(context.applicationContext)
    set(IDLE)
    if (botId != null && callId != null) notifyEnded(context.applicationContext, botId, callId)
  }

  @Synchronized
  fun endedRemotely(context: Context, callId: String, failed: Boolean) {
    if (state.callId != callId) return
    val current = state
    teardown(context.applicationContext)
    set(
      if (failed) IDLE.copy(phase = "error", botId = current.botId, error = "Voice stopped on the Mac. Try again.", assistant = current.assistant)
      else IDLE,
    )
  }

  @Synchronized
  fun setMuted(muted: Boolean) {
    if (state.phase != "connecting" && state.phase != "live") return
    set(state.copy(muted = muted))
    val mine = generation
    worker.execute { if (generation == mine) mic?.setEnabled(!state.muted) }
  }

  @Synchronized
  fun setSpeaker(context: Context, speaker: Boolean) {
    if (state.phase != "connecting" && state.phase != "live") return
    set(state.copy(speaker = speaker))
    synchronized(audioLock) { if (following != null) route(context.applicationContext, speaker) }
  }

  @Suppress("DEPRECATION")
  private fun route(context: Context, speaker: Boolean) {
    val audio = context.getSystemService(AudioManager::class.java) ?: return
    if (Build.VERSION.SDK_INT >= 31) {
      val available = audio.availableCommunicationDevices
      val wanted = ChittiCallRoute.pick(available.map { it.type }, speaker)
      val device = available.firstOrNull { it.type == wanted }
      if (device != null) audio.setCommunicationDevice(device) else audio.clearCommunicationDevice()
      Log.i(TAG, "audio to ${device?.let { "${it.productName} (type ${it.type})" } ?: "Android's default"}, speaker $speaker, available ${available.map { it.type }}")
    } else {
      val outputs = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).map { it.type }
      val wanted = ChittiCallRoute.pick(outputs, speaker)
      audio.isSpeakerphoneOn = speaker
      if (wanted == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
        if (!scoRequested) audio.startBluetoothSco()
        scoRequested = true
        audio.isBluetoothScoOn = true
      } else {
        stopSco(audio)
      }
      Log.i(TAG, "audio to type ${wanted ?: "default"}, speaker $speaker, outputs $outputs")
    }
  }

  @Suppress("DEPRECATION")
  private fun stopSco(audio: AudioManager) {
    if (!scoRequested) return
    scoRequested = false
    audio.isBluetoothScoOn = false
    audio.stopBluetoothSco()
  }

  private fun follow(context: Context) {
    val audio = context.getSystemService(AudioManager::class.java) ?: return
    val callback = object : AudioDeviceCallback() {
      override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>?) = changed()
      override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>?) = changed()
      private fun changed() {
        synchronized(audioLock) { if (following === this) route(context, state.speaker) }
      }
    }
    following = callback
    audio.registerAudioDeviceCallback(callback, Handler(Looper.getMainLooper()))
  }

  private fun ensureFactory(context: Context): PeerConnectionFactory {
    factory?.let { return it }
    PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context).createInitializationOptions())
    fun audioError(message: String) {
      val mine = audioOwner
      main.post { fail(context, mine, message) }
    }
    val adm = JavaAudioDeviceModule.builder(context)
      .setAudioTrackErrorCallback(object : JavaAudioDeviceModule.AudioTrackErrorCallback {
        override fun onWebRtcAudioTrackInitError(error: String) = audioError("Couldn't open call audio.")
        override fun onWebRtcAudioTrackStartError(code: JavaAudioDeviceModule.AudioTrackStartErrorCode, error: String) = audioError("Couldn't play call audio.")
        override fun onWebRtcAudioTrackError(error: String) = audioError("Call audio stopped.")
      })
      .setAudioRecordErrorCallback(object : JavaAudioDeviceModule.AudioRecordErrorCallback {
        override fun onWebRtcAudioRecordInitError(error: String) = audioError("Couldn't open the microphone.")
        override fun onWebRtcAudioRecordStartError(code: JavaAudioDeviceModule.AudioRecordStartErrorCode, error: String) = audioError("Couldn't start the microphone.")
        override fun onWebRtcAudioRecordError(error: String) = audioError("The microphone stopped.")
      })
      .setUseLowLatency(true)
      .setUseHardwareAcousticEchoCanceler(true)
      .setUseHardwareNoiseSuppressor(true)
      .setSamplesReadyCallback { samples ->
        if (samples.audioFormat == android.media.AudioFormat.ENCODING_PCM_16BIT) {
          measure(ByteBuffer.wrap(samples.data), true)
        }
      }
      .setAudioRecordStateCallback(object : JavaAudioDeviceModule.AudioRecordStateCallback {
        override fun onWebRtcAudioRecordStart() = timing("mic open")
        override fun onWebRtcAudioRecordStop() {}
      })
      .createAudioDeviceModule()
    val made = PeerConnectionFactory.builder().setAudioDeviceModule(adm).createPeerConnectionFactory()
    synchronized(this) { audioDevice = adm }
    factory = made
    return made
  }

  private fun connect(
    context: Context,
    botId: String,
    callId: String?,
    assistant: JSONObject? = null,
  ) {
    generation += 1
    val mine = generation
    set(IDLE.copy(phase = "connecting", botId = botId, callId = callId, assistant = assistant != null))
    if (assistant != null) {
      openPeer(context, mine, botId, callId, assistant, main)
      return
    }
    prewarm(context)
    deadline(context, mine, 60_000)
    waitingForService = true
    try {
      context.startService(
        Intent(context, ChittiCallService::class.java).putExtra("bot_id", botId).putExtra(ChittiCallService.GENERATION, mine),
      )
    } catch (_: Exception) {
      fail(context, mine, "Android couldn't start call audio. Open Chitti and try again.")
    }
  }

  @Synchronized
  internal fun awaitingService(mine: Int) = mine == generation && waitingForService

  @Synchronized
  internal fun ownsFocus(mine: Int) = awaitingService(mine) && focus == Focus.SESSION

  @Synchronized
  internal fun serviceReady(context: Context, mine: Int, callbacks: Handler, request: (() -> Boolean)?) {
    if (!awaitingService(mine)) return
    waitingForService = false
    if (request != null) {
      resume = {
        callbacks.post {
          synchronized(this) {
            if (mine == generation && state.resumeRequired && runCatching { request() }.getOrDefault(false)) {
              set(state.copy(resumeRequired = false))
              interrupt(context, mine, false, callbacks)
            }
          }
        }
      }
      if (!interrupted) ChittiTones.changed("idle", state.phase)
    }
    openPeer(context, mine, state.botId!!, state.callId, null, callbacks)
  }

  @Synchronized
  fun resumeAudio() {
    if (state.resumeRequired) resume?.invoke()
  }

  @Synchronized
  internal fun interrupt(context: Context, mine: Int, paused: Boolean, callbacks: Handler, permanent: Boolean = false) {
    if (mine != generation || state.resumeRequired) return
    if (permanent) set(state.copy(resumeRequired = true))
    if (paused == interrupted) return
    silenceAudio(paused)
    if (paused) ChittiTones.stop()
    else if (!waitingForService && !told) {
      ChittiTones.changed("idle", state.phase)
      callbacks.post { requestOpener(context, mine) }
    }
  }

  private fun silenceAudio(paused: Boolean) {
    interrupted = paused
    audioDevice?.setMicrophoneMute(paused)
    audioDevice?.setSpeakerMute(paused)
  }

  private fun deadline(context: Context, mine: Int, ms: Long) {
    timeout?.let { main.removeCallbacks(it) }
    timeout = Runnable { fail(context, mine, "The call didn't connect.") }.also { main.postDelayed(it, ms) }
  }

  private fun openPeer(
    context: Context,
    mine: Int,
    botId: String,
    callId: String?,
    assistant: JSONObject?,
    callbacks: Handler,
  ) {
    val peerConnected = connected
    worker.execute {
      if (mine != generation) return@execute
      try {
        Thread {
          synchronized(audioLock) {
            if (mine != generation) return@Thread
            context.getSystemService(AudioManager::class.java)?.mode = AudioManager.MODE_IN_COMMUNICATION
            route(context, state.speaker)
            follow(context)
          }
        }.start()
        val f = ensureFactory(context)
        if (mine != generation) return@execute
        audioOwner = mine
        timing("factory ready")
        val config = PeerConnection.RTCConfiguration(emptyList()).apply {
          sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        }
        val pc = f.createPeerConnection(config, object : PeerConnection.Observer {
          override fun onSignalingChange(s: PeerConnection.SignalingState?) {}
          override fun onIceConnectionChange(s: PeerConnection.IceConnectionState?) {}
          override fun onIceConnectionReceivingChange(b: Boolean) {}
          override fun onIceGatheringChange(s: PeerConnection.IceGatheringState?) {}
          override fun onIceCandidate(c: IceCandidate?) {}
          override fun onIceCandidatesRemoved(c: Array<out IceCandidate>?) {}
          override fun onAddStream(s: MediaStream?) {}
          override fun onRemoveStream(s: MediaStream?) {}
          override fun onDataChannel(d: DataChannel?) {}
          override fun onRenegotiationNeeded() {}
          override fun onAddTrack(r: RtpReceiver?, s: Array<out MediaStream>?) {
            if (assistant != null) {
              (r?.track() as? AudioTrack)?.addSink(AudioTrackSink { data, bits, _, _, _, _ ->
                if (mine == generation && bits == 16) measure(data, false)
              })
            }
          }
          override fun onConnectionChange(s: PeerConnection.PeerConnectionState?) {
            peerConnected.set(s == PeerConnection.PeerConnectionState.CONNECTED)
            Log.i(TAG, "peer $s (generation $mine, now $generation)")
            callbacks.post { connectionChanged(context, mine, s, callbacks) }
          }
        }) ?: throw IllegalStateException("couldn't open a call")
        peer = pc
        val src = f.createAudioSource(MediaConstraints())
        source = src
        val track = f.createAudioTrack("chitti-mic", src)
        mic = track
        pc.addTrack(track, listOf("chitti"))
        pc.createDataChannel("oai-events", DataChannel.Init())
        val offer = await<SessionDescription> { obs -> pc.createOffer(obs, MediaConstraints()) }
        await<Unit> { obs -> pc.setLocalDescription(obs, offer) }
        val sdp = pc.localDescription?.description ?: offer.description
        if (mine != generation) return@execute
        timing("offer sent")
        val reply = if (callId == null) {
          post(context, "/api/calls", JSONObject().put("botId", botId).put("sdp", sdp).apply {
            if (assistant != null) put("assistant", assistant)
          })
        } else {
          post(context, "/api/calls/$callId/answer", JSONObject().put("sdp", sdp))
        }
        timing("mac answered")
        Log.i(TAG, "call setup for $botId answered: ${reply?.optBoolean("ok")} ${reply?.optString("error") ?: ""}")
        if (reply == null || !reply.optBoolean("ok")) throw IllegalStateException(reply?.optString("error") ?: "Can't reach the Mac.")
        val started = reply.getString("callId")
        synchronized(this) {
          if (mine != generation) {
            notifyEnded(context, botId, started)
            return@execute
          }
          answered = true
          set(state.copy(callId = started))
        }
        track.setEnabled(!state.muted)
        await<Unit> { obs ->
          synchronized(this) {
            if (mine == generation) {
              silenceAudio(interrupted)
              pc.setRemoteDescription(obs, SessionDescription(SessionDescription.Type.ANSWER, reply.getString("sdp")))
            } else obs.onSetFailure("Call ended")
          }
        }
      } catch (error: Exception) {
        fail(context, mine, error.message ?: "The call didn't connect.")
      }
    }
  }

  @Synchronized
  private fun requestOpener(context: Context, mine: Int) {
    if (mine != generation || state.phase != "live" || !connected.get() || interrupted || told) return
    Thread {
      val id = synchronized(this) {
        if (mine != generation || !connected.get() || interrupted || told) return@Thread
        val id = state.callId ?: return@Thread
        told = true
        id
      }
      post(context, "/api/calls/$id/connected", JSONObject())
    }.start()
  }

  @Synchronized
  private fun connectionChanged(context: Context, mine: Int, status: PeerConnection.PeerConnectionState?, callbacks: Handler) {
    if (mine != generation) return
    when (status) {
      PeerConnection.PeerConnectionState.CONNECTED -> {
        timeout?.let { main.removeCallbacks(it) }
        timeout = null
        timing("session ready")
        set(state.copy(phase = "live"))
        callbacks.post { requestOpener(context, mine) }
      }
      PeerConnection.PeerConnectionState.DISCONNECTED -> {
        if (state.assistant) set(state.copy(phase = "connecting"))
        else deadline(context, mine, 30_000)
      }
      PeerConnection.PeerConnectionState.CLOSED,
      PeerConnection.PeerConnectionState.FAILED -> fail(context, mine, "The call dropped.")
      else -> {}
    }
  }

  @Synchronized
  internal fun fail(context: Context, mine: Int, message: String, focusLost: Boolean = false) {
    if (mine != generation) return
    val current = state
    val callId = current.callId.takeIf { answered }
    teardown(context, focusLost)
    set(IDLE.copy(phase = "error", botId = current.botId, error = message, assistant = current.assistant))
    val botId = current.botId
    if (botId != null && callId != null) notifyEnded(context, botId, callId)
  }

  private fun notifyEnded(context: Context, botId: String, callId: String) {
    hangups.execute { command(context, "call.end", botId, callId) }
  }

  private fun teardown(context: Context, focusLost: Boolean = false) {
    if (focus == Focus.SESSION && !assistantCall && !waitingForService && !interrupted && !focusLost) ChittiTones.changed(state.phase, "idle")
    else ChittiTones.stop()
    generation += 1
    timeout?.let { main.removeCallbacks(it) }
    timeout = null
    waitingForService = false
    answered = false
    connected = AtomicBoolean()
    interrupted = false
    resume = null
    told = false
    meter = VoiceMeter()
    worker.execute {
      audioOwner = -1
      val pc = peer
      peer = null
      val track = mic
      mic = null
      val src = source
      source = null
      runCatching { pc?.close() }
      runCatching { pc?.dispose() }
      runCatching { track?.dispose() }
      runCatching { src?.dispose() }
    }
    context.stopService(Intent(context, ChittiCallService::class.java))
    synchronized(audioLock) {
      if (following == null) return
      context.getSystemService(AudioManager::class.java)?.let {
        following?.let { callback -> it.unregisterAudioDeviceCallback(callback) }
        following = null
        if (Build.VERSION.SDK_INT >= 31) it.clearCommunicationDevice() else stopSco(it)
        it.mode = AudioManager.MODE_NORMAL
      }
    }
  }

  private fun <T> await(start: (SdpObserver) -> Unit): T {
    val latch = CountDownLatch(1)
    var value: Any? = null
    var error: String? = null
    start(object : SdpObserver {
      override fun onCreateSuccess(desc: SessionDescription?) {
        value = desc
        latch.countDown()
      }
      override fun onSetSuccess() {
        value = Unit
        latch.countDown()
      }
      override fun onCreateFailure(message: String?) {
        error = message ?: "couldn't create the call offer"
        latch.countDown()
      }
      override fun onSetFailure(message: String?) {
        error = message ?: "couldn't set up the call"
        latch.countDown()
      }
    })
    if (!latch.await(15, TimeUnit.SECONDS)) throw IllegalStateException("Timed out setting up the call")
    error?.let { throw IllegalStateException(it) }
    @Suppress("UNCHECKED_CAST")
    return value as T
  }

  private fun post(context: Context, path: String, body: JSONObject): JSONObject? {
    val server = ChittiNotifications.server(context) ?: return null
    return try {
      val connection = ChittiDevice.connect(context, "${server.trimEnd('/')}$path", "POST", body, readTimeout = 45_000)
      try {
        val status = connection.responseCode
        val stream = if (status in 200..299) connection.inputStream else connection.errorStream
        val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
        if (text.isBlank()) JSONObject().put("ok", false).put("error", "The Mac answered $status.") else JSONObject(text)
      } finally {
        connection.disconnect()
      }
    } catch (error: Exception) {
      null
    }
  }

  fun command(context: Context, type: String, botId: String, callId: String): Boolean {
    val body = JSONObject()
      .put("commandId", "call-${UUID.randomUUID()}")
      .put("command", JSONObject().put("type", type).put("botId", botId).put("callId", callId))
    return post(context, "/api/commands", body)?.optBoolean("ok") ?: false
  }
}
