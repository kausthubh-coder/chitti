package dev.kausthubh.chitti.notifications

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.os.SystemClock
import android.view.accessibility.AccessibilityEvent

class ChittiControlService : AccessibilityService() {
  @Volatile internal var changedAt = 0L
    private set

  override fun onServiceConnected() {
    listen(false)
    running = this
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent) {
    if (event.packageName != packageName) changedAt = SystemClock.elapsedRealtime()
  }

  override fun onInterrupt() {}

  override fun onUnbind(intent: Intent?): Boolean {
    running = null
    PhoneUse.serviceGone()
    return super.onUnbind(intent)
  }

  internal fun listen(on: Boolean) {
    serviceInfo = serviceInfo?.apply { eventTypes = if (on) CHANGES else 0 } ?: return
  }

  companion object {
    private const val CHANGES = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED or
      AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED or AccessibilityEvent.TYPE_WINDOWS_CHANGED or
      AccessibilityEvent.TYPE_VIEW_SCROLLED or AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED

    @Volatile internal var running: ChittiControlService? = null
      private set
  }
}
