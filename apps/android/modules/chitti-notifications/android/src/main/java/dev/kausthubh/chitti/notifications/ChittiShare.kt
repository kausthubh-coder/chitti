package dev.kausthubh.chitti.notifications

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.core.content.IntentCompat
import androidx.core.content.pm.ShortcutManagerCompat
import java.io.File
import java.io.IOException
import java.util.UUID

object ChittiShare {
  const val CATEGORY = "dev.kausthubh.chitti.SHARE"

  fun take(activity: Activity): Map<String, Any?>? {
    val intent = activity.intent ?: return null
    if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return null
    activity.intent = Intent(Intent.ACTION_MAIN)
    val files = streams(intent).filter { it.scheme == "content" }.map { file(activity, it) }
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty()
    if (text.isBlank() && files.isEmpty()) return null
    return mapOf(
      "botId" to intent.getStringExtra(ShortcutManagerCompat.EXTRA_SHORTCUT_ID)?.removePrefix("bot-"),
      "title" to intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty(),
      "text" to text,
      "files" to files,
    )
  }

  fun copy(context: Context, source: Uri): String {
    val copy = File(context.cacheDir, "shared/${UUID.randomUUID()}")
    copy.parentFile?.mkdirs()
    try {
      val from = context.contentResolver.openInputStream(source) ?: throw IOException("Nothing at $source")
      from.use { input -> copy.outputStream().use { input.copyTo(it) } }
    } catch (error: Exception) {
      copy.delete()
      throw error
    }
    return Uri.fromFile(copy).toString()
  }

  private fun streams(intent: Intent): List<Uri> =
    if (intent.action == Intent.ACTION_SEND_MULTIPLE)
      IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
    else listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))

  private fun file(context: Context, uri: Uri): Map<String, Any> {
    val mime = context.contentResolver.getType(uri).orEmpty()
    return mapOf("uri" to uri.toString(), "name" to nameOf(context, uri, mime), "image" to mime.startsWith("image/"))
  }

  private fun nameOf(context: Context, uri: Uri, mime: String): String {
    val shown = try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
      }
    } catch (_: Exception) {
      null
    }
    val name = (shown ?: uri.lastPathSegment.orEmpty()).substringAfterLast('/').ifBlank { "shared" }
    val extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
    return if (name.contains('.') || extension == null) name else "$name.$extension"
  }
}
