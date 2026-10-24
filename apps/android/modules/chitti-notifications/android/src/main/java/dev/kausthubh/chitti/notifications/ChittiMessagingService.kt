package dev.kausthubh.chitti.notifications

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

class ChittiMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val data = remoteMessage.data
    if (data["chitti_kind"] != null) {
      ChittiNotifications.receive(applicationContext, data)
      return
    }
    super.onMessageReceived(remoteMessage)
  }
}
