import AppKit
import Combine
import Foundation
import SwiftUI

// MARK: - Menu Bar Observable State

@MainActor
private final class MenuBarStore: ObservableObject {
  @Published var runningCount: Int = 0
  @Published var waitingCount: Int = 0
  @Published var snoozedCount: Int = 0
  @Published var threads: [MenuBarThreadItem] = []

  var activeCount: Int {
    runningCount + waitingCount
  }

  func apply(_ payload: MenuBarStatePayload) {
    runningCount = payload.runningCount
    waitingCount = payload.waitingCount
    snoozedCount = payload.snoozedCount
    threads = payload.threads
  }
}

// MARK: - Menu Bar Popover SwiftUI View

private struct MenuBarPopoverView: View {
  @ObservedObject var store: MenuBarStore
  let onSelectThread: (String) -> Void
  let onAction: (String) -> Void

  var body: some View {
    VStack(spacing: 0) {
      headerSection
      Divider()
      statusStrip
      Divider()
      threadListSection
      Divider()
      quickActionsSection
    }
    .frame(width: 340)
  }

  private var headerSection: some View {
    HStack(spacing: 10) {
      Image(systemName: store.runningCount > 0 ? "terminal.fill" : "sparkles")
        .font(.system(size: 18, weight: .semibold))
        .symbolRenderingMode(.hierarchical)
        .foregroundStyle(.tint)

      VStack(alignment: .leading, spacing: 1) {
        Text("HyperCode")
          .font(.headline)
        Text(
          store.activeCount > 0
            ? "\(store.activeCount) 个活跃任务"
            : "当前无运行中的任务"
        )
        .font(.caption)
        .foregroundStyle(.secondary)
      }

      Spacer()

      let totalTracked = max(1, store.runningCount + store.waitingCount + store.snoozedCount)
      Gauge(
        value: Double(store.runningCount),
        in: 0...Double(totalTracked)
      ) {
        EmptyView()
      } currentValueLabel: {
        Text("\(store.runningCount)")
          .font(.caption2.monospacedDigit().bold())
      }
      .gaugeStyle(.accessoryCircularCapacity)
      .tint(.accentColor)
      .scaleEffect(0.72)
      .frame(width: 34, height: 34)
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 12)
  }

  private var statusStrip: some View {
    HStack(spacing: 8) {
      statusPill(title: "运行中", count: store.runningCount, symbol: "play.circle.fill", tint: .green)
      statusPill(title: "等待中", count: store.waitingCount, symbol: "clock.fill", tint: .orange)
      statusPill(title: "已延后", count: store.snoozedCount, symbol: "alarm.fill", tint: .indigo)
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
  }

  private func statusPill(title: String, count: Int, symbol: String, tint: Color) -> some View {
    HStack(spacing: 5) {
      Image(systemName: symbol)
        .font(.caption)
        .foregroundStyle(tint)
      Text(title)
        .font(.caption2)
        .foregroundStyle(.secondary)
      Spacer(minLength: 2)
      Text("\(count)")
        .font(.caption.monospacedDigit().weight(.semibold))
        .foregroundStyle(.primary)
    }
    .padding(.horizontal, 8)
    .padding(.vertical, 5)
    .frame(maxWidth: .infinity)
    .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
  }

  private var threadListSection: some View {
    Group {
      if store.threads.isEmpty {
        ContentUnavailableView {
          Label("暂无活跃线程", systemImage: "bubble.left.and.bubble.right")
            .font(.subheadline)
        } description: {
          Text("创建新线程或在主窗口开始编码任务。")
            .font(.caption)
        }
        .frame(height: 150)
      } else {
        ScrollView {
          LazyVStack(spacing: 4) {
            ForEach(store.threads) { thread in
              Button {
                onSelectThread(thread.id)
              } label: {
                HStack(spacing: 10) {
                  threadStatusIcon(thread.status)
                    .frame(width: 16, height: 16)

                  VStack(alignment: .leading, spacing: 2) {
                    Text(thread.title)
                      .font(.system(size: 12.5, weight: .medium))
                      .foregroundStyle(.primary)
                      .lineLimit(1)

                    HStack(spacing: 6) {
                      if let project = thread.projectName {
                        Text(project)
                          .font(.caption2)
                          .foregroundStyle(.secondary)
                          .lineLimit(1)
                      }
                      if let updated = thread.updatedLabel {
                        Text(updated)
                          .font(.caption2.monospacedDigit())
                          .foregroundStyle(.tertiary)
                          .lineLimit(1)
                      }
                    }
                  }

                  Spacer()

                  Image(systemName: "chevron.right")
                    .font(.caption2)
                    .foregroundStyle(.tertiary)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .contentShape(Rectangle())
                .background(Color.primary.opacity(0.03), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
              }
              .buttonStyle(.plain)
            }
          }
          .padding(10)
        }
        .frame(maxHeight: 240)
      }
    }
  }

  @ViewBuilder
  private func threadStatusIcon(_ status: String) -> some View {
    switch status.lowercased() {
    case "running", "working", "active":
      Image(systemName: "bolt.circle.fill")
        .foregroundStyle(.green)
        .font(.system(size: 13))
    case "waiting", "approval", "needs_input":
      Image(systemName: "exclamationmark.circle.fill")
        .foregroundStyle(.orange)
        .font(.system(size: 13))
    case "snoozed":
      Image(systemName: "alarm.fill")
        .foregroundStyle(.indigo)
        .font(.system(size: 12))
    case "error", "failed":
      Image(systemName: "xmark.circle.fill")
        .foregroundStyle(.red)
        .font(.system(size: 13))
    default:
      Image(systemName: "checkmark.circle.fill")
        .foregroundStyle(.secondary)
        .font(.system(size: 12))
    }
  }

  private var quickActionsSection: some View {
    VStack(spacing: 6) {
      HStack(spacing: 8) {
        Button {
          onAction("new-thread")
        } label: {
          Label("新建线程", systemImage: "plus.bubble")
            .frame(maxWidth: .infinity)
        }
        .t3GlassProminentButton()
        .controlSize(.small)

        Button {
          onAction("reveal-window")
        } label: {
          Label("显示主窗口", systemImage: "macwindow")
            .frame(maxWidth: .infinity)
        }
        .t3GlassButton()
        .controlSize(.small)
      }

      HStack(spacing: 8) {
        Button {
          onAction("open-control-center")
        } label: {
          Label("Liquid Glass 控制中心", systemImage: "sparkles")
            .frame(maxWidth: .infinity)
        }
        .t3GlassButton()
        .controlSize(.small)

        Button {
          onAction("open-settings")
        } label: {
          Label("设置", systemImage: "gearshape")
        }
        .t3GlassButton()
        .controlSize(.small)
      }
    }
    .padding(10)
  }
}

// MARK: - Menu Bar Extra Controller

@MainActor
final class MenuBarExtraController: NSObject {
  static let shared = MenuBarExtraController()

  private let store = MenuBarStore()
  private var statusItem: NSStatusItem?
  private var popover: NSPopover?

  private override init() {
    super.init()
  }

  func updateMenuBarState(
    requestId: Any?,
    payload: MenuBarStatePayload
  ) {
    store.apply(payload)

    if payload.enabled {
      ensureStatusItem()
      updateStatusButtonAppearance()
    } else {
      removeStatusItem()
    }

    MacUIBridge.shared.emitResponse(id: requestId, result: true)
  }

  private func ensureStatusItem() {
    if statusItem != nil { return }

    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    if let button = item.button {
      button.target = self
      button.action = #selector(handleStatusButtonClick(_:))
      button.sendAction(on: [.leftMouseUp, .rightMouseUp])
      button.toolTip = "HyperCode"
    }
    statusItem = item

    let pop = NSPopover()
    pop.behavior = .transient
    pop.animates = true
    let rootView = MenuBarPopoverView(
      store: store,
      onSelectThread: { [weak self] threadId in
        self?.closePopover()
        MacUIBridge.shared.emitEvent(name: "open-thread", payload: ["threadId": threadId])
      },
      onAction: { [weak self] eventName in
        self?.closePopover()
        if eventName == "open-control-center" {
          ControlCenterController.shared.openControlCenter(
            contentViewPtr: 0,
            requestId: nil,
            payload: ControlCenterPayload(tab: "appearance", preferences: nil, palette: nil, isDark: nil)
          )
        }
        MacUIBridge.shared.emitEvent(name: eventName, payload: [:])
      }
    )
    pop.contentViewController = NSHostingController(rootView: rootView)
    popover = pop
  }

  private func updateStatusButtonAppearance() {
    guard let button = statusItem?.button else { return }

    let symbolName = store.runningCount > 0 ? "terminal.fill" : "sparkles"
    if let image = NSImage(systemSymbolName: symbolName, accessibilityDescription: "HyperCode") {
      let config = NSImage.SymbolConfiguration(pointSize: 13.5, weight: .medium)
      let configured = image.withSymbolConfiguration(config) ?? image
      configured.isTemplate = true
      button.image = configured
      button.imagePosition = store.activeCount > 0 ? .imageLeading : .imageOnly
    }

    if store.activeCount > 0 {
      button.title = " \(store.activeCount)"
    } else {
      button.title = ""
    }
  }

  @objc private func handleStatusButtonClick(_ sender: NSStatusBarButton) {
    if let event = NSApp.currentEvent, event.type == .rightMouseUp {
      showQuickContextMenu(from: sender)
      return
    }

    guard let pop = popover else { return }
    if pop.isShown {
      pop.performClose(sender)
    } else {
      pop.show(relativeTo: sender.bounds, of: sender, preferredEdge: .minY)
      pop.contentViewController?.view.window?.makeKey()
    }
  }

  private func showQuickContextMenu(from button: NSStatusBarButton) {
    let menu = NSMenu(title: "HyperCode")
    let actions: [(String, String, String)] = [
      ("新建线程", "plus.bubble", "new-thread"),
      ("显示主窗口", "macwindow", "reveal-window"),
      ("Liquid Glass 控制中心", "sparkles", "open-control-center"),
      ("设置", "gearshape", "open-settings"),
    ]
    for (title, symbol, eventName) in actions {
      let item = NSMenuItem(
        title: title,
        action: #selector(handleQuickMenuAction(_:)),
        keyEquivalent: ""
      )
      item.target = self
      item.representedObject = eventName
      if let img = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) {
        img.isTemplate = true
        item.image = img
      }
      menu.addItem(item)
    }
    menu.popUp(positioning: nil, at: NSPoint(x: 0, y: button.bounds.height + 4), in: button)
  }

  @objc private func handleQuickMenuAction(_ sender: NSMenuItem) {
    if let eventName = sender.representedObject as? String {
      if eventName == "open-control-center" {
        ControlCenterController.shared.openControlCenter(
          contentViewPtr: 0,
          requestId: nil,
          payload: ControlCenterPayload(tab: "appearance", preferences: nil, palette: nil, isDark: nil)
        )
      }
      MacUIBridge.shared.emitEvent(name: eventName, payload: [:])
    }
  }

  private func closePopover() {
    popover?.performClose(nil)
  }

  private func removeStatusItem() {
    closePopover()
    popover = nil
    if let item = statusItem {
      NSStatusBar.system.removeStatusItem(item)
      statusItem = nil
    }
  }

  func shutdown() {
    removeStatusItem()
  }
}
