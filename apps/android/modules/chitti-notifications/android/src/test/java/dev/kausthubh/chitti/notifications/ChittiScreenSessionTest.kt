package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertEquals
import org.junit.Test

class ChittiScreenSessionTest {
  @Test
  fun socketCapLeavesTheSessionAvailableForTheNextScreenConnection() {
    val renewals = mutableListOf<String>()
    var current = "initial-session"
    renewRejectedScreenSession(4401, current) { rejected ->
      renewals.add(rejected)
      current = "renewed-session"
    }

    assertEquals(emptyList<String>(), renewals)
    assertEquals("initial-session", current)
  }

  @Test
  fun removedDeviceChecksTheRejectedSessionBeforeTheNextScreenConnection() {
    val renewals = mutableListOf<String>()
    renewRejectedScreenSession(4403, "initial-session") { renewals.add(it) }

    assertEquals(listOf("initial-session"), renewals)
  }
}
