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

class ChittiNoticeWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  companion object {
    private const val MOST_TRIES = 12

    fun enqueue(context: Context, push: Map<String, String> = emptyMap()) {
      val builder = OneTimeWorkRequestBuilder<ChittiNoticeWorker>().setInputData(workDataOf(*push.toList().toTypedArray()))
      if (Build.VERSION.SDK_INT >= 31) builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
      WorkManager.getInstance(context)
        .enqueueUniqueWork("chitti-notices:${push["bot_id"].orEmpty()}", ExistingWorkPolicy.REPLACE, builder.build())
    }
  }

  override fun doWork(): Result {
    if (ChittiNotifications.refresh(applicationContext)) return Result.success()
    val push = inputData.keyValueMap.mapValues { it.value.toString() }
    if (runAttemptCount == 0 && push["bot_id"] != null) ChittiNotifications.showOffline(applicationContext, push)
    return if (runAttemptCount < MOST_TRIES) Result.retry() else Result.failure()
  }
}
