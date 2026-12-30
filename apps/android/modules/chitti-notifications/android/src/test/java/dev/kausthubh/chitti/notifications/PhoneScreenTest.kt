package dev.kausthubh.chitti.notifications

import org.junit.Assert.assertEquals
import org.junit.Test

class PhoneScreenTest {
  private fun text(words: String) = Seen("text", text = words)

  @Test
  fun `a row he can tap is one line with the words inside it`() {
    val row = Seen("item", usable = true, children = listOf(Seen("item", children = listOf(text("Mira"))), text("See you at 6")))
    assertEquals(listOf(SeenLine("item", "Mira · See you at 6", usable = true)), linesOf(listOf(row)))
  }

  @Test
  fun `a control inside a row keeps its own line`() {
    val row = Seen("item", usable = true, children = listOf(text("Wi-Fi"), Seen("switch", states = listOf("on"), usable = true)))
    assertEquals(
      listOf(SeenLine("item", "Wi-Fi", usable = true), SeenLine("switch", "", states = listOf("on"), usable = true)),
      linesOf(listOf(row)),
    )
  }

  @Test
  fun `an icon with no words is named after its id`() {
    val send = Seen("button", id = idWords("com.whatsapp:id/btn_sendNow"), usable = true)
    assertEquals(listOf(SeenLine("button", "btn send now", usable = true)), linesOf(listOf(send)))
  }

  @Test
  fun `a field shows what it asks for and what is in it, and a password only that it is filled`() {
    val form = Seen("item", children = listOf(
      Seen("item", hint = "Email", text = "me@example.org", field = true),
      Seen("item", hint = "Password", text = "••••", secret = true, usable = true),
    ))
    assertEquals(
      listOf(
        SeenLine("field", "Email", "me@example.org", usable = true),
        SeenLine("password field", "Password", states = listOf("filled"), usable = true),
      ),
      linesOf(listOf(form)),
    )
  }

  @Test
  fun `long words in something he can tap are all kept`() {
    val long = "word ".repeat(45).trim()
    val card = Seen("item", usable = true, children = listOf(text("Title"), text(long), text("Footer")))
    assertEquals(
      listOf(SeenLine("item", "Title", usable = true), SeenLine("text", long), SeenLine("text", "Footer")),
      linesOf(listOf(card)),
    )
  }

  @Test
  fun `a name picks the exact match first, and things he can tap before plain text`() {
    val lines = listOf(
      SeenLine("text", "Send"), SeenLine("button", "Send", usable = true), SeenLine("button", "Send later", usable = true),
    )
    assertEquals(listOf(lines[1]), matching(lines, "send"))
    assertEquals(listOf(lines[2]), matching(lines, "later"))
    assertEquals(emptyList<SeenLine>(), matching(lines, "Delete"))
  }
}
