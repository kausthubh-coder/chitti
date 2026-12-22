package dev.kausthubh.chitti.notifications

import android.media.AudioDeviceInfo

object ChittiCallRoute {
  private val ORDER = listOf(
    AudioDeviceInfo.TYPE_BLE_HEADSET,
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
    AudioDeviceInfo.TYPE_WIRED_HEADSET,
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
    AudioDeviceInfo.TYPE_USB_HEADSET,
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE,
  )

  fun pick(available: List<Int>): Int? = ORDER.firstOrNull { it in available }
}
