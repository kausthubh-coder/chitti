package dev.kausthubh.chitti.notifications

import kotlin.random.Random

internal class CallLifetime {
  enum class Attach { OPEN_PEER, KEEP_PEER }
  private enum class Owner { NONE, SHEET, STARTING_CALL, CONTINUING_ASSISTANT, SERVICE }
  class Deadline(val ms: Long, val message: String)

  @Volatile var generation = Random.nextInt(1, Int.MAX_VALUE / 2)
    private set
  private var owner = Owner.NONE
  var deadline: Deadline? = null
    private set
  val active get() = owner != Owner.NONE
  val usesService get() = active && owner != Owner.SHEET

  fun begin(assistant: Boolean): Int {
    check(!active)
    generation++
    owner = if (assistant) Owner.SHEET else Owner.STARTING_CALL
    deadline = Deadline(60_000, "The call didn't connect.")
    return generation
  }

  fun keepTalking(id: Int): Boolean {
    if (id != generation || owner != Owner.SHEET) return false
    owner = Owner.CONTINUING_ASSISTANT
    return true
  }

  fun awaitingService(id: Int) =
    id == generation && (owner == Owner.STARTING_CALL || owner == Owner.CONTINUING_ASSISTANT)

  fun serviceReady(id: Int): Attach? {
    if (!awaitingService(id)) return null
    val next = if (owner == Owner.STARTING_CALL) Attach.OPEN_PEER else Attach.KEEP_PEER
    owner = Owner.SERVICE
    return next
  }

  fun connected(id: Int) {
    if (id == generation) deadline = null
  }

  @Synchronized
  fun postPeerChange(id: Int, post: () -> Unit) {
    if (id == generation) post()
  }

  fun disconnected(id: Int): Boolean {
    if (!active || id != generation || deadline != null) return false
    deadline = Deadline(30_000, "The call dropped.")
    return true
  }

  @Synchronized
  fun finish(id: Int, sheetOnly: Boolean = false): Boolean {
    if (id != generation || !active || (sheetOnly && owner != Owner.SHEET)) return false
    generation++
    owner = Owner.NONE
    deadline = null
    return true
  }
}

internal fun canRunOngoingAudio(assistant: Boolean, visible: Boolean, notifications: Boolean) =
  notifications || (visible && !assistant)
