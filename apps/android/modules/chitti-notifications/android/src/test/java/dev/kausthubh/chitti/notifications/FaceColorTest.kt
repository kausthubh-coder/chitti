package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FaceColorTest {
  @Test
  fun `a short web color is the same color as the long one`() {
    assertEquals(0xFFFFFFFF.toInt(), faceColor("#fff"))
    assertEquals(faceColor("#4488cc"), faceColor("#48c"))
  }

  @Test
  fun `six and eight digits read as Android reads them`() {
    assertEquals(0xFF48A260.toInt(), faceColor("#48a260"))
    assertEquals(0x8048A260.toInt(), faceColor("#8048a260"))
  }

  @Test
  fun `a color the phone can't read is no color`() {
    for (text in listOf(null, "", "#", "#ff", "#ffff", "#-fffff", "#gggggg", "white", "rgba(0,0,0,0.5)", "48a260"))
      assertNull(text, faceColor(text))
  }
}
