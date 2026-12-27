package com.noven.novex

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.activity.ComponentActivity

class NovexKeepAliveService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val manager = notificationManager(this)
        val channel = NotificationChannel(KEEP_ALIVE, "后台运行", NotificationManager.IMPORTANCE_LOW).apply {
            setSound(null, null)
            enableVibration(false)
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
        val notification = builder(this, KEEP_ALIVE)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setContentTitle("对话后台运行中")
            .setContentText("可在对话设置中关闭后台运行")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(KEEP_ALIVE_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(KEEP_ALIVE_ID, notification)
            }
        } catch (_: IllegalStateException) {
            // The app moved to the background, or its data-sync time budget was consumed.
            stopSelf()
        } catch (_: SecurityException) {
            stopSelf()
        }
        return START_NOT_STICKY
    }

    // Android 15 imposes a time budget on dataSync services.
    override fun onTimeout(startId: Int, fgsType: Int) {
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    companion object {
        private const val KEEP_ALIVE = "novex.running"
        private const val REPLIES = "novex_replies"
        private const val KEEP_ALIVE_ID = 1
        private const val REPLY_ID = 2

        fun setKeepAlive(activity: ComponentActivity, enabled: Boolean) {
            val intent = Intent(activity, NovexKeepAliveService::class.java)
            if (!enabled) {
                activity.stopService(intent)
                return
            }
            try {
                // A foreground service still posts its required notification when the user
                // has disabled notifications. Android controls where that status is shown.
                activity.startForegroundService(intent)
            } catch (_: IllegalStateException) {
                // Android 12+ may deny a start after the activity leaves the foreground.
            } catch (_: SecurityException) {
                // A device policy can restrict foreground services.
            }
        }

        @SuppressLint("MissingPermission") // canNotify checks the runtime permission just before use.
        fun notifyReplyDone(activity: ComponentActivity, title: String, body: String) {
            if (!canNotify(activity)) return
            val manager = notificationManager(activity)
            manager.createNotificationChannel(
                NotificationChannel(REPLIES, "回复完成", NotificationManager.IMPORTANCE_DEFAULT),
            )
            val notification = builder(activity, REPLIES)
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setContentTitle(title.take(200).ifBlank { "回复已完成" })
                .setContentText(body.take(1000))
                .setAutoCancel(true)
                .build()
            try {
                manager.notify(REPLY_ID, notification)
            } catch (_: SecurityException) {
                // The user can turn off notifications while a reply is being delivered.
            }
        }

        internal fun canNotify(context: Context): Boolean {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED) return false
            return notificationManager(context).areNotificationsEnabled()
        }

        private fun notificationManager(context: Context) =
            context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        private fun builder(context: Context, channel: String): Notification.Builder {
            val notification = Notification.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_notification)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
            context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { launch ->
                launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                notification.setContentIntent(PendingIntent.getActivity(
                    context, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                ))
            }
            return notification
        }
    }
}
