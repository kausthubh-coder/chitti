package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ExitStackTest {
  @Test
  fun `a crash keeps its classes and frames and none of its words`() {
    val stack = crashStack(IllegalStateException("Dear Mira", IllegalArgumentException("Your code is 482913")))
    assertTrue(stack.startsWith("java.lang.IllegalStateException\n  at "))
    assertTrue(stack.contains("caused by java.lang.IllegalArgumentException\n  at "))
    assertTrue(stack.contains("ExitStackTest"))
    assertFalse(stack.contains("Mira"))
    assertFalse(stack.contains("482913"))
  }

  @Test
  fun `a JavaScript crash keeps its script frames`() {
    val message = "Error: Dear Mira, see you at 5:30\nmira@5:30, stack:\nChatRow@1:20431\nanonymous@1:99\nDear Mira\n"
    val lines = crashStack(RuntimeException(message)).lines()
    assertEquals(listOf("java.lang.RuntimeException", "  ChatRow@1:20431", "  anonymous@1:99"), lines.take(3))
    assertFalse(lines.joinToString().contains("mira", ignoreCase = true))
  }

  @Test
  fun `a frozen app keeps only what its main thread was doing`() {
    val trace = """
      ----- pid 6013 at 2026-12-22 14:01:15 -----
      "Signal Catcher" daemon prio=10 tid=6 Runnable
        at java.lang.Thread.run(Thread.java:1)

      "main" prio=5 tid=1 Blocked
        | group="main" sCount=1
        at dev.kausthubh.chitti.Slow.draw(Slow.kt:3)
        - waiting to lock <0x0> held by thread 9
        at android.os.Looper.loop(Looper.java:2)

      "mqt_v_js" prio=5 tid=9 Native
        at java.lang.Object.wait(Object.java:3)
    """.trimIndent()
    assertEquals("at dev.kausthubh.chitti.Slow.draw(Slow.kt:3)\nat android.os.Looper.loop(Looper.java:2)", mainThread(trace))
  }
}
