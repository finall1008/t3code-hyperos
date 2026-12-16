package expo.modules.t3agentnotifications

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3AgentNotificationsModule : Module() {
  private val pinnedPathsListener: (List<String>) -> Unit = { paths ->
    try {
      sendEvent("onPinnedThreadsChanged", mapOf("paths" to paths))
    } catch (_: Throwable) {
      // Event delivery is best-effort while the JS runtime is detached.
    }
  }

  override fun definition() = ModuleDefinition {
    Name("T3AgentNotifications")

    Events("onPinnedThreadsChanged")

    OnCreate {
      AgentNotifications.addPinnedPathsListener(pinnedPathsListener)
    }

    OnDestroy {
      AgentNotifications.removePinnedPathsListener(pinnedPathsListener)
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
}
