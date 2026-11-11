package dev.kausthubh.chitti.notifications

import android.media.AudioDeviceInfo.TYPE_BLE_HEADSET
import android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO
import android.media.AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
import android.media.AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
import android.media.AudioDeviceInfo.TYPE_USB_HEADSET
import android.media.AudioDeviceInfo.TYPE_WIRED_HEADPHONES
import android.media.AudioDeviceInfo.TYPE_WIRED_HEADSET
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ChittiCallRouteTest {
  private val phone = listOf(TYPE_BUILTIN_EARPIECE, TYPE_BUILTIN_SPEAKER)

  @Test
  fun bluetoothHeadphonesTakeTheCall() {
    assertEquals(TYPE_BLUETOOTH_SCO, ChittiCallRoute.pick(phone + TYPE_BLUETOOTH_SCO, speaker = false))
  }

  @Test
  fun leAudioHeadphonesBeatClassicBluetoothAndWired() {
    val all = phone + listOf(TYPE_WIRED_HEADSET, TYPE_BLUETOOTH_SCO, TYPE_BLE_HEADSET)
    assertEquals(TYPE_BLE_HEADSET, ChittiCallRoute.pick(all, speaker = false))
  }

  @Test
  fun bluetoothBeatsWired() {
    assertEquals(TYPE_BLUETOOTH_SCO, ChittiCallRoute.pick(phone + listOf(TYPE_WIRED_HEADSET, TYPE_BLUETOOTH_SCO), speaker = false))
  }

  @Test
  fun wiredAndUsbHeadsetsBeatTheEarpiece() {
    assertEquals(TYPE_WIRED_HEADSET, ChittiCallRoute.pick(phone + TYPE_WIRED_HEADSET, speaker = false))
    assertEquals(TYPE_WIRED_HEADPHONES, ChittiCallRoute.pick(phone + TYPE_WIRED_HEADPHONES, speaker = false))
    assertEquals(TYPE_USB_HEADSET, ChittiCallRoute.pick(phone + TYPE_USB_HEADSET, speaker = false))
  }

  @Test
  fun noHeadphonesMeansTheEarpiece() {
    assertEquals(TYPE_BUILTIN_EARPIECE, ChittiCallRoute.pick(phone, speaker = false))
  }

  @Test
  fun speakerOnUsesTheSpeakerEvenWithHeadphones() {
    assertEquals(TYPE_BUILTIN_SPEAKER, ChittiCallRoute.pick(phone + listOf(TYPE_BLE_HEADSET, TYPE_BLUETOOTH_SCO), speaker = true))
  }

  @Test
  fun nothingToPickLeavesItToAndroid() {
    assertNull(ChittiCallRoute.pick(listOf(TYPE_BUILTIN_SPEAKER), speaker = false))
  }
}
