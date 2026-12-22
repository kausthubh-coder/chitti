package dev.kausthubh.chitti.notifications

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings

object ChittiCallBattery {
  private const val PREFS = "chitti-calls"
  private const val ASKED = "battery-asked"

  internal fun needed(maker: String, unrestricted: Boolean, restricted: Boolean) =
    !unrestricted && (restricted || !maker.equals("Google", ignoreCase = true))

  fun ask(context: Context): Boolean {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (prefs.getBoolean(ASKED, false)) return false
    val power = context.getSystemService(PowerManager::class.java)
    val activity = context.getSystemService(ActivityManager::class.java)
    return needed(
      Build.MANUFACTURER,
      power.isIgnoringBatteryOptimizations(context.packageName),
      Build.VERSION.SDK_INT >= 28 && activity.isBackgroundRestricted,
    )
  }

  fun asked(context: Context) =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(ASKED, true).apply()

  @SuppressLint("BatteryLife")
  fun open(context: Context) = context.startActivity(
    Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
  )
}
