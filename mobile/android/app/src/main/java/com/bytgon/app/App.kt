package com.bytgon.app

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    "Bytgon",
                    NotificationManager.IMPORTANCE_DEFAULT
                ).apply { description = "Sincronización y avisos del agente" }
            )
        }
    }

    companion object { const val CHANNEL_ID = "bytgon" }
}
