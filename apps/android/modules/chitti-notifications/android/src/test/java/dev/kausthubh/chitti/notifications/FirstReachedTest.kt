package dev.kausthubh.chitti.notifications

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class FirstReachedTest {
  private val routes = listOf("tailscale", "cloudflare")

  private fun ask(repeatable: Boolean, asked: MutableList<String>, fails: IOException) =
    firstReached(routes, repeatable) { server, _ ->
      asked += server
      if (server == "tailscale") throw fails
      server
    }

  @Test
  fun aRouteThatWasNeverReachedHandsOverToTheOther() {
    val asked = mutableListOf<String>()
    assertEquals("cloudflare", ask(false, asked, NotReached()))
    assertEquals(routes, asked)
  }

  @Test
  fun aRequestThatMayHaveArrivedIsNotSentAgain() {
    val asked = mutableListOf<String>()
    assertThrows(IOException::class.java) { ask(false, asked, IOException("no answer")) }
    assertEquals(listOf("tailscale"), asked)
  }

  @Test
  fun aCommandWithItsOwnIdIsSentAgain() {
    val asked = mutableListOf<String>()
    assertEquals("cloudflare", ask(true, asked, IOException("no answer")))
    assertEquals(routes, asked)
  }

  @Test
  fun onlyTheLastRouteMayTakeItsTime() {
    val last = mutableListOf<Boolean>()
    assertThrows(NotReached::class.java) {
      firstReached<String>(routes, false) { _, isLast ->
        last += isLast
        throw NotReached()
      }
    }
    assertEquals(listOf(false, true), last)
  }
}
