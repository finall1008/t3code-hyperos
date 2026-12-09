package expo.modules.t3usagebridge

import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/** Coordinates live refresh asks between the exported ContentProvider and the JS runtime. */
internal object T3UsageBridgeRuntime {
  private data class InFlightRefresh(
    val requestId: String,
    val future: CompletableFuture<String?>
  )

  private val lock = Any()
  private val nextId = AtomicInteger()
  @Volatile private var dispatcher: ((String) -> Unit)? = null
  private var inFlight: InFlightRefresh? = null

  fun isRuntimeAlive(): Boolean = dispatcher != null

  fun attach(dispatch: (String) -> Unit) {
    synchronized(lock) {
      dispatcher = dispatch
    }
  }

  fun detach(dispatch: (String) -> Unit) {
    synchronized(lock) {
      if (dispatcher === dispatch) {
        dispatcher = null
        inFlight?.future?.complete(null)
        inFlight = null
      }
    }
  }

  /** Requests a live refresh from JS, coalescing concurrent callers and timing out cleanly. */
  fun requestRefresh(timeoutSeconds: Long = 12L): String? {
    val activeDispatcher: (String) -> Unit
    val flight: InFlightRefresh
    val isOwner: Boolean
    synchronized(lock) {
      activeDispatcher = dispatcher ?: return null
      val existing = inFlight
      if (existing != null && !existing.future.isDone) {
        flight = existing
        isOwner = false
      } else {
        val requestId = "t3-usage-${nextId.incrementAndGet()}"
        flight = InFlightRefresh(requestId, CompletableFuture())
        inFlight = flight
        isOwner = true
      }
    }
    if (isOwner) {
      runCatching { activeDispatcher(flight.requestId) }.onFailure {
        completeRefresh(flight.requestId, null)
      }
    }
    return try {
      flight.future.get(timeoutSeconds, TimeUnit.SECONDS)
    } catch (_: Exception) {
      null
    } finally {
      if (isOwner) {
        synchronized(lock) {
          if (inFlight === flight) inFlight = null
        }
      }
    }
  }

  fun completeRefresh(requestId: String, payloadJson: String?) {
    val target = synchronized(lock) {
      inFlight?.takeIf { it.requestId == requestId }
    }
    target?.future?.complete(payloadJson)
  }
}
