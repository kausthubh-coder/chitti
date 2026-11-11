package dev.kausthubh.chitti.notifications

import android.media.AudioDeviceInfo

object ChittiCallRoute {
  private val SPEAKER_ON = listOf(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)

  private val SPEAKER_OFF = listOf(
    AudioDeviceInfo.TYPE_BLE_HEADSET,
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
    AudioDeviceInfo.TYPE_WIRED_HEADSET,
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
    AudioDeviceInfo.TYPE_USB_HEADSET,
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE,
  )

  fun pick(available: List<Int>, speaker: Boolean): Int? =
    (if (speaker) SPEAKER_ON else SPEAKER_OFF).firstOrNull { it in available }
}
