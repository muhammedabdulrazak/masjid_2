package org.masjid.tv

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Relaunches the kiosk display automatically when the TV powers on.
 *
 * The manifest registers this for BOOT_COMPLETED (fired once the device has
 * finished booting) plus the QUICKBOOT_POWERON variants some TV boxes send
 * instead. We start MainActivity in a new task so the display comes straight
 * back after a power cut, with no remote or phone required.
 *
 * Note: Android does not deliver boot broadcasts to an app that has never been
 * launched or was force-stopped, so the app must be opened once after install.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED,
            "android.intent.action.QUICKBOOT_POWERON",
            "com.htc.intent.action.QUICKBOOT_POWERON" -> {
                val launch = Intent(context, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(launch)
            }
        }
    }
}
