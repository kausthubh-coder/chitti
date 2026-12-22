package dev.kausthubh.chitti.notifications

import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import java.io.IOException

object ChittiFiles {
  private fun mimeOf(name: String) =
    MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
      ?: "application/octet-stream"

  fun save(context: Context, source: Uri, name: String): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) throw IOException("Saving needs Android 10")
    val mime = mimeOf(name)
    val photo = mime.startsWith("image/")
    val shelf =
      if (photo) MediaStore.Images.Media.EXTERNAL_CONTENT_URI else MediaStore.Downloads.EXTERNAL_CONTENT_URI
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, name)
      put(MediaStore.MediaColumns.MIME_TYPE, mime)
      put(MediaStore.MediaColumns.IS_PENDING, 1)
      if (photo) put(MediaStore.MediaColumns.RELATIVE_PATH, "Pictures/Chitti")
    }
    val resolver = context.contentResolver
    val saved = resolver.insert(shelf, values) ?: throw IOException("No place to save $name")
    try {
      resolver.openInputStream(source)!!.use { from -> resolver.openOutputStream(saved)!!.use { from.copyTo(it) } }
      resolver.update(saved, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
    } catch (e: Exception) {
      resolver.delete(saved, null, null)
      throw e
    }
    return if (photo) "photos" else "downloads"
  }

  fun share(context: Context, source: Uri, name: String) {
    val send = Intent(Intent.ACTION_SEND)
      .setType(mimeOf(name))
      .putExtra(Intent.EXTRA_STREAM, source)
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    send.clipData = ClipData.newRawUri(name, source)
    context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }
}
