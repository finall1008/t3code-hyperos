package expo.modules.t3usagebridge

import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.AtomicFile
import android.util.Log
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors

internal object T3UsageBridgeStore {
  const val BRIDGE_PACKAGE = "dev.finall.rearcardbridge"
  private const val BRIDGE_UPDATE_AUTHORITY = "dev.finall.rearcardbridge.update"
  private const val BRIDGE_API_VERSION = 2
  private const val PREFS_NAME = "t3_usage_bridge"
  private const val KEY_ENABLED = "enabled"
  private const val KEY_LAST_PUBLISHED_AT = "last_published_at"
  private const val SNAPSHOT_FILE = "rear-card-usage-snapshot.json"
  private const val LOG_TAG = "T3UsageBridge"

  private val snapshotLock = Any()
  private val notifyExecutor = Executors.newSingleThreadExecutor()

  private fun prefs(context: Context) =
    (context.applicationContext ?: context).getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  private fun snapshotFile(context: Context): File =
    File((context.applicationContext ?: context).filesDir, SNAPSHOT_FILE)

  fun providerAuthority(context: Context): String =
    "${(context.applicationContext ?: context).packageName}.rear_card_provider"

  fun isEnabled(context: Context): Boolean = prefs(context).getBoolean(KEY_ENABLED, false)

  fun setEnabled(context: Context, enabled: Boolean) {
    val appContext = context.applicationContext ?: context
    val wasEnabled = isEnabled(appContext)
    prefs(appContext).edit().putBoolean(KEY_ENABLED, enabled).apply()
    if (!wasEnabled && enabled && readSnapshot(appContext) != null) {
      notifyBridgeUpdated(appContext)
    }
  }

  fun lastPublishedAt(context: Context): Long = prefs(context).getLong(KEY_LAST_PUBLISHED_AT, 0L)

  fun isBridgeInstalled(context: Context): Boolean {
    val pm = (context.applicationContext ?: context).packageManager
    return runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(BRIDGE_PACKAGE, PackageManager.PackageInfoFlags.of(0L))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(BRIDGE_PACKAGE, 0)
      }
      true
    }.getOrDefault(false)
  }

  fun readSnapshot(context: Context): String? = synchronized(snapshotLock) {
    val atomic = AtomicFile(snapshotFile(context))
    if (!atomic.baseFile.exists()) return null
    return runCatching {
      atomic.openRead().use { it.readBytes().toString(Charsets.UTF_8) }
    }.getOrNull()?.takeIf { it.isNotBlank() }
  }

  fun writeSnapshot(context: Context, json: String, notify: Boolean) {
    val appContext = context.applicationContext ?: context
    val changed = synchronized(snapshotLock) {
      val atomic = AtomicFile(snapshotFile(appContext))
      val existing = if (atomic.baseFile.exists()) {
        runCatching { atomic.openRead().use { it.readBytes().toString(Charsets.UTF_8) } }.getOrNull()
      } else {
        null
      }
      val now = System.currentTimeMillis()
      prefs(appContext).edit().putLong(KEY_LAST_PUBLISHED_AT, now).apply()
      if (existing == json) return@synchronized false
      val out = atomic.startWrite()
      try {
        out.write(json.toByteArray(Charsets.UTF_8))
        atomic.finishWrite(out)
      } catch (error: IOException) {
        atomic.failWrite(out)
        throw error
      }
      true
    }
    if (notify && changed && isEnabled(appContext)) {
      notifyBridgeUpdated(appContext)
    }
  }

  fun notifyBridgeUpdated(context: Context) {
    val appContext = context.applicationContext ?: context
    if (!isEnabled(appContext) || !isBridgeInstalled(appContext)) return
    val authority = providerAuthority(appContext)
    notifyExecutor.execute {
      runCatching {
        appContext.contentResolver.call(
          Uri.parse("content://$BRIDGE_UPDATE_AUTHORITY"),
          "notify_provider_updated",
          null,
          Bundle().apply {
            putInt("api_version", BRIDGE_API_VERSION)
            putString("authority", authority)
          }
        )
      }.onFailure { error ->
        Log.d(LOG_TAG, "Skipped bridge update notification: ${error.message}")
      }
    }
  }
}
