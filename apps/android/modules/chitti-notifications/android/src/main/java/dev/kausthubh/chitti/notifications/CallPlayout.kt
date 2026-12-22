package dev.kausthubh.chitti.notifications

internal class CallPlayout {
  private class Frame(val position: Long, val pcm: ShortArray)

  private val queue = ArrayDeque<Frame>()
  private val marks = ArrayDeque<Pair<Long, Long>>()
  private var queued = 0
  private var written = 0L
  private var sounding = false
  private var dry = 0

  var gaps = 0
    private set
  var dropped = 0
    private set

  @Synchronized
  fun offer(position: Long, pcm: ShortArray) {
    if (pcm.isEmpty()) return
    queue.addLast(Frame(position, pcm))
    queued += pcm.size
    while (queued > MOST_QUEUED && queue.size > 1) {
      queued -= queue.removeFirst().pcm.size
      dropped++
    }
  }

  @Synchronized
  fun take(): ShortArray {
    val frame = queue.removeFirstOrNull()
    if (frame == null) {
      if (sounding || dry > 0) dry += FRAME
      sounding = false
      written += FRAME
      return ShortArray(FRAME)
    }
    if (dry in 1 until LONGEST_GAP) gaps++
    dry = 0
    queued -= frame.pcm.size
    written += frame.pcm.size
    marks.addLast(written to frame.position)
    sounding = frame.pcm.last().toInt() != 0
    return frame.pcm
  }

  @Synchronized
  fun playedAt(head: Long): Long? {
    var position: Long? = null
    while (marks.isNotEmpty() && marks.first().first <= head) position = marks.removeFirst().second
    return position
  }

  @Synchronized
  fun clear() {
    queue.clear()
    marks.clear()
    queued = 0
    written = 0
    sounding = false
    dry = 0
  }

  companion object {
    const val RATE = 24_000
    const val FRAME = 480
    const val LONGEST_GAP = RATE / 2
    const val MOST_QUEUED = RATE * 6 / 10
  }
}
