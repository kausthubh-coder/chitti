package dev.kausthubh.chitti.notifications

import android.content.Context
import android.os.Build
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf

class ChittiMessageWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  companion object {
    fun enqueue(context: Context, botId: String, itemId: String, name: String, at: Long) {
      val builder = OneTimeWorkRequestBuilder<ChittiMessageWorker>()
        .setInputData(workDataOf("bot_id" to botId, "item_id" to itemId, "bot_name" to name, "at" to at))
      if (Build.VERSION.SDK_INT >= 31) builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
      WorkManager.getInstance(context).enqueueUniqueWork("chitti-message-$botId", ExistingWorkPolicy.REPLACE, builder.build())
    }
  }

  override fun doWork(): Result {
    val botId = inputData.getString("bot_id") ?: return Result.success()
    val itemId = inputData.getString("item_id") ?: return Result.success()
    ChittiNotifications.postMessage(applicationContext, botId, itemId, inputData.getString("bot_name") ?: botId, inputData.getLong("at", 0L))
    return Result.success()
  }
}
