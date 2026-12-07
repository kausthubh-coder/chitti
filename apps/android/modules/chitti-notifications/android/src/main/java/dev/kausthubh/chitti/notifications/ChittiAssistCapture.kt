package dev.kausthubh.chitti.notifications

import android.app.assist.AssistContent
import android.app.assist.AssistStructure
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputType
import android.util.Base64
import android.view.View
import java.io.ByteArrayOutputStream
import java.util.Locale
import java.util.UUID

internal data class AssistScreen(
  val packageName: String,
  val url: String?,
  val title: String?,
  val text: String,
  val structuredData: String?,
) {
  fun toMap() = mapOf(
    "package" to packageName,
    "url" to url,
    "title" to title,
    "text" to text,
    "structuredData" to structuredData,
  )
}

private const val CAPTURE_LIMIT = 16000
private const val CAPTURE_LIFETIME_MS = 60_000L

internal object ChittiAssistCapture {
  private data class Capture(val id: String, val screen: AssistScreen?, val timestamp: Long, var screenshot: Bitmap?)
  private var latest: Capture? = null
  private var pending = false

  @Synchronized
  fun publish(screen: AssistScreen?, bitmap: Bitmap?) {
    val id = UUID.randomUUID().toString()
    latest = Capture(id, screen, SystemClock.elapsedRealtime(), bitmap.takeIf { screen != null })
    pending = true
    Handler(Looper.getMainLooper()).postDelayed({ clear(id) }, CAPTURE_LIFETIME_MS)
  }

  @Synchronized
  fun take(): Map<String, Any?>? {
    val capture = latest ?: return null
    if (!pending || expired(capture)) return null
    pending = false
    return mapOf("id" to capture.id, "screen" to capture.screen?.toMap(), "hasScreenshot" to (capture.screenshot != null))
  }

  @Synchronized
  fun clear(id: String) {
    if (latest?.id != id) return
    latest = null
    pending = false
  }

  @Synchronized
  fun backdrop(id: String): Bitmap? =
    latest?.takeIf { it.id == id && !expired(it) }?.screenshot

  fun takeScreenshot(id: String): String? {
    val bitmap = synchronized(this) {
      val capture = latest ?: return null
      if (capture.id != id || pending || expired(capture)) return null
      val image = capture.screenshot ?: return null
      capture.screenshot = null
      image
    }
    return ByteArrayOutputStream().use { buffer ->
      if (bitmap.compress(Bitmap.CompressFormat.PNG, 100, buffer))
        Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP)
      else null
    }
  }

  private fun expired(capture: Capture) = SystemClock.elapsedRealtime() - capture.timestamp >= CAPTURE_LIFETIME_MS
}

internal fun collectAssistScreen(structure: AssistStructure?, content: AssistContent?): AssistScreen? {
  val packageName = structure?.activityComponent?.packageName ?: return null
  val windows = (0 until structure.windowNodeCount).map { structure.getWindowNodeAt(it) }
  if (windows.isEmpty() || windows.any { it.rootViewNode.isAssistBlocked }) return null
  val text = linkedSetOf<String>()
  val nodes = ArrayDeque<AssistStructure.ViewNode>()
  windows.asReversed().forEach { nodes.addLast(it.rootViewNode) }
  var length = 0
  var visited = 0
  while (nodes.isNotEmpty() && length < CAPTURE_LIMIT && visited++ < 5000) {
    val node = nodes.removeLast()
    if (node.isAssistBlocked || node.visibility != View.VISIBLE) continue
    val html = node.htmlInfo
    val kind = assistNodeKind(
      node.inputType, node.autofillType, node.className, node.autofillHints, html?.tag, html?.attributes.orEmpty()
        .map { it.first to it.second },
    )
    val line = when (kind) {
      AssistNodeKind.DROP -> continue
      AssistNodeKind.HINT -> node.hint
      AssistNodeKind.TEXT -> node.text
    }?.toString()?.trim()
    if (!line.isNullOrBlank() && length + line.length <= CAPTURE_LIMIT && text.add(line)) length += line.length + 1
    if (kind == AssistNodeKind.TEXT) for (index in node.childCount - 1 downTo 0) nodes.addLast(node.getChildAt(index))
  }

  return AssistScreen(
    packageName,
    content?.webUri?.toString()?.takeIf { it.length <= 2048 },
    windows.first().title?.toString()?.takeIf { it.length <= 256 }?.takeUnless { it.startsWith(packageName) },
    text.joinToString("\n"),
    content?.structuredData?.takeIf { it.length <= CAPTURE_LIMIT },
  )
}

internal enum class AssistNodeKind { DROP, HINT, TEXT }

internal fun assistNodeKind(
  inputType: Int,
  autofillType: Int,
  className: String?,
  autofillHints: Array<String>?,
  tag: String?,
  attributes: List<Pair<String, String>>,
): AssistNodeKind {
  val variation = inputType and InputType.TYPE_MASK_VARIATION
  val password = when (inputType and InputType.TYPE_MASK_CLASS) {
    InputType.TYPE_CLASS_TEXT -> variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
      variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD || variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
    InputType.TYPE_CLASS_NUMBER -> variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD
    else -> false
  }
  val sensitive = password || autofillHints?.any(::sensitiveAssistHint) == true ||
    attributes.any { (key, value) ->
      (key.equals("type", true) && value.equals("password", true)) ||
        (key.equals("autocomplete", true) && value.split(Regex("\\s+")).any(::sensitiveAssistHint))
    }
  if (sensitive) return AssistNodeKind.DROP
  val editable = inputType != InputType.TYPE_NULL || autofillType != View.AUTOFILL_TYPE_NONE ||
    className?.endsWith("EditText") == true || tag?.lowercase(Locale.ROOT) in setOf("input", "textarea", "select") ||
    attributes.any { (key, value) -> key.equals("contenteditable", true) && !value.equals("false", true) }
  return if (editable) AssistNodeKind.HINT else AssistNodeKind.TEXT
}

private fun sensitiveAssistHint(value: String): Boolean {
  val hint = value.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]"), "")
  return hint.contains("password") || hint.contains("otp") || hint.contains("onetimecode") ||
    hint.contains("verificationcode") || hint.contains("creditcard") || hint.contains("cardnumber") ||
    hint.startsWith("cc") || hint == "pin" || hint.endsWith("pin")
}
