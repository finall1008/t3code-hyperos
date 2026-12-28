import AppKit
import Foundation
import SwiftUI

// MARK: - HUD Toast SwiftUI View

private struct HudToastView: View {
  let payload: HudToastPayload
  let bounceToken: Int
  let onAction: ((String) -> Void)?

  private var resolvedSymbol: String {
    if let custom = payload.symbol, !custom.isEmpty {
      return SFSymbolMapper.sfSymbolName(for: custom)
    }
    switch payload.tone {
    case "success": return "checkmark.circle.fill"
    case "warning": return "exclamationmark.triangle.fill"
    case "error": return "xmark.circle.fill"
    default: return "info.circle.fill"
    }
  }

  private var toneColor: Color {
    switch payload.tone {
    case "success": return .green
    case "warning": return .orange
    case "error": return .red
    case "loading": return .accentColor
    default: return .accentColor
    }
  }

  var body: some View {
    HStack(spacing: 10) {
      if payload.tone == "loading" {
        ProgressView()
          .controlSize(.small)
          .frame(width: 18, height: 18)
      } else {
        Image(systemName: resolvedSymbol)
          .font(.system(size: 16, weight: .semibold))
          .symbolRenderingMode(.hierarchical)
          .foregroundStyle(toneColor)
          .symbolEffect(.bounce, value: bounceToken)
      }

      VStack(alignment: .leading, spacing: 1) {
        Text(payload.title)
          .font(.system(size: 13, weight: .semibold))
          .foregroundStyle(.primary)
          .lineLimit(1)

        if let msg = payload.message, !msg.isEmpty {
          Text(msg)
            .font(.system(size: 11.5))
            .foregroundStyle(.secondary)
            .lineLimit(2)
        }
      }

      if let actionLabel = payload.actionLabel, let actionId = payload.actionId {
        Button(actionLabel) {
          onAction?(actionId)
        }
        .t3GlassButton()
        .controlSize(.small)
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
    .t3GlassCapsule()
    .fixedSize()
    .padding(10)
  }
}

// MARK: - HUD Toast Controller

@MainActor
final class HudToastController {
  static let shared = HudToastController()

  private var panel: NSPanel?
  private var dismissWorkItem: DispatchWorkItem?
  private var bounceCounter: Int = 0

  private init() {}

  func showHudToast(
    contentViewPtr: UInt64,
    requestId: Any?,
    payload: HudToastPayload
  ) {
    let ownerWindow = resolveWindow(contentViewPtr)
    presentHudToast(in: ownerWindow, payload: payload)
    MacUIBridge.shared.emitResponse(id: requestId, result: true)
  }

  func presentHudToast(in ownerWindow: NSWindow?, payload: HudToastPayload) {
    dismissWorkItem?.cancel()
    dismissWorkItem = nil

    bounceCounter += 1
    let currentToken = bounceCounter

    let view = HudToastView(
      payload: payload,
      bounceToken: currentToken,
      onAction: { [weak self] actionId in
        MacUIBridge.shared.emitEvent(name: "hud-action", payload: ["actionId": actionId])
        self?.hidePanel(animated: true)
      }
    )

    let hosting = NSHostingController(rootView: view)
    hosting.view.wantsLayer = true
    hosting.view.layer?.backgroundColor = NSColor.clear.cgColor

    let toastPanel: NSPanel
    if let existing = panel {
      toastPanel = existing
      toastPanel.contentViewController = hosting
    } else {
      let created = NSPanel(
        contentRect: .zero,
        styleMask: [.borderless, .nonactivatingPanel],
        backing: .buffered,
        defer: false
      )
      created.isOpaque = false
      created.backgroundColor = .clear
      created.hasShadow = false
      created.level = .floating
      created.hidesOnDeactivate = false
      created.isMovable = false
      created.collectionBehavior = [.canJoinAllSpaces, .transient, .ignoresCycle]
      created.contentViewController = hosting
      panel = created
      toastPanel = created
    }

    toastPanel.ignoresMouseEvents = (payload.actionLabel == nil || payload.actionId == nil)
    if let appearance = ownerWindow?.effectiveAppearance {
      toastPanel.appearance = appearance
    }

    hosting.view.layoutSubtreeIfNeeded()
    let fitting = hosting.view.fittingSize
    let width = max(160, min(520, ceil(fitting.width)))
    let height = max(48, ceil(fitting.height))

    let targetOrigin: NSPoint
    if let win = ownerWindow, win.isVisible {
      let frame = win.frame
      let x = frame.midX - width / 2.0
      let y = frame.maxY - 46.0 - height
      targetOrigin = NSPoint(x: x, y: y)
    } else if let screen = NSScreen.main {
      let visible = screen.visibleFrame
      let x = visible.midX - width / 2.0
      let y = visible.maxY - 24.0 - height
      targetOrigin = NSPoint(x: x, y: y)
    } else {
      targetOrigin = NSPoint(x: 400, y: 600)
    }

    let startOrigin = NSPoint(x: targetOrigin.x, y: targetOrigin.y + 8.0)
    toastPanel.parent?.removeChildWindow(toastPanel)
    toastPanel.setFrame(NSRect(origin: startOrigin, size: NSSize(width: width, height: height)), display: true)
    toastPanel.alphaValue = 0.0
    if let win = ownerWindow, win.isVisible {
      win.addChildWindow(toastPanel, ordered: .above)
    } else {
      toastPanel.orderFrontRegardless()
    }

    NSAnimationContext.runAnimationGroup { ctx in
      ctx.duration = 0.22
      ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
      toastPanel.animator().alphaValue = 1.0
      toastPanel.animator().setFrameOrigin(targetOrigin)
    }

    let work = DispatchWorkItem { [weak self] in
      MainActor.assumeIsolated {
        self?.hidePanel(animated: true)
      }
    }
    dismissWorkItem = work
    DispatchQueue.main.asyncAfter(
      deadline: .now() + .milliseconds(payload.durationMs),
      execute: work
    )
  }

  private func hidePanel(animated: Bool) {
    dismissWorkItem?.cancel()
    dismissWorkItem = nil
    guard let toastPanel = panel else { return }

    if animated {
      NSAnimationContext.runAnimationGroup({ ctx in
        ctx.duration = 0.20
        ctx.timingFunction = CAMediaTimingFunction(name: .easeIn)
        toastPanel.animator().alphaValue = 0.0
      }, completionHandler: { [weak toastPanel] in
        DispatchQueue.main.async {
          if let p = toastPanel, p.alphaValue <= 0.01 {
            p.parent?.removeChildWindow(p)
            p.orderOut(nil)
          }
        }
      })
    } else {
      toastPanel.parent?.removeChildWindow(toastPanel)
      toastPanel.orderOut(nil)
    }
  }

  func shutdown() {
    dismissWorkItem?.cancel()
    dismissWorkItem = nil
    if let toastPanel = panel {
      toastPanel.parent?.removeChildWindow(toastPanel)
      toastPanel.orderOut(nil)
      toastPanel.close()
    }
    panel = nil
  }
}
