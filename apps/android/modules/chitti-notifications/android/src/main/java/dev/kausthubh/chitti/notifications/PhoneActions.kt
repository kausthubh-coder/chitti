package dev.kausthubh.chitti.notifications

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.location.Geocoder
import android.location.Location
import android.location.LocationManager
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.provider.CalendarContract
import android.provider.ContactsContract
import android.provider.Telephony
import android.telephony.SmsManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

object PhoneActions {
  private const val CHANNEL_SHARED = "chitti-shared"

  fun run(context: Context, plugin: String, action: String, args: JSONObject, botId: String): Any =
    when ("$plugin.$action") {
      "apps.list" -> PhoneUse.apps(context, args.optString("query", ""))
      "apps.look", "apps.act" -> PhoneUse.run(context, action, args, botId)
      "alarms.list" -> ChittiAlarms.list(context)
      "alarms.set" -> ChittiAlarms.set(context, args.getLong("at"), args.optString("label", "Alarm"), botId)
      "alarms.cancel" -> JSONObject().put("cancelled", ChittiAlarms.cancel(context, args.getString("id")))
      "calendar.calendars" -> calendars(context)
      "calendar.events" -> events(context, args.getLong("from"), args.getLong("to"), args.optString("query", ""))
      "calendar.add" -> addEvent(context, args)
      "calendar.update" -> JSONObject().put("updated", updateEvent(context, args))
      "calendar.delete" -> JSONObject().put("deleted", deleteEvent(context, args))
      "contacts.search" -> contacts(context, args.getString("name"))
      "messages.read" -> texts(context, args.optInt("limit", 15), args.optString("from", ""), args.optString("query", ""))
      "messages.send" -> sendText(context, args.getString("to"), args.getString("text"))
      "location.here" -> here(context)
      "notifications.recent" -> ChittiNotificationListener.recent(context, args.optString("app", ""), args.optInt("limit", 20))
      "focus.get" -> focus(context, null)
      "focus.set" -> focus(context, args.getBoolean("on"))
      "device.status" -> status(context)
      "open.link", "open.directions", "open.dial" -> open(context, action, args, botId)
      else -> throw PhoneDenied("failed", "This version of Chitti can't do $plugin $action. Update the app.")
    }

  private fun need(context: Context, vararg permissions: String) {
    if (permissions.any { !ChittiPhone.granted(context, it) })
      throw PhoneDenied("permission", "Android hasn't given Chitti this permission.")
  }

  private fun calendars(context: Context): JSONArray {
    need(context, Manifest.permission.READ_CALENDAR)
    val out = JSONArray()
    val projection = arrayOf(
      CalendarContract.Calendars._ID,
      CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
      CalendarContract.Calendars.ACCOUNT_NAME,
      CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
      CalendarContract.Calendars.IS_PRIMARY,
      CalendarContract.Calendars.VISIBLE,
    )
    context.contentResolver.query(CalendarContract.Calendars.CONTENT_URI, projection, null, null, null)?.use { c ->
      while (c.moveToNext()) {
        if (c.getInt(5) != 1) continue
        out.put(
          JSONObject()
            .put("id", c.getLong(0).toString())
            .put("name", c.getString(1) ?: "Calendar")
            .put("account", c.getString(2) ?: "")
            .put("writable", c.getInt(3) >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR)
            .put("primary", c.getInt(4) == 1)
        )
      }
    }
    return out
  }

  private fun mainCalendar(context: Context): Long {
    val list = calendars(context)
    val writable = (0 until list.length()).map { list.getJSONObject(it) }.filter { it.getBoolean("writable") }
    val pick = writable.firstOrNull { it.getBoolean("primary") } ?: writable.firstOrNull()
      ?: throw PhoneDenied("failed", "This phone has no calendar Chitti can write to.")
    return pick.getString("id").toLong()
  }

  private fun events(context: Context, from: Long, to: Long, query: String): JSONArray {
    need(context, Manifest.permission.READ_CALENDAR)
    val out = JSONArray()
    val projection = arrayOf(
      CalendarContract.Instances.EVENT_ID,
      CalendarContract.Instances.TITLE,
      CalendarContract.Instances.BEGIN,
      CalendarContract.Instances.END,
      CalendarContract.Instances.ALL_DAY,
      CalendarContract.Instances.EVENT_LOCATION,
      CalendarContract.Instances.CALENDAR_DISPLAY_NAME,
      CalendarContract.Instances.VISIBLE,
    )
    CalendarContract.Instances.query(context.contentResolver, projection, from, to)?.use { c ->
      while (c.moveToNext() && out.length() < 200) {
        if (c.getInt(7) != 1) continue
        val title = c.getString(1) ?: "(no title)"
        if (query.isNotBlank() && !title.contains(query, ignoreCase = true)) continue
        val allDay = c.getInt(4) == 1
        out.put(
          JSONObject()
            .put("id", c.getLong(0).toString())
            .put("title", title)
            .put("start", if (allDay) utcDayToLocal(c.getLong(2)) else c.getLong(2))
            .put("end", if (allDay) utcDayToLocal(c.getLong(3)) else c.getLong(3))
            .put("allDay", allDay)
            .put("location", c.getString(5)?.takeIf { it.isNotBlank() } ?: JSONObject.NULL)
            .put("calendar", c.getString(6) ?: "")
        )
      }
    }
    return out
  }

  private fun utcDayToLocal(utc: Long): Long {
    val u = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = utc }
    return Calendar.getInstance().apply {
      clear()
      set(u.get(Calendar.YEAR), u.get(Calendar.MONTH), u.get(Calendar.DAY_OF_MONTH))
    }.timeInMillis
  }

  private fun localDayToUtc(local: Long): Long {
    val l = Calendar.getInstance().apply { timeInMillis = local }
    return Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply {
      clear()
      set(l.get(Calendar.YEAR), l.get(Calendar.MONTH), l.get(Calendar.DAY_OF_MONTH))
    }.timeInMillis
  }

  private fun addEvent(context: Context, args: JSONObject): JSONObject {
    need(context, Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
    val allDay = args.optBoolean("allDay", false)
    val calendarId = args.optString("calendarId", "").toLongOrNull() ?: mainCalendar(context)
    val values = ContentValues().apply {
      put(CalendarContract.Events.CALENDAR_ID, calendarId)
      put(CalendarContract.Events.TITLE, args.getString("title"))
      put(CalendarContract.Events.DTSTART, if (allDay) localDayToUtc(args.getLong("start")) else args.getLong("start"))
      put(CalendarContract.Events.DTEND, if (allDay) localDayToUtc(args.getLong("end")) else args.getLong("end"))
      put(CalendarContract.Events.EVENT_TIMEZONE, if (allDay) "UTC" else TimeZone.getDefault().id)
      put(CalendarContract.Events.ALL_DAY, if (allDay) 1 else 0)
      if (args.has("location")) put(CalendarContract.Events.EVENT_LOCATION, args.getString("location"))
      if (args.has("notes")) put(CalendarContract.Events.DESCRIPTION, args.getString("notes"))
      if (args.has("remindMinutes")) put(CalendarContract.Events.HAS_ALARM, 1)
    }
    val uri = context.contentResolver.insert(CalendarContract.Events.CONTENT_URI, values)
      ?: throw PhoneDenied("failed", "The calendar didn't take the event.")
    val id = ContentUris.parseId(uri)
    if (args.has("remindMinutes")) {
      context.contentResolver.insert(
        CalendarContract.Reminders.CONTENT_URI,
        ContentValues().apply {
          put(CalendarContract.Reminders.EVENT_ID, id)
          put(CalendarContract.Reminders.MINUTES, args.getInt("remindMinutes"))
          put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT)
        },
      )
    }
    return JSONObject().put("id", id.toString())
  }

  private fun eventId(args: JSONObject) = args.getString("eventId").toLongOrNull()
    ?: throw PhoneDenied("failed", "event_id has to be an id from events.")

  private fun checkEvent(context: Context, id: Long, args: JSONObject) {
    val uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id)
    val projection = arrayOf(CalendarContract.Events.RRULE, CalendarContract.Events.RDATE, CalendarContract.Events.TITLE)
    context.contentResolver.query(uri, projection, null, null, null)?.use {
      if (!it.moveToFirst()) return
      if (!it.getString(0).isNullOrBlank() || !it.getString(1).isNullOrBlank())
        throw PhoneDenied("failed", "That event repeats, and changing it here would change every time it happens. Ask him to change it in his calendar app.")
      val title = it.getString(2) ?: ""
      val expected = args.optString("expectTitle", "")
      val same = { a: String -> a.replace(Regex("\\s+"), " ").trim() }
      if (!same(title).equals(same(expected), ignoreCase = true))
        throw PhoneDenied("failed", "Event $id is called \"$title\", not \"$expected\". Read the calendar again and use the right event.")
    }
  }

  private fun updateEvent(context: Context, args: JSONObject): Boolean {
    need(context, Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
    val id = eventId(args)
    checkEvent(context, id, args)
    val uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id)
    var start = 0L
    var end = 0L
    var allDay = false
    context.contentResolver.query(
      uri,
      arrayOf(CalendarContract.Events.DTSTART, CalendarContract.Events.DTEND, CalendarContract.Events.ALL_DAY),
      null,
      null,
      null,
    )?.use {
      if (!it.moveToFirst()) return false
      start = it.getLong(0)
      end = it.getLong(1)
      allDay = it.getInt(2) == 1
    } ?: return false
    val day = { at: Long -> if (allDay) localDayToUtc(at) else at }
    val values = ContentValues()
    if (args.has("title")) values.put(CalendarContract.Events.TITLE, args.getString("title"))
    if (args.has("location")) values.put(CalendarContract.Events.EVENT_LOCATION, args.getString("location"))
    if (args.has("notes")) values.put(CalendarContract.Events.DESCRIPTION, args.getString("notes"))
    if (args.has("start")) {
      val newStart = day(args.getLong("start"))
      values.put(CalendarContract.Events.DTSTART, newStart)
      values.put(CalendarContract.Events.DTEND, if (args.has("end")) day(args.getLong("end")) else newStart + (end - start).coerceAtLeast(0))
    } else if (args.has("end")) {
      values.put(CalendarContract.Events.DTEND, day(args.getLong("end")))
    }
    return context.contentResolver.update(uri, values, null, null) > 0
  }

  private fun deleteEvent(context: Context, args: JSONObject): Boolean {
    need(context, Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
    val id = eventId(args)
    checkEvent(context, id, args)
    return context.contentResolver.delete(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id), null, null) > 0
  }

  private fun contacts(context: Context, name: String): JSONArray {
    need(context, Manifest.permission.READ_CONTACTS)
    val people = linkedMapOf<Long, JSONObject>()
    val projection = arrayOf(
      ContactsContract.Data.CONTACT_ID,
      ContactsContract.Data.DISPLAY_NAME,
      ContactsContract.Data.MIMETYPE,
      ContactsContract.Data.DATA1,
      ContactsContract.Data.DATA2,
      ContactsContract.Data.DATA3,
    )
    val selection = "${ContactsContract.Data.DISPLAY_NAME} LIKE ? AND ${ContactsContract.Data.MIMETYPE} IN (?, ?)"
    val selectionArgs = arrayOf(
      "%${name.replace("%", "")}%",
      ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE,
      ContactsContract.CommonDataKinds.Email.CONTENT_ITEM_TYPE,
    )
    context.contentResolver.query(ContactsContract.Data.CONTENT_URI, projection, selection, selectionArgs, ContactsContract.Data.DISPLAY_NAME)?.use { c ->
      while (c.moveToNext()) {
        val id = c.getLong(0)
        if (!people.containsKey(id) && people.size >= 10) continue
        val person = people.getOrPut(id) {
          JSONObject().put("name", c.getString(1) ?: "").put("phones", JSONArray()).put("emails", JSONArray())
        }
        val value = c.getString(3) ?: continue
        if (c.getString(2) == ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE) {
          val type = ContactsContract.CommonDataKinds.Phone.getTypeLabel(context.resources, c.getInt(4), c.getString(5)).toString().lowercase(Locale.US)
          person.getJSONArray("phones").put(JSONObject().put("number", value).put("type", type))
        } else {
          person.getJSONArray("emails").put(value)
        }
      }
    }
    return JSONArray(people.values)
  }

  private fun nameFor(context: Context, address: String, cache: MutableMap<String, String?>): String? {
    if (!ChittiPhone.granted(context, Manifest.permission.READ_CONTACTS)) return null
    return cache.getOrPut(address) {
      val uri = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(address))
      context.contentResolver.query(uri, arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
      }
    }
  }

  private fun texts(context: Context, limit: Int, from: String, query: String): JSONArray {
    need(context, Manifest.permission.READ_SMS)
    val out = JSONArray()
    val names = mutableMapOf<String, String?>()
    val digits = from.filter { it.isDigit() }
    if (from.isNotBlank() && digits.length < 4 && !ChittiPhone.granted(context, Manifest.permission.READ_CONTACTS))
      throw PhoneDenied("permission", "Finding texts by a person's name needs Contacts turned on too; or ask with their number.")
    val selection = StringBuilder("${Telephony.Sms.TYPE} IN (${Telephony.Sms.MESSAGE_TYPE_INBOX}, ${Telephony.Sms.MESSAGE_TYPE_SENT})")
    val selectionArgs = mutableListOf<String>()
    if (query.isNotBlank()) {
      selection.append(" AND ${Telephony.Sms.BODY} LIKE ?")
      selectionArgs.add("%${query.replace("%", "")}%")
    }
    if (digits.length >= 4) {
      selection.append(" AND ${Telephony.Sms.ADDRESS} LIKE ?")
      selectionArgs.add("%${digits.takeLast(7)}%")
    }
    val projection = arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE, Telephony.Sms.TYPE)
    context.contentResolver.query(Telephony.Sms.CONTENT_URI, projection, selection.toString(), selectionArgs.toTypedArray(), "${Telephony.Sms.DATE} DESC")?.use { c ->
      while (c.moveToNext() && out.length() < limit) {
        val address = c.getString(0) ?: continue
        val name = nameFor(context, address, names)
        if (from.isNotBlank() && digits.length < 4 && name?.contains(from, ignoreCase = true) != true) continue
        out.put(
          JSONObject()
            .put("address", address)
            .put("name", name ?: JSONObject.NULL)
            .put("body", c.getString(1) ?: "")
            .put("at", c.getLong(2))
            .put("sent", c.getInt(3) == Telephony.Sms.MESSAGE_TYPE_SENT)
        )
      }
    }
    return out
  }

  @SuppressLint("UnspecifiedRegisterReceiverFlag")
  private fun sendText(context: Context, to: String, text: String): JSONObject {
    need(context, Manifest.permission.SEND_SMS)
    val sms = if (Build.VERSION.SDK_INT >= 31) context.getSystemService(SmsManager::class.java) else @Suppress("DEPRECATION") SmsManager.getDefault()
    val parts = sms.divideMessage(text)
    val action = "dev.kausthubh.chitti.SMS_SENT.${System.nanoTime()}"
    val latch = CountDownLatch(parts.size)
    var failure: Int? = null
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(c: Context, intent: Intent) {
        if (resultCode != Activity.RESULT_OK) failure = resultCode
        latch.countDown()
      }
    }
    ContextCompat.registerReceiver(context, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
    try {
      val sent = ArrayList(parts.indices.map {
        PendingIntent.getBroadcast(context, it, Intent(action).setPackage(context.packageName), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT)
      })
      sms.sendMultipartTextMessage(to, null, parts, sent, null)
      if (!latch.await(30, TimeUnit.SECONDS)) throw PhoneDenied("failed", "The text didn't go out within 30 seconds. The phone may have no signal.")
      failure?.let { throw PhoneDenied("failed", "The phone couldn't send the text (error $it). It may have no signal.") }
    } finally {
      context.unregisterReceiver(receiver)
    }
    return JSONObject().put("sent", true)
  }

  @SuppressLint("MissingPermission")
  private fun here(context: Context): JSONObject {
    need(context, Manifest.permission.ACCESS_FINE_LOCATION)
    if (Build.VERSION.SDK_INT >= 29 && !ChittiPhone.granted(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION) && !ChittiNotifications.appInForeground())
      throw PhoneDenied("permission", "Location needs \"Allow all the time\" so Chitti can answer while the app is closed.")
    val manager = context.getSystemService(LocationManager::class.java)
    var found: Location? = null
    if (Build.VERSION.SDK_INT >= 30) {
      val provider = if (Build.VERSION.SDK_INT >= 31 && manager.hasProvider(LocationManager.FUSED_PROVIDER)) LocationManager.FUSED_PROVIDER
      else if (manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) LocationManager.GPS_PROVIDER
      else LocationManager.NETWORK_PROVIDER
      val latch = CountDownLatch(1)
      manager.getCurrentLocation(provider, null, ContextCompat.getMainExecutor(context)) {
        found = it
        latch.countDown()
      }
      latch.await(15, TimeUnit.SECONDS)
    }
    val best = found ?: manager.getProviders(true)
      .mapNotNull { manager.getLastKnownLocation(it) }
      .maxByOrNull { it.time }
      ?: throw PhoneDenied("failed", "The phone couldn't get a location. Location may be off in Android's quick settings.")
    val address = try {
      @Suppress("DEPRECATION")
      Geocoder(context, Locale.US).getFromLocation(best.latitude, best.longitude, 1)?.firstOrNull()?.getAddressLine(0)
    } catch (_: Exception) {
      null
    }
    return JSONObject()
      .put("lat", best.latitude)
      .put("lng", best.longitude)
      .put("accuracy", best.accuracy.toDouble())
      .put("at", best.time)
      .put("address", address ?: JSONObject.NULL)
  }

  private fun focus(context: Context, on: Boolean?): JSONObject {
    val manager = context.getSystemService(NotificationManager::class.java)
    if (on != null) {
      if (!manager.isNotificationPolicyAccessGranted) throw PhoneDenied("permission", "Chitti needs Do Not Disturb access.")
      manager.setInterruptionFilter(if (on) NotificationManager.INTERRUPTION_FILTER_PRIORITY else NotificationManager.INTERRUPTION_FILTER_ALL)
    }
    val mode = when (manager.currentInterruptionFilter) {
      NotificationManager.INTERRUPTION_FILTER_ALL -> "off"
      NotificationManager.INTERRUPTION_FILTER_PRIORITY -> "priority"
      NotificationManager.INTERRUPTION_FILTER_ALARMS -> "alarms"
      NotificationManager.INTERRUPTION_FILTER_NONE -> "silent"
      else -> "unknown"
    }
    return JSONObject().put("mode", mode)
  }

  private fun status(context: Context): JSONObject {
    val battery = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val level = battery?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
    val scale = battery?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
    val plugged = (battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0
    val connectivity = context.getSystemService(ConnectivityManager::class.java)
    val caps = connectivity.getNetworkCapabilities(connectivity.activeNetwork)
    val network = when {
      caps == null -> "offline"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
      else -> "connected"
    }
    val ringer = when (context.getSystemService(AudioManager::class.java).ringerMode) {
      AudioManager.RINGER_MODE_SILENT -> "silent"
      AudioManager.RINGER_MODE_VIBRATE -> "vibrate"
      else -> "normal"
    }
    return JSONObject()
      .put("battery", if (level >= 0 && scale > 0) level * 100.0 / scale else 0.0)
      .put("charging", plugged)
      .put("network", network)
      .put("ringer", ringer)
  }

  private fun open(context: Context, action: String, args: JSONObject, botId: String): JSONObject {
    val enc = { s: String -> URLEncoder.encode(s, "UTF-8") }
    val intent = when (action) {
      "link" -> Intent(Intent.ACTION_VIEW, Uri.parse(args.getString("url")))
      "directions" -> Intent(
        Intent.ACTION_VIEW,
        Uri.parse("https://www.google.com/maps/dir/?api=1&destination=${enc(args.getString("destination"))}&travelmode=${enc(args.optString("mode", "driving"))}"),
      )
      else -> Intent(Intent.ACTION_DIAL, Uri.parse("tel:${args.getString("number")}"))
    }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    if (Build.VERSION.SDK_INT >= 26) {
      context.getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL_SHARED, "From your bots", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Links, directions and numbers a bot sent to your phone"
        }
      )
    }
    val code = (System.currentTimeMillis() % Int.MAX_VALUE).toInt()
    val title = args.optString("title", "Open")
    val notification = NotificationCompat.Builder(context, CHANNEL_SHARED)
      .setSmallIcon(R.drawable.chitti_mark)
      .setContentTitle(title)
      .setContentText(if (botId.isNotBlank()) "From $botId · tap to open" else "Tap to open")
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
      .setAutoCancel(true)
      .setContentIntent(PendingIntent.getActivity(context, code, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
      .build()
    try {
      NotificationManagerCompat.from(context).notify("chitti-shared", code, notification)
    } catch (_: SecurityException) {
      throw PhoneDenied("permission", "Chitti isn't allowed to show notifications.")
    }
    return JSONObject().put("shown", true)
  }
}
