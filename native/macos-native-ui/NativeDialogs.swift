import AppKit
import Foundation

// MARK: - Color Panel Observer

@MainActor
private final class ColorPanelObserver: NSObject {
  var pendingRequestId: Any?
  var lastSelectedHex: String?
  private var closeObserver: NSObjectProtocol?

  func attach(requestId: Any?, initialHex: String?) {
    // Resolve any previous unclosed panel request before starting a new one.
    if let prevId = pendingRequestId {
      MacUIBridge.shared.emitResponse(id: prevId, result: lastSelectedHex)
    }
    detachObserversOnly()

    pendingRequestId = requestId
    let panel = NSColorPanel.shared
    panel.showsAlpha = false
    panel.isContinuous = true

    if let hex = initialHex, let color = NSColor.t3FromHex(hex) {
      panel.color = color
      lastSelectedHex = color.t3HexString
    } else {
      lastSelectedHex = panel.color.t3HexString
    }

    panel.setTarget(self)
    panel.setAction(#selector(handleColorChanged(_:)))

    closeObserver = NotificationCenter.default.addObserver(
      forName: NSWindow.willCloseNotification,
      object: panel,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.handlePanelClosed()
      }
    }

    panel.makeKeyAndOrderFront(nil)
  }

  @objc private func handleColorChanged(_ sender: NSColorPanel) {
    let hex = sender.color.t3HexString
    lastSelectedHex = hex
    MacUIBridge.shared.emitEvent(name: "color-changed", payload: ["hex": hex])
  }

  private func handlePanelClosed() {
    let reqId = pendingRequestId
    let finalHex = lastSelectedHex
    detachObserversOnly()
    pendingRequestId = nil
    MacUIBridge.shared.emitResponse(id: reqId, result: finalHex)
  }

  private func detachObserversOnly() {
    if let obs = closeObserver {
      NotificationCenter.default.removeObserver(obs)
      closeObserver = nil
    }
    let panel = NSColorPanel.shared
    panel.setTarget(nil)
    panel.setAction(nil)
  }

  func shutdown() {
    detachObserversOnly()
    pendingRequestId = nil
    if NSColorPanel.sharedColorPanelExists {
      NSColorPanel.shared.close()
    }
  }
}

// MARK: - Native Dialogs Controller

@MainActor
final class NativeDialogsController {
  static let shared = NativeDialogsController()

  private let colorObserver = ColorPanelObserver()

  private init() {}

  func showAlertSheet(
    contentViewPtr: UInt64,
    requestId: Any?,
    payload: AlertSheetPayload
  ) {
    let window = resolveWindow(contentViewPtr)
    showAlertSheet(in: window, payload: payload) { confirmed in
      MacUIBridge.shared.emitResponse(id: requestId, result: confirmed)
    }
  }

  func showAlertSheet(
    in window: NSWindow?,
    payload: AlertSheetPayload,
    completion: @escaping @MainActor (Bool) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = payload.message
    if let detail = payload.detail {
      alert.informativeText = detail
    }
    alert.alertStyle = payload.destructive ? .critical : .informational

    if let symbolName = payload.iconSymbol,
      let base = NSImage(
        systemSymbolName: SFSymbolMapper.sfSymbolName(for: symbolName),
        accessibilityDescription: nil
      )
    {
      let tintColor: NSColor = payload.destructive ? .systemRed : .controlAccentColor
      let config = NSImage.SymbolConfiguration(pointSize: 44, weight: .regular)
        .applying(NSImage.SymbolConfiguration(hierarchicalColor: tintColor))
      alert.icon = base.withSymbolConfiguration(config) ?? base
    }

    let confirmButton = alert.addButton(withTitle: payload.confirmLabel)
    let cancelButton = alert.addButton(withTitle: payload.cancelLabel)

    confirmButton.hasDestructiveAction = payload.destructive

    if payload.initialFocus == "cancel" {
      confirmButton.keyEquivalent = ""
      cancelButton.keyEquivalent = "\r"
    } else {
      confirmButton.keyEquivalent = "\r"
      cancelButton.keyEquivalent = "\u{1b}"
    }

    if let window {
      alert.beginSheetModal(for: window) { response in
        MainActor.assumeIsolated {
          completion(response == .alertFirstButtonReturn)
        }
      }
    } else {
      let response = alert.runModal()
      completion(response == .alertFirstButtonReturn)
    }
  }

  func pickColor(
    contentViewPtr: UInt64,
    requestId: Any?,
    payload: PickColorPayload
  ) {
    _ = contentViewPtr
    if payload.mode == "eyedropper" {
      runEyedropper { hex in
        MacUIBridge.shared.emitResponse(id: requestId, result: hex)
      }
    } else {
      colorObserver.attach(requestId: requestId, initialHex: payload.initialHex)
    }
  }

  func runEyedropper(completion: @escaping @MainActor (String?) -> Void) {
    let sampler = NSColorSampler()
    sampler.show { selectedColor in
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          let hex = selectedColor?.t3HexString
          if let hex {
            MacUIBridge.shared.emitEvent(name: "color-changed", payload: ["hex": hex])
          }
          completion(hex)
        }
      }
    }
  }

  func shutdown() {
    colorObserver.shutdown()
  }
}
