package dev.kausthubh.chitti.notifications

import android.content.Context
import android.os.Build
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters

class ChittiPhoneWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  companion object {
    fun enqueue(context: Context) {
      val builder = OneTimeWorkRequestBuilder<ChittiPhoneWorker>()
      if (Build.VERSION.SDK_INT >= 31) builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
      val work = builder.build()
      WorkManager.getInstance(context).enqueueUniqueWork("chitti-phone", ExistingWorkPolicy.APPEND_OR_REPLACE, work)
    }
  }

  override fun doWork(): Result {
    ChittiPhone.pullNow(applicationContext)
    return Result.success()
  }
}
