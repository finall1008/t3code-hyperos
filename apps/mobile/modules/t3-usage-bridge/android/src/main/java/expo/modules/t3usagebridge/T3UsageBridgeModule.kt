package expo.modules.t3usagebridge

import android.content.Context
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val REFRESH_REQUEST_EVENT = "onRefreshRequested"

class T3UsageBridgeModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private val dispatcher: (String) -> Unit = { requestId ->
    mainHandler.post {
      runCatching {
        sendEvent(REFRESH_REQUEST_EVENT, mapOf("requestId" to requestId))
      }
    }
  }

  private fun requireContext(): Context? = appContext.reactContext?.applicationContext ?: appContext.reactContext

  override fun definition() = ModuleDefinition {
    Name("T3UsageBridge")

    Events(REFRESH_REQUEST_EVENT)

    OnStartObserving(REFRESH_REQUEST_EVENT) {
      T3UsageBridgeRuntime.attach(dispatcher)
    }

    OnStopObserving(REFRESH_REQUEST_EVENT) {
      T3UsageBridgeRuntime.detach(dispatcher)
    }

    OnDestroy {
      T3UsageBridgeRuntime.detach(dispatcher)
    }

    Function("isEnabled") {
      val context = requireContext() ?: return@Function false
      T3UsageBridgeStore.isEnabled(context)
    }

    Function("setEnabled") { enabled: Boolean ->
      val context = requireContext() ?: return@Function
      T3UsageBridgeStore.setEnabled(context, enabled)
    }

    Function("isBridgeInstalled") {
      val context = requireContext() ?: return@Function false
      T3UsageBridgeStore.isBridgeInstalled(context)
    }

    Function("getLastPublishedAt") {
      val context = requireContext() ?: return@Function 0.0
      T3UsageBridgeStore.lastPublishedAt(context).toDouble()
    }

    Function("publishSnapshot") { json: String, notify: Boolean ->
      val context = requireContext() ?: return@Function
      T3UsageBridgeStore.writeSnapshot(context, json, notify)
    }

    Function("completeRefresh") { requestId: String, json: String? ->
      T3UsageBridgeRuntime.completeRefresh(requestId, json)
    }
  }
}
