package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChittiCallBatteryTest {
  @Test
  fun onlyPhonesThatCanCutACallAreAsked() {
    assertTrue(ChittiCallBattery.needed("samsung", unrestricted = false, restricted = false))
    assertTrue(ChittiCallBattery.needed("Google", unrestricted = false, restricted = true))
    assertFalse(ChittiCallBattery.needed("Google", unrestricted = false, restricted = false))
    assertFalse(ChittiCallBattery.needed("samsung", unrestricted = true, restricted = false))
  }
}
