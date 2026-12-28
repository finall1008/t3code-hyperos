import AppKit
import Foundation

// MARK: - Menu Action Target

private final class MenuActionTarget: NSObject {
  var selectedId: String?

  @objc func handleSelect(_ sender: NSMenuItem) {
    if let itemId = sender.representedObject as? String {
      selectedId = itemId
    }
  }
}

// MARK: - Native Menu Controller

@MainActor
final class NativeMenuController {
  static let shared = NativeMenuController()

  private init() {}

  func showMenu(
    contentViewPtr: UInt64,
    requestId: Any?,
    payload: ShowMenuPayload
  ) {
    let target = MenuActionTarget()
    let contentView = resolveContentView(contentViewPtr)
    let window = contentView?.window ?? NSApp.keyWindow ?? NSApp.mainWindow
    let appearance = window?.effectiveAppearance ?? NSApp.effectiveAppearance

    let (menu, firstEnabled) = buildMenu(
      from: payload.items,
      target: target,
      appearance: appearance
    )

    if let view = contentView, view.window != nil {
      let location: NSPoint
      if let x = payload.x, let y = payload.y {
        let scaledX = CGFloat(x * payload.zoomFactor)
        let scaledY = CGFloat(y * payload.zoomFactor)
        let yPt = view.isFlipped ? scaledY : (view.bounds.height - scaledY)
        location = NSPoint(x: scaledX, y: yPt)
      } else {
        let mouseScreen = NSEvent.mouseLocation
        let mouseWindow = view.window?.convertPoint(fromScreen: mouseScreen) ?? .zero
        location = view.convert(mouseWindow, from: nil)
      }

      let positioningItem = payload.source == "keyboard" ? firstEnabled : nil
      _ = menu.popUp(positioning: positioningItem, at: location, in: view)
    } else {
      let screenPoint = NSEvent.mouseLocation
      let positioningItem = payload.source == "keyboard" ? firstEnabled : nil
      _ = menu.popUp(positioning: positioningItem, at: screenPoint, in: nil)
    }

    MacUIBridge.shared.emitResponse(id: requestId, result: target.selectedId)
  }

  /// Presents a standalone menu anchored to a specific AppKit view (used by Control Center live test bench).
  @discardableResult
  func showDemoMenu(at point: NSPoint, in view: NSView?) -> String? {
    let target = MenuActionTarget()
    let appearance = view?.window?.effectiveAppearance ?? NSApp.effectiveAppearance
    let items: [NativeMenuItemModel] = [
      NativeMenuItemModel(
        id: "demo-header-snooze",
        label: "延后提醒",
        detail: nil,
        subtitle: nil,
        badge: nil,
        destructive: false,
        disabled: false,
        header: true,
        icon: nil,
        iconImage: nil,
        separatorBefore: false,
        checked: false,
        children: []
      ),
      NativeMenuItemModel(
        id: "snooze-1h",
        label: "1小时后",
        detail: "上午10:39",
        subtitle: nil,
        badge: nil,
        destructive: false,
        disabled: false,
        header: false,
        icon: "clock",
        iconImage: nil,
        separatorBefore: false,
        checked: false,
        children: []
      ),
      NativeMenuItemModel(
        id: "snooze-tomorrow",
        label: "明早9:00",
        detail: "明天 上午9:00",
        subtitle: nil,
        badge: "推荐",
        destructive: false,
        disabled: false,
        header: false,
        icon: "alarm-clock",
        iconImage: nil,
        separatorBefore: false,
        checked: true,
        children: []
      ),
      NativeMenuItemModel(
        id: "actions-submenu",
        label: "更多原生操作",
        detail: nil,
        subtitle: "二级 Liquid Glass 子菜单",
        badge: nil,
        destructive: false,
        disabled: false,
        header: false,
        icon: "sparkles",
        iconImage: nil,
        separatorBefore: true,
        checked: false,
        children: [
          NativeMenuItemModel(
            id: "sub-pin",
            label: "置顶线程",
            detail: nil,
            subtitle: nil,
            badge: nil,
            destructive: false,
            disabled: false,
            header: false,
            icon: "pin",
            iconImage: nil,
            separatorBefore: false,
            checked: false,
            children: []
          ),
          NativeMenuItemModel(
            id: "sub-branch",
            label: "切换工作树分支",
            detail: nil,
            subtitle: nil,
            badge: "Git",
            destructive: false,
            disabled: false,
            header: false,
            icon: "git-branch",
            iconImage: nil,
            separatorBefore: false,
            checked: false,
            children: []
          ),
        ]
      ),
      NativeMenuItemModel(
        id: "demo-delete",
        label: "删除测试项",
        detail: nil,
        subtitle: nil,
        badge: nil,
        destructive: true,
        disabled: false,
        header: false,
        icon: "trash",
        iconImage: nil,
        separatorBefore: false,
        checked: false,
        children: []
      ),
    ]

    let (menu, _) = buildMenu(from: items, target: target, appearance: appearance)
    _ = menu.popUp(positioning: nil, at: point, in: view)
    return target.selectedId
  }

  private func buildMenu(
    from items: [NativeMenuItemModel],
    target: MenuActionTarget,
    appearance: NSAppearance
  ) -> (NSMenu, NSMenuItem?) {
    let menu = NSMenu(title: "")
    menu.autoenablesItems = false
    menu.appearance = appearance

    let labelFont = NSFont.menuFont(ofSize: 0)
    let detailFont = NSFont.monospacedDigitSystemFont(ofSize: max(11.0, labelFont.pointSize - 1.0), weight: .regular)
    let detailTabLocation = computeRightTabLocation(
      for: items,
      labelFont: labelFont,
      detailFont: detailFont
    )

    var firstEnabled: NSMenuItem?
    var insertedDestructiveSeparator = false

    for itemModel in items {
      let lastWasSeparatorOrHeader = menu.items.last.map {
        $0.isSeparatorItem || $0.isSectionHeader
      } ?? true

      if itemModel.separatorBefore && !lastWasSeparatorOrHeader {
        menu.addItem(.separator())
      } else if itemModel.destructive && !insertedDestructiveSeparator && !lastWasSeparatorOrHeader {
        menu.addItem(.separator())
        insertedDestructiveSeparator = true
      }

      if itemModel.header {
        let headerItem = NSMenuItem.sectionHeader(title: itemModel.label)
        menu.addItem(headerItem)
        continue
      }

      let menuItem = NSMenuItem(
        title: itemModel.label,
        action: #selector(MenuActionTarget.handleSelect(_:)),
        keyEquivalent: ""
      )
      menuItem.target = target
      menuItem.representedObject = itemModel.id
      menuItem.isEnabled = !itemModel.disabled
      menuItem.state = itemModel.checked ? .on : .off

      if let image = SFSymbolMapper.menuImage(
        icon: itemModel.icon,
        iconImage: itemModel.iconImage,
        destructive: itemModel.destructive
      ) {
        menuItem.image = image
      }

      if let badgeText = itemModel.badge {
        menuItem.badge = NSMenuItemBadge(string: badgeText)
      }

      if let subtitleText = itemModel.subtitle {
        if #available(macOS 14.4, *) {
          menuItem.subtitle = subtitleText
        }
      }

      if let detailText = itemModel.detail {
        menuItem.attributedTitle = buildDetailAttributedTitle(
          label: itemModel.label,
          detail: detailText,
          destructive: itemModel.destructive,
          disabled: itemModel.disabled,
          labelFont: labelFont,
          detailFont: detailFont,
          tabLocation: detailTabLocation
        )
      } else if itemModel.destructive {
        let color: NSColor = itemModel.disabled
          ? NSColor.systemRed.withAlphaComponent(0.45)
          : NSColor.systemRed
        menuItem.attributedTitle = NSAttributedString(
          string: itemModel.label,
          attributes: [
            .font: labelFont,
            .foregroundColor: color,
          ]
        )
      }

      if !itemModel.children.isEmpty {
        let (submenu, _) = buildMenu(
          from: itemModel.children,
          target: target,
          appearance: appearance
        )
        menuItem.submenu = submenu
        menuItem.action = nil
      }

      menu.addItem(menuItem)

      if firstEnabled == nil && menuItem.isEnabled && !itemModel.header {
        firstEnabled = menuItem
      }
    }

    return (menu, firstEnabled)
  }

  private func computeRightTabLocation(
    for items: [NativeMenuItemModel],
    labelFont: NSFont,
    detailFont: NSFont
  ) -> CGFloat {
    var maxLabelWidth: CGFloat = 0
    var maxDetailWidth: CGFloat = 0

    for item in items where !item.header {
      if let detail = item.detail {
        let labelW = (item.label as NSString).size(withAttributes: [.font: labelFont]).width
        let detailW = (detail as NSString).size(withAttributes: [.font: detailFont]).width
        maxLabelWidth = max(maxLabelWidth, labelW)
        maxDetailWidth = max(maxDetailWidth, detailW)
      }
    }

    guard maxDetailWidth > 0 else { return 220.0 }
    return max(180.0, ceil(maxLabelWidth + 24.0 + maxDetailWidth))
  }

  private func buildDetailAttributedTitle(
    label: String,
    detail: String,
    destructive: Bool,
    disabled: Bool,
    labelFont: NSFont,
    detailFont: NSFont,
    tabLocation: CGFloat
  ) -> NSAttributedString {
    let paragraph = NSMutableParagraphStyle()
    paragraph.tabStops = [NSTextTab(textAlignment: .right, location: tabLocation, options: [:])]
    paragraph.lineBreakMode = .byTruncatingTail

    let primaryColor: NSColor
    if destructive {
      primaryColor = disabled ? NSColor.systemRed.withAlphaComponent(0.45) : NSColor.systemRed
    } else {
      primaryColor = disabled ? NSColor.disabledControlTextColor : NSColor.labelColor
    }

    let secondaryColor: NSColor = disabled
      ? NSColor.disabledControlTextColor
      : NSColor.secondaryLabelColor

    let combined = NSMutableAttributedString(
      string: label,
      attributes: [
        .font: labelFont,
        .foregroundColor: primaryColor,
        .paragraphStyle: paragraph,
      ]
    )
    combined.append(
      NSAttributedString(
        string: "\t\(detail)",
        attributes: [
          .font: detailFont,
          .foregroundColor: secondaryColor,
          .paragraphStyle: paragraph,
        ]
      )
    )
    return combined
  }
}
