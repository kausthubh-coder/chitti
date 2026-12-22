package dev.kausthubh.chitti.notifications

import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.util.Base64
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.FilterInputStream
import java.util.concurrent.Executors

private const val DEVICE_REMOVED_CLOSE_CODE = 4403

class ChittiScreenView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onClose by EventDispatcher<Unit>()
  private val onUnavailable by EventDispatcher<Unit>()
  private val webView = WebView(context)
  private val setup = Executors.newSingleThreadExecutor()
  private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).build()
  private var target: String? = null
  private val streams = mutableMapOf<Int, Stream>()
  private val asset = Regex("^/assets/[a-zA-Z0-9_.-]+$")
  private val screen = Regex("^/screen/([a-z][a-z0-9-]*)$")
  private data class Stream(val path: String, @Volatile var socket: WebSocket? = null, @Volatile var stopped: Boolean = false) {
    fun close() {
      stopped = true
      socket?.cancel()
    }
  }

  init {
    addView(webView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    webView.setBackgroundColor(Color.rgb(20, 18, 16))
    webView.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      allowFileAccess = false
      allowContentAccess = false
    }
  }

  fun load(url: String) {
    if (target != null) return
    val origin = ChittiNotifications.server(context)
    val enrollmentServer = ChittiNotifications.deviceServer(context)
    val page = Uri.parse(url)
    val path = page.path ?: ""
    val bot = screen.matchEntire(path)?.groupValues?.get(1)
    if (origin == null || enrollmentServer == null || !url.startsWith("$origin/") || bot == null ||
      !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) ||
      !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
    ) {
      onUnavailable(Unit)
      return
    }
    target = url
    val desktop = page.getQueryParameter("screen") == "desktop"
    webView.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

      override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
        val resource = request.url.encodedPath ?: ""
        val allowed = if (request.isForMainFrame) resource == path else
          asset.matches(resource) || (desktop && resource in setOf("/api/screen.jpg", "/api/screen/credential"))
        if (!request.url.toString().startsWith("$origin/") || request.method != "GET" || !allowed)
          return failure(403, "Forbidden")
        return try {
          val headers = if (resource == "/api/screen/credential") mapOf("x-chitti" to "1", "origin" to origin) else emptyMap()
          val connection = ChittiDevice.connectTo(context, request.url.toString(), headers = headers,
            deviceServer = enrollmentServer, server = origin)
          val status = connection.responseCode
          if (status != 200) {
            connection.disconnect()
            if (request.isForMainFrame) post { onUnavailable(Unit) }
            failure(502, "Unable to load screen")
          } else {
            val type = connection.contentType ?: "application/octet-stream"
            val input = object : FilterInputStream(connection.inputStream) {
              override fun close() {
                try { super.close() } finally { connection.disconnect() }
              }
            }
            WebResourceResponse(type.substringBefore(';'), type.substringAfter("charset=", "").ifEmpty { null },
              status, "OK", mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"), input)
          }
        } catch (_: Exception) {
          if (request.isForMainFrame) post { onUnavailable(Unit) }
          failure(502, "Unable to load screen")
        }
      }
    }
    val origins = setOf(origin)
    WebViewCompat.addWebMessageListener(webView, "chittiScreen", origins) { view, message, source, mainFrame, proxy ->
      if (!mainFrame || source.toString().trimEnd('/') != origin || Uri.parse(view.url ?: "").path != path)
        return@addWebMessageListener
      val data = message.data ?: return@addWebMessageListener
      if (data.length > 1_000_000) return@addWebMessageListener
      val json = runCatching { JSONObject(data) }.getOrNull() ?: return@addWebMessageListener
      val id = json.optInt("id", -1)
      when (json.optString("type")) {
        "leave" -> onClose(Unit)
        "open" -> {
          val socketUrl = json.optString("url")
          val socketPath = Uri.parse(socketUrl).encodedPath
          val validPath = socketPath == "/ws" || (desktop && socketPath == "/vnc") || (!desktop && socketPath == "/browser/$bot")
          if (id < 0 || !socketUrl.startsWith("wss://${origin.removePrefix("https://")}/") ||
            socketPath == null || !validPath || id in streams || streams.size >= 2
          ) {
            reply(proxy, id, "close", code = 1008)
            return@addWebMessageListener
          }
          val stream = Stream(socketPath)
          streams[id] = stream
          setup.execute { open(origin, enrollmentServer, socketUrl, id, stream, proxy, null) }
        }
        "close" -> streams.remove(id)?.close()
        "send" -> {
          val stream = streams[id] ?: return@addWebMessageListener
          if (json.has("binary") && stream.path == "/vnc") {
            runCatching { Base64.decode(json.getString("binary"), Base64.DEFAULT).toByteString() }
              .onSuccess { stream.socket?.send(it) }
          } else if (json.has("text")) {
            val text = json.getString("text")
            if (canSend(stream.path, text, bot, page.getQueryParameter("item"), desktop)) stream.socket?.send(text)
          }
        }
      }
    }
    val script = context.assets.open("chitti-screen.js").bufferedReader().use { it.readText() }
    WebViewCompat.addDocumentStartJavaScript(webView, script, origins)
    webView.loadUrl(url)
  }

  private fun canSend(path: String, text: String, bot: String, item: String?, desktop: Boolean): Boolean {
    if (path == "/vnc") return false
    if (path != "/ws") return true
    val packet = runCatching { JSONObject(text) }.getOrNull() ?: return false
    return when (packet.optString("type")) {
      "hello", "timings" -> true
      "command" -> {
        val command = packet.optJSONObject("command") ?: return false
        val screen = if (desktop) "desktop" else "tab"
        val itemMatches = if (item == null) command.isNull("itemId") else command.optString("itemId") == item
        when (command.optString("type")) {
          "screen.take" -> command.optString("botId") == bot && command.optString("screen") == screen && itemMatches
          "screen.give" -> if (desktop) command.isNull("botId") else command.optString("botId") == bot
          else -> false
        }
      }
      else -> false
    }
  }

  private fun open(origin: String, enrollmentServer: String, url: String, id: Int, stream: Stream,
    proxy: JavaScriptReplyProxy, rejected: String?,
  ) {
    if (stream.stopped) return
    try {
      val token = ChittiDevice.session(context, enrollmentServer, rejected, origin) ?: throw IllegalStateException()
      val request = Request.Builder().url(url).header("Origin", origin).header(ChittiDevice.HEADER, token).build()
      if (stream.stopped) return
      val socket = client.newWebSocket(request, object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) = deliver(id, stream, proxy, "open")
        override fun onMessage(webSocket: WebSocket, text: String) = deliver(id, stream, proxy, "message", text)
        override fun onMessage(webSocket: WebSocket, bytes: ByteString) =
          deliver(id, stream, proxy, "message", binary = bytes.base64())

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
          webSocket.close(code, reason)
        }
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
          if (!stream.stopped) renewRejectedScreenSession(code, token) { rejected ->
            ChittiDevice.session(context, enrollmentServer, rejected, origin)
          }
          deliver(id, stream, proxy, "close", reason, code = code)
        }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
          if (response?.code == 401 && rejected == null && !stream.stopped) {
            setup.execute { open(origin, enrollmentServer, url, id, stream, proxy, token) }
          } else deliver(id, stream, proxy, "close", code = 1006)
        }
      })
      stream.socket = socket
      if (stream.stopped) socket.cancel()
    } catch (_: Exception) {
      deliver(id, stream, proxy, "close", code = 1006)
    }
  }

  private fun deliver(id: Int, stream: Stream, proxy: JavaScriptReplyProxy, type: String,
    text: String? = null, binary: String? = null, code: Int? = null,
  ) {
    post {
      if (streams[id] !== stream) return@post
      if (type == "close") streams.remove(id)
      reply(proxy, id, type, text, binary, code)
    }
  }

  private fun reply(proxy: JavaScriptReplyProxy, id: Int, type: String, text: String? = null,
    binary: String? = null, code: Int? = null,
  ) {
    proxy.postMessage(JSONObject().put("id", id).put("type", type).put("text", text)
      .put("binary", binary).put("code", code).toString())
  }

  private fun failure(code: Int, reason: String) =
    WebResourceResponse("text/plain", "UTF-8", code, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))

  fun dispose() {
    for (stream in streams.values) stream.close()
    streams.clear()
    setup.shutdownNow()
    client.dispatcher.cancelAll()
    client.connectionPool.evictAll()
    webView.stopLoading()
    removeView(webView)
    webView.destroy()
  }
}

internal fun renewRejectedScreenSession(code: Int, token: String, renew: (String) -> Unit) {
  if (code == DEVICE_REMOVED_CLOSE_CODE) runCatching { renew(token) }
}
