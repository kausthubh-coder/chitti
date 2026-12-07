package dev.kausthubh.chitti.notifications

import android.app.PictureInPictureParams
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Rational
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.ImageView
import androidx.activity.ComponentActivity
import androidx.core.app.PictureInPictureModeChangedInfo
import androidx.core.util.Consumer
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner

internal class ChittiScreenPip(private val onChange: (Boolean, Boolean) -> Unit) : DefaultLifecycleObserver {
  private var activity: ComponentActivity? = null
  private var params: PictureInPictureParams? = null
  private val main = Handler(Looper.getMainLooper())
  @Volatile private var picture: ImageView? = null
  private val pipChanged = Consumer<PictureInPictureModeChangedInfo> { publish(it.isInPictureInPictureMode) }
  private val leaving = Runnable {
    val host = activity
    val current = params
    if (host != null && current != null && Build.VERSION.SDK_INT in 26..30) {
      host.enterPictureInPictureMode(current)
    }
  }

  fun configure(host: ComponentActivity, width: Int, height: Int) {
    if (activity !== host) {
      dispose()
      activity = host
      host.addOnPictureInPictureModeChangedListener(pipChanged)
      host.addOnUserLeaveHintListener(leaving)
      host.lifecycle.addObserver(this)
      publish()
    }
    if (Build.VERSION.SDK_INT < 26 ||
      !host.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    ) return

    val enabled = width > 0 && height > 0
    val builder = PictureInPictureParams.Builder()
    if (enabled) {
      val ratio = Rational(width, height).coerceIn(Rational(100, 239), Rational(239, 100))
      builder.setAspectRatio(ratio)
    }
    if (Build.VERSION.SDK_INT >= 31) builder.setAutoEnterEnabled(enabled).setSeamlessResizeEnabled(false)
    val next = builder.build()
    params = if (enabled) next else null
    host.setPictureInPictureParams(next)
  }

  override fun onStart(owner: LifecycleOwner) = publish()

  override fun onStop(owner: LifecycleOwner) {
    hidePicture()
    onChange(false, false)
  }

  override fun onDestroy(owner: LifecycleOwner) = dispose()

  private fun publish(inPip: Boolean = activity?.isInPictureInPictureMode == true) {
    val host = activity ?: return
    val visible = inPip || host.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
    if (inPip && picture == null) {
      val image = ImageView(host).apply {
        scaleType = ImageView.ScaleType.FIT_CENTER
        setBackgroundColor(Color.rgb(13, 12, 11))
      }
      host.addContentView(image, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
      picture = image
    }
    if (!inPip) hidePicture()
    onChange(visible, inPip)
  }

  fun draw(jpeg: String) {
    val image = picture ?: return
    val bytes = Base64.decode(jpeg, Base64.DEFAULT)
    val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return
    main.post {
      if (picture === image) image.setImageBitmap(bitmap)
    }
  }

  private fun hidePicture() {
    val image = picture ?: return
    picture = null
    (image.parent as? ViewGroup)?.removeView(image)
  }

  fun dispose() {
    val host = activity ?: return
    hidePicture()
    host.removeOnPictureInPictureModeChangedListener(pipChanged)
    host.removeOnUserLeaveHintListener(leaving)
    host.lifecycle.removeObserver(this)
    if (Build.VERSION.SDK_INT >= 31 && params != null && !host.isDestroyed) {
      host.setPictureInPictureParams(PictureInPictureParams.Builder().setAutoEnterEnabled(false).build())
    }
    params = null
    activity = null
  }
}
