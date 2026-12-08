package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertEquals
import org.junit.Test

class PairingNumberTest {
  @Test
  fun matchesTheServersP256Fixture() {
    val spki = "3059301306072a8648ce3d020106082a8648ce3d03010703420004" +
      "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296" +
      "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"
    val publicKey = spki.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    assertEquals("912751", pairingNumber("0123-4567-89ab-cdef", publicKey))
  }
}
