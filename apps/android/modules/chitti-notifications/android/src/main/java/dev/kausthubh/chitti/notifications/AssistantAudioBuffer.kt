package dev.kausthubh.chitti.notifications

import java.io.ByteArrayOutputStream

internal class AssistantAudioBuffer(
  private val leadBytes: Int = 24_000 * 2 / 5,
  private val limitBytes: Int = 24_000 * 2 * 20,
) {
  private var lead = ByteArray(leadBytes)
  private var leadSize = 0
  private var leadOffset = 0
  private var captured: ByteArrayOutputStream? = null
  private var finished = false

  @Synchronized
  fun record(bytes: ByteArray, length: Int): Boolean {
    if (finished) return false
    val active = captured
    if (active != null) {
      val remaining = limitBytes - active.size()
      active.write(bytes, 0, minOf(remaining, length))
      return active.size() < limitBytes
    }
    for (index in 0 until length) {
      lead[leadOffset] = bytes[index]
      leadOffset = (leadOffset + 1) % lead.size
      leadSize = minOf(lead.size, leadSize + 1)
    }
    return true
  }

  @Synchronized
  fun speechStarted() {
    if (finished || captured != null) return
    captured = ByteArrayOutputStream().apply {
      val start = (leadOffset - leadSize + lead.size) % lead.size
      val first = minOf(leadSize, lead.size - start)
      write(lead, start, first)
      write(lead, 0, leadSize - first)
    }
    lead = ByteArray(0)
  }

  @Synchronized
  fun take(): ByteArray? {
    finished = true
    lead = ByteArray(0)
    val audio = captured?.toByteArray()
    captured = null
    return audio
  }

  @Synchronized
  fun discard() {
    finished = true
    lead = ByteArray(0)
    captured = null
  }
}
