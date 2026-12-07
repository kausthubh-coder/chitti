package dev.kausthubh.chitti.notifications

import android.text.InputType
import android.view.View
import org.junit.Assert.assertEquals
import org.junit.Test

class ChittiAssistCaptureTest {
  @Test
  fun passwordPaymentAndCodeFieldsAreDropped() {
    val password = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
    val pin = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD

    assertEquals(AssistNodeKind.DROP, assistNodeKind(password, 0, null, null, null, emptyList()))
    assertEquals(AssistNodeKind.DROP, assistNodeKind(pin, 0, null, null, null, emptyList()))
    assertEquals(AssistNodeKind.DROP, assistNodeKind(0, 0, null, arrayOf("smsOTPCode"), null, emptyList()))
    assertEquals(AssistNodeKind.DROP, assistNodeKind(0, 0, null, null, "input", listOf("type" to "password")))
    assertEquals(AssistNodeKind.DROP, assistNodeKind(0, 0, null, null, "input", listOf("autocomplete" to "section-a cc-number")))
    assertEquals(AssistNodeKind.DROP, assistNodeKind(0, 0, null, null, "input", listOf("autocomplete" to "one-time-code")))
  }

  @Test
  fun editableNodesOnlyShareTheirHint() {
    assertEquals(AssistNodeKind.HINT, assistNodeKind(InputType.TYPE_CLASS_TEXT, 0, "android.widget.EditText", null, null, emptyList()))
    assertEquals(AssistNodeKind.HINT, assistNodeKind(0, View.AUTOFILL_TYPE_TEXT, null, null, null, emptyList()))
    assertEquals(AssistNodeKind.HINT, assistNodeKind(0, 0, null, null, "input", emptyList()))
    assertEquals(AssistNodeKind.TEXT, assistNodeKind(0, 0, "android.widget.TextView", null, null, emptyList()))
  }
}
