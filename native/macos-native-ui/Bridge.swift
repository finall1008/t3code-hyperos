import AppKit
import Darwin
import Foundation

// MARK: - Bridge Singleton

final class MacUIBridge {
  static let shared = MacUIBridge()

  private let lock = NSLock()
  private var readFd: Int32 = -1
  private var writeFd: Int32 = -1

  private init() {}

  func initializeSocketPair() -> Int32 {
    lock.lock()
    defer { lock.unlock() }

    if readFd >= 0 && writeFd >= 0 {
      return readFd
    }

    var fds: [Int32] = [-1, -1]
    guard Darwin.socketpair(AF_UNIX, SOCK_STREAM, 0, &fds) == 0 else {
      return -1
    }

    // Both ends FD_CLOEXEC so child processes do not inherit the bridge descriptors.
    _ = fcntl(fds[0], F_SETFD, FD_CLOEXEC)
    _ = fcntl(fds[1], F_SETFD, FD_CLOEXEC)

    // Write end O_NONBLOCK + SO_NOSIGPIPE so AppKit never blocks or crashes on SIGPIPE.
    let currentFlags = fcntl(fds[1], F_GETFL, 0)
    if currentFlags >= 0 {
      _ = fcntl(fds[1], F_SETFL, currentFlags | O_NONBLOCK)
    }
    var noSigPipe: Int32 = 1
    _ = setsockopt(
      fds[1],
      SOL_SOCKET,
      SO_NOSIGPIPE,
      &noSigPipe,
      socklen_t(MemoryLayout<Int32>.size)
    )

    readFd = fds[0]
    writeFd = fds[1]
    return readFd
  }

  func closeWriteEnd() {
    lock.lock()
    if writeFd >= 0 {
      Darwin.close(writeFd)
      writeFd = -1
    }
    // Caller owns readFd once returned by t3_macui_init; reset our tracking handle.
    readFd = -1
    lock.unlock()
  }

  func emitResponse(id: Any?, result: Any?) {
    guard let id else { return }
    var message: [String: Any] = [
      "type": "response",
      "id": id,
    ]
    message["result"] = result ?? NSNull()
    emitDictionary(message)
  }

  func emitError(id: Any?, error: String) {
    var message: [String: Any] = [
      "type": "response",
      "error": error,
    ]
    if let id {
      message["id"] = id
    }
    emitDictionary(message)
  }

  func emitEvent(name: String, payload: Any? = nil) {
    var message: [String: Any] = [
      "type": "event",
      "event": name,
    ]
    if let payload {
      message["payload"] = payload
    }
    emitDictionary(message)
  }

  private func emitDictionary(_ dict: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(dict),
      var data = try? JSONSerialization.data(withJSONObject: dict, options: [])
    else {
      return
    }
    data.append(0x0A)  // NDJSON newline delimiter

    lock.lock()
    defer { lock.unlock() }

    guard writeFd >= 0 else { return }

    data.withUnsafeBytes { rawBuffer in
      guard let base = rawBuffer.baseAddress else { return }
      var totalWritten = 0
      let totalBytes = rawBuffer.count
      var eagainRetries = 0

      while totalWritten < totalBytes {
        let written = Darwin.write(
          writeFd,
          base.advanced(by: totalWritten),
          totalBytes - totalWritten
        )
        if written > 0 {
          totalWritten += written
          eagainRetries = 0
        } else if written < 0 {
          let err = errno
          if err == EINTR {
            continue
          }
          if err == EAGAIN || err == EWOULDBLOCK {
            eagainRetries += 1
            if eagainRetries > 20 {
              break
            }
            usleep(500)
            continue
          }
          break
        } else {
          break
        }
      }
    }
  }
}

// MARK: - Pointer & Haptics Helpers

@MainActor
func resolveContentView(_ ptr: UInt64) -> NSView? {
  guard ptr != 0, let raw = UnsafeRawPointer(bitPattern: UInt(ptr)) else {
    return nil
  }
  let object = Unmanaged<AnyObject>.fromOpaque(raw).takeUnretainedValue()
  return object as? NSView
}

@MainActor
func resolveWindow(_ ptr: UInt64) -> NSWindow? {
  if let view = resolveContentView(ptr), let win = view.window {
    return win
  }
  return NSApp.keyWindow ?? NSApp.mainWindow
}

@MainActor
func performNativeHaptic(_ patternName: String = "generic") {
  let pattern: NSHapticFeedbackManager.FeedbackPattern
  switch patternName {
  case "alignment":
    pattern = .alignment
  case "levelChange", "level-change":
    pattern = .levelChange
  default:
    pattern = .generic
  }
  NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .now)
}

// MARK: - Command Router

@MainActor
private func dispatchNativeCommand(
  contentViewPtr: UInt64,
  id: Any?,
  cmd: String,
  payload: [String: Any]
) {
  switch cmd {
  case "showMenu", "show-menu":
    let parsed = ShowMenuPayload.parse(payload)
    NativeMenuController.shared.showMenu(
      contentViewPtr: contentViewPtr,
      requestId: id,
      payload: parsed
    )

  case "showAlertSheet", "show-alert-sheet":
    let parsed = AlertSheetPayload.parse(payload)
    NativeDialogsController.shared.showAlertSheet(
      contentViewPtr: contentViewPtr,
      requestId: id,
      payload: parsed
    )

  case "showCustomSnooze", "show-custom-snooze":
    let parsed = CustomSnoozePayload.parse(payload)
    CustomSnoozeController.shared.showCustomSnooze(
      contentViewPtr: contentViewPtr,
      requestId: id,
      payload: parsed
    )

  case "pickColor", "pick-color":
    let parsed = PickColorPayload.parse(payload)
    NativeDialogsController.shared.pickColor(
      contentViewPtr: contentViewPtr,
      requestId: id,
      payload: parsed
    )

  case "showQuickLook", "show-quick-look":
    let parsed = QuickLookPayload.parse(payload)
    QuickLookAndShareController.shared.showQuickLook(
      requestId: id,
      payload: parsed
    )

  case "showSharePicker", "show-share-picker":
    let parsed = SharePickerPayload.parse(payload)
    QuickLookAndShareController.shared.showSharePicker(
      contentViewPtr: contentViewPtr,
      requestId: id,
      payload: parsed
    )

  case "showHudToast", "show-hud-toast":
    let parsed = HudToastPayload.parse(payload)
    HudToastController.shared.showHudToast(
      contentViewPtr: contentViewPtr,
      requestId: id,
      payload: parsed
    )

  case "updateMenuBarState", "update-menu-bar-state":
    let parsed = MenuBarStatePayload.parse(payload)
    MenuBarExtraController.shared.updateMenuBarState(
      requestId: id,
      payload: parsed
    )

  case "openControlCenter", "open-control-center":
    let parsed = ControlCenterPayload.parse(payload)
    ControlCenterController.shared.openControlCenter(
      contentViewPtr: contentViewPtr,
      requestId: id,
      payload: parsed
    )

  case "syncControlCenter", "sync-control-center":
    let parsed = ControlCenterPayload.parse(payload)
    ControlCenterController.shared.syncControlCenter(
      requestId: id,
      payload: parsed
    )

  case "syncPreferences", "sync-preferences":
    let prefsDict = (payload["preferences"] as? [String: Any]) ?? payload
    let parsed = ControlCenterPayload(
      tab: nil,
      preferences: NativePreferences.parse(prefsDict),
      palette: nil,
      isDark: nil
    )
    ControlCenterController.shared.syncControlCenter(
      requestId: id,
      payload: parsed
    )

  case "setAppearance", "set-appearance":
    let isDark = payload["isDark"] as? Bool
    if let isDark {
      TitlebarControlsOverlayController.shared.setAppearance(isDark: isDark)
      ThreadDetailsOverlayController.shared.setAppearance(isDark: isDark)
    }
    let parsed = ControlCenterPayload(
      tab: nil,
      preferences: nil,
      palette: nil,
      isDark: isDark
    )
    ControlCenterController.shared.syncControlCenter(
      requestId: id,
      payload: parsed
    )

  case "updateTitlebarControlsOverlay", "update-titlebar-controls-overlay":
    let parsed = TitlebarControlsOverlayPayload.parse(payload)
    TitlebarControlsOverlayController.shared.update(
      contentViewPtr: contentViewPtr,
      requestId: id,
      payload: parsed
    )

  case "updateThreadDetailsOverlay", "update-thread-details-overlay":
    let parsed = ThreadDetailsOverlayPayload.parse(payload)
    ThreadDetailsOverlayController.shared.update(
      contentViewPtr: contentViewPtr,
      requestId: id,
      payload: parsed
    )

  case "performHaptic", "perform-haptic":
    let pattern = (payload["pattern"] as? String) ?? "generic"
    performNativeHaptic(pattern)
    MacUIBridge.shared.emitResponse(id: id, result: true)

  default:
    MacUIBridge.shared.emitError(id: id, error: "Unknown command: \(cmd)")
  }
}

@MainActor
private func performAllShutdownCleanup() {
  TitlebarControlsOverlayController.shared.shutdown()
  ThreadDetailsOverlayController.shared.shutdown()
  ControlCenterController.shared.shutdown()
  HudToastController.shared.shutdown()
  MenuBarExtraController.shared.shutdown()
  CustomSnoozeController.shared.shutdown()
  NativeDialogsController.shared.shutdown()
  QuickLookAndShareController.shared.shutdown()
  MacUIBridge.shared.closeWriteEnd()
}

// MARK: - C ABI Exports (@_cdecl)

@_cdecl("t3_macui_capabilities")
public func t3_macui_capabilities() -> Int32 {
  var flags: Int32 = 0
  flags |= 1  // bit 0: available
  flags |= 2  // bit 1: SwiftUI available
  if #available(macOS 26.0, *) {
    flags |= 4  // bit 2: macOS 26+ Liquid Glass
  }
  if ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 27 {
    flags |= 8  // bit 3: macOS 27+ interactive glass (runtime check)
  }
  flags |= 16  // bit 4: Quick Look (QLPreviewPanel)
  flags |= 32  // bit 5: Color Sampler (NSColorSampler)
  flags |= 64  // bit 6: Status Item (NSStatusItem)
  flags |= 128  // bit 7: Haptics (NSHapticFeedbackManager)
  return flags
}

@_cdecl("t3_macui_os_version")
public func t3_macui_os_version(
  _ outBuf: UnsafeMutablePointer<CChar>?,
  _ outBufLen: Int32
) -> Int32 {
  let version = ProcessInfo.processInfo.operatingSystemVersion
  let str = "\(version.majorVersion).\(version.minorVersion).\(version.patchVersion)"
  let utf8 = Array(str.utf8)

  guard let outBuf, outBufLen > 0 else {
    return Int32(utf8.count)
  }

  let maxCopy = min(utf8.count, Int(outBufLen) - 1)
  if maxCopy > 0 {
    for i in 0..<maxCopy {
      outBuf[i] = CChar(bitPattern: utf8[i])
    }
  }
  outBuf[maxCopy] = 0
  return Int32(maxCopy)
}

@_cdecl("t3_macui_init")
public func t3_macui_init() -> Int32 {
  return MacUIBridge.shared.initializeSocketPair()
}

@_cdecl("t3_macui_command")
public func t3_macui_command(
  _ contentViewPtr: UInt64,
  _ jsonUtf8: UnsafePointer<CChar>?
) -> Int32 {
  guard let jsonUtf8 else { return 0 }
  let jsonString = String(cString: jsonUtf8)
  guard let data = jsonString.data(using: .utf8),
    let root = (try? JSONSerialization.jsonObject(with: data, options: [])) as? [String: Any],
    let cmd = (root["cmd"] as? String) ?? (root["command"] as? String),
    !cmd.isEmpty
  else {
    return 0
  }

  let requestId: Any?
  if let strId = root["id"] as? String {
    requestId = strId
  } else if let numId = intValue(root["id"]) {
    requestId = numId
  } else {
    requestId = nil
  }
  let payload = (root["payload"] as? [String: Any]) ?? [:]

  DispatchQueue.main.async {
    MainActor.assumeIsolated {
      dispatchNativeCommand(
        contentViewPtr: contentViewPtr,
        id: requestId,
        cmd: cmd,
        payload: payload
      )
    }
  }
  return 1
}

@_cdecl("t3_macui_shutdown")
public func t3_macui_shutdown() {
  if Thread.isMainThread {
    MainActor.assumeIsolated {
      performAllShutdownCleanup()
    }
  } else {
    DispatchQueue.main.sync {
      MainActor.assumeIsolated {
        performAllShutdownCleanup()
      }
    }
  }
}
