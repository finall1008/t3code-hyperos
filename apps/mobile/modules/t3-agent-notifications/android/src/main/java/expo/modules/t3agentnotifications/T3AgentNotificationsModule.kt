package expo.modules.t3agentnotifications

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.provider.Settings
import com.facebook.react.modules.websocket.WebSocketModule
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class T3AgentNotificationsModule : Module() {
  private val pinnedPathsListener: (List<String>) -> Unit = { paths ->
    try {
      sendEvent("onPinnedThreadsChanged", mapOf("paths" to paths))
    } catch (_: Throwable) {
      // Event delivery is best-effort while the JS runtime is detached.
    }
  }

  private val keepaliveListener: () -> Unit = {
    try {
      sendEvent("onPinnedIslandKeepalive", emptyMap<String, Any>())
    } catch (_: Throwable) {
      // Event delivery is best-effort while the JS runtime is detached.
    }
  }

  override fun definition() = ModuleDefinition {
    Name("T3AgentNotifications")

    Events("onPinnedThreadsChanged", "onPinnedIslandKeepalive")

    OnCreate {
      installWebSocketPingInterval()
      AgentNotifications.addPinnedPathsListener(pinnedPathsListener)
      AgentNotifications.addKeepaliveListener(keepaliveListener)
    }

    OnDestroy {
      AgentNotifications.removePinnedPathsListener(pinnedPathsListener)
      AgentNotifications.removeKeepaliveListener(keepaliveListener)
    }

    Function("configure") {
        deviceId: String,
        userId: String,
        scheme: String,
        ongoingEnabled: Boolean
      ->
      appContext.reactContext?.let {
        AgentNotifications.configure(it, deviceId, userId, scheme, ongoingEnabled)
      }
    }

    Function("clear") {
      appContext.reactContext?.let { AgentNotifications.clear(it) }
    }

    Function("showShowcaseActivity") { scheme: String, data: Map<String, String> ->
      appContext.reactContext?.let { AgentNotifications.showcase(it, scheme, data) }
    }

    Function("setThreadOnScreen") { path: String? ->
      AgentNotifications.setThreadOnScreen(path)
    }

    Function("canPostPromotedNotifications") {
      appContext.reactContext?.let { AgentNotifications.canPostPromotedNotifications(it) } ?: false
    }

    Function("getPinnedThreadPaths") {
      appContext.reactContext?.let { AgentNotifications.getPinnedPaths(it) } ?: emptyList<String>()
    }

    Function("setPinnedThreadPaths") { paths: List<String> ->
      appContext.reactContext?.let { AgentNotifications.setPinnedPaths(it, paths) }
    }

    Function("syncPinnedActivity") { scheme: String, data: Map<String, String> ->
      appContext.reactContext?.let { AgentNotifications.syncPinnedActivity(it, scheme, data) }
    }

    Function("cancelPinnedActivity") {
      appContext.reactContext?.let { AgentNotifications.cancelPinnedActivity(it) }
    }

    Function("ensurePinnedForegroundService") {
      appContext.reactContext?.let { AgentNotifications.ensurePinnedForegroundService(it) }
    }

    Function("openLiveUpdateSettings") {
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < 36) {
        false
      } else {
        try {
          context.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
              .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          )
          true
        } catch (_: ActivityNotFoundException) {
          false
        }
      }
    }
  }

  private companion object {
    private const val WEBSOCKET_PING_INTERVAL_SECONDS = 30L
    private val webSocketPingInstalled = AtomicBoolean(false)

    fun installWebSocketPingInterval() {
      if (webSocketPingInstalled.compareAndSet(false, true)) {
        WebSocketModule.setCustomClientBuilder { builder ->
          builder.pingInterval(WEBSOCKET_PING_INTERVAL_SECONDS, TimeUnit.SECONDS)
        }
      }
    }
  }
}
