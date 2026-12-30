package dev.kausthubh.chitti.notifications

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

object ChittiCalls {
  data class State(
    val phase: String,
    val botId: String?,
    val callId: String?,
    val muted: Boolean,
    val error: String?,
    val noVoice: Boolean = false,
    val assistant: Boolean = false,
    val besideWork: Boolean = false,
    val held: Boolean = false,
    val sound: String? = null,
    val liveSince: Long? = null,
    val generation: Int = 0,
    val ongoing: Boolean = false,
    val reconnecting: Boolean = false,
    val voice: String = "listening",
    val activity: String? = null,
    val heard: String? = null,
    val saying: String? = null,
    val asked: String? = null,
    val answer: String? = null,
    val running: String? = null,
    val notice: String? = null,
  ) {
    fun caption(you: Boolean, text: String?): State = when {
      you -> copy(heard = text, asked = text ?: asked, answer = if (text == null || text == asked) answer else null)
      else -> copy(saying = text, answer = text ?: answer)
    }

    fun toMap(): Map<String, Any?> =
      mapOf(
        "phase" to phase,
        "botId" to botId,
        "callId" to callId,
        "muted" to muted,
        "error" to error,
        "noVoice" to noVoice,
        "assistant" to assistant,
        "held" to held,
        "sound" to sound,
        "generation" to generation,
        "ongoing" to ongoing,
        "reconnecting" to reconnecting,
        "voice" to voice,
        "activity" to activity,
        "heard" to heard,
        "saying" to saying,
        "running" to running,
        "notice" to notice,
      )
  }

  private val IDLE = State("idle", null, null, false, null)

  @Volatile var state: State = IDLE
    private set

  @Volatile var listener: ((State) -> Unit)? = null
  @Volatile internal var notification: ((State) -> Unit)? = null

  @Volatile internal var levelListener: ((VoiceMeter.Sample) -> Unit)? = null
  @Volatile internal var workLevel: ((VoiceMeter.Sample) -> Unit)? = null
  @Volatile private var meter = VoiceMeter()

  private val setup = Executors.newSingleThreadExecutor()
  private val hangups = Executors.newSingleThreadExecutor()
  private val main by lazy { Handler(Looper.getMainLooper()) }
  private val lifetime = CallLifetime()
  private var link: Link? = null
  private var answered = false
  private var timeout: Runnable? = null
  private var serviceTimeout: Runnable? = null
  private var telecom: ChittiTelecom? = null
  private val generation get() = lifetime.generation
  private val audioLock = Any()
  @Volatile private var following: AudioDeviceCallback? = null
  private var scoRequested = false

  private const val TAG = "ChittiCalls"
  internal const val TIMING = "ChittiVoice"
  private const val RATE = CallPlayout.RATE
  private const val FRAME = CallPlayout.FRAME
  private const val START_MS = 10_000L
  private const val NOTICE_MS = 8_000L
  private const val TELL_PLAYED_MS = 50L
  private const val SIGN_IN_AGAIN = 4401
  private val lines by lazy {
    OkHttpClient.Builder().followRedirects(false).connectTimeout(2, TimeUnit.SECONDS).pingInterval(2, TimeUnit.SECONDS).build()
  }
  private var startedAt = 0L

  private fun timing(step: String) {
    if (state.assistant) Log.i(TIMING, "$step +${SystemClock.elapsedRealtime() - startedAt}ms")
  }

  private const val READ_ALOUD_WORD_LEVEL = 0.6

  fun readAloudWord() {
    levelListener?.invoke(VoiceMeter.Sample(0.0, READ_ALOUD_WORD_LEVEL, false))
  }

  private fun measure(level: Double, input: Boolean) {
    val current = state
    val sheet = levelListener.takeIf { ChittiNotifications.appInForeground() }
    val work = workLevel
    if ((sheet == null && work == null) || current.phase != "live" || (input && current.muted)) return
    val now = SystemClock.elapsedRealtime()
    val sample = if (input) meter.update(now, you = level) else meter.update(now, bot = level)
    if (sample == null || current !== state) return
    sheet?.invoke(sample)
    work?.invoke(sample)
  }

  private fun set(next: State) {
    if (!state.assistant && !state.held && !state.reconnecting && next.phase == "live") ChittiTones.changed(state.phase, next.phase)
    if (next.phase != state.phase) Log.i(TAG, "call ${next.callId ?: "-"} with ${next.botId ?: "-"}: ${state.phase} -> ${next.phase}${next.error?.let { " ($it)" } ?: ""}")
    state = next
    runCatching { listener?.invoke(next) }
    notification?.invoke(next)
  }

  @Synchronized
  private fun update(mine: Int, change: (State) -> State) {
    if (mine != generation || !lifetime.active) return
    val next = change(state)
    if (next != state) set(next)
  }

  @Synchronized
  internal fun start(context: Context, botId: String, assistant: JSONObject? = null): Int? {
    if (lifetime.active) return null
    startedAt = SystemClock.elapsedRealtime()
    connect(context.applicationContext, botId, null, assistant)
    return generation.takeIf { lifetime.active }
  }

  @Synchronized
  internal fun keepTalking(context: Context, mine: Int, besideWork: Boolean = false): Boolean {
    if (!lifetime.keepTalking(mine)) return false
    set(state.copy(besideWork = besideWork))
    startService(context.applicationContext, mine)
    return lifetime.active
  }

  @Synchronized
  fun answer(context: Context, botId: String, callId: String) {
    if (lifetime.active && state.callId == callId) return
    if (lifetime.active) end(context, generation)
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
  internal fun setMuted(mine: Int, muted: Boolean) {
    if (mine != generation || !lifetime.active || state.muted == muted) return
    set(state.copy(muted = muted))
  }

  fun mute(context: Context, mine: Int, muted: Boolean) {
    setMuted(mine, muted)
    val audio = context.getSystemService(AudioManager::class.java) ?: return
    if (!muted && audio.isMicrophoneMute) audio.isMicrophoneMute = false
  }

  @Synchronized
  internal fun sound(mine: Int, sound: String) = update(mine) { it.copy(sound = sound) }

  @Synchronized
  fun useSound(mine: Int, id: String) {
    if (mine == generation) telecom?.use(id)
  }

  @Synchronized
  internal fun hold(mine: Int, held: Boolean) {
    if (mine != generation || !lifetime.active || state.held == held) return
    set(state.copy(held = held))
    link?.hold(held)
    if (held) ChittiTones.stop()
  }

  @Synchronized
  fun resume(mine: Int) {
    if (mine == generation && state.held) telecom?.resume()
  }

  @Synchronized
  fun interruptSpeech(mine: Int) {
    if (mine == generation) link?.hush()
  }

  @Suppress("DEPRECATION")
  private fun route(context: Context) {
    val audio = context.getSystemService(AudioManager::class.java) ?: return
    if (Build.VERSION.SDK_INT >= 31) {
      val available = audio.availableCommunicationDevices
      val wanted = ChittiCallRoute.pick(available.map { it.type })
      val device = available.firstOrNull { it.type == wanted }
      if (device != null) audio.setCommunicationDevice(device) else audio.clearCommunicationDevice()
      Log.i(TAG, "audio to ${device?.let { "${it.productName} (type ${it.type})" } ?: "Android's default"}, available ${available.map { it.type }}")
    } else {
      val outputs = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).map { it.type }
      val wanted = ChittiCallRoute.pick(outputs)
      audio.isSpeakerphoneOn = false
      if (wanted == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
        if (!scoRequested) audio.startBluetoothSco()
        scoRequested = true
        audio.isBluetoothScoOn = true
      } else {
        stopSco(audio)
      }
      Log.i(TAG, "audio to type ${wanted ?: "default"}, outputs $outputs")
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
        synchronized(audioLock) { if (following === this) route(context) }
      }
    }
    following = callback
    audio.registerAudioDeviceCallback(callback, Handler(Looper.getMainLooper()))
  }

  private fun leaveSheetSound(context: Context) {
    synchronized(audioLock) {
      val callback = following ?: return
      following = null
      val audio = context.getSystemService(AudioManager::class.java) ?: return
      runCatching { audio.unregisterAudioDeviceCallback(callback) }
      runCatching { if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice() else stopSco(audio) }
      runCatching { audio.mode = AudioManager.MODE_NORMAL }
    }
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
      openLink(context, mine, botId, callId, assistant)
      return
    }
    startService(context, mine)
  }

  private fun startService(context: Context, mine: Int) {
    try {
      serviceTimeout = Runnable {
        synchronized(this) {
          if (lifetime.awaitingService(mine)) fail(context, mine, "Android couldn't start call audio.")
        }
      }.also { main.postDelayed(it, START_MS) }
      ContextCompat.startForegroundService(
        context,
        Intent(context, ChittiCallService::class.java).putExtra(ChittiCallService.GENERATION, mine),
      )
    } catch (_: Exception) {
      fail(context, mine, "Android couldn't start call audio. Open Chitti and try again.")
    }
  }

  @Synchronized
  internal fun awaitingService(mine: Int) = lifetime.awaitingService(mine)

  @Synchronized
  internal fun serviceStarted(context: Context, mine: Int) {
    if (!lifetime.awaitingService(mine)) return
    val app = context.applicationContext
    if (state.besideWork) return telecomReady(app, mine)
    val bot = state.botId!!
    telecom = ChittiTelecom(app, mine).also { call ->
      call.begin(if (state.assistant) "Assistant · $bot" else bot, state.callId != null && !state.assistant) { telecomReady(app, mine) }
    }
  }

  @Synchronized
  private fun telecomReady(context: Context, mine: Int) {
    val attach = lifetime.serviceReady(mine) ?: return
    serviceTimeout?.let { main.removeCallbacks(it) }
    serviceTimeout = null
    when (attach) {
      CallLifetime.Attach.OPEN_LINK -> {
        ChittiTones.changed("idle", state.phase)
        openLink(context, mine, state.botId!!, state.callId, null)
      }
      CallLifetime.Attach.KEEP_LINK -> {
        if (!state.besideWork) leaveSheetSound(context)
        set(state.copy(ongoing = true))
      }
    }
  }

  private fun scheduleDeadline(context: Context, mine: Int) {
    val deadline = lifetime.deadline ?: return
    timeout = Runnable {
      synchronized(this) {
        if (lifetime.deadline === deadline) fail(context, mine, deadline.message)
      }
    }.also { main.postDelayed(it, deadline.ms) }
  }

  private fun openLink(context: Context, mine: Int, botId: String, callId: String?, assistant: JSONObject?) {
    setup.execute {
      if (mine != generation) return@execute
      try {
        if (assistant != null) synchronized(audioLock) {
          if (mine != generation) return@execute
          context.getSystemService(AudioManager::class.java)?.mode = AudioManager.MODE_IN_COMMUNICATION
          route(context)
          follow(context)
        }
        val path = if (callId == null) "/api/calls" else "/api/calls/$callId/answer"
        val body = JSONObject()
        if (callId == null) body.put("botId", botId)
        if (assistant != null) body.put("assistant", assistant)
        timing("call requested")
        val reply = post(context, path, body)
        timing("mac answered")
        Log.i(TAG, "call setup for $botId answered: ${reply?.optBoolean("ok")} ${reply?.optString("error") ?: ""}")
        if (reply == null || !reply.optBoolean("ok")) {
          val why = reply?.optString("error")?.takeIf { it.isNotBlank() } ?: "Can't reach the Mac."
          return@execute fail(context, mine, why, reply?.optBoolean("noVoice") ?: false)
        }
        val started = reply.getString("callId")
        synchronized(this) {
          if (mine != generation) {
            notifyEnded(context, botId, started)
            return@execute
          }
          answered = true
          lifetime.connected(mine)
          timeout?.let { main.removeCallbacks(it) }
          timeout = null
          val opened = Link(context, mine, started)
          link = opened
          opened.hold(state.held)
          set(state.copy(phase = "live", callId = started, reconnecting = false, liveSince = System.currentTimeMillis()))
          opened.start()
        }
      } catch (error: Exception) {
        fail(context, mine, error.message ?: "The call didn't connect.")
      }
    }
  }

  @Synchronized
  internal fun fail(context: Context, mine: Int, message: String, noVoice: Boolean = false) {
    finish(context.applicationContext, mine, message, noVoice = noVoice)
  }

  private fun notifyEnded(context: Context, botId: String, callId: String) {
    hangups.execute { command(context, "call.end", botId, callId) }
  }

  @Synchronized
  private fun finish(
    context: Context,
    mine: Int,
    error: String? = null,
    sheetOnly: Boolean = false,
    remote: Boolean = false,
    noVoice: Boolean = false,
  ) {
    val stopService = lifetime.usesService
    if (!lifetime.finish(mine, sheetOnly)) return
    val current = state
    val callId = current.callId.takeIf { answered && !remote }
    if (!current.assistant && telecom != null && !current.held)
      ChittiTones.changed(current.phase, "idle")
    else ChittiTones.stop()
    timeout?.let { main.removeCallbacks(it) }
    timeout = null
    serviceTimeout?.let { main.removeCallbacks(it) }
    serviceTimeout = null
    answered = false
    meter = VoiceMeter()
    link?.close()
    link = null
    telecom?.end()
    telecom = null
    if (stopService) context.stopService(Intent(context, ChittiCallService::class.java))
    leaveSheetSound(context)
    set(
      if (error == null) IDLE else IDLE.copy(
        phase = "error", botId = current.botId, error = error, noVoice = noVoice, assistant = current.assistant,
        ongoing = current.ongoing, generation = mine,
      ),
    )
    if (current.botId != null && callId != null) notifyEnded(context, current.botId, callId)
  }

  private class Link(val context: Context, val mine: Int, val callId: String) {
    @Volatile private var closed = false
    @Volatile private var paused = false
    private val networks = context.getSystemService(ConnectivityManager::class.java)
    private val moved = object : ConnectivityManager.NetworkCallback() {
      private var now: Network? = null

      override fun onAvailable(network: Network) {
        if (now != null && now != network) again("another network")
        now = network
      }

      override fun onLost(network: Network) = again("network lost")

      private fun again(why: String) {
        Log.i(TAG, "call line moves: $why")
        socket?.cancel()
      }
    }
    @Volatile private var flushing = false
    @Volatile private var line: Line? = null
    @Volatile private var socket: WebSocket? = null
    private val playout = CallPlayout()
    private val joins = Executors.newSingleThreadScheduledExecutor()
    private var dropped = false
    @Volatile private var joining: String? = null
    @Volatile private var unanswered: String? = null
    @Volatile private var tries = 0
    private val clearNotice = Runnable { update(mine) { it.copy(notice = null) } }

    fun start() {
      joins.execute { join(null) }
      networks.registerDefaultNetworkCallback(moved)
      Thread(::listen, "chitti-call-mic").start()
      Thread(::play, "chitti-call-voice").start()
    }

    fun hold(on: Boolean) {
      paused = on
      tellHold(socket)
    }

    private fun tellHold(socket: WebSocket?) {
      socket?.send(JSONObject().put("type", "hold").put("on", paused).toString())
    }

    fun close() {
      closed = true
      joins.shutdownNow()
      runCatching { networks.unregisterNetworkCallback(moved) }
      main.removeCallbacks(clearNotice)
      socket?.close(1000, null)
      Log.i(TAG, "call sound: ${playout.gaps} gaps, ${playout.dropped} frames dropped")
    }

    fun hush() {
      flushing = true
      socket?.send(JSONObject().put("type", "cut").toString())
    }

    private fun join(rejected: String?) {
      if (closed) return
      try {
        val servers = ChittiNotifications.servers(context)
        val server = servers.find { it != unanswered } ?: servers.firstOrNull() ?: throw IllegalStateException("no server")
        joining = server
        val enrolled = ChittiNotifications.deviceServer(context)
        val token = enrolled?.let { ChittiDevice.session(context, it, rejected, server) ?: throw IllegalStateException("no session") }
        val request = Request.Builder().url("$server/api/calls/$callId/audio").header("Origin", server)
        if (token != null) request.header(ChittiDevice.HEADER, token)
        val next = Line(token.takeIf { rejected == null })
        line = next
        val opened = lines.newWebSocket(request.build(), next)
        socket = opened
        if (closed) opened.cancel()
      } catch (error: Exception) {
        Log.i(TAG, "call line didn't open: ${error.message}")
        unanswered = joining
        rejoin()
      }
    }

    private inner class Line(val renewable: String?) : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        tellHold(webSocket)
        unanswered = null
        tries = 0
        joining?.let { ChittiNotifications.answeredOn(context, it) }
        synchronized(ChittiCalls) {
          if (closed || mine != generation || !dropped) return
          dropped = false
          lifetime.connected(mine)
          timeout?.let { main.removeCallbacks(it) }
          timeout = null
        }
        update(mine) { it.copy(phase = "live", reconnecting = false) }
      }

      override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
        if (paused || closed || this !== line) return
        val data = bytes.asByteBuffer().order(ByteOrder.LITTLE_ENDIAN)
        val position = data.int.toLong() and 0xffffffffL
        val pcm = ShortArray(data.remaining() / 2)
        data.asShortBuffer().get(pcm)
        playout.offer(position, pcm)
      }

      override fun onMessage(webSocket: WebSocket, text: String) {
        if (!closed && this === line) handle(JSONObject(text))
      }

      override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
        webSocket.close(code, null)
      }

      override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
        if (code == SIGN_IN_AGAIN && this === line) runCatching { joins.execute { join(null) } }
        else lost("closed $code")
      }

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        if (response?.code == 401 && renewable != null) runCatching { joins.execute { join(renewable) } }
        else lost(t.message ?: "HTTP ${response?.code}")
      }

      private fun lost(why: String) {
        if (closed || this !== line) return
        Log.i(TAG, "call line dropped: $why")
        unanswered = joining
        rejoin()
      }
    }

    private fun rejoin() {
      line = null
      socket = null
      synchronized(ChittiCalls) {
        if (closed || mine != generation) return
        if (!dropped && lifetime.disconnected(mine)) {
          dropped = true
          scheduleDeadline(context, mine)
          set(state.copy(phase = "connecting", reconnecting = true, heard = null, saying = null))
        }
      }
      runCatching { joins.schedule({ join(null) }, if (tries++ == 0) 0L else 1L, TimeUnit.SECONDS) }
    }

    private fun handle(event: JSONObject) {
      fun text(key: String) = event.optString(key).takeIf { it.isNotBlank() }
      when (event.optString("type")) {
        "state" -> update(mine) { it.copy(voice = event.getString("state"), activity = text("activity")) }
        "caption" -> update(mine) { it.caption(event.getString("role") == "you", text("text")) }
        "flush" -> flushing = true
        "running" -> update(mine) { it.copy(running = event.getJSONObject("running").toString()) }
        "switched" -> {
          update(mine) { it.copy(notice = text("text")) }
          main.removeCallbacks(clearNotice)
          main.postDelayed(clearNotice, NOTICE_MS)
        }
        "ended" -> {
          closed = true
          main.post { finish(context.applicationContext, mine, text("error"), remote = true, noVoice = event.optBoolean("noVoice")) }
        }
      }
    }

    @Suppress("MissingPermission")
    private fun listen() {
      val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
      val recorder = runCatching {
        AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, FRAME * 2 * 8))
      }.getOrNull()
      if (recorder?.state != AudioRecord.STATE_INITIALIZED) {
        recorder?.release()
        main.post { fail(context, mine, "Couldn't open the microphone.") }
        return
      }
      val echo = if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(recorder.audioSessionId)?.apply { enabled = true } else null
      val noise = if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(recorder.audioSessionId)?.apply { enabled = true } else null
      Log.i(TAG, "microphone open, echo cancelling ${echo?.enabled ?: false}")
      try {
        recorder.startRecording()
        timing("mic open")
        val frame = ShortArray(FRAME)
        val bytes = ByteBuffer.allocate(FRAME * 2).order(ByteOrder.LITTLE_ENDIAN)
        while (!closed) {
          if (paused) {
            recorder.stop()
            while (paused && !closed) Thread.sleep(50)
            if (closed) break
            recorder.startRecording()
          }
          val read = recorder.read(frame, 0, FRAME)
          if (read < 0) throw IllegalStateException("read $read")
          if (state.muted) frame.fill(0)
          measure(VoiceLevel.of(frame, read), true)
          bytes.clear()
          bytes.asShortBuffer().put(frame, 0, read)
          bytes.limit(read * 2)
          socket?.send(bytes.toByteString())
        }
      } catch (error: Exception) {
        if (!closed) main.post { fail(context, mine, "The microphone stopped.") }
      } finally {
        runCatching { recorder.stop() }
        echo?.release()
        noise?.release()
        recorder.release()
      }
    }

    private fun play() {
      val track = AudioTrack.Builder()
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
        .setBufferSizeInBytes(maxOf(AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT), FRAME * 2 * 3))
        .setTransferMode(AudioTrack.MODE_STREAM)
        .build()
      var heard = 0L
      var toldAt = 0L
      var told = 0L
      try {
        track.play()
        while (!closed) {
          if (flushing || paused) {
            flushing = false
            playout.clear()
            track.pause()
            track.flush()
            while (paused && !closed) Thread.sleep(50)
            track.play()
          }
          val frame = playout.take()
          measure(VoiceLevel.of(frame, frame.size), false)
          if (track.write(frame, 0, frame.size) < 0) throw IllegalStateException("speaker stopped")
          heard = playout.playedAt(track.playbackHeadPosition.toLong() and 0xffffffffL) ?: heard
          val now = SystemClock.elapsedRealtime()
          if (heard == told || now - toldAt < TELL_PLAYED_MS) continue
          told = heard
          toldAt = now
          socket?.send(JSONObject().put("type", "played").put("ms", heard).toString())
        }
      } catch (error: Exception) {
        if (!closed) main.post { fail(context, mine, "The phone's speaker stopped.") }
      } finally {
        track.release()
      }
    }
  }

  private fun post(context: Context, path: String, body: JSONObject): JSONObject? {
    return try {
      val connection = ChittiDevice.connect(context, path, "POST", body, readTimeout = 45_000, repeatable = path == "/api/commands")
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
