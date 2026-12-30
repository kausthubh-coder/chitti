package dev.kausthubh.chitti.notifications

import android.view.accessibility.AccessibilityNodeInfo

internal class Seen(
  val role: String,
  val text: String? = null,
  val hint: String? = null,
  val id: String? = null,
  val states: List<String> = emptyList(),
  val usable: Boolean = false,
  val field: Boolean = false,
  val secret: Boolean = false,
  val children: List<Seen> = emptyList(),
  val node: AccessibilityNodeInfo? = null,
)

internal data class SeenLine(
  val role: String,
  val text: String,
  val value: String? = null,
  val states: List<String> = emptyList(),
  val usable: Boolean = false,
  val node: AccessibilityNodeInfo? = null,
)

private const val LABEL = 200
private const val NODES = 3000

internal fun linesOf(roots: List<Seen>): List<SeenLine> {
  val lines = mutableListOf<SeenLine>()
  fun say(text: String, node: AccessibilityNodeInfo?) {
    if (lines.lastOrNull()?.text != text) lines += SeenLine("text", text, node = node)
  }
  fun plainWords(seen: Seen): List<Seen> = seen.children.flatMap { child ->
    if (child.usable || child.field || child.secret) emptyList()
    else listOfNotNull(child.takeIf { it.text != null }) + plainWords(child)
  }
  fun usableInside(seen: Seen): List<Seen> = seen.children.flatMap { child ->
    if (child.usable || child.field || child.secret) listOf(child) else usableInside(child)
  }
  fun visit(seen: Seen) {
    when {
      seen.secret -> lines += SeenLine(
        "password field", seen.hint.orEmpty(),
        states = seen.states + if (seen.text.isNullOrEmpty()) "empty" else "filled", usable = true, node = seen.node,
      )
      seen.field -> lines += SeenLine(
        "field", seen.hint ?: seen.id.orEmpty(), seen.text?.takeIf { it != seen.hint }, seen.states, true, seen.node,
      )
      seen.usable -> {
        val inside = usableInside(seen)
        val words = if (seen.text == null) plainWords(seen) else emptyList()
        val label = StringBuilder(seen.text.orEmpty())
        val rest = words.dropWhile { word ->
          val fits = label.isEmpty() || label.length + word.text!!.length <= LABEL
          if (fits) label.append(if (label.isEmpty()) "" else " · ").append(word.text)
          fits
        }
        if (label.isNotEmpty() || inside.isEmpty())
          lines += SeenLine(seen.role, label.ifEmpty { seen.id.orEmpty() }.toString(), null, seen.states, true, seen.node)
        rest.forEach { say(it.text!!, it.node) }
        inside.forEach(::visit)
      }
      else -> {
        seen.text?.let { say(it, seen.node) }
        seen.children.forEach(::visit)
      }
    }
  }
  roots.forEach(::visit)
  return lines
}

internal fun matching(lines: List<SeenLine>, name: String): List<SeenLine> {
  val want = name.trim()
  val exact = lines.filter { it.text.equals(want, true) || it.value.equals(want, true) }
  val found = exact.ifEmpty { lines.filter { it.text.contains(want, true) || it.value?.contains(want, true) == true } }
  return found.filter { it.usable }.ifEmpty { found }
}

internal fun idWords(id: String?): String? =
  id?.substringAfterLast('/')?.replace('_', ' ')?.replace(Regex("(?<=[a-z])(?=[A-Z])"), " ")?.lowercase()?.takeIf { it.isNotBlank() }

internal fun roleOf(className: String?, described: String?): String = described?.lowercase() ?: when (className?.substringAfterLast('.')) {
  "Button", "ImageButton", "MaterialButton", "FloatingActionButton" -> "button"
  "Switch", "SwitchCompat", "ToggleButton" -> "switch"
  "CheckBox" -> "checkbox"
  "RadioButton" -> "radio"
  "SeekBar" -> "slider"
  "Spinner" -> "dropdown"
  else -> "item"
}

internal fun readNodes(root: AccessibilityNodeInfo): Seen {
  var left = NODES
  fun words(text: CharSequence?) = text?.toString()?.trim()?.takeIf { it.isNotEmpty() }
  fun read(node: AccessibilityNodeInfo): Seen? {
    if (left-- <= 0 || !node.isVisibleToUser) return null
    val field = node.isEditable && !node.isPassword
    val range = node.rangeInfo?.takeIf { AccessibilityNodeInfo.AccessibilityAction.ACTION_SET_PROGRESS in node.actionList && it.max > it.min }
    val usable = node.isClickable || node.isLongClickable || node.isCheckable || range != null
    val said = if (field || node.isPassword) words(node.text).takeUnless { node.isShowingHintText }
      else words(node.contentDescription) ?: words(node.text)
    return Seen(
      role = roleOf(node.className?.toString(), words(node.extras.getCharSequence(ROLE))),
      text = said,
      hint = words(node.hintText) ?: words(node.contentDescription),
      id = idWords(node.viewIdResourceName),
      states = listOfNotNull(
        if (node.isCheckable) if (node.isChecked) "on" else "off" else null,
        range?.let { "at ${((it.current - it.min) * 100 / (it.max - it.min)).toInt()}%" },
        "selected".takeIf { node.isSelected },
        "focused".takeIf { field && node.isFocused },
        "greyed-out".takeIf { !node.isEnabled },
      ),
      usable = usable,
      field = field,
      secret = node.isPassword,
      children = (0 until node.childCount).mapNotNull { index -> node.getChild(index)?.let(::read) },
      node = node,
    )
  }
  return read(root) ?: Seen("item")
}

private const val ROLE = "AccessibilityNodeInfo.roleDescription"
