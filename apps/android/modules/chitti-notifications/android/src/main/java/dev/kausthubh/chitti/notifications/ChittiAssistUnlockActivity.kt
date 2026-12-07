package dev.kausthubh.chitti.notifications

import android.app.Activity
import android.app.KeyguardManager
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.FrameLayout

class ChittiAssistUnlockActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    val keyguard = getSystemService(KeyguardManager::class.java)
    if (!keyguard.isKeyguardLocked) return openChitti()

    setContentView(FrameLayout(this).apply {
      val unlock = Button(context).apply {
        text = "Unlock to talk to Chitti"
        isEnabled = Build.VERSION.SDK_INT >= 26
        setOnClickListener {
          if (Build.VERSION.SDK_INT >= 26) {
            keyguard.requestDismissKeyguard(this@ChittiAssistUnlockActivity, object : KeyguardManager.KeyguardDismissCallback() {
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
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return finish()
    if (getSystemService(KeyguardManager::class.java).isKeyguardLocked) return finish()
    ChittiAssistCapture.publish(null, null)
    startActivity(launch)
    finish()
  }
}
