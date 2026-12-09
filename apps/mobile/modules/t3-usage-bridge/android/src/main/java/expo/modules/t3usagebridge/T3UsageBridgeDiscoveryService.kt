package expo.modules.t3usagebridge

import android.app.Service
import android.content.Intent
import android.os.IBinder

/** Passive service entry discovered via PackageManager intent filter by rear-card-bridge. */
class T3UsageBridgeDiscoveryService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    stopSelf(startId)
    return START_NOT_STICKY
  }
}
