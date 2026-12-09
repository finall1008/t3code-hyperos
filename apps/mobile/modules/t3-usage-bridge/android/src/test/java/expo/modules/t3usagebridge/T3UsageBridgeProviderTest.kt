package expo.modules.t3usagebridge

import android.content.Context
import android.os.Bundle
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33, 35], manifest = Config.NONE)
class T3UsageBridgeProviderTest {
  private lateinit var context: Context

  @Before
  fun setUp() {
    context = RuntimeEnvironment.getApplication()
    context.getSharedPreferences("t3_usage_bridge", Context.MODE_PRIVATE).edit().clear().commit()
    T3UsageBridgeRuntime.detach {}
  }

  @After
  fun tearDown() {
    context.filesDir.resolve("rear-card-usage-snapshot.json").delete()
  }

  @Test
  fun rejectsUnknownOrMultiPackageCallers() {
    assertFalse(T3UsageBridgeProvider.isAuthorizedCaller(null))
    assertFalse(T3UsageBridgeProvider.isAuthorizedCaller(emptyArray()))
    assertFalse(T3UsageBridgeProvider.isAuthorizedCaller(arrayOf("com.example.other")))
    assertFalse(
      T3UsageBridgeProvider.isAuthorizedCaller(
        arrayOf(T3UsageBridgeStore.BRIDGE_PACKAGE, "com.example.shared")
      )
    )
    assertTrue(T3UsageBridgeProvider.isAuthorizedCaller(arrayOf(T3UsageBridgeStore.BRIDGE_PACKAGE)))

    val denied = T3UsageBridgeProvider.executeCall(context, "get_status", callerAuthorized = false)
    assertFalse(denied.getBoolean("ok"))
    assertEquals("CALLER_DENIED", denied.getString("error_code"))
  }

  @Test
  fun requiresUserConsentBeforeReadingOrRefreshingSnapshots() {
    val status = T3UsageBridgeProvider.executeCall(context, "get_status", callerAuthorized = true)
    assertTrue(status.getBoolean("ok"))
    val statusJson = JSONObject(requireNotNull(status.getString("payload")))
    assertFalse(statusJson.getBoolean("enabled"))

    val blocked = T3UsageBridgeProvider.executeCall(context, "get_snapshot", callerAuthorized = true)
    assertFalse(blocked.getBoolean("ok"))
    assertEquals("PERMISSION_REQUIRED", blocked.getString("error_code"))
  }

  @Test
  fun returnsCachedSnapshotWhenAppProcessIsStoppedAndLiveSnapshotWhenAlive() {
    T3UsageBridgeStore.setEnabled(context, true)
    val snapshot = JSONObject()
      .put("schemaVersion", 1)
      .put("generatedAt", 1700000000L)
      .put("sourceState", "live")
      .put("items", org.json.JSONArray())
      .toString()
    T3UsageBridgeStore.writeSnapshot(context, snapshot, notify = false)

    val cold = T3UsageBridgeProvider.executeCall(context, "refresh", callerAuthorized = true)
    assertTrue(cold.getBoolean("ok"))
    val coldJson = JSONObject(requireNotNull(cold.getString("payload")))
    assertEquals("cached_app_stopped", coldJson.getString("sourceState"))

    val dispatcher: (String) -> Unit = { requestId ->
      val live = JSONObject()
        .put("schemaVersion", 1)
        .put("generatedAt", 1700000100L)
        .put("sourceState", "live")
        .put("items", org.json.JSONArray())
        .toString()
      T3UsageBridgeRuntime.completeRefresh(requestId, live)
    }
    T3UsageBridgeRuntime.attach(dispatcher)
    try {
      val liveResult = T3UsageBridgeProvider.executeCall(context, "refresh", callerAuthorized = true)
      assertTrue(liveResult.getBoolean("ok"))
      val liveJson = JSONObject(requireNotNull(liveResult.getString("payload")))
      assertEquals("live", liveJson.getString("sourceState"))
      assertEquals(1700000100L, liveJson.getLong("generatedAt"))
    } finally {
      T3UsageBridgeRuntime.detach(dispatcher)
    }
  }

  @Test
  fun rejectsUnsupportedApiVersionViaProviderCall() {
    val provider = T3UsageBridgeProvider()
    provider.attachInfo(context, null)
    shadowOf(context.packageManager).setPackagesForUid(
      android.os.Binder.getCallingUid(),
      T3UsageBridgeStore.BRIDGE_PACKAGE
    )
    val bad = provider.call("get_status", null, Bundle().apply { putInt("api_version", 99) })
    assertFalse(bad.getBoolean("ok"))
    assertEquals("INVALID_INPUT", bad.getString("error_code"))
  }
}
