package dev.kausthubh.chitti.notifications

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Point
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import android.view.Display
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import android.view.accessibility.AccessibilityWindowInfo
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.math.max
import kotlin.math.min

internal object PhoneUse {
  private class StepFailed(message: String) : Exception(message)
  private class Private(packages: List<String>, name: String) {
    private val packages = packages.map { it.lowercase() }
    private val name = Regex(name)
    fun covers(app: String) = app.lowercase().let { id -> packages.any { id == it || id.startsWith("$it.") } || name.containsMatchIn(id) }
  }

  private const val PICTURE_SIDE = 1280
  private const val LINES = 220
  private const val BUDGET_MS = 26_000L
  private const val TIMING = "ChittiPhoneUse"
  private const val APPEAR_MS = 6_000L
  private const val STILL_MS = 250L
  private const val SETTLE_MS = 900L
  private const val STEP_STILL_MS = 120L
  private const val STEP_SETTLE_MS = 900L
  private const val FEW_LINES = 4
  private const val DRAWN_MS = 3_000L
  private const val TALKING_MS = 10_000L
  private const val NOT_MOVING_MS = 2_500L
  private const val VOICE_ENDS_MS = 12_000L
  private const val CAPTIONS_MS = 150L
  private const val FINISHED_MS = 1_400L
  private const val SERVICE_STARTS_MS = 3_000L
  private const val TURNED_OFF = "Chitti is off in Android's Accessibility settings."
  private const val NOT_STARTED = "Chitti is on in Android's Accessibility settings, but Android hasn't started it. He has to turn it off and on again there."
  private const val HE_IS_TALKING = "He opened the assistant and may be telling you something. Wait for his message."
  private const val HIDDEN = "Android hides this window from Chitti, like a permission question. He has to answer it himself."
  private const val CALLED_OFF = "This was called off."
  private const val STOPPED = "He pressed Stop on his phone. Don't go on unless he asks."

  private val main = Handler(Looper.getMainLooper())
  private val refs = HashMap<String, SeenLine>()
  private var lastRef = 0
  @Volatile private var botId: String? = null
  private var botName = "Chitti"
  @Volatile private var stopped = false
  @Volatile private var hold = ""
  @Volatile internal var request: String? = null
  @Volatile private var calledOff: String? = null
  private val halted get() = stopped || (request != null && calledOff == request)
  private var bar: PhoneUseBar? = null
  private var barFor: String? = null
  private val sound = PhoneUseVoice()
  private var voice: Int? = null

  fun apps(context: Context, query: String): JSONArray = JSONArray(
    launchable(context).filter { it.first.contains(query, true) }.sortedBy { it.first.lowercase() }
      .map { (name, id) -> JSONObject().put("name", name).put("package", id) },
  )

  fun run(context: Context, action: String, args: JSONObject, bot: String): JSONObject {
    val allowed = ChittiPhone.missing(context, "apps") == null
    if (allowed) waitFor(SERVICE_STARTS_MS) { ChittiControlService.running != null }
    val service = ChittiControlService.running ?: throw PhoneDenied("permission", if (allowed) NOT_STARTED else TURNED_OFF)
    if (context.getSystemService(KeyguardManager::class.java).isKeyguardLocked ||
      !context.getSystemService(PowerManager::class.java).isInteractive
    ) throw PhoneDenied("failed", "it's locked. He has to unlock it first.")
    begin(service, bot, args)
    haltIfTold()
    val rule = args.getJSONObject("privateApps")
    val listed = rule.getJSONArray("packages")
    val hand = Hand(service, Private((0 until listed.length()).map(listed::getString), rule.getString("name")))
    try {
      if (action != "look") return hand.act(args.getJSONArray("steps").objects())
      working("Looking at the screen")
      return hand.screen(args.optBoolean("picture"))
    } finally {
      working(null)
    }
  }

  private fun begin(service: ChittiControlService, bot: String, args: JSONObject) {
    val sheet = ChittiAssistantActivity.open
    val use = args.getString("hold")
    if (use != hold) {
      hold = use
      stopped = false
    }
    if (stopped) throw PhoneDenied("failed", STOPPED)
    if (botId == null) service.listen(true)
    else if (!sheetGone()) throw PhoneDenied("failed", HE_IS_TALKING)
    val first = botId == null
    botId = bot
    botName = args.optString("botName", bot)
    onMain { showBar(service, bot, args.getJSONObject("look")) }
    if (first && sheet != null) stepAside(sheet)
  }

  private fun showBar(service: ChittiControlService, bot: String, look: JSONObject) {
    if (barFor != bot) hideBar(keepVoice = true)
    if (bar == null) {
      bar = PhoneUseBar(service, PhoneUseLook.of(service, look), botName, sound, ::pressed) { endVoice(service.applicationContext) }
      barFor = bot
      ChittiCalls.workLevel = { sound.heard(it, SystemClock.elapsedRealtime()) }
    }
    bar?.work(null)
  }

  private fun working(words: String?) {
    main.post { if (botId != null) bar?.work(words) }
  }

  fun sheetShown(on: Boolean) {
    bar?.hidden(on)
  }

  private fun sheetGone() = waitFor(TALKING_MS) { halted || ChittiAssistantActivity.open == null }

  private fun stepAside(sheet: ChittiAssistantActivity) {
    onMain { voice = sheet.speech.keepBesideWork(sheet) }
    if (voice != null) waitFor(4_000) { ChittiCalls.state.ongoing || ChittiCalls.state.generation != voice }
    onMain {
      sheet.finish()
      @Suppress("DEPRECATION")
      sheet.overridePendingTransition(0, android.R.anim.fade_out)
    }
    waitFor(2_000) { ChittiAssistantActivity.open == null }
  }

  fun callOff(id: String) {
    if (request == id) calledOff = id
  }

  private fun haltIfTold() {
    if (stopped) throw PhoneDenied("failed", STOPPED)
    if (halted) throw PhoneDenied("failed", CALLED_OFF)
  }

  private fun pressed() {
    val app = ChittiControlService.running?.applicationContext ?: return
    val bot = botId
    if (bot == null) return endVoice(app)
    stopped = true
    Thread { ChittiNotifications.command(app, JSONObject().put("type", "turn.stop").put("botId", bot)) }.start()
  }

  fun finished(context: Context) {
    if (botId == null) return
    val cut = stopped || calledOff != null
    calledOff = null
    botId = null
    refs.clear()
    ChittiControlService.running?.listen(false)
    onMain {
      if (talking()) {
        listenUntilQuiet(context.applicationContext, SystemClock.elapsedRealtime(), ChittiCalls.state)
      } else if (cut) hideBar() else {
        bar?.finished()
        main.postDelayed({ if (botId == null && !talking()) hideBar() }, FINISHED_MS)
      }
    }
  }

  fun serviceGone() {
    main.post { hideBar() }
  }

  private fun talking() = voice != null && voice == ChittiCalls.state.generation

  private fun showVoice(now: ChittiCalls.State) {
    val thinks = now.voice == "thinking"
    val words = when (sound.turn(SystemClock.elapsedRealtime())) {
      PhoneUseVoice.Turn.HIM -> "You"
      PhoneUseVoice.Turn.BOT -> botName
      PhoneUseVoice.Turn.NOBODY -> if (thinks) "Thinking" else "Listening"
    }
    bar?.listen(words, now.asked, now.answer, thinks)
  }

  private fun listenUntilQuiet(context: Context, since: Long, before: ChittiCalls.State) {
    showVoice(ChittiCalls.state)
    main.postDelayed({
      val now = ChittiCalls.state
      when {
        botId != null -> {}
        !talking() -> hideBar()
        now.voice != "listening" || now != before ->
          listenUntilQuiet(context, SystemClock.elapsedRealtime(), now)
        SystemClock.elapsedRealtime() - since >= VOICE_ENDS_MS -> endVoice(context)
        else -> listenUntilQuiet(context, since, now)
      }
    }, CAPTIONS_MS)
  }

  private fun endVoice(context: Context) {
    voice?.let { ChittiCalls.end(context, it) }
    hideBar()
  }

  private fun hideBar(keepVoice: Boolean = false) {
    if (!keepVoice) voice = null
    ChittiCalls.workLevel = null
    bar?.leave()
    bar = null
    barFor = null
  }

  private fun launchable(context: Context): List<Pair<String, String>> {
    val packages = context.packageManager
    return packages.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
      .map { it.loadLabel(packages).toString() to it.activityInfo.packageName }.distinct()
  }

  private fun onMain(work: () -> Unit) {
    val done = CompletableFuture<Unit>()
    main.post {
      try {
        done.complete(work())
      } catch (error: Throwable) {
        done.completeExceptionally(error)
      }
    }
    done.get(5, TimeUnit.SECONDS)
  }

  private fun waitFor(ms: Long, ready: () -> Boolean): Boolean {
    val until = SystemClock.elapsedRealtime() + ms
    while (!ready()) {
      if (SystemClock.elapsedRealtime() >= until) return false
      Thread.sleep(30)
    }
    return true
  }

  private class Hand(private val service: ChittiControlService, private val private: Private) {
    private val bounds = service.getSystemService(WindowManager::class.java).currentWindowMetrics.bounds
    private val scale = min(1f, PICTURE_SIDE / max(bounds.width(), bounds.height()).toFloat())

    fun act(steps: List<JSONObject>): JSONObject {
      val until = SystemClock.elapsedRealtime() + BUDGET_MS
      var done = 0
      var problem: String? = null
      for (step in steps) {
        problem = when {
          halted -> CALLED_OFF
          SystemClock.elapsedRealtime() > until -> "That took too long, so the rest didn't run."
          !sheetGone() -> HE_IS_TALKING
          else -> try {
            val from = SystemClock.elapsedRealtime()
            if (done > 0) settle(STEP_STILL_MS, STEP_SETTLE_MS)
            working(wordsFor(step))
            take(step)
            Log.i(TIMING, "${step.getString("type")} ${SystemClock.elapsedRealtime() - from}ms")
            null
          } catch (failed: StepFailed) {
            failed.message
          }
        }
        if (problem != null) break
        done++
      }
      haltIfTold()
      return screen(false).apply {
        put("done", done)
        if (problem != null) put("problem", problem)
      }
    }

    fun screen(picture: Boolean): JSONObject {
      val from = SystemClock.elapsedRealtime()
      settle(STILL_MS, SETTLE_MS)
      var closed: String? = null
      var lines = emptyList<SeenLine>()
      waitFor(DRAWN_MS) {
        closed = offLimits()
        lines = if (closed == null) lines() else emptyList()
        halted || closed != null || lines.isNotEmpty()
      }
      refs.clear()
      val window = front()
      val front = window?.root?.packageName?.toString()
      val out = JSONObject().put("app", nameOf(front)).put("package", front ?: "unknown").put("keyboard", keyboard())
      if (closed != null) return out.put("lines", JSONArray()).put("problem", closed)
      if (window != null && front == null) out.put("problem", HIDDEN)
      out.put("more", lines.size > LINES).put("lines", JSONArray(lines.take(LINES).map { line ->
        JSONObject().put("role", line.role).put("text", line.text.take(1_000)).put("states", JSONArray(line.states)).apply {
          if (line.value != null) put("value", line.value.take(1_000))
          if (line.usable && line.node != null) put("ref", "e${++lastRef}".also { refs[it] = line })
        }
      }))
      if (picture || lines.count { it.text.isNotBlank() } < FEW_LINES) {
        val shot = shoot()
        if (shot == null) out.put("noPicture", "This app doesn't allow pictures of its screen.") else out.put("picture", shot)
      }
      Log.i(TIMING, "screen ${lines.size} lines ${SystemClock.elapsedRealtime() - from}ms")
      return out
    }

    private fun wordsFor(step: JSONObject): String {
      val named = when (step.getString("type")) {
        "open" -> step.optString("app").let { app -> if (app.isEmpty()) "" else runCatching { pick(app).first }.getOrDefault(app) }
        "wait" -> step.getString("text")
        else -> refs[step.optString("ref")]?.text ?: step.optString("name")
      }
      return workWords(step.getString("type"), named, step.optInt("percent"))
    }

    private fun take(step: JSONObject) {
      val type = step.getString("type")
      if (type !in setOf("open", "back", "home")) offLimits()?.let { throw StepFailed(it) }
      when (type) {
        "open" -> open(step)
        "tap" -> if (step.has("x")) press(point(step), 60) else tap(locate(step))
        "long_press" -> if (step.has("x")) press(point(step), 700) else longPress(locate(step))
        "double_tap" -> (if (step.has("x")) point(step) else center(locate(step))).let { press(it, 40, 2) }
        "type" -> type(step)
        "set" -> slide(locate(step), step.getInt("percent"))
        "enter" -> enter()
        "scroll" -> scroll(step)
        "swipe" -> swipe(point(step), point(step.getJSONObject("to")), 300)
        "back" -> service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
        "home" -> service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
        "wait" -> {
          var shown = false
          waitFor(10_000) {
            shown = matching(lines(), step.getString("text")).isNotEmpty()
            shown || halted || ChittiAssistantActivity.open != null
          }
          if (!shown) throw StepFailed(if (ChittiAssistantActivity.open != null) HE_IS_TALKING else "It didn't show up within 10 seconds.")
        }
        else -> throw StepFailed("This version of Chitti can't $type. Update the app.")
      }
    }

    private fun open(step: JSONObject) {
      val url = step.optString("url")
      val before = front()?.root?.packageName
      val intent: Intent
      var target: String? = null
      if (url.isNotEmpty()) {
        val host = Uri.parse(url).host
        if (ChittiNotifications.servers(service).any { Uri.parse(it).host.equals(host, true) })
          throw StepFailed("That's Chitti itself.")
        intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)
        intent.resolveActivity(service.packageManager)?.packageName?.let(::closed)?.let { throw StepFailed(it) }
      } else {
        val app = pick(step.getString("app"))
        closed(app.second)?.let { throw StepFailed(it) }
        target = app.second
        intent = service.packageManager.getLaunchIntentForPackage(app.second) ?: throw StepFailed("${app.first} can't be opened.")
      }
      try {
        service.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (_: Exception) {
        throw StepFailed(if (target == null) "No app on his phone opens that link." else "Android couldn't open it.")
      }
      val from = SystemClock.elapsedRealtime()
      waitFor(8_000) {
        val now = front()?.root?.packageName
        now != null && (now == target || now != before || SystemClock.elapsedRealtime() - max(from, service.changedAt) >= NOT_MOVING_MS)
      }
    }

    private fun pick(name: String): Pair<String, String> {
      val all = launchable(service)
      val exact = all.filter { it.first.equals(name.trim(), true) || it.second.equals(name.trim(), true) }
      val found = exact.ifEmpty { all.filter { it.first.contains(name.trim(), true) } }
      if (found.isEmpty()) throw StepFailed("No app on his phone is called $name.")
      if (found.size > 1) throw StepFailed("Several apps match: ${found.take(8).joinToString { "${it.first} (${it.second})" }}. Use the package name.")
      return found.single()
    }

    private fun locate(step: JSONObject): AccessibilityNodeInfo {
      val ref = step.optString("ref")
      if (ref.isNotEmpty()) {
        val node = refs[ref]?.node
        if (node == null || !node.refresh() || !node.isVisibleToUser) throw StepFailed("$ref isn't on the screen anymore. Use the refs below.")
        return node
      }
      val name = step.getString("name")
      var found = emptyList<SeenLine>()
      waitFor(APPEAR_MS) { found = matching(lines(), name); halted || found.isNotEmpty() }
      if (found.isEmpty()) throw StepFailed("Nothing on the screen says that.")
      if (found.size > 1) throw StepFailed("${found.size} things say that. Use a ref from below.")
      return found.single().node ?: throw StepFailed("Nothing on the screen says that.")
    }

    private fun tap(node: AccessibilityNodeInfo) {
      if (!node.isEnabled) throw StepFailed("It's greyed out.")
      val target = generateSequence(node) { it.parent }.take(6).firstOrNull { it.isClickable }
      val at = center(node)
      main.post { bar?.touching(at) }
      if (target?.performAction(AccessibilityNodeInfo.ACTION_CLICK) != true) press(at, 60)
    }

    private fun longPress(node: AccessibilityNodeInfo) {
      val target = generateSequence(node) { it.parent }.take(6).firstOrNull { it.isLongClickable }
      val at = center(node)
      main.post { bar?.touching(at) }
      if (target?.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK) != true) press(at, 700)
    }

    private fun type(step: JSONObject) {
      val target = if (step.has("ref") || step.has("name")) locate(step) else null
      var field = target?.takeIf { it.isEditable }
      if (field == null) {
        if (target != null) tap(target)
        waitFor(3_000) { field = focused(); field != null }
      }
      val into = field ?: throw StepFailed("No text field is ready. Tap one first.")
      if (into.isPassword) throw StepFailed("That's a password field. He types passwords himself.")
      into.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
      val text = Bundle().apply {
        putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, step.getString("text"))
      }
      if (!into.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, text)) throw StepFailed("This field doesn't take typed text.")
    }

    private fun slide(node: AccessibilityNodeInfo, percent: Int) {
      val range = node.rangeInfo ?: throw StepFailed("That isn't a slider.")
      val to = Bundle().apply {
        putFloat(AccessibilityNodeInfo.ACTION_ARGUMENT_PROGRESS_VALUE, range.min + (range.max - range.min) * percent / 100)
      }
      if (!node.performAction(AccessibilityAction.ACTION_SET_PROGRESS.id, to)) throw StepFailed("This slider can't be set. Swipe it instead.")
    }

    private fun enter() {
      val field = focused() ?: throw StepFailed("No text field is in use.")
      if (!field.performAction(AccessibilityAction.ACTION_IME_ENTER.id)) throw StepFailed("This field has no Search, Go or Send key.")
    }

    private fun focused() = service.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable }

    private fun scroll(step: JSONObject) {
      val direction = step.optString("direction", "down")
      val sideways = direction == "left" || direction == "right"
      val wanted = when (direction) {
        "up" -> listOf(AccessibilityAction.ACTION_SCROLL_UP, AccessibilityAction.ACTION_SCROLL_BACKWARD)
        "left" -> listOf(AccessibilityAction.ACTION_SCROLL_LEFT)
        "right" -> listOf(AccessibilityAction.ACTION_SCROLL_RIGHT)
        else -> listOf(AccessibilityAction.ACTION_SCROLL_DOWN, AccessibilityAction.ACTION_SCROLL_FORWARD)
      }
      val from = if (step.has("ref")) locate(step) else null
      var lists = emptyList<AccessibilityNodeInfo>()
      var moved = false
      waitFor(1_500) {
        lists = if (from != null) generateSequence(from) { it.parent }.filter { it.isScrollable }.toList()
          else apps().flatMap { scrollables(it) }.sortedByDescending { area(it) }
        moved = lists.any { list -> wanted.firstOrNull { it in list.actionList }?.let { list.performAction(it.id) } == true }
        moved || (sideways && lists.isNotEmpty())
      }
      if (moved) return
      if (lists.any { !sideways || it.actionList.any { action -> action in wanted } })
        throw StepFailed("It's already at the end.")
      val box = lists.firstOrNull()?.let(::box) ?: bounds
      val (dx, dy) = when (direction) {
        "up" -> 0 to box.height() / 4
        "left" -> box.width() / 4 to 0
        "right" -> -box.width() / 4 to 0
        else -> 0 to -box.height() / 4
      }
      swipe(Point(box.centerX() - dx, box.centerY() - dy), Point(box.centerX() + dx, box.centerY() + dy), 350)
    }

    private fun scrollables(root: AccessibilityNodeInfo): List<AccessibilityNodeInfo> {
      val found = mutableListOf<AccessibilityNodeInfo>()
      val queue = ArrayDeque(listOf(root))
      var left = 2_000
      while (queue.isNotEmpty() && left-- > 0) {
        val node = queue.removeFirst()
        if (!node.isVisibleToUser) continue
        if (node.isScrollable) found += node
        for (index in 0 until node.childCount) node.getChild(index)?.let(queue::addLast)
      }
      return found
    }

    private fun point(at: JSONObject) = Point((at.getInt("x") / scale).toInt(), (at.getInt("y") / scale).toInt())
    private fun box(node: AccessibilityNodeInfo) = Rect().also(node::getBoundsInScreen)
    private fun area(node: AccessibilityNodeInfo) = box(node).let { it.width().toLong() * it.height() }
    private fun center(node: AccessibilityNodeInfo) = box(node).let { Point(it.centerX(), it.centerY()) }

    private fun press(at: Point, ms: Long, times: Int = 1) =
      gesture(Path().apply { moveTo(at.x.toFloat(), at.y.toFloat()) }, ms, at, times)

    private fun swipe(from: Point, to: Point, ms: Long) = gesture(
      Path().apply { moveTo(from.x.toFloat(), from.y.toFloat()); lineTo(to.x.toFloat(), to.y.toFloat()) }, ms, from,
    )

    private fun gesture(path: Path, ms: Long, start: Point, times: Int = 1) {
      if (!bounds.contains(start.x, start.y)) throw StepFailed("That spot is off the screen.")
      var under: AccessibilityWindowInfo? = null
      waitFor(1_500) {
        under = service.windows.filter { it.type != AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY }
          .firstOrNull { window -> Rect().also(window::getBoundsInScreen).contains(start.x, start.y) }
        under != null
      }
      val owner = under?.root?.packageName?.toString()
      if (under == null || under?.type == AccessibilityWindowInfo.TYPE_SYSTEM || owner == service.packageName)
        throw StepFailed("That spot belongs to Android or Chitti, not to the app.")
      onMain {
        bar?.touchable(false)
        bar?.touching(start)
      }
      try {
        Thread.sleep(40)
        val done = CompletableFuture<Boolean>()
        val sent = service.dispatchGesture(
          GestureDescription.Builder().apply {
            repeat(times) { addStroke(GestureDescription.StrokeDescription(path, it * 120L, ms)) }
          }.build(),
          object : AccessibilityService.GestureResultCallback() {
            override fun onCompleted(gesture: GestureDescription) { done.complete(true) }
            override fun onCancelled(gesture: GestureDescription) { done.complete(false) }
          },
          main,
        )
        if (!sent || !runCatching { done.get(5, TimeUnit.SECONDS) }.getOrDefault(false))
          throw StepFailed("Android dropped the touch. He may have been touching the screen.")
      } finally {
        onMain { bar?.touchable(true) }
      }
    }

    private fun appWindows() = service.windows.filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION && !it.isInPictureInPictureMode }
    private fun front() = appWindows().let { all -> all.firstOrNull { it.isActive } ?: all.firstOrNull() }
    private fun apps() = appWindows().mapNotNull { it.root }
    private fun lines() = linesOf(apps().filter { it.packageName != service.packageName }.map(::readNodes))
    private fun keyboard() = service.windows.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }

    private fun closed(app: String): String? = when {
      app == service.packageName -> "That's Chitti itself. Open the app you need."
      private.covers(app) -> "${nameOf(app)} is a bank, password or sign-in app. Chitti doesn't read or touch it, so he does that part himself."
      else -> null
    }

    private fun offLimits(): String? {
      val open = apps()
      open.firstNotNullOfOrNull { root -> root.packageName?.toString()?.let(::closed) }?.let { return it }
      val hosts = ChittiNotifications.servers(service).mapNotNull { Uri.parse(it).host }
      val onChitti = hosts.any { host -> open.any { it.findAccessibilityNodeInfosByText(host).isNotEmpty() } }
      return if (onChitti) "That's Chitti itself. Open the app you need." else null
    }

    private fun nameOf(app: String?): String {
      if (app == null) return "Unknown app"
      return try {
        service.packageManager.run { getApplicationLabel(getApplicationInfo(app, 0)).toString() }
      } catch (_: PackageManager.NameNotFoundException) {
        app
      }
    }

    private fun settle(still: Long, most: Long) {
      val from = SystemClock.elapsedRealtime()
      waitFor(most) { SystemClock.elapsedRealtime() - max(from, service.changedAt) >= still }
    }

    private fun shoot(): String? {
      onMain { bar?.visible(false) }
      try {
        Thread.sleep(80)
        val shot = CompletableFuture<Bitmap?>()
        service.takeScreenshot(Display.DEFAULT_DISPLAY, { it.run() }, object : AccessibilityService.TakeScreenshotCallback {
          override fun onSuccess(result: AccessibilityService.ScreenshotResult) {
            result.hardwareBuffer.use { buffer ->
              shot.complete(Bitmap.wrapHardwareBuffer(buffer, result.colorSpace)?.copy(Bitmap.Config.ARGB_8888, false))
            }
          }

          override fun onFailure(errorCode: Int) { shot.complete(null) }
        })
        val full = runCatching { shot.get(5, TimeUnit.SECONDS) }.getOrNull() ?: return null
        val small = Bitmap.createScaledBitmap(full, (full.width * scale).toInt(), (full.height * scale).toInt(), true)
        return ByteArrayOutputStream().use { out ->
          small.compress(Bitmap.CompressFormat.JPEG, 72, out)
          Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        }
      } finally {
        onMain { bar?.visible(true) }
      }
    }
  }
}
