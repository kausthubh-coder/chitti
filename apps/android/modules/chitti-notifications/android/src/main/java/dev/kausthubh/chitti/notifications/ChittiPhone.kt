package dev.kausthubh.chitti.notifications

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class PhoneDenied(val reason: String, message: String) : Exception(message)

object ChittiPhone {
  private const val PREFS = "chitti-phone"
  val PLUGINS = listOfNotNull("apps".takeIf { Build.VERSION.SDK_INT >= 30 }, "alarms", "calendar", "contacts", "messages", "location", "notifications", "focus", "device", "open")
  private val NAMES = mapOf(
    "apps" to "Apps and screen",
    "alarms" to "Alarms and timers",
    "calendar" to "Calendar",
    "contacts" to "Contacts",
    "messages" to "Text messages",
    "location" to "Location",
    "notifications" to "Notifications",
    "focus" to "Do Not Disturb",
    "device" to "Battery and status",
    "open" to "Open on phone",
  )
  private val OVER = JSONArray()
  private val worker = Executors.newSingleThreadExecutor()
  private val queued = AtomicBoolean(false)

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun configure(context: Context, deviceId: String) {
    prefs(context).edit().putString("device", deviceId).apply()
  }

  fun deviceId(context: Context): String? {
    val server = ChittiNotifications.deviceServer(context)
    return if (server != null) ChittiDevice.deviceId(context, server) else prefs(context).getString("device", null)
  }

  fun enabled(context: Context, id: String) = prefs(context).getBoolean("on:$id", false)

  fun setEnabled(context: Context, id: String, on: Boolean) {
    prefs(context).edit().putBoolean("on:$id", on).apply()
  }

  fun runtimePermissions(id: String): Array<String> = when (id) {
    "calendar" -> arrayOf(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
    "contacts" -> arrayOf(Manifest.permission.READ_CONTACTS)
    "messages" -> arrayOf(Manifest.permission.READ_SMS, Manifest.permission.SEND_SMS)
    "location" -> arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
    "alarms", "open" ->
      if (Build.VERSION.SDK_INT >= 33) arrayOf(Manifest.permission.POST_NOTIFICATIONS) else emptyArray()
    else -> emptyArray()
  }

  fun granted(context: Context, permission: String) =
    ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

  fun missing(context: Context, id: String): String? {
    if (runtimePermissions(id).any { !granted(context, it) }) return "permission"
    if (id == "location" && Build.VERSION.SDK_INT >= 29 && !granted(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION))
      return "background"
    val special = when (id) {
      "apps" -> Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
        .split(':').any { ComponentName.unflattenFromString(it) == ComponentName(context, ChittiControlService::class.java) }
      "alarms" -> Build.VERSION.SDK_INT < 31 || context.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()
      "notifications" -> NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)
      "focus" -> context.getSystemService(NotificationManager::class.java).isNotificationPolicyAccessGranted
      else -> true
    }
    return if (special) null else "special"
  }

  fun state(context: Context, id: String): Map<String, Any?> {
    val needs = missing(context, id)
    val on = enabled(context, id)
    return mapOf("id" to id, "state" to if (!on) "off" else if (needs != null) "needs-access" else "on", "needs" to needs)
  }

  fun states(context: Context) = PLUGINS.map { state(context, it) }

  fun ready(context: Context) = PLUGINS.filter { enabled(context, it) && missing(context, it) == null }

  fun settingsIntent(context: Context, id: String): Intent {
    val app = Uri.parse("package:${context.packageName}")
    val intent = when {
      id == "apps" -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
      id == "notifications" && Build.VERSION.SDK_INT >= 30 ->
        Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
          .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, ComponentName(context, ChittiNotificationListener::class.java).flattenToString())
      id == "notifications" -> Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
      id == "focus" -> Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)
      id == "alarms" && Build.VERSION.SDK_INT >= 31 && missing(context, id) == "special" ->
        Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, app)
      else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app)
    }
    return intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
  }

  fun pullSoon(context: Context) {
    val app = context.applicationContext
    if (!queued.compareAndSet(false, true)) return
    worker.execute {
      queued.set(false)
      pullNow(app)
    }
  }

  @Synchronized
  fun pullNow(context: Context) {
    val device = deviceId(context) ?: return
    val path = "/api/phone/requests?device=${URLEncoder.encode(device, "UTF-8")}"
    var inUse = false
    var rounds = 0
    var misses = 0
    try {
      while (inUse || rounds++ < 4) {
        val requests = fetch(context, if (inUse) "$path&wait=1" else path)
        if (requests == null && inUse && misses++ < 5) {
          Thread.sleep(1_000)
          continue
        }
        if (requests == null || requests === OVER || (requests.length() == 0 && !inUse)) return
        misses = 0
        for (request in requests.objects()) {
          if (request.optString("plugin") == "apps") {
            inUse = true
            stopWhenCalledOff(context, path, request.getString("id"))
          }
          val result = run(context, request)
          PhoneUse.request = null
          send(context, "/api/phone/results", result)
        }
      }
    } finally {
      if (inUse) PhoneUse.finished(context)
    }
  }

  private fun stopWhenCalledOff(context: Context, path: String, id: String) {
    PhoneUse.request = id
    Thread {
      while (PhoneUse.request == id) {
        val answer = fetch(context, "$path&working=${URLEncoder.encode(id, "UTF-8")}")
        if (answer === OVER) return@Thread PhoneUse.callOff(id)
        if (answer == null) Thread.sleep(1_000)
      }
    }.start()
  }

  private fun run(context: Context, request: JSONObject): JSONObject {
    val id = request.getString("id")
    val plugin = request.optString("plugin")
    val result = JSONObject().put("id", id)
    return try {
      if (!enabled(context, plugin))
        throw PhoneDenied("off", "${NAMES[plugin] ?: plugin} is turned off in Chitti on this phone.")
      val data = PhoneActions.run(
        context,
        plugin,
        request.optString("action"),
        request.optJSONObject("args") ?: JSONObject(),
        request.optString("botId"),
      )
      result.put("ok", true).put("data", data)
    } catch (denied: PhoneDenied) {
      result.put("ok", false).put("reason", denied.reason).put("error", denied.message ?: "Not allowed.")
    } catch (security: SecurityException) {
      result.put("ok", false).put("reason", "permission").put("error", "Android didn't give Chitti that permission.")
    } catch (error: Exception) {
      result.put("ok", false).put("reason", "failed").put("error", (error.message ?: error.javaClass.simpleName).take(500))
    }
  }

  private fun fetch(context: Context, path: String): JSONArray? = try {
    val connection = ChittiDevice.connect(context, path, readTimeout = 30_000)
    val requests = when (connection.responseCode) {
      204 -> OVER
      in 200..299 -> JSONArray(connection.inputStream.bufferedReader().readText())
      else -> null
    }
    connection.disconnect()
    requests
  } catch (_: Exception) {
    null
  }

  private fun send(context: Context, path: String, body: JSONObject) {
    try {
      val connection = ChittiDevice.connect(context, path, "POST", body, readTimeout = 15_000)
      connection.disconnect()
    } catch (_: Exception) {
    }
  }
}
