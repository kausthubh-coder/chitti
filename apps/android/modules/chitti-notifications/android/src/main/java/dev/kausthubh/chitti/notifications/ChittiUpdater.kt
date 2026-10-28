package dev.kausthubh.chitti.notifications

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

object ChittiUpdater {
  const val ACTION_STATUS = "dev.kausthubh.chitti.UPDATE_STATUS"

  var progressListener: ((received: Long, total: Long) -> Unit)? = null
  var statusListener: ((status: String) -> Unit)? = null
  var currentActivity: (() -> Activity?)? = null
  private var confirm: Intent? = null

  fun versionCode(context: Context): Long {
    val info = context.packageManager.getPackageInfo(context.packageName, 0)
    return if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
  }

  private fun apk(context: Context, sha256: String) = File(context.filesDir, "updates/chitti-${sha256.lowercase()}.apk")

  private fun sha256Of(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(256 * 1024)
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  fun download(context: Context, url: String, sha256: String): String {
    val target = apk(context, sha256)
    if (target.exists() && sha256Of(target).equals(sha256, ignoreCase = true)) return "ready"
    target.parentFile?.listFiles()?.forEach { it.delete() }
    target.parentFile?.mkdirs()
    val partial = File(target.path + ".part")
    val connection = URL(url).openConnection() as HttpURLConnection
    connection.connectTimeout = 15_000
    connection.readTimeout = 60_000
    try {
      if (connection.responseCode != 200) return "download-failed"
      val total = connection.contentLengthLong
      val digest = MessageDigest.getInstance("SHA-256")
      var received = 0L
      var reported = 0L
      connection.inputStream.use { input ->
        partial.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            digest.update(buffer, 0, read)
            output.write(buffer, 0, read)
            received += read
            if (received - reported >= 512 * 1024 || received == total) {
              reported = received
              progressListener?.invoke(received, total)
            }
          }
        }
      }
      val got = digest.digest().joinToString("") { "%02x".format(it) }
      if (!got.equals(sha256, ignoreCase = true)) {
        partial.delete()
        return "checksum-mismatch"
      }
      partial.renameTo(target)
      return "ready"
    } catch (error: Exception) {
      partial.delete()
      return "download-failed"
    } finally {
      connection.disconnect()
    }
  }

  fun install(context: Context, sha256: String): String {
    val file = apk(context, sha256)
    if (!file.exists()) return "not-downloaded"
    if (!context.packageManager.canRequestPackageInstalls()) {
      context.startActivity(
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
      return "needs-permission"
    }
    confirm = null
    File(context.filesDir, "updates/relaunch").writeText(System.currentTimeMillis().toString())
    val installer = context.packageManager.packageInstaller
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    params.setAppPackageName(context.packageName)
    if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
    val sessionId = installer.createSession(params)
    installer.openSession(sessionId).use { session ->
      session.openWrite("chitti.apk", 0, file.length()).use { out ->
        file.inputStream().use { it.copyTo(out) }
        session.fsync(out)
      }
      val status = PendingIntent.getBroadcast(
        context,
        sessionId,
        Intent(context, ChittiUpdateReceiver::class.java).setAction(ACTION_STATUS),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
      )
      session.commit(status.intentSender)
    }
    return "started"
  }

  fun showPrompt(): Boolean {
    val intent = confirm ?: return false
    val activity = currentActivity?.invoke() ?: return false
    return try {
      activity.startActivity(intent)
      true
    } catch (error: Exception) {
      false
    }
  }

  fun received(context: Context, intent: Intent) {
    when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -1)) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        confirm =
          if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
          else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
        statusListener?.invoke(if (showPrompt()) "prompt" else "needs-prompt")
      }
      PackageInstaller.STATUS_SUCCESS -> {
        confirm = null
        statusListener?.invoke("installed")
      }
      PackageInstaller.STATUS_FAILURE_ABORTED -> {
        confirm = null
        statusListener?.invoke("cancelled")
      }
      else -> {
        confirm = null
        statusListener?.invoke("failed")
      }
    }
  }
}

class ChittiUpdateReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    ChittiUpdater.received(context, intent)
  }
}

class ChittiUpdatedReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    val marker = File(context.filesDir, "updates/relaunch")
    val startedAt = marker.takeIf { it.exists() }?.readText()?.toLongOrNull() ?: return
    marker.delete()
    if (System.currentTimeMillis() - startedAt > 10 * 60_000) return
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    if (Build.VERSION.SDK_INT >= 26) {
      context.getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL_UPDATES, "App updates", NotificationManager.IMPORTANCE_HIGH)
      )
    }
    val version = context.packageManager.getPackageInfo(context.packageName, 0).versionName
    val notification = NotificationCompat.Builder(context, CHANNEL_UPDATES)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle("Chitti updated to $version")
      .setContentText("Tap to open")
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
      .build()
    try {
      NotificationManagerCompat.from(context).notify("chitti-updated", 1, notification)
    } catch (_: SecurityException) {}
  }

  companion object {
    const val CHANNEL_UPDATES = "chitti-updates"
  }
}
