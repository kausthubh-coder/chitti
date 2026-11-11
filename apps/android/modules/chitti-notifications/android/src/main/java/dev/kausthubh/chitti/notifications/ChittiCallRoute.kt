package dev.kausthubh.chitti.notifications

import android.media.AudioDeviceInfo

object ChittiCallRoute {
  fun pick(available: List<Int>, speaker: Boolean): Int? {
    val wanted = if (speaker) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
    return available.firstOrNull { it == wanted }
  }
}
