package com.bytgon.app.work

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.bytgon.app.App
import com.bytgon.app.R
import com.bytgon.app.data.Prefs
import com.bytgon.app.net.Api
import com.bytgon.app.ui.MainActivity

/** Cada ~30 min: consulta el estado del sync protegido y avisa si hay
 *  cambios PENDIENTES de tu aprobación en el Bytgon principal. */
class StatusWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {

    override suspend fun doWork(): Result {
        val prefs = Prefs(applicationContext)
        if (!prefs.configured || !prefs.notifyPending) return Result.success()
        val pending = runCatching {
            Api.syncStatus(prefs).optInt("pending_count", 0)
        }.getOrElse { return Result.success() } // sin red: silencio

        if (pending > 0) notifyPending(pending)
        return Result.success()
    }

    private fun notifyPending(count: Int) {
        val ctx = applicationContext
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED && android.os.Build.VERSION.SDK_INT >= 33) return
        val intent = Intent(ctx, MainActivity::class.java).putExtra("open", "pending")
        val pi = PendingIntent.getActivity(ctx, 11, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(ctx, App.CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_dragon)
            .setContentTitle(ctx.getString(R.string.notif_pending_title))
            .setContentText(ctx.getString(R.string.notif_pending_text, count))
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        NotificationManagerCompat.from(ctx).notify(11, n)
    }
}
