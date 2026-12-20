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
import androidx.core.content.ContextCompat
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
    val generation: Int = 0,
    val ongoing: Boolean = false,
    val reconnecting: Boolean = false,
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
        "generation" to generation,
        "ongoing" to ongoing,
        "reconnecting" to reconnecting,
      )
  }

  private val IDLE = State("idle", null, null, false, false, null)

  @Volatile var state: State = IDLE
    private set

  @Volatile var listener: ((State) -> Unit)? = null

  @Volatile internal var levelListener: ((VoiceMeter.Sample) -> Unit)? = null
  @Volatile private var meter = VoiceMeter()

  private val worker = Executors.newSingleThreadExecutor()
  private val offers = Executors.newSingleThreadExecutor()
  private val hangups = Executors.newSingleThreadExecutor()
  private var factory: PeerConnectionFactory? = null
  private var peer: PeerConnection? = null
  @Volatile private var audioOwner = -1
  private var mic: AudioTrack? = null
  private var source: org.webrtc.AudioSource? = null
  private var events: DataChannel? = null
  private var told = false
  private val main by lazy { Handler(Looper.getMainLooper()) }
  private val lifetime = CallLifetime()
  private var answered = false
  private var timeout: Runnable? = null
  private var serviceTimeout: Runnable? = null
  private var interrupted = false
  private var focus = Focus.SESSION
  private var resume: (() -> Unit)? = null
  private var connected = AtomicBoolean()
  private var audioDevice: JavaAudioDeviceModule? = null
  private val generation get() = lifetime.generation
  private val audioLock = Any()
  @Volatile private var following: AudioDeviceCallback? = null
  private var scoRequested = false

  private const val TAG = "ChittiCalls"
  internal const val TIMING = "ChittiVoice"
  private var startedAt = 0L

  private fun timing(step: String) {
    if (state.assistant) Log.i(TIMING, "$step +${SystemClock.elapsedRealtime() - startedAt}ms")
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
    if (!current.assistant || current.ongoing || current.phase != "live" || (input && current.muted)) return
    val level = VoiceLevel.ofPcm16(data)
    val now = SystemClock.elapsedRealtime()
    val sample = if (input) meter.update(now, you = level) else meter.update(now, bot = level)
    if (sample != null && current === state) levelListener?.invoke(sample)
  }

  private fun set(next: State) {
    if (focus == Focus.SESSION && !state.assistant && !interrupted && !state.reconnecting && next.phase == "live") ChittiTones.changed(state.phase, next.phase)
    if (next.phase != state.phase) Log.i(TAG, "call ${next.callId ?: "-"} with ${next.botId ?: "-"}: ${state.phase} -> ${next.phase}${next.error?.let { " ($it)" } ?: ""}")
    state = next
    runCatching { listener?.invoke(next) }
  }

  @Synchronized
  internal fun start(context: Context, botId: String, assistant: JSONObject? = null, focus: Focus = Focus.SESSION): Int? {
    if (lifetime.active) return null
    this.focus = focus
    startedAt = SystemClock.elapsedRealtime()
    connect(context.applicationContext, botId, null, assistant)
    return generation.takeIf { lifetime.active }
  }

  @Synchronized
  internal fun keepTalking(context: Context, mine: Int): Boolean {
    if (!lifetime.keepTalking(mine)) return false
    startService(context.applicationContext, mine, state.botId!!)
    return lifetime.active
  }

  @Synchronized
  fun answer(context: Context, botId: String, callId: String, focus: Focus = Focus.SESSION) {
    if (lifetime.active && state.callId == callId) return
    if (lifetime.active) end(context, generation)
    this.focus = focus
    ChittiRing.cancel(context, callId)
    connect(context.applicationContext, botId, callId)
  }

  @Synchronized
  fun end(context: Context, owner: Int, sheetOnly: Boolean = false) {
    finish(context.applicationContext, owner, sheetOnly = sheetOnly)
  }

  @Synchronized
  fun endedRemotely(context: Context, callId: String, failed: Boolean) {
    if (state.callId != callId) return
    val error = if (failed) "Voice stopped on the Mac. Try again." else null
    finish(context.applicationContext, generation, error, remote = true)
  }

  @Synchronized
  fun setMuted(mine: Int, muted: Boolean) {
    if (mine != generation || !lifetime.active) return
    set(state.copy(muted = muted))
    worker.execute { if (generation == mine) mic?.setEnabled(!state.muted) }
  }

  @Synchronized
  fun setSpeaker(context: Context, mine: Int, speaker: Boolean) {
    if (mine != generation || !lifetime.active) return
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
    val mine = lifetime.begin(assistant != null)
    set(IDLE.copy(
      phase = "connecting", botId = botId, callId = callId, assistant = assistant != null,
      generation = mine, ongoing = assistant == null,
    ))
    scheduleDeadline(context, mine)
    if (assistant != null) {
      openPeer(context, mine, botId, callId, assistant, main)
      return
    }
    prewarm(context)
    startService(context, mine, botId)
  }

  private fun startService(context: Context, mine: Int, botId: String) {
    try {
      serviceTimeout = Runnable {
        synchronized(this) {
          if (lifetime.awaitingService(mine)) fail(context, mine, "Android couldn't start call audio.")
        }
      }.also { main.postDelayed(it, 5_000) }
      ContextCompat.startForegroundService(
        context,
        Intent(context, ChittiCallService::class.java).putExtra("bot_id", botId).putExtra(ChittiCallService.GENERATION, mine),
      )
    } catch (_: Exception) {
      fail(context, mine, "Android couldn't start call audio. Open Chitti and try again.")
    }
  }

  @Synchronized
  internal fun awaitingService(mine: Int) = lifetime.awaitingService(mine)

  @Synchronized
  internal fun ownsFocus(mine: Int) = awaitingService(mine) && focus == Focus.SESSION

  @Synchronized
  internal fun serviceReady(context: Context, mine: Int, callbacks: Handler, request: (() -> Boolean)?) {
    val attach = lifetime.serviceReady(mine) ?: return
    serviceTimeout?.let { main.removeCallbacks(it) }
    serviceTimeout = null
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
      if (!interrupted && !state.assistant) ChittiTones.changed("idle", state.phase)
    }
    when (attach) {
      CallLifetime.Attach.OPEN_PEER -> openPeer(context, mine, state.botId!!, state.callId, null, callbacks)
      CallLifetime.Attach.KEEP_PEER -> set(state.copy(ongoing = true))
    }
  }

  @Synchronized
  fun resumeAudio(mine: Int) {
    if (mine == generation && state.resumeRequired) resume?.invoke()
  }

  @Synchronized
  internal fun interrupt(context: Context, mine: Int, paused: Boolean, callbacks: Handler, permanent: Boolean = false) {
    if (mine != generation || state.resumeRequired) return
    if (permanent) set(state.copy(resumeRequired = true))
    if (paused == interrupted) return
    silenceAudio(paused)
    if (paused) ChittiTones.stop()
    else if (!awaitingService(mine) && !told) {
      if (!state.assistant) ChittiTones.changed("idle", state.phase)
      callbacks.post { requestOpener(context, mine) }
    }
  }

  private fun silenceAudio(paused: Boolean) {
    interrupted = paused
    audioDevice?.setMicrophoneMute(paused)
    audioDevice?.setSpeakerMute(paused)
  }

  private fun scheduleDeadline(context: Context, mine: Int) {
    val deadline = lifetime.deadline ?: return
    timeout = Runnable {
      synchronized(this) {
        if (lifetime.deadline === deadline) fail(context, mine, deadline.message)
      }
    }.also { main.postDelayed(it, deadline.ms) }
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
            if (assistant != null && mine == generation) {
              (r?.track() as? AudioTrack)?.addSink(AudioTrackSink { data, bits, _, _, _, _ ->
                if (mine == generation && bits == 16) measure(data, false)
              })
            }
          }
          override fun onConnectionChange(s: PeerConnection.PeerConnectionState?) {
            lifetime.postPeerChange(mine) {
              peerConnected.set(s == PeerConnection.PeerConnectionState.CONNECTED)
              Log.i(TAG, "peer $s (generation $mine, now $generation)")
              callbacks.post { connectionChanged(context, mine, s, callbacks) }
            }
          }
        }) ?: throw IllegalStateException("couldn't open a call")
        peer = pc
        val src = f.createAudioSource(MediaConstraints())
        source = src
        val track = f.createAudioTrack("chitti-mic", src)
        mic = track
        pc.addTrack(track, listOf("chitti"))
        events = pc.createDataChannel("oai-events", DataChannel.Init())
        val offer = await<SessionDescription> { obs -> pc.createOffer(obs, MediaConstraints()) }
        await<Unit> { obs -> pc.setLocalDescription(obs, offer) }
        val sdp = pc.localDescription?.description ?: offer.description
        if (mine != generation) return@execute
        val path = if (callId == null) "/api/calls" else "/api/calls/$callId/answer"
        val body = JSONObject().put("sdp", sdp)
        if (callId == null) body.put("botId", botId)
        if (assistant != null) body.put("assistant", assistant)
        offers.execute {
          if (mine == generation) {
            timing("offer sent")
            val reply = post(context, path, body)
            applyAnswer(context, mine, botId, reply)
          }
        }
      } catch (error: Exception) {
        fail(context, mine, error.message ?: "The call didn't connect.")
      }
    }
  }

  private fun applyAnswer(context: Context, mine: Int, botId: String, reply: JSONObject?) {
    worker.execute {
      try {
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
        mic?.setEnabled(!state.muted)
        await<Unit> { obs ->
          synchronized(this) {
            if (mine == generation) {
              silenceAudio(interrupted)
              checkNotNull(peer).setRemoteDescription(obs, SessionDescription(SessionDescription.Type.ANSWER, reply.getString("sdp")))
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
        lifetime.connected(mine)
        timeout?.let { main.removeCallbacks(it) }
        timeout = null
        timing("session ready")
        set(state.copy(phase = "live", reconnecting = false))
        callbacks.post { requestOpener(context, mine) }
      }
      PeerConnection.PeerConnectionState.DISCONNECTED -> {
        if (!lifetime.disconnected(mine)) return
        scheduleDeadline(context, mine)
        set(state.copy(phase = "connecting", reconnecting = true))
      }
      PeerConnection.PeerConnectionState.CLOSED,
      PeerConnection.PeerConnectionState.FAILED -> fail(context, mine, "The call dropped.")
      else -> {}
    }
  }

  @Synchronized
  internal fun fail(context: Context, mine: Int, message: String, focusLost: Boolean = false) {
    finish(context.applicationContext, mine, message, focusLost = focusLost)
  }

  private fun notifyEnded(context: Context, botId: String, callId: String) {
    hangups.execute { command(context, "call.end", botId, callId) }
  }

  private fun finish(
    context: Context,
    mine: Int,
    error: String? = null,
    sheetOnly: Boolean = false,
    remote: Boolean = false,
    focusLost: Boolean = false,
  ) {
    val stopService = lifetime.usesService
    if (!lifetime.finish(mine, sheetOnly)) return
    val current = state
    val callId = current.callId.takeIf { answered && !remote }
    if (focus == Focus.SESSION && !current.assistant && resume != null && !interrupted && !focusLost)
      ChittiTones.changed(current.phase, "idle")
    else ChittiTones.stop()
    silenceAudio(true)
    timeout?.let { main.removeCallbacks(it) }
    timeout = null
    serviceTimeout?.let { main.removeCallbacks(it) }
    serviceTimeout = null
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
      val channel = events
      events = null
      runCatching { channel?.dispose() }
      runCatching { pc?.dispose() }
      runCatching { track?.dispose() }
      runCatching { src?.dispose() }
    }
    if (stopService) context.stopService(Intent(context, ChittiCallService::class.java))
    synchronized(audioLock) {
      val callback = following
      following = null
      if (callback != null) context.getSystemService(AudioManager::class.java)?.let {
        runCatching { it.unregisterAudioDeviceCallback(callback) }
        runCatching { if (Build.VERSION.SDK_INT >= 31) it.clearCommunicationDevice() else stopSco(it) }
        runCatching { it.mode = AudioManager.MODE_NORMAL }
      }
    }
    set(
      if (error == null) IDLE else IDLE.copy(
        phase = "error", botId = current.botId, error = error, assistant = current.assistant,
        ongoing = current.ongoing, generation = mine,
      ),
    )
    if (current.botId != null && callId != null) notifyEnded(context, current.botId, callId)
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
