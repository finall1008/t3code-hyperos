package expo.modules.t3agentnotifications

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner

/**
 * Low-power on-demand foreground service that keeps the pinned Super Island notification and local
 * WebSocket alive only while at least one pinned thread is actively running.
 */
class AgentIslandForegroundService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var keepaliveScheduled = false

  private val keepaliveRunnable = object : Runnable {
    override fun run() {
      if (AgentNotifications.shouldKeepForegroundServiceRunning(this@AgentIslandForegroundService)) {
        val inForeground = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(
          Lifecycle.State.RESUMED
        )
        if (!inForeground) {
          AgentNotifications.notifyKeepaliveTick()
        }
        handler.postDelayed(this, KEEPALIVE_INTERVAL_MS)
      }
    }
  }

  private val maxDurationRunnable = Runnable {
    finish(removeNotification = false)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val notification = AgentNotifications.currentPinnedNotification(this)
    val fgsType = if (Build.VERSION.SDK_INT >= 34) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
    } else {
      0
    }
    ServiceCompat.startForeground(this, AgentNotifications.ACTIVITY_ID, notification, fgsType)
    synchronized(Companion) {
      startRequested = false
    }
    if (!AgentNotifications.shouldKeepForegroundServiceRunning(this)) {
      finish(removeNotification = AgentNotifications.getPinnedPaths(this).isEmpty())
      return START_NOT_STICKY
    }
    synchronized(Companion) {
      running = this
    }
    val expiresAtMs = intent?.getLongExtra(EXTRA_EXPIRES_AT, 0L)
      ?.takeIf { it > System.currentTimeMillis() }
      ?: (System.currentTimeMillis() + DEFAULT_MAX_DURATION_MS)
    refreshDeadline(expiresAtMs)
    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    finish(removeNotification = false)
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    keepaliveScheduled = false
    synchronized(Companion) {
      startRequested = false
      if (running === this) running = null
    }
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun refreshDeadline(expiresAtMs: Long) {
    val delayMs = (expiresAtMs - System.currentTimeMillis()).coerceIn(1_000L, DEFAULT_MAX_DURATION_MS)
    handler.removeCallbacks(maxDurationRunnable)
    handler.postDelayed(maxDurationRunnable, delayMs)
    if (!keepaliveScheduled) {
      keepaliveScheduled = true
      handler.postDelayed(keepaliveRunnable, KEEPALIVE_INTERVAL_MS)
    }
  }

  private fun finish(removeNotification: Boolean) {
    handler.removeCallbacksAndMessages(null)
    keepaliveScheduled = false
    synchronized(Companion) {
      startRequested = false
      if (running === this) running = null
    }
    val stopMode = if (removeNotification) {
      ServiceCompat.STOP_FOREGROUND_REMOVE
    } else {
      ServiceCompat.STOP_FOREGROUND_DETACH
    }
    ServiceCompat.stopForeground(this, stopMode)
    stopSelf()
  }

  companion object {
    private const val TAG = "AgentIslandFGS"
    private const val EXTRA_EXPIRES_AT = "expiresAtMs"
    private const val KEEPALIVE_INTERVAL_MS = 45_000L
    private const val DEFAULT_MAX_DURATION_MS = 2 * 60 * 60 * 1000L

    @Volatile private var running: AgentIslandForegroundService? = null
    @Volatile private var startRequested: Boolean = false

    fun isRunning(): Boolean = running != null

    @Synchronized
    fun startOrKeepAlive(context: Context, expiresAtMs: Long) {
      val current = running
      if (current != null) {
        current.refreshDeadline(expiresAtMs)
        return
      }
      val appContext = context.applicationContext ?: context
      val intent = Intent(appContext, AgentIslandForegroundService::class.java)
        .putExtra(EXTRA_EXPIRES_AT, expiresAtMs)
      try {
        ContextCompat.startForegroundService(appContext, intent)
        startRequested = true
      } catch (error: Throwable) {
        startRequested = false
        Log.w(TAG, "Unable to start AgentIslandForegroundService", error)
      }
    }

    @Synchronized
    fun stop(context: Context, removeNotification: Boolean) {
      val current = running
      if (current != null) {
        current.finish(removeNotification)
        return
      }
      if (startRequested) {
        // Let the in-flight startForegroundService deliver onStartCommand, call startForeground,
        // and immediately finish based on !shouldKeepForegroundServiceRunning to avoid crashes.
        return
      }
    }
  }
}
