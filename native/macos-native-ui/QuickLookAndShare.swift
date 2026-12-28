import AppKit
import Foundation
import QuickLookUI

// MARK: - Quick Look & Share Controller

@MainActor
final class QuickLookAndShareController: NSObject, QLPreviewPanelDataSource, QLPreviewPanelDelegate {
  static let shared = QuickLookAndShareController()

  private var previewURLs: [NSURL] = []

  private override init() {
    super.init()
  }

  // MARK: Quick Look (QLPreviewPanel)

  func showQuickLook(
    requestId: Any?,
    payload: QuickLookPayload
  ) {
    let fm = FileManager.default
    let validURLs: [NSURL] = payload.paths.compactMap { path in
      let expanded = (path as NSString).expandingTildeInPath
      guard fm.fileExists(atPath: expanded) else { return nil }
      return NSURL(fileURLWithPath: expanded)
    }

    guard !validURLs.isEmpty else {
      MacUIBridge.shared.emitResponse(id: requestId, result: false)
      return
    }

    previewURLs = validURLs
    let clampedIndex = min(max(0, payload.index), validURLs.count - 1)

    guard let panel = QLPreviewPanel.shared() else {
      MacUIBridge.shared.emitResponse(id: requestId, result: false)
      return
    }

    panel.dataSource = self
    panel.delegate = self
    panel.reloadData()
    panel.currentPreviewItemIndex = clampedIndex
    panel.makeKeyAndOrderFront(nil)

    MacUIBridge.shared.emitResponse(id: requestId, result: true)
  }

  nonisolated func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int {
    return MainActor.assumeIsolated {
      previewURLs.count
    }
  }

  nonisolated func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> (any QLPreviewItem)! {
    return MainActor.assumeIsolated {
      guard index >= 0 && index < previewURLs.count else { return nil }
      return previewURLs[index]
    }
  }

  // MARK: Share Picker (NSSharingServicePicker)

  func showSharePicker(
    contentViewPtr: UInt64,
    requestId: Any?,
    payload: SharePickerPayload
  ) {
    var items: [Any] = []

    if let urlString = payload.url, let parsedUrl = URL(string: urlString) {
      items.append(parsedUrl)
    }

    let fm = FileManager.default
    for path in payload.filePaths {
      let expanded = (path as NSString).expandingTildeInPath
      if fm.fileExists(atPath: expanded) {
        items.append(URL(fileURLWithPath: expanded))
      }
    }

    if let text = payload.text, !text.isEmpty {
      items.append(text)
    }

    guard !items.isEmpty else {
      MacUIBridge.shared.emitResponse(id: requestId, result: false)
      return
    }

    let targetView = resolveContentView(contentViewPtr)
      ?? NSApp.keyWindow?.contentView
      ?? NSApp.mainWindow?.contentView

    guard let view = targetView else {
      MacUIBridge.shared.emitResponse(id: requestId, result: false)
      return
    }

    let anchorRect: NSRect
    if let x = payload.x, let y = payload.y {
      let scaledX = CGFloat(x * payload.zoomFactor)
      let scaledY = CGFloat(y * payload.zoomFactor)
      let yPt = view.isFlipped ? scaledY : (view.bounds.height - scaledY)
      anchorRect = NSRect(x: scaledX, y: yPt, width: 1, height: 1)
    } else if let win = view.window {
      let mouseScreen = NSEvent.mouseLocation
      let mouseWin = win.convertPoint(fromScreen: mouseScreen)
      let mouseView = view.convert(mouseWin, from: nil)
      anchorRect = NSRect(x: mouseView.x, y: mouseView.y, width: 1, height: 1)
    } else {
      anchorRect = NSRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
    }

    let picker = NSSharingServicePicker(items: items)
    picker.show(relativeTo: anchorRect, of: view, preferredEdge: .minY)

    MacUIBridge.shared.emitResponse(id: requestId, result: true)
  }

  func shutdown() {
    if QLPreviewPanel.sharedPreviewPanelExists(),
      let panel = QLPreviewPanel.shared(),
      panel.isVisible
    {
      panel.orderOut(nil)
    }
    previewURLs = []
  }
}
