package dev.kausthubh.chitti.notifications

import android.app.ActivityManager
import android.app.Application
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Process
import androidx.annotation.RequiresApi
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

private const val MOST_STACK = 6_000
private const val MOST_FRAMES = 40
private val SCRIPT_FRAME = Regex("""[^\s@]*@(\S+:)?\d+:\d+""")

internal fun crashStack(error: Throwable): String =
  generateSequence(error) { it.cause }.take(4).joinToString("\ncaused by ") { cause ->
    val script = cause.message.orEmpty().substringAfterLast(", stack:\n", "").lines().filter(SCRIPT_FRAME::matches)
    val frames = script.map { "  $it" } + cause.stackTrace.map { "  at $it" }
    (listOf(cause.javaClass.name) + frames.take(MOST_FRAMES)).joinToString("\n")
  }.take(MOST_STACK)

internal fun mainThread(trace: String): String =
  trace.lineSequence().dropWhile { !it.trimStart().startsWith("\"main\"") }.takeWhile { it.isNotBlank() }
    .map { it.trim() }.filter { it.startsWith("at ") || it.startsWith("native: ") }.take(MOST_FRAMES)
    .joinToString("\n").take(MOST_STACK)

object ChittiExits {
  private const val SENT = "sent"
  private const val STACK = "stack:"

  private fun prefs(context: Context) = context.getSharedPreferences("chitti-exits", Context.MODE_PRIVATE)

  fun start(app: Application) {
    val next = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      runCatching { prefs(app).edit().putString(STACK + Process.myPid(), crashStack(error)).commit() }
      next?.uncaughtException(thread, error)
    }
    if (Build.VERSION.SDK_INT < 30) return
    thread(name = "chitti-exits") {
      runCatching {
        val version = app.packageManager.getPackageInfo(app.packageName, 0).versionName.orEmpty()
        app.getSystemService(ActivityManager::class.java).setProcessStateSummary(version.toByteArray())
        if (unsent(app).isNotEmpty()) ChittiExitWorker.enqueue(app)
      }
    }
  }

  @RequiresApi(30)
  private fun reason(exit: ApplicationExitInfo) = when (exit.reason) {
    ApplicationExitInfo.REASON_CRASH -> "crash"
    ApplicationExitInfo.REASON_CRASH_NATIVE -> "native-crash"
    ApplicationExitInfo.REASON_ANR -> "not-responding"
    ApplicationExitInfo.REASON_LOW_MEMORY -> "low-memory"
    ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "too-much-work"
    ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "failed-start"
    ApplicationExitInfo.REASON_SIGNALED -> "killed"
    else -> null
  }

  @RequiresApi(30)
  private fun unsent(context: Context): List<ApplicationExitInfo> {
    val sent = prefs(context).getLong(SENT, 0L)
    return context.getSystemService(ActivityManager::class.java)
      .getHistoricalProcessExitReasons(context.packageName, 0, 16).filter { it.timestamp > sent && reason(it) != null }
  }

  @RequiresApi(30)
  private fun stack(context: Context, exit: ApplicationExitInfo): String? = when (exit.reason) {
    ApplicationExitInfo.REASON_CRASH -> prefs(context).getString(STACK + exit.pid, null)
    ApplicationExitInfo.REASON_ANR ->
      runCatching { exit.traceInputStream?.bufferedReader()?.use { mainThread(it.readText()) } }.getOrNull()
    else -> null
  }

  @RequiresApi(30)
  fun send(context: Context): Boolean {
    val exits = unsent(context)
    if (exits.isEmpty()) return true
    val told = exits.map {
      JSONObject().put("reason", reason(it)).put("at", it.timestamp)
        .put("version", it.processStateSummary?.toString(Charsets.UTF_8) ?: JSONObject.NULL)
        .put("open", it.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND)
        .put("stack", stack(context, it) ?: JSONObject.NULL)
    }
    val connection = ChittiDevice.connect(
      context, "/api/phone/exits", "POST", JSONObject().put("exits", JSONArray(told)), repeatable = true,
    )
    val taken = connection.responseCode == 200
    connection.disconnect()
    if (!taken) return false
    val prefs = prefs(context)
    val edit = prefs.edit().putLong(SENT, exits.maxOf { it.timestamp })
    for (exit in exits) edit.remove(STACK + exit.pid)
    edit.commit()
    return true
  }
}

class ChittiExitWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  companion object {
    private const val MOST_TRIES = 8

    fun enqueue(context: Context) {
      val work = OneTimeWorkRequestBuilder<ChittiExitWorker>()
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build()
      WorkManager.getInstance(context).enqueueUniqueWork("chitti-exits", ExistingWorkPolicy.KEEP, work)
    }
  }

  override fun doWork(): Result {
    if (Build.VERSION.SDK_INT < 30 || runCatching { ChittiExits.send(applicationContext) }.getOrDefault(false))
      return Result.success()
    return if (runAttemptCount < MOST_TRIES) Result.retry() else Result.failure()
  }
}
