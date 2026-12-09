package expo.modules.t3usagebridge

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Binder
import android.os.Build
import android.os.Bundle
import org.json.JSONArray
import org.json.JSONObject

/** Exported provider read by rear-card-bridge after caller UID and user consent checks. */
class T3UsageBridgeProvider : ContentProvider() {
  override fun onCreate(): Boolean = true

  override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
    val appContext = context?.applicationContext ?: context
      ?: return failure("ERROR", "服务上下文不可用。")
    if (extras != null && extras.containsKey("api_version") && extras.getInt("api_version", 0) != 1) {
      return failure("INVALID_INPUT", "仅支持 api_version=1。")
    }
    val uid = Binder.getCallingUid()
    val packages = appContext.packageManager.getPackagesForUid(uid)
    val authorized = isAuthorizedCaller(packages)
    val token = Binder.clearCallingIdentity()
    return try {
      executeCall(appContext, method, authorized)
    } finally {
      Binder.restoreCallingIdentity(token)
    }
  }

  override fun query(
    uri: Uri,
    projection: Array<out String>?,
    selection: String?,
    selectionArgs: Array<out String>?,
    sortOrder: String?
  ): Cursor = throw UnsupportedOperationException("请使用 call() 方法。")

  override fun getType(uri: Uri): String? = null
  override fun insert(uri: Uri, values: ContentValues?): Uri =
    throw UnsupportedOperationException("只读接口。")
  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int =
    throw UnsupportedOperationException("只读接口。")
  override fun update(
    uri: Uri,
    values: ContentValues?,
    selection: String?,
    selectionArgs: Array<out String>?
  ): Int = throw UnsupportedOperationException("只读接口。")

  internal companion object {
    fun isAuthorizedCaller(packages: Array<String>?): Boolean =
      packages != null && packages.size == 1 && packages[0] == T3UsageBridgeStore.BRIDGE_PACKAGE

    fun executeCall(context: Context, method: String, callerAuthorized: Boolean): Bundle {
      if (!callerAuthorized) {
        return failure("CALLER_DENIED", "仅允许背屏卡片桥访问。")
      }
      val enabled = T3UsageBridgeStore.isEnabled(context)
      val runtimeAlive = T3UsageBridgeRuntime.isRuntimeAlive()
      if (method == "get_status") {
        val status = JSONObject()
          .put("enabled", enabled)
          .put("runtimeAlive", runtimeAlive)
          .put("hasSnapshot", T3UsageBridgeStore.readSnapshot(context) != null)
          .put("lastPublishedAt", T3UsageBridgeStore.lastPublishedAt(context))
          .put("appVersion", readVersionName(context))
        return success(status.toString())
      }
      if (!enabled) {
        return failure("PERMISSION_REQUIRED", "请在 T3 Code 设置 → 通用 中开启「背屏卡片桥」。")
      }
      return when (method) {
        "get_snapshot" -> snapshotResponse(context, runtimeAlive)
        "refresh" -> refreshResponse(context, runtimeAlive)
        else -> failure("INVALID_INPUT", "未知方法：$method")
      }
    }

    private fun snapshotResponse(context: Context, runtimeAlive: Boolean): Bundle {
      val cached = T3UsageBridgeStore.readSnapshot(context)
      val fallbackState = if (runtimeAlive) "empty" else "cached_app_stopped"
      val payload = if (cached == null) {
        emptySnapshotJson(fallbackState)
      } else if (runtimeAlive) {
        cached
      } else {
        withSourceState(cached, "cached_app_stopped")
      }
      return success(payload)
    }

    private fun refreshResponse(context: Context, runtimeAlive: Boolean): Bundle {
      if (!runtimeAlive) {
        val cached = T3UsageBridgeStore.readSnapshot(context)
        val payload = if (cached == null) {
          emptySnapshotJson("cached_app_stopped")
        } else {
          withSourceState(cached, "cached_app_stopped")
        }
        return success(payload)
      }
      val refreshed = T3UsageBridgeRuntime.requestRefresh()
      if (!refreshed.isNullOrBlank()) {
        T3UsageBridgeStore.writeSnapshot(context, refreshed, notify = false)
        return success(refreshed)
      }
      val cached = T3UsageBridgeStore.readSnapshot(context)
      val payload = if (cached == null) {
        emptySnapshotJson("cached_timeout")
      } else {
        withSourceState(cached, "cached_timeout")
      }
      return success(payload)
    }

    fun emptySnapshotJson(sourceState: String): String = JSONObject()
      .put("schemaVersion", 1)
      .put("generatedAt", 0)
      .put("sourceState", sourceState)
      .put("items", JSONArray())
      .toString()

    fun withSourceState(rawJson: String, sourceState: String): String = runCatching {
      JSONObject(rawJson).put("sourceState", sourceState).toString()
    }.getOrDefault(emptySnapshotJson(sourceState))

    private fun readVersionName(context: Context): String = runCatching {
      val pm = context.packageManager
      val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0L))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(context.packageName, 0)
      }
      pkgInfo.versionName.orEmpty()
    }.getOrDefault("")

    private fun success(payload: String): Bundle = Bundle().apply {
      putBoolean("ok", true)
      putString("payload", payload)
    }

    private fun failure(code: String, message: String): Bundle = Bundle().apply {
      putBoolean("ok", false)
      putString("error_code", code)
      putString("error_message", message)
    }
  }
}
