package expo.modules.t3agentnotifications

import android.app.NotificationChannel
import android.app.Notification
import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArraySet

class AgentMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    if (remoteMessage.data["t3_kind"] == "agent_activity") {
      AgentNotifications.receive(this, remoteMessage.data)
    } else {
      super.onMessageReceived(remoteMessage)
    }
  }
}

class AgentActivityDismissReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    AgentNotifications.dismiss(context)
  }
}

class AgentActivityExpiryReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    AgentNotifications.expire(context)
  }
}

/** Handles data pushes natively so delivery does not depend on a running JS bridge. */
object AgentNotifications {
  private const val STORE = "t3-agent-notifications"
  private const val ACTIVITY_CHANNEL = "agent-activity"
  private const val ALERT_CHANNEL = "agent-alerts"
  private const val ACTIVITY_TAG = "t3-agent-activity"
  private const val ALERT_TAG = "t3-agent-alert"
  private const val ALERT_THREAD_TAG = "$ALERT_TAG-thread:"
  internal const val ACTIVITY_ID = 73001
  private const val PINNED_EXPIRY_REQUEST_CODE = 73002
  private const val PINNED_PATHS_KEY = "pinnedPaths"
  private const val PINNED_EXPIRES_AT_KEY = "pinnedExpiresAt"
  private const val MAX_MESSAGE_AGE_MS = 10 * 60 * 1000L
  private const val RUNNING_LIFETIME_MS = 2 * 60 * 60 * 1000L
  private const val PINNED_TERMINAL_LIFETIME_MS = 2 * 60 * 1000L
  private const val MAX_LIFETIME_MS = 24 * 60 * 60 * 1000L
  private val pinnedListeners = CopyOnWriteArraySet<(List<String>) -> Unit>()
  private val keepaliveListeners = CopyOnWriteArraySet<() -> Unit>()
  @Volatile private var pinnedNotification: Notification? = null
  @Volatile private var pinnedActive: Boolean = false
  @Volatile private var pinnedMaxExpiresAt: Long = 0L

  @Synchronized
  fun configure(
    context: Context,
    deviceId: String,
    userId: String,
    scheme: String,
    ongoingEnabled: Boolean
  ) {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    // JS identity is empty on a cold start. Compare the durable identity here
    // so reopening preserves cards, dismissal and replay history for this user.
    if (prefs.getString("userId", null) != userId ||
      prefs.getString("deviceId", null) != deviceId
    ) {
      clear(context)
    }
    val wasEnabled = prefs.getBoolean("ongoing", false)
    prefs.edit().putString(
      "deviceId",
      deviceId
    ).putString("userId", userId).putString("scheme", scheme)
      .putBoolean("enabled", true).putBoolean("ongoing", ongoingEnabled).apply()
    if (ongoingEnabled && !wasEnabled) prefs.edit().putBoolean("dismissed", false).apply()
    if (!ongoingEnabled && readPinnedPaths(prefs).isEmpty()) cancelActivity(context)
    channels(context)
  }

  fun addPinnedPathsListener(listener: (List<String>) -> Unit) {
    pinnedListeners.add(listener)
  }

  fun removePinnedPathsListener(listener: (List<String>) -> Unit) {
    pinnedListeners.remove(listener)
  }

  fun addKeepaliveListener(listener: () -> Unit) {
    keepaliveListeners.add(listener)
  }

  fun removeKeepaliveListener(listener: () -> Unit) {
    keepaliveListeners.remove(listener)
  }

  internal fun notifyKeepaliveTick() {
    keepaliveListeners.forEach { it() }
  }

  @Synchronized
  internal fun shouldKeepForegroundServiceRunning(context: Context): Boolean {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    return pinnedActive &&
      readPinnedPaths(prefs).isNotEmpty() &&
      (pinnedMaxExpiresAt == 0L || System.currentTimeMillis() < pinnedMaxExpiresAt)
  }

  @Synchronized
  fun ensurePinnedForegroundService(context: Context) {
    if (shouldKeepForegroundServiceRunning(context) &&
      !AgentIslandForegroundService.isRunning()
    ) {
      val expiresAt = pinnedMaxExpiresAt.takeIf { it > System.currentTimeMillis() }
        ?: (System.currentTimeMillis() + RUNNING_LIFETIME_MS)
      AgentIslandForegroundService.startOrKeepAlive(context, expiresAt)
    }
  }

  @Synchronized
  internal fun currentPinnedNotification(context: Context): Notification {
    pinnedNotification?.let { return it }
    channels(context)
    return base(context, ACTIVITY_CHANNEL)
      .setOngoing(true)
      .setSilent(true)
      .setOnlyAlertOnce(true)
      .setContentTitle("Agent activity")
      .build()
  }

  fun canPostPromotedNotifications(context: Context): Boolean =
    Build.VERSION.SDK_INT >= 36 && manager(context).canPostPromotedNotifications()

  @Synchronized
  fun getPinnedPaths(context: Context): List<String> {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val pinnedExpiresAt = prefs.getLong(PINNED_EXPIRES_AT_KEY, 0L)
    val paths = readPinnedPaths(prefs)
    if (pinnedExpiresAt > 0L && pinnedExpiresAt <= System.currentTimeMillis()) {
      prefs.edit().remove(PINNED_EXPIRES_AT_KEY).remove(PINNED_PATHS_KEY).apply()
      cancelPinnedNotification(context)
      if (paths.isNotEmpty()) notifyPinnedListeners(emptyList())
      return emptyList()
    }
    return paths
  }

  @Synchronized
  fun setPinnedPaths(context: Context, paths: List<String>) {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val sanitized = sanitizePinnedPaths(paths)
    val previous = readPinnedPaths(prefs)
    if (sanitized != previous) {
      writePinnedPaths(prefs, sanitized)
      notifyPinnedListeners(sanitized)
    }
    if (sanitized.isEmpty()) {
      cancelPinnedNotification(context)
      if (!prefs.getBoolean("ongoing", false)) cancelActivity(context)
    }
  }

  @Synchronized
  fun syncPinnedActivity(context: Context, scheme: String, data: Map<String, String>) {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    if (readPinnedPaths(prefs).isEmpty() ||
      !NotificationManagerCompat.from(context).areNotificationsEnabled()
    ) {
      return
    }
    channels(context)
    prefs.edit().putString("scheme", scheme).putBoolean("dismissed", false).apply()
    val active = data["active"] == "true"
    val now = System.currentTimeMillis()
    val expiresAt = data["activity_expires_at"]?.toLongOrNull()
      ?: (now + if (active) RUNNING_LIFETIME_MS else PINNED_TERMINAL_LIFETIME_MS)
    val remainingMs = (expiresAt - now).coerceAtMost(MAX_LIFETIME_MS)
    if (remainingMs <= 0) {
      prefs.edit().remove(PINNED_EXPIRES_AT_KEY).remove(PINNED_PATHS_KEY).apply()
      cancelPinnedNotification(context)
      notifyPinnedListeners(emptyList())
      return
    }
    val notification = buildActivityNotification(context, scheme, data, active, remainingMs)
    pinnedNotification = notification
    pinnedActive = active
    pinnedMaxExpiresAt = expiresAt
    manager(context).cancel(ACTIVITY_TAG, ACTIVITY_ID)
    manager(context).notify(ACTIVITY_ID, notification)
    if (active) {
      prefs.edit().remove(PINNED_EXPIRES_AT_KEY).apply()
      cancelPinnedExpiryAlarm(context)
      AgentIslandForegroundService.startOrKeepAlive(context, expiresAt)
    } else {
      prefs.edit().putLong(PINNED_EXPIRES_AT_KEY, expiresAt).apply()
      AgentIslandForegroundService.stop(context, removeNotification = false)
      schedulePinnedExpiryAlarm(context, expiresAt)
    }
  }

  @Synchronized
  fun cancelPinnedActivity(context: Context) {
    setPinnedPaths(context, emptyList())
  }

  @Synchronized
  fun clear(context: Context) {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val hadPinned = readPinnedPaths(prefs).isNotEmpty()
    cancelActivity(context)
    prefs.edit().clear().apply()
    if (hadPinned) notifyPinnedListeners(emptyList())
    val manager = manager(context)
    manager.activeNotifications.filter {
      it.tag == ACTIVITY_TAG || it.tag == ALERT_TAG ||
        (it.tag == null && it.id == ACTIVITY_ID) ||
        it.tag?.startsWith(ALERT_THREAD_TAG) == true ||
        it.tag?.startsWith("$ALERT_TAG-summary:") == true
    }
      .forEach { manager.cancel(it.tag, it.id) }
  }

  @Volatile private var threadOnScreen: String? = null

  fun setThreadOnScreen(path: String?) {
    threadOnScreen = path
  }

  @Synchronized
  fun dismiss(context: Context) {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val hadPinned = readPinnedPaths(prefs).isNotEmpty()
    prefs.edit().putBoolean("dismissed", true).remove(PINNED_PATHS_KEY).apply()
    cancelActivity(context)
    if (hadPinned) notifyPinnedListeners(emptyList())
  }

  private fun sanitizePinnedPaths(paths: List<String>): List<String> =
    paths.mapNotNull { raw ->
      val path = raw.trim()
      path.takeIf { it.startsWith("/threads/") && !it.contains('?') && !it.contains('#') }
    }.distinct().take(16)

  private fun readPinnedPaths(prefs: SharedPreferences): List<String> =
    prefs.getString(PINNED_PATHS_KEY, null)?.lines()?.filter { it.isNotBlank() }.orEmpty()

  private fun writePinnedPaths(prefs: SharedPreferences, paths: List<String>) {
    if (paths.isEmpty()) {
      prefs.edit().remove(PINNED_PATHS_KEY).apply()
    } else {
      prefs.edit().putString(PINNED_PATHS_KEY, paths.joinToString("\n")).apply()
    }
  }

  private fun notifyPinnedListeners(paths: List<String>) {
    pinnedListeners.forEach { it(paths) }
  }

  @Synchronized
  fun expire(context: Context, now: Long = System.currentTimeMillis()) {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val pinnedExpiresAt = prefs.getLong(PINNED_EXPIRES_AT_KEY, 0L)
    if (pinnedExpiresAt in 1L..now) {
      val hadPinned = readPinnedPaths(prefs).isNotEmpty()
      prefs.edit().remove(PINNED_EXPIRES_AT_KEY).remove(PINNED_PATHS_KEY).apply()
      cancelPinnedNotification(context)
      if (hadPinned) notifyPinnedListeners(emptyList())
    }
    val expiresAt = prefs.getLong("expiresAt", 0)
    // An already-dispatched alarm must not remove a newer run's card.
    if (expiresAt > 0 && expiresAt <= now) {
      manager(context).cancel(ACTIVITY_TAG, ACTIVITY_ID)
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        context.getSystemService(AlarmManager::class.java).cancel(expiryIntent(context))
        prefs.edit().remove("expiresAt").apply()
      }
    }
  }

  @Synchronized
  fun receive(context: Context, data: Map<String, String>) {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val updatedAt = data["updated_at"]?.toLongOrNull() ?: return
    val deviceId = prefs.getString("deviceId", null)
    val userId = prefs.getString("userId", null)
    val registered = prefs.getBoolean("enabled", false) &&
      deviceId != null && userId != null &&
      data["device_id"] == deviceId &&
      data["user_hash"] == userHash(userId, deviceId)
    val fresh = System.currentTimeMillis() - updatedAt in -MAX_MESSAGE_AGE_MS..MAX_MESSAGE_AGE_MS
    if (registered && fresh && NotificationManagerCompat.from(context).areNotificationsEnabled()) {
      channels(context)
      val scheme = prefs.getString("scheme", "t3code") ?: "t3code"
      val alerted = showAlert(context, prefs, scheme, data)
      updateActivity(context, prefs, data, updatedAt, alerted)
    }
  }

  // The relay sends this hash instead of the account id, which FCM would see.
  private fun userHash(userId: String, deviceId: String): String =
    MessageDigest.getInstance("SHA-256").digest("$userId:$deviceId".toByteArray())
      .joinToString("") { "%02x".format(it) }

  private fun showAlert(
    context: Context,
    prefs: SharedPreferences,
    scheme: String,
    data: Map<String, String>
  ): Boolean {
    // Queue retries carry the same alert id. Keep a bounded history even when
    // notification A is retried after notification B has already arrived.
    val alertId = data["alert_id"]
    val seen = prefs.getString("seenAlertsOrdered", null)?.split('\n')
      ?: prefs.getStringSet("seenAlerts", emptySet()).orEmpty().toList()
    if (alertId != null && alertId !in seen) {
      // Consume suppressed alerts so retries cannot resurface them later.
      val resumed = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(
        Lifecycle.State.RESUMED
      )
      val visibleThread = threadOnScreen
      val onScreen = resumed && visibleThread != null && data["alert_path"] == visibleThread
      val current = advanceThreadAlert(prefs, data)
      if (!onScreen && current) {
        postAlert(context, scheme, data, alertId)
      }
      prefs.edit().remove("seenAlerts").putString(
        "seenAlertsOrdered",
        (seen.takeLast(63) + alertId).joinToString("\n")
      ).apply()
      // Android drops posts to a blocked channel, so that alert shows nothing.
      return !onScreen && current && (
        Build.VERSION.SDK_INT < 26 ||
          manager(context).getNotificationChannel(ALERT_CHANNEL)?.importance !=
          NotificationManager.IMPORTANCE_NONE
        )
    }
    return false
  }

  private fun postAlert(
    context: Context,
    scheme: String,
    data: Map<String, String>,
    alertId: String
  ) {
    val title = data["alert_title"].orEmpty().take(120)
    // Grouped alerts list up to five 120-character thread titles.
    val body = data["alert_body"].orEmpty().take(608)
    val threadGroup = data["alert_group"]?.takeIf { it.isNotBlank() }
    // alert_id is unique per turn; keying on the thread makes its next alert replace this one.
    // The tag carries the whole group, since distinct groups can share a String hash.
    val tag = threadGroup?.let { "$ALERT_THREAD_TAG$it" } ?: ALERT_TAG
    val id = if (threadGroup != null) 0 else alertId.hashCode()
    val group = threadGroup ?: ALERT_TAG
    val notification = base(context, ALERT_CHANNEL)
      .setContentTitle(title).setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setAutoCancel(true)
      .setGroup(group)
      .setContentIntent(
        contentIntent(context, scheme, data["alert_path"], (threadGroup ?: alertId).hashCode()),
      )
      .build()
    manager(context).notify(tag, id, notification)
    postGroupSummary(context, scheme, group, data)
  }

  // updated_at is when the relay read the thread's current state, so unlike the turn's own
  // time it never moves backward: a push stamped earlier than the thread's last alert is late.
  private fun advanceThreadAlert(prefs: SharedPreferences, data: Map<String, String>): Boolean {
    val group = data["alert_group"]?.takeIf { it.isNotBlank() }
    val at = data["updated_at"]?.toLongOrNull()
    if (group == null || at == null) return true
    val times = prefs.getString("threadAlertTimes", null)?.lines().orEmpty()
      .mapNotNull { line ->
        val parts = line.split('\t', limit = 2)
        parts.getOrNull(1)?.let { key -> parts[0].toLongOrNull()?.let { key to it } }
      }
      .toMap()
    val late = at < (times[group] ?: Long.MIN_VALUE)
    if (!late) {
      val kept = (times - group).entries.toList().takeLast(63).map { "${it.value}\t${it.key}" }
      prefs.edit().putString("threadAlertTimes", (kept + "$at\t$group").joinToString("\n")).apply()
    }
    return !late
  }

  private fun postGroupSummary(
    context: Context,
    scheme: String,
    group: String,
    data: Map<String, String>
  ) {
    val children = manager(context).activeNotifications.filter {
      it.tag == ALERT_TAG && it.notification.group == group
    }
    if (children.size <= 1) return
    val style = NotificationCompat.InboxStyle()
    children.forEach {
      style.addLine(it.notification.extras.getCharSequence(android.app.Notification.EXTRA_TEXT))
    }
    val summary = base(context, ALERT_CHANNEL)
      .setContentTitle(data["alert_title"].orEmpty().take(120))
      .setContentText(data["alert_body"].orEmpty().take(608))
      .setStyle(style)
      .setGroup(group)
      .setGroupSummary(true)
      .setSilent(true)
      .setAutoCancel(true)
      .setContentIntent(contentIntent(context, scheme, data["alert_path"], 0))
      .build()
    manager(context).notify("$ALERT_TAG-summary:$group", 0, summary)
  }

  /**
   * Renders a relay-shaped payload without the registration, freshness and
   * foreground checks, for the showcase capture's staged notifications.
   */
  @Synchronized
  fun showcase(context: Context, scheme: String, data: Map<String, String>) {
    channels(context)
    data["alert_id"]?.let { postAlert(context, scheme, data, it) }
    showActivity(context, scheme, data, data["active"] == "true", RUNNING_LIFETIME_MS)
  }

  private fun updateActivity(
    context: Context,
    prefs: SharedPreferences,
    data: Map<String, String>,
    updatedAt: Long,
    alerted: Boolean
  ) {
    val terminal = singleTerminal(data)
    // Only a one-row card on the alert's own thread is known to show nothing more
    // than the alert. Grouped alerts and cards with other rows stay visible.
    val covered = terminal?.takeIf { alerted && data["alert_path"] == data["activity_path"] }
    if (covered != null) coverTerminal(prefs, covered, updatedAt)
    if (updatedAt < prefs.getLong("lastUpdate", 0)) {
      // A newer replay of this same finish may already show the card.
      if (isCovered(prefs, prefs.getString("lastTerminal", null))) cancelActivity(context)
      return
    }
    prefs.edit().putLong("lastUpdate", updatedAt).putString("lastTerminal", terminal).apply()
    val active = data["active"] == "true"
    // Use absolute state expiry: a replay must not extend a finished card or
    // make an abandoned host look active indefinitely. Older relays omit it.
    val expiresAt = data["activity_expires_at"]?.toLongOrNull()
      ?: if (active) updatedAt + RUNNING_LIFETIME_MS else 0L
    val remainingMs = (expiresAt - System.currentTimeMillis()).coerceAtMost(MAX_LIFETIME_MS)
    val wasActive = prefs.getBoolean("lastActive", false)
    prefs.edit().putBoolean("lastActive", active).apply()
    val ongoingEnabled = prefs.getBoolean("ongoing", false)
    val pinnedPaths = readPinnedPaths(prefs)
    if (!ongoingEnabled && AgentIslandForegroundService.isRunning()) {
      return
    }
    if (!ongoingEnabled && pinnedPaths.isNotEmpty()) {
      // Only allow relay updates whose focal thread is explicitly pinned to the island.
      if (data["activity_path"] !in pinnedPaths) return
    }
    if (remainingMs <= 0 || (!ongoingEnabled && pinnedPaths.isEmpty())) {
      cancelActivity(context)
      prefs.edit().putBoolean("dismissed", false).apply()
      return
    }
    // Dismissing a run includes its finished card. A new run, or toggling
    // activity off/on, arms it again; terminal replays stay dismissed.
    if (active && !wasActive) prefs.edit().putBoolean("dismissed", false).apply()
    if (prefs.getBoolean("dismissed", false) || isCovered(prefs, terminal)) {
      cancelActivity(context)
    } else {
      val scheme = prefs.getString("scheme", "t3code") ?: "t3code"
      showActivity(context, scheme, data, active, remainingMs)
    }
  }

  /** Identifies a finished one-thread card by its path, phase and absolute expiry. */
  private fun singleTerminal(data: Map<String, String>): String? {
    val phase = data["activity_phase"]
    val finished = phase == "completed" || phase == "failed"
    val single = data.containsKey("activity_line_0") && !data.containsKey("activity_line_1")
    val expiresAt = data["activity_expires_at"]
    return "${data["activity_path"]}\n$phase\n$expiresAt"
      .takeIf { finished && single && expiresAt != null }
  }

  private fun isCovered(prefs: SharedPreferences, terminal: String?) =
    terminal != null && terminal == prefs.getString("coveredTerminal", null)

  private fun coverTerminal(prefs: SharedPreferences, terminal: String?, updatedAt: Long) {
    if (updatedAt >= prefs.getLong("lastUpdate", 0) ||
      prefs.getString("lastTerminal", null) == terminal
    ) {
      prefs.edit().putString("coveredTerminal", terminal).apply()
    }
  }

  private fun buildActivityNotification(
    context: Context,
    scheme: String,
    data: Map<String, String>,
    active: Boolean,
    remainingMs: Long
  ): Notification {
    val dismissIntent = PendingIntent.getBroadcast(
      context,
      ACTIVITY_ID,
      Intent(context, AgentActivityDismissReceiver::class.java),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val presentation = ActivityPresentation(data, active)
    val openThread = contentIntent(context, scheme, data["activity_path"], ACTIVITY_ID)
    // Retained results still need Android's ongoing flag to remain promoted.
    val ongoing = active || Build.VERSION.SDK_INT >= 36
    val builder = base(context, ACTIVITY_CHANNEL)
      .setOngoing(ongoing).setOnlyAlertOnce(true).setSilent(true)
      .setTimeoutAfter(remainingMs)
      // Live Updates must remain uncolorized to qualify for promotion.
      .setColorized(false)
      .setRequestPromotedOngoing(ongoing)
      .setShortCriticalText(if (ongoing) presentation.chip else null)
      .setContentIntent(openThread)
      .setDeleteIntent(dismissIntent)
    presentation.applyTo(builder, context)
    val action = presentation.action
    if (action != null && openThread != null) builder.addAction(0, action, openThread)
    if (ongoing) builder.addAction(0, presentation.dismissLabel, dismissIntent)
    return builder.build()
  }

  private fun showActivity(
    context: Context,
    scheme: String,
    data: Map<String, String>,
    active: Boolean,
    remainingMs: Long
  ) {
    val notification = buildActivityNotification(context, scheme, data, active, remainingMs)
    if (!AgentIslandForegroundService.isRunning()) {
      manager(context).cancel(ACTIVITY_ID)
    }
    manager(context).notify(ACTIVITY_TAG, ACTIVITY_ID, notification)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      // Notification timeouts were added in API 26. One inexact alarm also
      // expires cards on Android 7, including when the app process has exited.
      // No exact-alarm permission, foreground service or periodic work needed.
      val expiresAt = System.currentTimeMillis() + remainingMs
      context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit()
        .putLong("expiresAt", expiresAt).apply()
      context.getSystemService(
        AlarmManager::class.java
      ).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, expiresAt, expiryIntent(context))
    }
  }

  private fun pinnedExpiryIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context,
    PINNED_EXPIRY_REQUEST_CODE,
    Intent(context, AgentActivityExpiryReceiver::class.java),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  )

  private fun schedulePinnedExpiryAlarm(context: Context, expiresAt: Long) {
    try {
      context.getSystemService(AlarmManager::class.java)
        ?.set(AlarmManager.RTC, expiresAt, pinnedExpiryIntent(context))
    } catch (_: Throwable) {
      // Notification timeoutAfter still removes the card if scheduling is disallowed.
    }
  }

  private fun cancelPinnedExpiryAlarm(context: Context) {
    try {
      context.getSystemService(AlarmManager::class.java)?.cancel(pinnedExpiryIntent(context))
    } catch (_: Throwable) {
      // Ignore alarm cancellation failures on restricted hosts.
    }
  }

  private fun cancelPinnedNotification(context: Context) {
    pinnedNotification = null
    pinnedActive = false
    pinnedMaxExpiresAt = 0L
    context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
      .edit()
      .remove(PINNED_EXPIRES_AT_KEY)
      .apply()
    cancelPinnedExpiryAlarm(context)
    AgentIslandForegroundService.stop(context, removeNotification = true)
    manager(context).cancel(ACTIVITY_ID)
  }

  private fun expiryIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context,
    ACTIVITY_ID,
    Intent(context, AgentActivityExpiryReceiver::class.java),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  )

  private fun cancelActivity(context: Context) {
    cancelPinnedNotification(context)
    manager(context).cancel(ACTIVITY_TAG, ACTIVITY_ID)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      context.getSystemService(AlarmManager::class.java).cancel(expiryIntent(context))
      context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit().remove("expiresAt").apply()
    }
  }

  private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)

  private fun channels(context: Context) {
    if (Build.VERSION.SDK_INT >= 26) {
      manager(context).createNotificationChannels(
        listOf(
          NotificationChannel(ALERT_CHANNEL, "Agent alerts", NotificationManager.IMPORTANCE_HIGH),
          NotificationChannel(
            ACTIVITY_CHANNEL,
            "Ongoing agent activity",
            NotificationManager.IMPORTANCE_LOW
          ),
        )
      )
    }
  }

  private fun base(context: Context, channel: String): NotificationCompat.Builder =
    NotificationCompat.Builder(context, channel)
      .setPriority(
        if (channel ==
          ALERT_CHANNEL
        ) {
          NotificationCompat.PRIORITY_HIGH
        } else {
          NotificationCompat.PRIORITY_LOW
        }
      )
      .setDefaults(if (channel == ALERT_CHANNEL) Notification.DEFAULT_ALL else 0)
      .setSmallIcon(R.drawable.agent_activity_mark)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setShowWhen(false)

  private fun contentIntent(
    context: Context,
    scheme: String,
    path: String?,
    id: Int
  ): PendingIntent? {
    val threadPath = path?.takeIf { it.startsWith("/threads/") }
    val route = threadPath?.takeUnless { it.contains('?') || it.contains('#') } ?: "/"
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: return null
    intent.setAction(Intent.ACTION_VIEW).setData(Uri.parse("$scheme:/$route"))
      .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      context,
      id,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }
}
