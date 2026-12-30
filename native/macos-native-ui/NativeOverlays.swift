import AppKit
import Combine
import Foundation
import QuartzCore
import SwiftUI

// MARK: - Coordinate & Appearance Helpers

@MainActor
private func isAppearanceDark(_ appearance: NSAppearance?) -> Bool {
  let effective = appearance ?? NSApp.effectiveAppearance
  let match = effective.bestMatch(from: [.aqua, .darkAqua])
  return match == .darkAqua
}

@MainActor
private func makeNSAppearance(isDark: Bool) -> NSAppearance? {
  NSAppearance(named: isDark ? .darkAqua : .aqua)
}

@MainActor
private func cssRectToAppKit(
  x: Double,
  y: Double,
  width: Double,
  height: Double,
  zoomFactor: Double,
  in contentView: NSView
) -> NSRect {
  let zoom = zoomFactor > 0 ? zoomFactor : 1.0
  let xPt = CGFloat(x * zoom)
  let wPt = max(0.0, CGFloat(width * zoom))
  let hPt = max(0.0, CGFloat(height * zoom))
  let yScaled = CGFloat(y * zoom)
  let yPt = contentView.isFlipped
    ? yScaled
    : (contentView.bounds.height - (yScaled + hPt))
  return NSRect(x: xPt, y: yPt, width: wPt, height: hPt)
}

@MainActor
private func overlayToneColor(_ tone: String?, defaultColor: Color = .secondary) -> Color {
  switch tone?.lowercased() {
  case "positive", "success", "green":
    return .green
  case "warning", "amber", "orange":
    return .orange
  case "negative", "error", "danger", "red":
    return .red
  case "accent", "primary", "info":
    return .accentColor
  case "muted":
    return .secondary
  default:
    return defaultColor
  }
}

private func resolveChevronSymbol(_ chevron: String?) -> String? {
  guard let chevron, !chevron.isEmpty else { return nil }
  switch chevron.lowercased() {
  case "none", "hidden", "null":
    return nil
  case "down", "chevron-down", "chevron.down":
    return "chevron.down"
  case "right", "chevron-right", "chevron.right":
    return "chevron.right"
  case "up", "chevron-up", "chevron.up":
    return "chevron.up"
  case "left", "chevron-left", "chevron.left":
    return "chevron.left"
  default:
    return SFSymbolMapper.safeSFSymbolName(for: chevron, fallback: "chevron.right")
  }
}

@MainActor
private struct LocalOcclusionRect {
  let rect: NSRect
  let cornerRadius: CGFloat
}

@MainActor
private func applyOverlayOcclusion(
  to containerView: NSView,
  in contentView: NSView,
  occludedRects: [OverlayCutoutRectModel],
  zoomFactor: Double,
  assignLocalRects: ([LocalOcclusionRect]) -> Void
) {
  let bounds = containerView.bounds
  guard !occludedRects.isEmpty, bounds.width > 0.5, bounds.height > 0.5 else {
    assignLocalRects([])
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    containerView.layer?.mask = nil
    containerView.isHidden = false
    CATransaction.commit()
    return
  }

  let zoom = zoomFactor > 0 ? zoomFactor : 1.0
  let outerBounds = bounds.insetBy(dx: -48.0, dy: -48.0)
  var localRects: [LocalOcclusionRect] = []
  var fullyCovered = false

  for cutout in occludedRects {
    let inContent = cssRectToAppKit(
      x: cutout.x,
      y: cutout.y,
      width: cutout.width,
      height: cutout.height,
      zoomFactor: zoom,
      in: contentView
    )
    let local = containerView.convert(inContent, from: contentView)
    if local.insetBy(dx: -1.0, dy: -1.0).contains(bounds) {
      fullyCovered = true
      break
    }
    if local.intersects(outerBounds) {
      localRects.append(
        LocalOcclusionRect(
          rect: local,
          cornerRadius: CGFloat(cutout.cornerRadius * zoom)
        )
      )
    }
  }

  if fullyCovered {
    assignLocalRects([])
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    containerView.layer?.mask = nil
    containerView.isHidden = true
    CATransaction.commit()
    return
  }

  assignLocalRects(localRects)

  CATransaction.begin()
  CATransaction.setDisableActions(true)
  containerView.isHidden = false
  if localRects.isEmpty {
    containerView.layer?.mask = nil
  } else {
    let path = CGMutablePath()
    path.addRect(outerBounds)
    for item in localRects {
      let clipped = item.rect.intersection(outerBounds)
      guard !clipped.isNull, clipped.width > 0.5, clipped.height > 0.5 else { continue }
      let maxRadius = min(item.rect.width, item.rect.height) * 0.5
      let radius = max(0.0, min(item.cornerRadius, maxRadius))
      if radius > 0.5 {
        path.addRoundedRect(in: item.rect, cornerWidth: radius, cornerHeight: radius)
      } else {
        path.addRect(item.rect)
      }
    }
    let maskLayer = (containerView.layer?.mask as? CAShapeLayer) ?? CAShapeLayer()
    maskLayer.actions = [
      "path": NSNull(),
      "frame": NSNull(),
      "bounds": NSNull(),
      "position": NSNull(),
    ]
    maskLayer.frame = bounds
    maskLayer.fillRule = .evenOdd
    maskLayer.path = path
    containerView.layer?.mask = maskLayer
  }
  CATransaction.commit()
}

// MARK: - Titlebar Controls Overlay

@MainActor
private final class TitlebarControlsStore: ObservableObject {
  @Published var buttons: [TitlebarControlItemModel] = []
  @Published var isDark: Bool = true
  @Published var width: CGFloat = 0
  @Published var height: CGFloat = 32
}

private final class TitlebarCapsuleContainerView: NSView {
  var occludedLocalRects: [LocalOcclusionRect] = []

  override var isOpaque: Bool { false }

  override func hitTest(_ point: NSPoint) -> NSView? {
    guard !isHidden, alphaValue > 0.01 else { return nil }
    let local = convert(point, from: superview)
    guard bounds.contains(local) else { return nil }
    if occludedLocalRects.contains(where: { $0.rect.contains(local) }) {
      return nil
    }
    let radius = min(bounds.width, bounds.height) * 0.5
    let path = NSBezierPath(roundedRect: bounds, xRadius: radius, yRadius: radius)
    guard path.contains(local) else { return nil }
    return super.hitTest(point)
  }
}

private struct TitlebarControlIconButton: View {
  let item: TitlebarControlItemModel
  let isDark: Bool
  let onTrigger: (String) -> Void

  @State private var isHovered: Bool = false

  private var symbolName: String {
    SFSymbolMapper.safeSFSymbolName(for: item.symbol, fallback: "square.grid.2x2")
  }

  private var backgroundFill: Color {
    if item.disabled {
      return .clear
    }
    if item.active {
      return Color.accentColor.opacity(isHovered ? 0.25 : 0.18)
    }
    if isHovered {
      return Color.primary.opacity(isDark ? 0.13 : 0.08)
    }
    return .clear
  }

  private var foregroundTint: Color {
    if item.active {
      return .accentColor
    }
    return Color.primary.opacity(isHovered ? 0.96 : 0.78)
  }

  var body: some View {
    Button {
      guard !item.disabled else { return }
      onTrigger(item.id)
    } label: {
      Image(systemName: symbolName)
        .font(.system(size: 13.5, weight: .medium))
        .symbolRenderingMode(.hierarchical)
        .foregroundStyle(foregroundTint)
        .frame(width: 26, height: 26)
        .background(backgroundFill, in: Circle())
        .contentShape(Circle())
    }
    .buttonStyle(.plain)
    .disabled(item.disabled)
    .opacity(item.disabled ? 0.38 : 1.0)
    .help(item.label)
    .onHover { hovering in
      withAnimation(.easeOut(duration: 0.12)) {
        isHovered = hovering
      }
    }
  }
}

private struct TitlebarControlsOverlayView: View {
  @ObservedObject var store: TitlebarControlsStore
  let onTrigger: (String) -> Void

  private var capsuleHeight: CGFloat {
    store.height > 20 ? store.height : 32
  }

  private var capsuleContent: some View {
    buttonStrip
      .padding(.horizontal, store.buttons.count == 1 ? 0 : 3)
      .frame(minWidth: capsuleHeight, minHeight: capsuleHeight, maxHeight: capsuleHeight)
  }

  var body: some View {
    Group {
      if #available(macOS 26.0, *) {
        GlassEffectContainer(spacing: 4) {
          capsuleContent
            .glassEffect(.regular.interactive(), in: .capsule)
        }
      } else {
        capsuleContent
          .background(
            VisualEffectBackdropView(material: .hudWindow, blendingMode: .withinWindow)
              .clipShape(Capsule())
          )
          .overlay(
            Capsule()
              .strokeBorder(Color.primary.opacity(store.isDark ? 0.16 : 0.12), lineWidth: 0.75)
          )
          .shadow(color: Color.black.opacity(store.isDark ? 0.28 : 0.12), radius: 8, x: 0, y: 3)
      }
    }
    .frame(
      width: store.width > 0 ? store.width : nil,
      height: capsuleHeight,
      alignment: .center
    )
    .background(Color.clear)
    .preferredColorScheme(store.isDark ? .dark : .light)
  }

  private var buttonStrip: some View {
    HStack(spacing: 2) {
      ForEach(store.buttons) { button in
        TitlebarControlIconButton(
          item: button,
          isDark: store.isDark,
          onTrigger: onTrigger
        )
      }
    }
  }
}

@MainActor
final class TitlebarControlsOverlayController {
  static let shared = TitlebarControlsOverlayController()

  @MainActor
  private final class MountedOverlay {
    weak var contentView: NSView?
    weak var window: NSWindow?
    let store: TitlebarControlsStore
    let containerView: TitlebarCapsuleContainerView
    let hostingView: NSHostingView<TitlebarControlsOverlayView>
    var lastPayload: TitlebarControlsOverlayPayload
    var rightInsetPt: CGFloat = 0
    var topInsetPt: CGFloat = 0
    var widthPt: CGFloat = 0
    var heightPt: CGFloat = 32
    var resizeObserver: NSObjectProtocol?
    var closeObserver: NSObjectProtocol?

    init(
      contentView: NSView,
      window: NSWindow,
      store: TitlebarControlsStore,
      containerView: TitlebarCapsuleContainerView,
      hostingView: NSHostingView<TitlebarControlsOverlayView>,
      payload: TitlebarControlsOverlayPayload
    ) {
      self.contentView = contentView
      self.window = window
      self.store = store
      self.containerView = containerView
      self.hostingView = hostingView
      self.lastPayload = payload
    }

    func detach() {
      if let obs = resizeObserver {
        NotificationCenter.default.removeObserver(obs)
        resizeObserver = nil
      }
      if let obs = closeObserver {
        NotificationCenter.default.removeObserver(obs)
        closeObserver = nil
      }
      containerView.isHidden = true
      containerView.removeFromSuperview()
    }
  }

  private struct OverlayKey: Hashable {
    let contentViewId: ObjectIdentifier
    let slotId: String
  }

  private var overlays: [OverlayKey: MountedOverlay] = [:]
  private var explicitIsDark: Bool?

  private init() {}

  func update(
    contentViewPtr: UInt64,
    requestId: Any?,
    payload: TitlebarControlsOverlayPayload
  ) {
    guard let contentView = resolveContentView(contentViewPtr) ?? resolveWindow(contentViewPtr)?.contentView,
      let window = contentView.window
    else {
      MacUIBridge.shared.emitResponse(id: requestId, result: false)
      return
    }

    let key = OverlayKey(contentViewId: ObjectIdentifier(contentView), slotId: payload.slotId)
    let shouldShow = payload.visible && !payload.buttons.isEmpty && payload.width > 0 && payload.height > 0

    if !shouldShow {
      if let existing = overlays[key] {
        existing.lastPayload = payload
        existing.store.buttons = payload.buttons
        existing.containerView.occludedLocalRects = []
        existing.containerView.layer?.mask = nil
        existing.containerView.isHidden = true
        existing.containerView.removeFromSuperview()
      }
      MacUIBridge.shared.emitResponse(id: requestId, result: true)
      return
    }

    let mounted = ensureOverlay(for: contentView, window: window, key: key, initialPayload: payload)
    mounted.lastPayload = payload

    let dark = explicitIsDark ?? isAppearanceDark(window.effectiveAppearance)
    mounted.store.isDark = dark
    mounted.store.buttons = payload.buttons
    mounted.store.width = CGFloat(payload.width * payload.zoomFactor)
    mounted.store.height = CGFloat(payload.height * payload.zoomFactor)

    applyAppearance(to: mounted, isDark: dark)
    attachAndLayout(mounted, in: contentView, fromPayload: payload)

    MacUIBridge.shared.emitResponse(id: requestId, result: true)
  }

  func setAppearance(isDark: Bool) {
    explicitIsDark = isDark
    for overlay in overlays.values {
      overlay.store.isDark = isDark
      applyAppearance(to: overlay, isDark: isDark)
    }
  }

  func shutdown() {
    for overlay in overlays.values {
      overlay.detach()
    }
    overlays.removeAll()
  }

  private func ensureOverlay(
    for contentView: NSView,
    window: NSWindow,
    key: OverlayKey,
    initialPayload: TitlebarControlsOverlayPayload
  ) -> MountedOverlay {
    if let existing = overlays[key] {
      return existing
    }

    let store = TitlebarControlsStore()
    store.isDark = explicitIsDark ?? isAppearanceDark(window.effectiveAppearance)
    store.buttons = initialPayload.buttons

    let slotId = key.slotId
    let rootView = TitlebarControlsOverlayView(store: store) { buttonId in
      if ControlCenterController.shared.hapticsEnabled {
        performNativeHaptic("alignment")
      }
      MacUIBridge.shared.emitEvent(
        name: "titlebar-control-action",
        payload: [
          "id": buttonId,
          "slotId": slotId,
        ]
      )
    }

    let hostingView = NSHostingView(rootView: rootView)
    hostingView.sizingOptions = []
    hostingView.wantsLayer = true
    hostingView.layer?.backgroundColor = NSColor.clear.cgColor
    hostingView.layer?.masksToBounds = false
    hostingView.translatesAutoresizingMaskIntoConstraints = true
    hostingView.autoresizingMask = [.width, .height]

    let container = TitlebarCapsuleContainerView(frame: .zero)
    container.wantsLayer = true
    container.layer?.backgroundColor = NSColor.clear.cgColor
    container.layer?.masksToBounds = false
    container.layer?.zPosition = 30.0
    container.clipsToBounds = false
    container.translatesAutoresizingMaskIntoConstraints = true

    hostingView.frame = container.bounds
    container.addSubview(hostingView)

    let mounted = MountedOverlay(
      contentView: contentView,
      window: window,
      store: store,
      containerView: container,
      hostingView: hostingView,
      payload: initialPayload
    )

    mounted.resizeObserver = NotificationCenter.default.addObserver(
      forName: NSWindow.didResizeNotification,
      object: window,
      queue: .main
    ) { [weak self, weak mounted] _ in
      MainActor.assumeIsolated {
        guard let self, let mounted else { return }
        self.handleWindowResize(for: mounted)
      }
    }

    mounted.closeObserver = NotificationCenter.default.addObserver(
      forName: NSWindow.willCloseNotification,
      object: window,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        if let removed = self.overlays.removeValue(forKey: key) {
          removed.detach()
        }
      }
    }

    overlays[key] = mounted
    return mounted
  }

  private func applyAppearance(to overlay: MountedOverlay, isDark: Bool) {
    let appearance = makeNSAppearance(isDark: isDark)
    overlay.containerView.appearance = appearance
    overlay.hostingView.appearance = appearance
  }

  private func attachAndLayout(
    _ overlay: MountedOverlay,
    in contentView: NSView,
    fromPayload payload: TitlebarControlsOverlayPayload
  ) {
    contentView.wantsLayer = true

    let frame = cssRectToAppKit(
      x: payload.x,
      y: payload.y,
      width: payload.width,
      height: payload.height,
      zoomFactor: payload.zoomFactor,
      in: contentView
    )

    overlay.widthPt = frame.width
    overlay.heightPt = frame.height
    overlay.rightInsetPt = contentView.bounds.width - frame.maxX
    overlay.topInsetPt = CGFloat(payload.y * payload.zoomFactor)

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if overlay.containerView.superview !== contentView {
      contentView.addSubview(overlay.containerView, positioned: .above, relativeTo: nil)
    }
    overlay.containerView.layer?.zPosition = 30.0
    overlay.containerView.frame = frame
    overlay.hostingView.frame = overlay.containerView.bounds
    overlay.containerView.isHidden = false
    CATransaction.commit()

    applyOverlayOcclusion(
      to: overlay.containerView,
      in: contentView,
      occludedRects: payload.occludedRects,
      zoomFactor: payload.zoomFactor
    ) { localRects in
      overlay.containerView.occludedLocalRects = localRects
    }
  }

  private func handleWindowResize(for overlay: MountedOverlay) {
    guard let contentView = overlay.contentView,
      overlay.lastPayload.visible,
      overlay.containerView.superview === contentView
    else {
      return
    }

    let wPt = overlay.widthPt
    let hPt = overlay.heightPt
    let xPt = max(0.0, contentView.bounds.width - overlay.rightInsetPt - wPt)
    let yPt = contentView.isFlipped
      ? overlay.topInsetPt
      : (contentView.bounds.height - (overlay.topInsetPt + hPt))

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    overlay.containerView.frame = NSRect(x: xPt, y: yPt, width: wPt, height: hPt)
    overlay.hostingView.frame = overlay.containerView.bounds
    CATransaction.commit()

    applyOverlayOcclusion(
      to: overlay.containerView,
      in: contentView,
      occludedRects: overlay.lastPayload.occludedRects,
      zoomFactor: overlay.lastPayload.zoomFactor
    ) { localRects in
      overlay.containerView.occludedLocalRects = localRects
    }
  }
}

// MARK: - Thread Details Overlay

@MainActor
private final class ThreadDetailsStore: ObservableObject {
  @Published var sections: [ThreadDetailsSectionModel] = []
  @Published var cornerRadius: CGFloat = 14.0
  @Published var isDark: Bool = true
  @Published var isScrollable: Bool = false
}

private struct ThreadDetailsContentHeightKey: PreferenceKey {
  static var defaultValue: CGFloat = 0
  static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
    let next = nextValue()
    if next > 0 {
      value = next
    }
  }
}

private final class ThreadDetailsContainerView: NSView {
  var onRightClick: ((NSEvent) -> Void)?
  var occludedLocalRects: [LocalOcclusionRect] = []

  override var isOpaque: Bool { false }

  override func hitTest(_ point: NSPoint) -> NSView? {
    guard !isHidden, alphaValue > 0.01 else { return nil }
    let local = convert(point, from: superview)
    guard bounds.contains(local) else { return nil }
    if occludedLocalRects.contains(where: { $0.rect.contains(local) }) {
      return nil
    }
    return super.hitTest(point)
  }

  override func rightMouseDown(with event: NSEvent) {
    onRightClick?(event)
  }
}

private enum ThreadDetailsRenderItem: Identifiable {
  case single(ThreadDetailsRowModel)
  case compactUsagePair(ThreadDetailsRowModel, ThreadDetailsRowModel?)

  var id: String {
    switch self {
    case .single(let row):
      return row.id
    case .compactUsagePair(let first, let second):
      if let second {
        return "\(first.id)__\(second.id)"
      }
      return "\(first.id)__solo"
    }
  }
}

private func groupSectionRows(_ rows: [ThreadDetailsRowModel]) -> [ThreadDetailsRenderItem] {
  var result: [ThreadDetailsRenderItem] = []
  var i = 0
  while i < rows.count {
    let row = rows[i]
    if row.kind == "usage-pill" && row.compact {
      if i + 1 < rows.count && rows[i + 1].kind == "usage-pill" && rows[i + 1].compact {
        result.append(.compactUsagePair(row, rows[i + 1]))
        i += 2
      } else {
        result.append(.compactUsagePair(row, nil))
        i += 1
      }
    } else {
      result.append(.single(row))
      i += 1
    }
  }
  return result
}

private struct ThreadDetailsAccessoryIconButton: View {
  let action: ThreadDetailsAccessoryActionModel
  let isDark: Bool
  let onAction: (String) -> Void

  @State private var isHovered: Bool = false

  private var symbolName: String {
    SFSymbolMapper.safeSFSymbolName(for: action.icon, fallback: "ellipsis")
  }

  var body: some View {
    Button {
      onAction(action.actionId)
    } label: {
      Image(systemName: symbolName)
        .font(.system(size: 11.5, weight: .medium))
        .symbolRenderingMode(.hierarchical)
        .foregroundStyle(isHovered ? .primary : .secondary)
        .frame(width: 22, height: 22)
        .background(
          isHovered ? Color.primary.opacity(isDark ? 0.12 : 0.08) : .clear,
          in: RoundedRectangle(cornerRadius: 5.5, style: .continuous)
        )
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .help(action.label)
    .onHover { hovering in
      withAnimation(.easeOut(duration: 0.10)) {
        isHovered = hovering
      }
    }
  }
}

private struct ThreadDetailsActionRowView: View {
  let row: ThreadDetailsRowModel
  let isDark: Bool
  let onAction: (String) -> Void

  @State private var isHovered: Bool = false
  @State private var isSecondaryHovered: Bool = false

  private var isClickable: Bool {
    row.actionId != nil && !row.disabled
  }

  private var isSecondaryClickable: Bool {
    row.secondaryActionId != nil && !row.secondaryDisabled
  }

  private var primaryCluster: some View {
    HStack(spacing: 7) {
      if let icon = row.icon, !icon.isEmpty {
        Image(systemName: SFSymbolMapper.safeSFSymbolName(for: icon, fallback: "circle"))
          .font(.system(size: 13, weight: .regular))
          .symbolRenderingMode(.hierarchical)
          .foregroundStyle(row.muted ? .tertiary : .secondary)
          .frame(width: 16, height: 16)
      }

      Text(row.label)
        .font(.system(size: 12.5, weight: .regular))
        .foregroundStyle(row.muted ? .secondary : .primary)
        .lineLimit(1)
        .truncationMode(.tail)

      if let secondary = row.secondary, !secondary.isEmpty {
        Text(secondary)
          .font(.system(size: 11.5))
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .truncationMode(.tail)
      }

      Spacer(minLength: 6)

      if row.additions != nil || row.deletions != nil {
        HStack(spacing: 4) {
          if let additions = row.additions {
            Text(additions)
              .font(.system(size: 11.5, weight: .medium).monospacedDigit())
              .foregroundStyle(Color.green)
          }
          if let deletions = row.deletions {
            Text(deletions)
              .font(.system(size: 11.5, weight: .medium).monospacedDigit())
              .foregroundStyle(Color.red)
          }
        }
      }

      if let trailingText = row.trailingText {
        Text(trailingText)
          .font(.system(size: 11.5).monospacedDigit())
          .foregroundStyle(overlayToneColor(row.trailingTone, defaultColor: .secondary))
          .lineLimit(1)
      }

      if let badge = row.badge {
        Text(badge)
          .font(.system(size: 10.5, weight: .medium))
          .foregroundStyle(.secondary)
          .padding(.horizontal, 6)
          .padding(.vertical, 1.5)
          .background(Color.primary.opacity(isDark ? 0.11 : 0.07), in: Capsule())
      }
    }
  }

  var body: some View {
    if let secondaryActionId = row.secondaryActionId {
      let anyHovered = isHovered || isSecondaryHovered
      let rowShape = RoundedRectangle(cornerRadius: 7, style: .continuous)
      let primaryContent = primaryCluster
        .padding(.leading, 8)
        .padding(.trailing, 6)
        .padding(.vertical, 5)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
          (isHovered && isClickable)
            ? Color.primary.opacity(isDark ? 0.08 : 0.05)
            : Color.clear
        )
        .contentShape(Rectangle())
        .opacity(row.disabled ? 0.42 : 1.0)

      HStack(spacing: 0) {
        Group {
          if let actionId = row.actionId, !row.disabled {
            Button {
              onAction(actionId)
            } label: {
              primaryContent
            }
            .buttonStyle(.plain)
          } else {
            primaryContent
          }
        }
        .onHover { hovering in
          withAnimation(.easeOut(duration: 0.10)) {
            isHovered = hovering
          }
        }

        Rectangle()
          .fill(
            Color.primary.opacity(
              anyHovered ? (isDark ? 0.20 : 0.15) : (isDark ? 0.10 : 0.075)
            )
          )
          .frame(width: 0.75, height: 14)

        Button {
          guard !row.secondaryDisabled else { return }
          onAction(secondaryActionId)
        } label: {
          Image(systemName: resolveChevronSymbol(row.chevron) ?? "chevron.down")
            .font(.system(size: 10, weight: .semibold))
            .foregroundStyle(isSecondaryHovered && isSecondaryClickable ? .primary : .secondary)
            .frame(width: 28, height: 26)
            .background(
              (isSecondaryHovered && isSecondaryClickable)
                ? Color.primary.opacity(isDark ? 0.10 : 0.065)
                : Color.clear
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(row.secondaryDisabled)
        .opacity(row.secondaryDisabled ? 0.35 : 1.0)
        .help(row.secondaryLabel ?? "")
        .onHover { hovering in
          withAnimation(.easeOut(duration: 0.10)) {
            isSecondaryHovered = hovering
          }
        }
      }
      .background(
        anyHovered ? Color.primary.opacity(isDark ? 0.05 : 0.035) : Color.clear,
        in: rowShape
      )
      .clipShape(rowShape)
    } else {
      let content = HStack(spacing: 7) {
        primaryCluster

        if let chevronSymbol = resolveChevronSymbol(row.chevron) {
          Image(systemName: chevronSymbol)
            .font(.system(size: 10, weight: .semibold))
            .foregroundStyle(.secondary)
        }
      }
      .padding(.horizontal, 8)
      .padding(.vertical, 5)
      .background(
        (isHovered && isClickable)
          ? Color.primary.opacity(isDark ? 0.10 : 0.065)
          : Color.clear,
        in: RoundedRectangle(cornerRadius: 7, style: .continuous)
      )
      .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
      .opacity(row.disabled ? 0.42 : 1.0)

      Group {
        if let actionId = row.actionId, !row.disabled {
          Button {
            onAction(actionId)
          } label: {
            content
          }
          .buttonStyle(.plain)
        } else {
          content
        }
      }
      .onHover { hovering in
        withAnimation(.easeOut(duration: 0.10)) {
          isHovered = hovering
        }
      }
    }
  }
}

private struct ThreadDetailsHeadingRowView: View {
  let row: ThreadDetailsRowModel
  let isDark: Bool
  let onAction: (String) -> Void

  @State private var isHovered: Bool = false

  private var isClickable: Bool {
    row.actionId != nil && !row.disabled
  }

  var body: some View {
    HStack(spacing: 4) {
      let titleCluster = HStack(spacing: 6) {
        if let icon = row.icon, !icon.isEmpty {
          Image(systemName: SFSymbolMapper.safeSFSymbolName(for: icon, fallback: "circle"))
            .font(.system(size: 11.5, weight: .medium))
            .symbolRenderingMode(.hierarchical)
            .foregroundStyle(.secondary)
        }

        Text(row.label)
          .font(.system(size: 12, weight: .medium))
          .foregroundStyle(row.muted ? .secondary : .primary)
          .lineLimit(1)
          .truncationMode(.tail)

        if row.accessoryActions.isEmpty && (row.trailingText != nil || resolveChevronSymbol(row.chevron) != nil) {
          Spacer(minLength: 6)
        }

        if let trailingText = row.trailingText {
          Text(trailingText)
            .font(.system(size: 11.5, weight: .medium).monospacedDigit())
            .foregroundStyle(overlayToneColor(row.trailingTone, defaultColor: .secondary))
            .lineLimit(1)
        }

        if let chevronSymbol = resolveChevronSymbol(row.chevron) {
          Image(systemName: chevronSymbol)
            .font(.system(size: 9.5, weight: .semibold))
            .foregroundStyle(.secondary)
        }
      }
      .frame(maxWidth: row.accessoryActions.isEmpty ? .infinity : nil, alignment: .leading)
      .padding(.horizontal, 8)
      .padding(.vertical, 3.5)
      .background(
        (isHovered && isClickable)
          ? Color.primary.opacity(isDark ? 0.09 : 0.06)
          : Color.clear,
        in: RoundedRectangle(cornerRadius: 6, style: .continuous)
      )
      .contentShape(RoundedRectangle(cornerRadius: 6, style: .continuous))

      if let actionId = row.actionId, !row.disabled {
        Button {
          onAction(actionId)
        } label: {
          titleCluster
        }
        .buttonStyle(.plain)
        .onHover { hovering in
          withAnimation(.easeOut(duration: 0.10)) {
            isHovered = hovering
          }
        }
      } else {
        titleCluster
      }

      if !row.accessoryActions.isEmpty {
        Spacer(minLength: 4)
        HStack(spacing: 2) {
          ForEach(row.accessoryActions) { accessory in
            ThreadDetailsAccessoryIconButton(
              action: accessory,
              isDark: isDark,
              onAction: onAction
            )
          }
        }
        .padding(.trailing, 4)
      }
    }
    .opacity(row.disabled ? 0.45 : 1.0)
  }
}

private struct ThreadDetailsTextRowView: View {
  let row: ThreadDetailsRowModel

  var body: some View {
    HStack(spacing: 6) {
      Text(row.label)
        .font(.system(size: 12))
        .foregroundStyle(row.muted ? .tertiary : .secondary)
        .lineLimit(2)
        .frame(maxWidth: .infinity, alignment: .leading)

      if let trailingText = row.trailingText {
        Text(trailingText)
          .font(.system(size: 11.5).monospacedDigit())
          .foregroundStyle(overlayToneColor(row.trailingTone, defaultColor: .secondary))
      }
    }
    .padding(.horizontal, 8)
    .padding(.vertical, 3)
  }
}

private struct ThreadDetailsUsagePillView: View {
  let row: ThreadDetailsRowModel
  let isDark: Bool
  let onAction: (String) -> Void

  @State private var isHovered: Bool = false

  private var clampedPercent: CGFloat {
    let raw = row.percent ?? 0.0
    return CGFloat(min(100.0, max(0.0, raw)) / 100.0)
  }

  private var clampedMarker: CGFloat? {
    guard let marker = row.markerPercent else { return nil }
    return CGFloat(min(100.0, max(0.0, marker)) / 100.0)
  }

  private var progressFillColor: Color {
    switch row.tone?.lowercased() {
    case "negative", "error", "danger", "red":
      return Color.red.opacity(isDark ? 0.30 : 0.22)
    case "warning", "amber", "orange":
      return Color.orange.opacity(isDark ? 0.30 : 0.22)
    case "positive", "success", "green":
      return Color.green.opacity(isDark ? 0.25 : 0.18)
    case "accent", "info":
      return Color.accentColor.opacity(isDark ? 0.26 : 0.18)
    default:
      if let p = row.percent, p <= 10.0 {
        return Color.red.opacity(isDark ? 0.26 : 0.18)
      }
      if let p = row.percent, p <= 25.0 {
        return Color.orange.opacity(isDark ? 0.26 : 0.18)
      }
      return Color.primary.opacity(isDark ? 0.13 : 0.10)
    }
  }

  private var valueForeground: Color {
    switch row.tone?.lowercased() {
    case "negative", "error", "danger", "red":
      return .red
    case "warning", "amber", "orange":
      return .orange
    case "positive", "success", "green":
      return .green
    default:
      return Color.primary.opacity(0.92)
    }
  }

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
    let pillContent = ZStack {
      GeometryReader { geo in
        let width = geo.size.width
        ZStack(alignment: .leading) {
          Color.primary.opacity(isDark ? (isHovered ? 0.11 : 0.08) : (isHovered ? 0.085 : 0.06))

          if clampedPercent > 0 {
            Rectangle()
              .fill(progressFillColor)
              .frame(width: max(2, width * clampedPercent))
              .animation(.easeOut(duration: 0.22), value: clampedPercent)
          }

          if let marker = clampedMarker {
            let tickX = min(max(2.0, width * marker), max(2.0, width - 2.0))
            VStack(spacing: 0) {
              RoundedRectangle(cornerRadius: 0.75)
                .fill(Color.primary.opacity(isDark ? 0.58 : 0.45))
                .frame(width: 1.5, height: 3.5)
              Spacer(minLength: 0)
              RoundedRectangle(cornerRadius: 0.75)
                .fill(Color.primary.opacity(isDark ? 0.58 : 0.45))
                .frame(width: 1.5, height: 3.5)
            }
            .frame(height: geo.size.height)
            .offset(x: tickX - 0.75)
          }
        }
      }

      HStack(spacing: 4) {
        Text(row.label)
          .font(.system(size: 11.5, weight: .regular))
          .foregroundStyle(Color.primary.opacity(0.88))
          .lineLimit(1)
          .truncationMode(.tail)

        Spacer(minLength: 4)

        if let valueText = row.valueText {
          Text(valueText)
            .font(.system(size: 11.5, weight: .medium).monospacedDigit())
            .foregroundStyle(valueForeground)
            .lineLimit(1)
        }
      }
      .padding(.horizontal, 8)
    }
    .frame(maxWidth: .infinity)
    .frame(height: 26)
    .clipShape(shape)
    .overlay(
      shape.strokeBorder(Color.primary.opacity(isDark ? 0.11 : 0.085), lineWidth: 0.5)
    )
    .opacity(row.disabled ? 0.45 : 1.0)

    Group {
      if let actionId = row.actionId, !row.disabled {
        Button {
          onAction(actionId)
        } label: {
          pillContent
        }
        .buttonStyle(.plain)
      } else {
        pillContent
      }
    }
    .onHover { hovering in
      withAnimation(.easeOut(duration: 0.10)) {
        isHovered = hovering
      }
    }
  }
}

private struct ThreadDetailsMeterRowView: View {
  let row: ThreadDetailsRowModel
  let isDark: Bool
  let onAction: (String) -> Void

  @State private var isHovered: Bool = false

  private var clampedPercent: CGFloat {
    let raw = row.percent ?? 0.0
    return CGFloat(min(100.0, max(0.0, raw)) / 100.0)
  }

  private var barColor: Color {
    if let tone = row.tone, !tone.isEmpty {
      return overlayToneColor(tone, defaultColor: .accentColor)
    }
    if let p = row.percent {
      if p >= 90.0 { return .red }
      if p >= 75.0 { return .orange }
    }
    return .accentColor
  }

  private var valueColor: Color {
    if let tone = row.tone, !tone.isEmpty {
      return overlayToneColor(tone, defaultColor: .primary)
    }
    return Color.primary.opacity(0.88)
  }

  private var isClickable: Bool {
    row.actionId != nil && !row.disabled
  }

  var body: some View {
    let content = HStack(spacing: 8) {
      Text(row.label)
        .font(.system(size: 12))
        .foregroundStyle(.secondary)
        .lineLimit(1)
        .layoutPriority(1)

      GeometryReader { geo in
        ZStack(alignment: .leading) {
          Capsule()
            .fill(Color.primary.opacity(isDark ? 0.13 : 0.10))
          if clampedPercent > 0 {
            Capsule()
              .fill(barColor)
              .frame(width: max(3.0, geo.size.width * clampedPercent))
              .animation(.easeOut(duration: 0.22), value: clampedPercent)
          }
        }
      }
      .frame(minWidth: 32, maxWidth: .infinity, minHeight: 4, maxHeight: 4)

      if let valueText = row.valueText {
        Text(valueText)
          .font(.system(size: 11.5).monospacedDigit())
          .foregroundStyle(valueColor)
          .lineLimit(1)
          .layoutPriority(1)
      }
    }
    .padding(.horizontal, 8)
    .padding(.vertical, 3.5)
    .background(
      (isHovered && isClickable)
        ? Color.primary.opacity(isDark ? 0.09 : 0.06)
        : Color.clear,
      in: RoundedRectangle(cornerRadius: 6, style: .continuous)
    )
    .contentShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
    .opacity(row.disabled ? 0.45 : 1.0)

    Group {
      if let actionId = row.actionId, !row.disabled {
        Button {
          onAction(actionId)
        } label: {
          content
        }
        .buttonStyle(.plain)
      } else {
        content
      }
    }
    .onHover { hovering in
      withAnimation(.easeOut(duration: 0.10)) {
        isHovered = hovering
      }
    }
  }
}

private struct ThreadDetailsOverlayView: View {
  @ObservedObject var store: ThreadDetailsStore
  let onAction: (String) -> Void
  let onContentHeightChange: (CGFloat) -> Void

  private var nonEmptySections: [ThreadDetailsSectionModel] {
    store.sections.filter { !$0.rows.isEmpty }
  }

  private var cardShape: RoundedRectangle {
    RoundedRectangle(cornerRadius: store.cornerRadius, style: .continuous)
  }

  private var reduceTransparency: Bool {
    NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
  }

  private var glassTintColor: Color {
    store.isDark ? Color.black.opacity(0.28) : Color.white.opacity(0.16)
  }

  private var fallbackBackdropTintColor: Color {
    let alpha = reduceTransparency ? (store.isDark ? 0.92 : 0.95) : (store.isDark ? 0.36 : 0.44)
    return Color(nsColor: .windowBackgroundColor).opacity(alpha)
  }

  var body: some View {
    let innerContent = ScrollView(.vertical, showsIndicators: store.isScrollable) {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(Array(nonEmptySections.enumerated()), id: \.element.id) { idx, section in
          if idx > 0 {
            Divider()
              .opacity(0.45)
              .padding(.vertical, 6)
              .padding(.horizontal, 4)
          }

          let items = groupSectionRows(section.rows)
          VStack(alignment: .leading, spacing: 3) {
            ForEach(items) { item in
              renderItem(item)
            }
          }
        }
      }
      .padding(.horizontal, 8)
      .padding(.vertical, 10)
      .background(
        GeometryReader { proxy in
          Color.clear.preference(
            key: ThreadDetailsContentHeightKey.self,
            value: proxy.size.height
          )
        }
      )
    }
    .onPreferenceChange(ThreadDetailsContentHeightKey.self) { measuredHeight in
      guard measuredHeight > 1 else { return }
      onContentHeightChange(measuredHeight)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)

    Group {
      if #available(macOS 26.0, *), !reduceTransparency {
        innerContent
          .glassEffect(.regular.tint(glassTintColor), in: cardShape)
      } else if reduceTransparency {
        innerContent
          .background(fallbackBackdropTintColor, in: cardShape)
          .overlay(
            cardShape
              .strokeBorder(Color.primary.opacity(store.isDark ? 0.18 : 0.12), lineWidth: 0.75)
          )
      } else {
        innerContent
          .background(
            ZStack {
              VisualEffectBackdropView(material: .popover, blendingMode: .withinWindow)
              fallbackBackdropTintColor
            }
            .clipShape(cardShape)
          )
          .overlay(
            cardShape
              .strokeBorder(Color.primary.opacity(store.isDark ? 0.16 : 0.11), lineWidth: 0.75)
          )
          .shadow(
            color: Color.black.opacity(store.isDark ? 0.32 : 0.14),
            radius: 14,
            x: 0,
            y: 6
          )
      }
    }
    .background(Color.clear)
    .preferredColorScheme(store.isDark ? .dark : .light)
  }

  @ViewBuilder
  private func renderItem(_ item: ThreadDetailsRenderItem) -> some View {
    switch item {
    case .single(let row):
      renderSingleRow(row)
    case .compactUsagePair(let first, let second):
      HStack(spacing: 6) {
        ThreadDetailsUsagePillView(row: first, isDark: store.isDark, onAction: onAction)
        if let second {
          ThreadDetailsUsagePillView(row: second, isDark: store.isDark, onAction: onAction)
        }
      }
      .padding(.horizontal, 4)
      .padding(.vertical, 1)
    }
  }

  @ViewBuilder
  private func renderSingleRow(_ row: ThreadDetailsRowModel) -> some View {
    switch row.kind {
    case "action":
      ThreadDetailsActionRowView(row: row, isDark: store.isDark, onAction: onAction)
    case "heading":
      ThreadDetailsHeadingRowView(row: row, isDark: store.isDark, onAction: onAction)
    case "usage-pill":
      ThreadDetailsUsagePillView(row: row, isDark: store.isDark, onAction: onAction)
        .padding(.horizontal, 4)
        .padding(.vertical, 1)
    case "meter":
      ThreadDetailsMeterRowView(row: row, isDark: store.isDark, onAction: onAction)
    default:
      ThreadDetailsTextRowView(row: row)
    }
  }
}

@MainActor
final class ThreadDetailsOverlayController {
  static let shared = ThreadDetailsOverlayController()

  @MainActor
  private final class MountedOverlay {
    weak var contentView: NSView?
    weak var window: NSWindow?
    let store: ThreadDetailsStore
    let containerView: ThreadDetailsContainerView
    let hostingView: NSHostingView<ThreadDetailsOverlayView>
    var lastPayload: ThreadDetailsOverlayPayload
    var rightInsetPt: CGFloat = 0
    var topInsetPt: CGFloat = 0
    var widthPt: CGFloat = 0
    var maxHeightPt: CGFloat = 0
    var measuredContentHeightPt: CGFloat = 0
    var resizeObserver: NSObjectProtocol?
    var closeObserver: NSObjectProtocol?

    init(
      contentView: NSView,
      window: NSWindow,
      store: ThreadDetailsStore,
      containerView: ThreadDetailsContainerView,
      hostingView: NSHostingView<ThreadDetailsOverlayView>,
      payload: ThreadDetailsOverlayPayload
    ) {
      self.contentView = contentView
      self.window = window
      self.store = store
      self.containerView = containerView
      self.hostingView = hostingView
      self.lastPayload = payload
    }

    func detach() {
      if let obs = resizeObserver {
        NotificationCenter.default.removeObserver(obs)
        resizeObserver = nil
      }
      if let obs = closeObserver {
        NotificationCenter.default.removeObserver(obs)
        closeObserver = nil
      }
      containerView.isHidden = true
      containerView.removeFromSuperview()
    }
  }

  private var overlays: [ObjectIdentifier: MountedOverlay] = [:]
  private var explicitIsDark: Bool?

  private init() {}

  func update(
    contentViewPtr: UInt64,
    requestId: Any?,
    payload: ThreadDetailsOverlayPayload
  ) {
    guard let contentView = resolveContentView(contentViewPtr) ?? resolveWindow(contentViewPtr)?.contentView,
      let window = contentView.window
    else {
      MacUIBridge.shared.emitResponse(id: requestId, result: false)
      return
    }

    let key = ObjectIdentifier(contentView)
    let hasContent = payload.sections.contains { !$0.rows.isEmpty }
    let shouldShow = payload.visible && hasContent && payload.width > 0 && payload.height > 0

    if !shouldShow {
      if let existing = overlays[key] {
        existing.lastPayload = payload
        existing.store.sections = payload.sections
        existing.containerView.occludedLocalRects = []
        existing.containerView.layer?.mask = nil
        existing.containerView.isHidden = true
        existing.containerView.removeFromSuperview()
      }
      MacUIBridge.shared.emitResponse(id: requestId, result: true)
      return
    }

    let mounted = ensureOverlay(for: contentView, window: window, initialPayload: payload)
    mounted.lastPayload = payload

    let dark = explicitIsDark ?? isAppearanceDark(window.effectiveAppearance)
    mounted.store.isDark = dark
    mounted.store.cornerRadius = CGFloat(payload.cornerRadius)
    mounted.store.sections = payload.sections

    applyAppearance(to: mounted, isDark: dark)
    attachAndLayout(mounted, in: contentView, fromPayload: payload)

    MacUIBridge.shared.emitResponse(id: requestId, result: true)
  }

  func setAppearance(isDark: Bool) {
    explicitIsDark = isDark
    for overlay in overlays.values {
      overlay.store.isDark = isDark
      applyAppearance(to: overlay, isDark: isDark)
    }
  }

  func shutdown() {
    for overlay in overlays.values {
      overlay.detach()
    }
    overlays.removeAll()
  }

  private func ensureOverlay(
    for contentView: NSView,
    window: NSWindow,
    initialPayload: ThreadDetailsOverlayPayload
  ) -> MountedOverlay {
    let key = ObjectIdentifier(contentView)
    if let existing = overlays[key] {
      return existing
    }

    let store = ThreadDetailsStore()
    store.isDark = explicitIsDark ?? isAppearanceDark(window.effectiveAppearance)
    store.cornerRadius = CGFloat(initialPayload.cornerRadius)
    store.sections = initialPayload.sections

    let rootView = ThreadDetailsOverlayView(
      store: store,
      onAction: { actionId in
        if ControlCenterController.shared.hapticsEnabled {
          performNativeHaptic("generic")
        }
        MacUIBridge.shared.emitEvent(
          name: "thread-details-action",
          payload: ["actionId": actionId]
        )
      },
      onContentHeightChange: { [weak self] measuredHeight in
        DispatchQueue.main.async {
          MainActor.assumeIsolated {
            guard let self, let mounted = self.overlays[key] else { return }
            let rounded = ceil(measuredHeight)
            guard abs(rounded - mounted.measuredContentHeightPt) >= 0.5 else { return }
            mounted.measuredContentHeightPt = rounded
            self.applyContainerFrame(for: mounted)
          }
        }
      }
    )

    let hostingView = NSHostingView(rootView: rootView)
    hostingView.sizingOptions = []
    hostingView.wantsLayer = true
    hostingView.layer?.backgroundColor = NSColor.clear.cgColor
    hostingView.layer?.masksToBounds = false
    hostingView.translatesAutoresizingMaskIntoConstraints = true
    hostingView.autoresizingMask = [.width, .height]

    let container = ThreadDetailsContainerView(frame: .zero)
    container.wantsLayer = true
    container.layer?.backgroundColor = NSColor.clear.cgColor
    container.layer?.masksToBounds = false
    container.layer?.zPosition = 25.0
    container.clipsToBounds = false
    container.translatesAutoresizingMaskIntoConstraints = true

    hostingView.frame = container.bounds
    container.addSubview(hostingView)

    let mounted = MountedOverlay(
      contentView: contentView,
      window: window,
      store: store,
      containerView: container,
      hostingView: hostingView,
      payload: initialPayload
    )

    container.onRightClick = { [weak mounted] event in
      MainActor.assumeIsolated {
        guard let mounted, let hostContentView = mounted.contentView else { return }
        let ptInContent = hostContentView.convert(event.locationInWindow, from: nil)
        let zoom = mounted.lastPayload.zoomFactor > 0 ? mounted.lastPayload.zoomFactor : 1.0
        let cssX = Double(ptInContent.x) / zoom
        let rawY = hostContentView.isFlipped
          ? Double(ptInContent.y)
          : Double(hostContentView.bounds.height - ptInContent.y)
        let cssY = rawY / zoom
        MacUIBridge.shared.emitEvent(
          name: "thread-details-context-menu",
          payload: [
            "x": cssX,
            "y": cssY,
          ]
        )
      }
    }

    mounted.resizeObserver = NotificationCenter.default.addObserver(
      forName: NSWindow.didResizeNotification,
      object: window,
      queue: .main
    ) { [weak self, weak mounted] _ in
      MainActor.assumeIsolated {
        guard let self, let mounted else { return }
        self.handleWindowResize(for: mounted)
      }
    }

    mounted.closeObserver = NotificationCenter.default.addObserver(
      forName: NSWindow.willCloseNotification,
      object: window,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        if let removed = self.overlays.removeValue(forKey: key) {
          removed.detach()
        }
      }
    }

    overlays[key] = mounted
    return mounted
  }

  private func applyAppearance(to overlay: MountedOverlay, isDark: Bool) {
    let appearance = makeNSAppearance(isDark: isDark)
    overlay.containerView.appearance = appearance
    overlay.hostingView.appearance = appearance
  }

  private func attachAndLayout(
    _ overlay: MountedOverlay,
    in contentView: NSView,
    fromPayload payload: ThreadDetailsOverlayPayload
  ) {
    contentView.wantsLayer = true

    let frame = cssRectToAppKit(
      x: payload.x,
      y: payload.y,
      width: payload.width,
      height: payload.height,
      zoomFactor: payload.zoomFactor,
      in: contentView
    )

    overlay.widthPt = frame.width
    overlay.maxHeightPt = frame.height
    overlay.rightInsetPt = contentView.bounds.width - frame.maxX
    overlay.topInsetPt = CGFloat(payload.y * payload.zoomFactor)

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if overlay.containerView.superview !== contentView {
      contentView.addSubview(overlay.containerView, positioned: .above, relativeTo: nil)
    }
    overlay.containerView.layer?.zPosition = 25.0
    overlay.containerView.isHidden = false
    CATransaction.commit()

    applyContainerFrame(for: overlay)
  }

  private func applyContainerFrame(for overlay: MountedOverlay) {
    guard let contentView = overlay.contentView,
      overlay.lastPayload.visible,
      overlay.containerView.superview === contentView
    else {
      return
    }

    let wPt = overlay.widthPt
    let availableBelowTop = max(44.0, contentView.bounds.height - overlay.topInsetPt - 12.0)
    let capHeight = min(overlay.maxHeightPt, availableBelowTop)
    let fittedHeight: CGFloat
    if overlay.measuredContentHeightPt > 1.0 {
      fittedHeight = min(capHeight, overlay.measuredContentHeightPt)
    } else {
      fittedHeight = capHeight
    }
    let hPt = max(44.0, fittedHeight)
    let shouldScroll = overlay.measuredContentHeightPt > capHeight + 1.0
    if overlay.store.isScrollable != shouldScroll {
      overlay.store.isScrollable = shouldScroll
    }

    let xPt = max(0.0, contentView.bounds.width - overlay.rightInsetPt - wPt)
    let yPt = contentView.isFlipped
      ? overlay.topInsetPt
      : (contentView.bounds.height - (overlay.topInsetPt + hPt))

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    overlay.containerView.frame = NSRect(x: xPt, y: yPt, width: wPt, height: hPt)
    overlay.hostingView.frame = overlay.containerView.bounds
    CATransaction.commit()

    applyOverlayOcclusion(
      to: overlay.containerView,
      in: contentView,
      occludedRects: overlay.lastPayload.occludedRects,
      zoomFactor: overlay.lastPayload.zoomFactor
    ) { localRects in
      overlay.containerView.occludedLocalRects = localRects
    }
  }

  private func handleWindowResize(for overlay: MountedOverlay) {
    applyContainerFrame(for: overlay)
  }
}
