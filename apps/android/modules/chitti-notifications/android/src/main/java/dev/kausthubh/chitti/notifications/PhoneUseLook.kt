package dev.kausthubh.chitti.notifications

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import org.json.JSONObject

internal class PhoneUseLook(shades: JSONObject, val dark: Boolean) {
  val face = shade(shades, "face")
  val bg = shade(shades, "bg")
  val ink = shade(shades, "ink")
  val ink3 = shade(shades, "ink3")
  val hearing = shade(shades, "ok")
  val edge = if (dark) Color.argb(22, 255, 255, 255) else Color.argb(20, 0, 0, 0)

  private fun shade(shades: JSONObject, name: String) = faceColor(shades.getString(name)) ?: Color.GRAY

  companion object {
    private const val PREFS = "chitti-look"

    fun choose(context: Context, theme: String) =
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("theme", theme).apply()

    fun of(context: Context, both: JSONObject): PhoneUseLook {
      val dark = when (context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("theme", "light")) {
        "dark" -> true
        "system" -> context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        else -> false
      }
      return PhoneUseLook(both.getJSONObject(if (dark) "dark" else "light"), dark)
    }
  }
}

internal fun workWords(type: String, on: String, percent: Int): String {
  val name = on.substringBefore(" · ").trim()
  return when (type) {
    "open" -> if (name.isEmpty()) "Opening a link" else "Opening $name"
    "tap", "double_tap" -> if (name.isEmpty()) "Tapping" else "Tapping $name"
    "long_press" -> if (name.isEmpty()) "Holding" else "Holding $name"
    "type" -> "Typing"
    "set" -> if (name.isEmpty()) "Setting to $percent%" else "Setting $name to $percent%"
    "enter" -> "Pressing Enter"
    "scroll" -> "Scrolling"
    "swipe" -> "Swiping"
    "back" -> "Going back"
    "home" -> "Going home"
    "wait" -> if (name.isEmpty()) "Waiting" else "Waiting for $name"
    else -> "Working"
  }
}
