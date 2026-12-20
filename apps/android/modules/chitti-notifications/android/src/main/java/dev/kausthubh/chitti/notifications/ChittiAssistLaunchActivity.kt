package dev.kausthubh.chitti.notifications

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.FrameLayout

class ChittiAssistLaunchActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (savedInstanceState != null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return finish()
    ChittiAssistCapture.publish(null, null)

    val keyguard = getSystemService(KeyguardManager::class.java)
    if (!keyguard.isKeyguardLocked) return openChitti()

    setContentView(FrameLayout(this).apply {
      val unlock = Button(context).apply {
        text = "Unlock to talk to Chitti"
        isEnabled = Build.VERSION.SDK_INT >= 26
        setOnClickListener {
          if (Build.VERSION.SDK_INT >= 26) {
            keyguard.requestDismissKeyguard(this@ChittiAssistLaunchActivity, object : KeyguardManager.KeyguardDismissCallback() {
              override fun onDismissSucceeded() = openChitti()
              override fun onDismissCancelled() = finish()
              override fun onDismissError() = finish()
            })
          }
        }
      }
      addView(unlock, FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER))
    })
  }

  private fun openChitti() {
    if (getSystemService(KeyguardManager::class.java).isKeyguardLocked) return finish()
    startActivity(Intent(this, ChittiAssistantActivity::class.java))
    finish()
  }
}
