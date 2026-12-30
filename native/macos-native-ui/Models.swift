import AppKit
import Foundation
import SwiftUI

// MARK: - Menu Models

struct NativeMenuItemModel {
  let id: String
  let label: String
  let detail: String?
  let subtitle: String?
  let badge: String?
  let destructive: Bool
  let disabled: Bool
  let header: Bool
  let icon: String?
  let iconImage: String?
  let separatorBefore: Bool
  let checked: Bool
  let children: [NativeMenuItemModel]

  static func parse(_ dict: [String: Any]) -> NativeMenuItemModel? {
    guard let id = dict["id"] as? String else { return nil }
    let label = (dict["label"] as? String) ?? ""
    let detail = (dict["detail"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let subtitle = (dict["subtitle"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let badge = (dict["badge"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let destructive = (dict["destructive"] as? Bool) ?? false
    let disabled = (dict["disabled"] as? Bool) ?? false
    let header = (dict["header"] as? Bool) ?? false
    let icon = (dict["icon"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let iconImage = (dict["iconImage"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let separatorBefore = (dict["separatorBefore"] as? Bool) ?? false
    let checked = (dict["checked"] as? Bool) ?? false
    let rawChildren = (dict["children"] as? [[String: Any]]) ?? []
    let children = rawChildren.compactMap { NativeMenuItemModel.parse($0) }

    return NativeMenuItemModel(
      id: id,
      label: label,
      detail: detail,
      subtitle: subtitle,
      badge: badge,
      destructive: destructive,
      disabled: disabled,
      header: header,
      icon: icon,
      iconImage: iconImage,
      separatorBefore: separatorBefore,
      checked: checked,
      children: children
    )
  }
}

struct ShowMenuPayload {
  let items: [NativeMenuItemModel]
  let x: Double?
  let y: Double?
  let source: String
  let zoomFactor: Double

  static func parse(_ dict: [String: Any]) -> ShowMenuPayload {
    let rawItems = (dict["items"] as? [[String: Any]]) ?? []
    let items = rawItems.compactMap { NativeMenuItemModel.parse($0) }
    let pos = dict["position"] as? [String: Any]
    let x = doubleValue(dict["x"]) ?? doubleValue(pos?["x"])
    let y = doubleValue(dict["y"]) ?? doubleValue(pos?["y"])
    let source = (dict["source"] as? String) ?? "mouse"
    let zoomFactor = doubleValue(dict["zoomFactor"]) ?? 1.0
    return ShowMenuPayload(
      items: items,
      x: x,
      y: y,
      source: source,
      zoomFactor: zoomFactor > 0 ? zoomFactor : 1.0
    )
  }
}

// MARK: - Dialog & Picker Models

struct AlertSheetPayload {
  let message: String
  let detail: String?
  let destructive: Bool
  let initialFocus: String
  let confirmLabel: String
  let cancelLabel: String
  let iconSymbol: String?

  static func parse(_ dict: [String: Any]) -> AlertSheetPayload {
    let message = (dict["message"] as? String) ?? ""
    let detail = (dict["detail"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let destructive = (dict["destructive"] as? Bool) ?? false
    let initialFocus = (dict["initialFocus"] as? String) ?? (destructive ? "cancel" : "confirm")
    let confirmLabel = (dict["confirmLabel"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "确认"
    let cancelLabel = (dict["cancelLabel"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "取消"
    let iconSymbol = (dict["iconSymbol"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    return AlertSheetPayload(
      message: message,
      detail: detail,
      destructive: destructive,
      initialFocus: initialFocus,
      confirmLabel: confirmLabel,
      cancelLabel: cancelLabel,
      iconSymbol: iconSymbol
    )
  }
}

struct CustomSnoozePayload {
  let initialTimestampMs: Double?
  let title: String
  let subtitle: String?

  static func parse(_ dict: [String: Any]) -> CustomSnoozePayload {
    let initialTimestampMs = doubleValue(dict["initialTimestampMs"])
    let title = (dict["title"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "自定义延后提醒"
    let subtitle = (dict["subtitle"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    return CustomSnoozePayload(
      initialTimestampMs: initialTimestampMs,
      title: title,
      subtitle: subtitle
    )
  }
}

struct PickColorPayload {
  let initialHex: String?
  let mode: String

  static func parse(_ dict: [String: Any]) -> PickColorPayload {
    let initialHex = (dict["initialHex"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let mode = (dict["mode"] as? String) ?? "panel"
    return PickColorPayload(initialHex: initialHex, mode: mode)
  }
}

struct QuickLookPayload {
  let paths: [String]
  let index: Int

  static func parse(_ dict: [String: Any]) -> QuickLookPayload {
    let paths = (dict["paths"] as? [String]) ?? []
    let index = intValue(dict["index"]) ?? 0
    return QuickLookPayload(paths: paths, index: max(0, index))
  }
}

struct SharePickerPayload {
  let text: String?
  let url: String?
  let filePaths: [String]
  let x: Double?
  let y: Double?
  let zoomFactor: Double

  static func parse(_ dict: [String: Any]) -> SharePickerPayload {
    let text = (dict["text"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let url = (dict["url"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let filePaths = (dict["filePaths"] as? [String]) ?? []
    let pos = dict["position"] as? [String: Any]
    let x = doubleValue(dict["x"]) ?? doubleValue(pos?["x"])
    let y = doubleValue(dict["y"]) ?? doubleValue(pos?["y"])
    let zoomFactor = doubleValue(dict["zoomFactor"]) ?? 1.0
    return SharePickerPayload(
      text: text,
      url: url,
      filePaths: filePaths,
      x: x,
      y: y,
      zoomFactor: zoomFactor > 0 ? zoomFactor : 1.0
    )
  }
}

// MARK: - HUD & Menu Bar Models

struct HudToastPayload {
  let title: String
  let message: String?
  let tone: String
  let symbol: String?
  let durationMs: Int
  let actionLabel: String?
  let actionId: String?

  static func parse(_ dict: [String: Any]) -> HudToastPayload {
    let title = (dict["title"] as? String) ?? ""
    let message = (dict["message"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let tone = (dict["tone"] as? String) ?? "info"
    let symbol = (dict["symbol"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let durationMs = intValue(dict["durationMs"]) ?? 2800
    let actionLabel = (dict["actionLabel"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let actionId = (dict["actionId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    return HudToastPayload(
      title: title,
      message: message,
      tone: tone,
      symbol: symbol,
      durationMs: max(800, durationMs),
      actionLabel: actionLabel,
      actionId: actionId
    )
  }
}

struct MenuBarThreadItem: Identifiable, Equatable {
  let id: String
  let title: String
  let projectName: String?
  let status: String
  let updatedLabel: String?

  static func parse(_ dict: [String: Any]) -> MenuBarThreadItem? {
    guard let id = dict["id"] as? String else { return nil }
    let title = (dict["title"] as? String) ?? "未命名线程"
    let projectName = (dict["projectName"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let status = (dict["status"] as? String) ?? "idle"
    let updatedLabel = (dict["updatedLabel"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    return MenuBarThreadItem(
      id: id,
      title: title,
      projectName: projectName,
      status: status,
      updatedLabel: updatedLabel
    )
  }
}

struct MenuBarStatePayload {
  let enabled: Bool
  let runningCount: Int
  let waitingCount: Int
  let snoozedCount: Int
  let threads: [MenuBarThreadItem]

  static func parse(_ dict: [String: Any]) -> MenuBarStatePayload {
    let enabled = (dict["enabled"] as? Bool) ?? false
    let runningCount = intValue(dict["runningCount"]) ?? 0
    let waitingCount = intValue(dict["waitingCount"]) ?? 0
    let snoozedCount = intValue(dict["snoozedCount"]) ?? 0
    let rawThreads = (dict["threads"] as? [[String: Any]]) ?? []
    let threads = rawThreads.compactMap { MenuBarThreadItem.parse($0) }
    return MenuBarStatePayload(
      enabled: enabled,
      runningCount: max(0, runningCount),
      waitingCount: max(0, waitingCount),
      snoozedCount: max(0, snoozedCount),
      threads: threads
    )
  }
}

// MARK: - Control Center Models

struct NativePreferences: Equatable {
  var glassMaterial: String = "liquid-regular"
  var sidebarStyle: String = "flush"
  var tintStrength: Double = 0.2
  var cornerRadius: Double = 0.0
  var interactiveGlass: Bool = true
  var nativeContextMenus: Bool = true
  var nativeDropdownMenus: Bool = true
  var nativeConfirmSheets: Bool = true
  var nativeCustomSnooze: Bool = true
  var nativeHudToasts: Bool = true
  var nativeMenuBarItem: Bool = true
  var hapticsEnabled: Bool = true
  var nativeTitlebarControls: Bool = true
  var nativeThreadDetailsCard: Bool = true
  var composerLiquidGlass: Bool = true

  static func parse(_ dict: [String: Any]?) -> NativePreferences {
    var prefs = NativePreferences()
    guard let dict else { return prefs }
    if let v = dict["glassMaterial"] as? String, !v.isEmpty { prefs.glassMaterial = v }
    if let v = dict["sidebarStyle"] as? String, !v.isEmpty { prefs.sidebarStyle = v }
    if let v = doubleValue(dict["tintStrength"]) {
      prefs.tintStrength = min(1.0, max(0.0, v))
    }
    if let v = doubleValue(dict["cornerRadius"]) {
      prefs.cornerRadius = min(32.0, max(0.0, v))
    }
    if let v = dict["interactiveGlass"] as? Bool { prefs.interactiveGlass = v }
    if let v = dict["nativeContextMenus"] as? Bool { prefs.nativeContextMenus = v }
    if let v = dict["nativeDropdownMenus"] as? Bool { prefs.nativeDropdownMenus = v }
    if let v = dict["nativeConfirmSheets"] as? Bool { prefs.nativeConfirmSheets = v }
    if let v = dict["nativeCustomSnooze"] as? Bool { prefs.nativeCustomSnooze = v }
    if let v = dict["nativeHudToasts"] as? Bool { prefs.nativeHudToasts = v }
    if let v = dict["nativeMenuBarItem"] as? Bool { prefs.nativeMenuBarItem = v }
    if let v = dict["hapticsEnabled"] as? Bool { prefs.hapticsEnabled = v }
    if let v = dict["nativeTitlebarControls"] as? Bool { prefs.nativeTitlebarControls = v }
    if let v = dict["nativeThreadDetailsCard"] as? Bool { prefs.nativeThreadDetailsCard = v }
    if let v = dict["composerLiquidGlass"] as? Bool { prefs.composerLiquidGlass = v }
    return prefs
  }

  func toDictionary() -> [String: Any] {
    return [
      "glassMaterial": glassMaterial,
      "sidebarStyle": sidebarStyle,
      "tintStrength": (tintStrength * 100.0).rounded() / 100.0,
      "cornerRadius": cornerRadius.rounded(),
      "interactiveGlass": interactiveGlass,
      "nativeContextMenus": nativeContextMenus,
      "nativeDropdownMenus": nativeDropdownMenus,
      "nativeConfirmSheets": nativeConfirmSheets,
      "nativeCustomSnooze": nativeCustomSnooze,
      "nativeHudToasts": nativeHudToasts,
      "nativeMenuBarItem": nativeMenuBarItem,
      "hapticsEnabled": hapticsEnabled,
      "nativeTitlebarControls": nativeTitlebarControls,
      "nativeThreadDetailsCard": nativeThreadDetailsCard,
      "composerLiquidGlass": composerLiquidGlass,
    ]
  }
}

// MARK: - In-Window Overlay Models

struct TitlebarControlItemModel: Identifiable, Equatable {
  let id: String
  let symbol: String
  let label: String
  let active: Bool
  let disabled: Bool

  static func parse(_ dict: [String: Any]) -> TitlebarControlItemModel? {
    guard let id = dict["id"] as? String, !id.isEmpty else { return nil }
    let symbol = (dict["symbol"] as? String) ?? ""
    let label = (dict["label"] as? String) ?? ""
    let active = (dict["active"] as? Bool) ?? false
    let disabled = (dict["disabled"] as? Bool) ?? false
    return TitlebarControlItemModel(
      id: id,
      symbol: symbol,
      label: label,
      active: active,
      disabled: disabled
    )
  }
}

struct OverlayCutoutRectModel: Equatable {
  let x: Double
  let y: Double
  let width: Double
  let height: Double
  let cornerRadius: Double

  static func parse(_ dict: [String: Any]) -> OverlayCutoutRectModel? {
    guard let x = doubleValue(dict["x"]),
      let y = doubleValue(dict["y"]),
      let width = doubleValue(dict["width"]),
      let height = doubleValue(dict["height"]),
      width > 0.0,
      height > 0.0
    else {
      return nil
    }
    let cornerRadius = max(0.0, doubleValue(dict["cornerRadius"]) ?? 0.0)
    return OverlayCutoutRectModel(
      x: x,
      y: y,
      width: width,
      height: height,
      cornerRadius: cornerRadius
    )
  }
}

struct TitlebarControlsOverlayPayload: Equatable {
  let slotId: String
  let visible: Bool
  let x: Double
  let y: Double
  let width: Double
  let height: Double
  let zoomFactor: Double
  let buttons: [TitlebarControlItemModel]
  let occludedRects: [OverlayCutoutRectModel]

  static func parse(_ dict: [String: Any]) -> TitlebarControlsOverlayPayload {
    let slotId =
      (dict["slotId"] as? String)
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .flatMap { $0.isEmpty ? nil : $0 } ?? "primary"
    let visible = (dict["visible"] as? Bool) ?? false
    let x = doubleValue(dict["x"]) ?? 0.0
    let y = doubleValue(dict["y"]) ?? 0.0
    let width = max(0.0, doubleValue(dict["width"]) ?? 0.0)
    let height = max(0.0, doubleValue(dict["height"]) ?? 0.0)
    let rawZoom = doubleValue(dict["zoomFactor"]) ?? 1.0
    let zoomFactor = rawZoom > 0 ? rawZoom : 1.0
    let rawButtons = (dict["buttons"] as? [[String: Any]]) ?? []
    let buttons = rawButtons.compactMap { TitlebarControlItemModel.parse($0) }
    let rawOccluded = (dict["occludedRects"] as? [[String: Any]]) ?? []
    let occludedRects = rawOccluded.compactMap { OverlayCutoutRectModel.parse($0) }
    return TitlebarControlsOverlayPayload(
      slotId: slotId,
      visible: visible,
      x: x,
      y: y,
      width: width,
      height: height,
      zoomFactor: zoomFactor,
      buttons: buttons,
      occludedRects: occludedRects
    )
  }
}

struct ThreadDetailsAccessoryActionModel: Identifiable, Equatable {
  let actionId: String
  let icon: String
  let label: String

  var id: String { actionId }

  static func parse(_ dict: [String: Any]) -> ThreadDetailsAccessoryActionModel? {
    guard let actionId = dict["actionId"] as? String, !actionId.isEmpty else { return nil }
    let icon = (dict["icon"] as? String) ?? ""
    let label = (dict["label"] as? String) ?? ""
    return ThreadDetailsAccessoryActionModel(
      actionId: actionId,
      icon: icon,
      label: label
    )
  }
}

struct ThreadDetailsRowModel: Identifiable, Equatable {
  let id: String
  let kind: String
  let label: String
  let actionId: String?
  let secondaryActionId: String?
  let secondaryDisabled: Bool
  let secondaryLabel: String?
  let icon: String?
  let secondary: String?
  let trailingText: String?
  let trailingTone: String?
  let badge: String?
  let additions: String?
  let deletions: String?
  let chevron: String?
  let disabled: Bool
  let muted: Bool
  let valueText: String?
  let percent: Double?
  let markerPercent: Double?
  let tone: String?
  let compact: Bool
  let accessoryActions: [ThreadDetailsAccessoryActionModel]

  static func parse(_ dict: [String: Any], sectionId: String, index: Int) -> ThreadDetailsRowModel {
    let kind = (dict["kind"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "text"
    let label = (dict["label"] as? String) ?? ""
    let actionId = (dict["actionId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let secondaryActionId = (dict["secondaryActionId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let secondaryDisabled = (dict["secondaryDisabled"] as? Bool) ?? false
    let secondaryLabel = (dict["secondaryLabel"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let explicitId = (dict["id"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let id = explicitId ?? "\(sectionId)-row-\(index)-\(kind)-\(actionId ?? label)"
    let icon = (dict["icon"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let secondary = (dict["secondary"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let trailingText = (dict["trailingText"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let trailingTone = (dict["trailingTone"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let badge = (dict["badge"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let additions = (dict["additions"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let deletions = (dict["deletions"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let chevron = (dict["chevron"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let disabled = (dict["disabled"] as? Bool) ?? false
    let muted = (dict["muted"] as? Bool) ?? false
    let valueText = (dict["valueText"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let percent = doubleValue(dict["percent"])
    let markerPercent = doubleValue(dict["markerPercent"])
    let tone = (dict["tone"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let compact = (dict["compact"] as? Bool) ?? false
    let rawAccessories = (dict["accessoryActions"] as? [[String: Any]]) ?? []
    let accessoryActions = rawAccessories.compactMap { ThreadDetailsAccessoryActionModel.parse($0) }
    return ThreadDetailsRowModel(
      id: id,
      kind: kind,
      label: label,
      actionId: actionId,
      secondaryActionId: secondaryActionId,
      secondaryDisabled: secondaryDisabled,
      secondaryLabel: secondaryLabel,
      icon: icon,
      secondary: secondary,
      trailingText: trailingText,
      trailingTone: trailingTone,
      badge: badge,
      additions: additions,
      deletions: deletions,
      chevron: chevron,
      disabled: disabled,
      muted: muted,
      valueText: valueText,
      percent: percent,
      markerPercent: markerPercent,
      tone: tone,
      compact: compact,
      accessoryActions: accessoryActions
    )
  }
}

struct ThreadDetailsSectionModel: Identifiable, Equatable {
  let id: String
  let rows: [ThreadDetailsRowModel]

  static func parse(_ dict: [String: Any], fallbackIndex: Int) -> ThreadDetailsSectionModel {
    let id = (dict["id"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "section-\(fallbackIndex)"
    let rawRows = (dict["rows"] as? [[String: Any]]) ?? []
    let rows = rawRows.enumerated().map { idx, rowDict in
      ThreadDetailsRowModel.parse(rowDict, sectionId: id, index: idx)
    }
    return ThreadDetailsSectionModel(id: id, rows: rows)
  }
}

struct ThreadDetailsOverlayPayload: Equatable {
  let visible: Bool
  let x: Double
  let y: Double
  let width: Double
  let height: Double
  let cornerRadius: Double
  let zoomFactor: Double
  let sections: [ThreadDetailsSectionModel]
  let occludedRects: [OverlayCutoutRectModel]

  static func parse(_ dict: [String: Any]) -> ThreadDetailsOverlayPayload {
    let visible = (dict["visible"] as? Bool) ?? false
    let x = doubleValue(dict["x"]) ?? 0.0
    let y = doubleValue(dict["y"]) ?? 0.0
    let width = max(0.0, doubleValue(dict["width"]) ?? 0.0)
    let height = max(0.0, doubleValue(dict["height"]) ?? 0.0)
    let cornerRadius = max(0.0, doubleValue(dict["cornerRadius"]) ?? 14.0)
    let rawZoom = doubleValue(dict["zoomFactor"]) ?? 1.0
    let zoomFactor = rawZoom > 0 ? rawZoom : 1.0
    let rawSections = (dict["sections"] as? [[String: Any]]) ?? []
    let sections = rawSections.enumerated().map { idx, sectionDict in
      ThreadDetailsSectionModel.parse(sectionDict, fallbackIndex: idx)
    }
    let rawOccluded = (dict["occludedRects"] as? [[String: Any]]) ?? []
    let occludedRects = rawOccluded.compactMap { OverlayCutoutRectModel.parse($0) }
    return ThreadDetailsOverlayPayload(
      visible: visible,
      x: x,
      y: y,
      width: width,
      height: height,
      cornerRadius: cornerRadius,
      zoomFactor: zoomFactor,
      sections: sections,
      occludedRects: occludedRects
    )
  }
}

struct PaletteSwatch: Identifiable, Equatable {
  let id: String
  let label: String
  let hex: String
}

struct SystemPaletteModel: Equatable {
  let accentHex: String
  let steps: [PaletteSwatch]

  static func fromSystemAccent() -> SystemPaletteModel {
    let base = NSColor.controlAccentColor.usingColorSpace(.sRGB) ?? NSColor.systemBlue
    let accentHex = base.t3HexString
    let factors: [(String, String, CGFloat, Bool)] = [
      ("100", "浅亮", 0.72, true),
      ("200", "柔亮", 0.45, true),
      ("300", "明快", 0.22, true),
      ("500", "系统主色", 0.0, false),
      ("600", "沉稳", 0.16, false),
      ("700", "深邃", 0.34, false),
      ("900", "暗调", 0.56, false),
    ]
    let swatches = factors.map { step, label, amount, lighten in
      let target: NSColor = lighten ? .white : .black
      let blended = amount == 0 ? base : (base.blended(withFraction: amount, of: target) ?? base)
      return PaletteSwatch(id: step, label: label, hex: blended.t3HexString)
    }
    return SystemPaletteModel(accentHex: accentHex, steps: swatches)
  }

  static func parse(_ dict: [String: Any]?) -> SystemPaletteModel {
    guard let dict else { return .fromSystemAccent() }

    if let accent = dict["accent"] as? String,
      let l3 = dict["accentLight3"] as? String,
      let l2 = dict["accentLight2"] as? String,
      let l1 = dict["accentLight1"] as? String,
      let d1 = dict["accentDark1"] as? String,
      let d2 = dict["accentDark2"] as? String,
      let d3 = dict["accentDark3"] as? String
    {
      let swatches: [PaletteSwatch] = [
        PaletteSwatch(id: "100", label: "浅亮", hex: l3),
        PaletteSwatch(id: "200", label: "柔亮", hex: l2),
        PaletteSwatch(id: "300", label: "明快", hex: l1),
        PaletteSwatch(id: "500", label: "系统主色", hex: accent),
        PaletteSwatch(id: "600", label: "沉稳", hex: d1),
        PaletteSwatch(id: "700", label: "深邃", hex: d2),
        PaletteSwatch(id: "900", label: "暗调", hex: d3),
      ]
      return SystemPaletteModel(accentHex: accent, steps: swatches)
    }

    if let rawSteps = dict["steps"] as? [[String: Any]], !rawSteps.isEmpty {
      let parsed: [PaletteSwatch] = rawSteps.enumerated().compactMap { idx, entry in
        guard let hex = (entry["hex"] as? String) ?? (entry["color"] as? String) else {
          return nil
        }
        let id = (entry["id"] as? String) ?? (entry["step"] as? String) ?? "\(idx + 1)"
        let label = (entry["label"] as? String) ?? (entry["name"] as? String) ?? id
        return PaletteSwatch(id: id, label: label, hex: hex)
      }
      if !parsed.isEmpty {
        let accentHex = (dict["accent"] as? String)
          ?? (dict["accentHex"] as? String)
          ?? parsed[parsed.count / 2].hex
        return SystemPaletteModel(accentHex: accentHex, steps: parsed)
      }
    }

    if let rawSwatches = dict["swatches"] as? [String], !rawSwatches.isEmpty {
      let labels = ["100", "200", "300", "500", "600", "700", "900"]
      let swatches = rawSwatches.enumerated().map { idx, hex in
        let tag = idx < labels.count ? labels[idx] : "\(idx + 1)"
        return PaletteSwatch(id: tag, label: "阶 \(tag)", hex: hex)
      }
      let accentHex = (dict["accent"] as? String)
        ?? (dict["accentHex"] as? String)
        ?? swatches[swatches.count / 2].hex
      return SystemPaletteModel(accentHex: accentHex, steps: swatches)
    }

    if let accentHex = (dict["accent"] as? String) ?? (dict["accentHex"] as? String),
      let base = NSColor.t3FromHex(accentHex)
    {
      let factors: [(String, String, CGFloat, Bool)] = [
        ("100", "浅亮", 0.72, true),
        ("200", "柔亮", 0.45, true),
        ("300", "明快", 0.22, true),
        ("500", "系统主色", 0.0, false),
        ("600", "沉稳", 0.16, false),
        ("700", "深邃", 0.34, false),
        ("900", "暗调", 0.56, false),
      ]
      let swatches = factors.map { step, label, amount, lighten in
        let target: NSColor = lighten ? .white : .black
        let blended = amount == 0 ? base : (base.blended(withFraction: amount, of: target) ?? base)
        return PaletteSwatch(id: step, label: label, hex: blended.t3HexString)
      }
      return SystemPaletteModel(accentHex: base.t3HexString, steps: swatches)
    }

    return .fromSystemAccent()
  }
}

struct ControlCenterPayload {
  let tab: String?
  let preferences: NativePreferences?
  let palette: SystemPaletteModel?
  let isDark: Bool?

  static func parse(_ dict: [String: Any]) -> ControlCenterPayload {
    let tab = (dict["tab"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let prefsDict = dict["preferences"] as? [String: Any]
    let paletteDict = dict["palette"] as? [String: Any]
    let isDark = dict["isDark"] as? Bool
    return ControlCenterPayload(
      tab: tab,
      preferences: prefsDict != nil ? NativePreferences.parse(prefsDict) : nil,
      palette: paletteDict != nil ? SystemPaletteModel.parse(paletteDict) : nil,
      isDark: isDark
    )
  }
}

// MARK: - Numeric Extraction Helpers

func doubleValue(_ raw: Any?) -> Double? {
  if let d = raw as? Double { return d }
  if let i = raw as? Int { return Double(i) }
  if let n = raw as? NSNumber { return n.doubleValue }
  return nil
}

func intValue(_ raw: Any?) -> Int? {
  if let i = raw as? Int { return i }
  if let d = raw as? Double { return Int(d) }
  if let n = raw as? NSNumber { return n.intValue }
  return nil
}

// MARK: - Color Helpers

extension NSColor {
  static func t3FromHex(_ hex: String) -> NSColor? {
    var cleaned = hex.trimmingCharacters(in: .whitespacesAndNewlines)
    if cleaned.hasPrefix("#") {
      cleaned.removeFirst()
    }
    guard cleaned.count == 6 || cleaned.count == 8, let value = UInt64(cleaned, radix: 16) else {
      return nil
    }
    if cleaned.count == 6 {
      let r = CGFloat((value >> 16) & 0xFF) / 255.0
      let g = CGFloat((value >> 8) & 0xFF) / 255.0
      let b = CGFloat(value & 0xFF) / 255.0
      return NSColor(srgbRed: r, green: g, blue: b, alpha: 1.0)
    } else {
      let r = CGFloat((value >> 24) & 0xFF) / 255.0
      let g = CGFloat((value >> 16) & 0xFF) / 255.0
      let b = CGFloat((value >> 8) & 0xFF) / 255.0
      let a = CGFloat(value & 0xFF) / 255.0
      return NSColor(srgbRed: r, green: g, blue: b, alpha: a)
    }
  }

  var t3HexString: String {
    let rgb = usingColorSpace(.sRGB) ?? self
    let r = max(0, min(255, Int(round(rgb.redComponent * 255.0))))
    let g = max(0, min(255, Int(round(rgb.greenComponent * 255.0))))
    let b = max(0, min(255, Int(round(rgb.blueComponent * 255.0))))
    return String(format: "#%02x%02x%02x", r, g, b)
  }
}

extension Color {
  init(t3Hex: String) {
    if let ns = NSColor.t3FromHex(t3Hex) {
      self.init(nsColor: ns)
    } else {
      self = .accentColor
    }
  }
}

// MARK: - SF Symbol & Image Mapping

enum SFSymbolMapper {
  private static let iconMap: [String: String] = [
    "clock": "clock",
    "alarm-clock": "alarm",
    "timer": "timer",
    "trash": "trash",
    "pin": "pin",
    "pin-off": "pin.slash",
    "pencil": "pencil",
    "copy": "doc.on.doc",
    "folder": "folder",
    "folder-plus": "folder.badge.plus",
    "folder-tree": "folder.fill.badge.gearshape",
    "git-branch": "arrow.triangle.branch",
    "archive": "archivebox",
    "check": "checkmark",
    "circle-check": "checkmark.circle",
    "refresh-cw": "arrow.clockwise",
    "settings": "gearshape",
    "message-square": "bubble.left",
    "message-square-plus": "plus.bubble",
    "mail-open": "envelope.open",
    "text-search": "magnifyingglass",
    "monitor-up": "macwindow.on.rectangle",
    "list-tree": "list.bullet.indent",
    "hash": "number",
    "ungroup": "rectangle.split.2x1",
    "user-plus": "person.badge.plus",
    "sparkles": "sparkles",
    "share": "square.and.arrow.up",
    "eye": "eye",
    "terminal": "terminal",
    "plus": "plus",
    "external-link": "arrow.up.right.square",
    "code": "chevron.left.forwardslash.chevron.right",
    "sliders": "slider.horizontal.3",
    "play": "play.fill",
    "download": "arrow.down.circle",
    "bookmark": "bookmark",
    "link": "link",
    "file": "doc",
    "square-menu": "list.bullet.rectangle.portrait",
    "panel-bottom": "rectangle.bottomthird.inset.filled",
    "panel-right": "sidebar.right",
    "maximize": "arrow.up.left.and.arrow.down.right",
    "minimize": "arrow.down.right.and.arrow.up.left",
    "laptop": "laptopcomputer",
    "wrench": "wrench.and.screwdriver",
    "bot": "cpu",
    "file-diff": "plusminus.circle",
    "more-horizontal": "ellipsis",
    "columns": "rectangle.split.2x1",
    "chevron-down": "chevron.down",
    "chevron-right": "chevron.right",
    "chevron-up": "chevron.up",
    "x": "xmark",
    "search": "magnifyingglass",
    "cpu": "cpu",
    "hard-drive": "internaldrive",
    "memory-stick": "memorychip",
    "activity": "waveform.path.ecg",
    "layers": "square.3.layers.3d",
    "globe": "globe",
    "server": "server.rack",
    "shield": "shield",
    "info": "info.circle",
    "alert-triangle": "exclamationmark.triangle",
    "alert-circle": "exclamationmark.circle",
    "zap": "bolt.fill",
    "gauge": "gauge.medium",
    "scale": "scalemass",
    "unplug": "bolt.slash",
    "git-commit": "point.3.filled.connected.trianglepath.dotted",
    "upload": "icloud.and.arrow.up",
    "git-pull-request": "arrow.triangle.pull",
  ]

  static func sfSymbolName(for iconName: String) -> String {
    return iconMap[iconName] ?? iconName
  }

  static func safeSFSymbolName(for iconName: String, fallback: String = "circle") -> String {
    let mapped = sfSymbolName(for: iconName)
    if !mapped.isEmpty, NSImage(systemSymbolName: mapped, accessibilityDescription: nil) != nil {
      return mapped
    }
    return fallback
  }

  static func menuImage(
    icon: String?,
    iconImage: String?,
    destructive: Bool
  ) -> NSImage? {
    if let dataUrl = iconImage, let decoded = decodeIconImage(dataUrl) {
      return decoded
    }

    let resolvedSymbol: String?
    if let icon, !icon.isEmpty {
      resolvedSymbol = sfSymbolName(for: icon)
    } else if destructive {
      resolvedSymbol = "trash"
    } else {
      resolvedSymbol = nil
    }

    guard let symbolName = resolvedSymbol,
      let base = NSImage(systemSymbolName: symbolName, accessibilityDescription: nil)
    else {
      return nil
    }

    let config = NSImage.SymbolConfiguration(pointSize: 13.5, weight: .regular)
    let configured = base.withSymbolConfiguration(config) ?? base
    let targetSize = NSSize(width: 15, height: 15)
    // Render the SF Symbol via drawingHandler so NSMenu reliably displays icons across macOS 26/27.
    let drawn = NSImage(size: targetSize, flipped: false) { rect in
      let srcSize = configured.size
      let scale = min(
        rect.width / max(srcSize.width, 1),
        rect.height / max(srcSize.height, 1),
        1.0
      )
      let drawW = srcSize.width * scale
      let drawH = srcSize.height * scale
      let drawRect = NSRect(
        x: (rect.width - drawW) * 0.5,
        y: (rect.height - drawH) * 0.5,
        width: drawW,
        height: drawH
      )
      configured.draw(
        in: drawRect,
        from: .zero,
        operation: .sourceOver,
        fraction: 1.0
      )
      if destructive {
        NSColor.systemRed.set()
        rect.fill(using: .sourceAtop)
      }
      return true
    }
    drawn.isTemplate = !destructive
    return drawn
  }

  static func decodeIconImage(_ input: String) -> NSImage? {
    let base64Part: String
    if let commaIdx = input.firstIndex(of: ","), input.hasPrefix("data:") {
      base64Part = String(input[input.index(after: commaIdx)...])
    } else {
      base64Part = input
    }

    guard let data = Data(base64Encoded: base64Part, options: .ignoreUnknownCharacters),
      let source = NSImage(data: data)
    else {
      return nil
    }

    let targetSize = NSSize(width: 16, height: 16)
    let resized = NSImage(size: targetSize)
    resized.lockFocus()
    NSGraphicsContext.current?.imageInterpolation = .high
    source.draw(
      in: NSRect(origin: .zero, size: targetSize),
      from: NSRect(origin: .zero, size: source.size),
      operation: .sourceOver,
      fraction: 1.0
    )
    resized.unlockFocus()
    resized.isTemplate = false
    return resized
  }
}

// MARK: - SwiftUI VisualEffect & macOS 26 Liquid Glass Compatibility Helpers

struct VisualEffectBackdropView: NSViewRepresentable {
  let material: NSVisualEffectView.Material
  let blendingMode: NSVisualEffectView.BlendingMode

  init(
    material: NSVisualEffectView.Material = .hudWindow,
    blendingMode: NSVisualEffectView.BlendingMode = .behindWindow
  ) {
    self.material = material
    self.blendingMode = blendingMode
  }

  func makeNSView(context: Context) -> NSVisualEffectView {
    let view = NSVisualEffectView()
    view.material = material
    view.blendingMode = blendingMode
    view.state = .active
    return view
  }

  func updateNSView(_ nsView: NSVisualEffectView, context: Context) {
    nsView.material = material
    nsView.blendingMode = blendingMode
  }
}

struct T3GlassButtonStyleModifier: ViewModifier {
  let prominent: Bool

  func body(content: Content) -> some View {
    if #available(macOS 26.0, *) {
      if prominent {
        content.buttonStyle(.glassProminent)
      } else {
        content.buttonStyle(.glass)
      }
    } else {
      if prominent {
        content.buttonStyle(.borderedProminent)
      } else {
        content.buttonStyle(.bordered)
      }
    }
  }
}

struct T3GlassCapsuleModifier: ViewModifier {
  func body(content: Content) -> some View {
    if #available(macOS 26.0, *) {
      content.glassEffect(.regular, in: .capsule)
    } else {
      content
        .background(
          VisualEffectBackdropView(material: .hudWindow, blendingMode: .behindWindow)
            .clipShape(Capsule())
        )
        .overlay(
          Capsule()
            .strokeBorder(Color.primary.opacity(0.14), lineWidth: 0.75)
        )
        .shadow(color: Color.black.opacity(0.24), radius: 14, x: 0, y: 6)
    }
  }
}

struct T3GlassRoundedRectModifier: ViewModifier {
  let cornerRadius: CGFloat

  func body(content: Content) -> some View {
    if #available(macOS 26.0, *) {
      content.glassEffect(.regular, in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    } else {
      content
        .background(
          VisualEffectBackdropView(material: .popover, blendingMode: .withinWindow)
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        )
        .overlay(
          RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
            .strokeBorder(Color.primary.opacity(0.10), lineWidth: 0.75)
        )
    }
  }
}

extension View {
  func t3GlassButton() -> some View {
    modifier(T3GlassButtonStyleModifier(prominent: false))
  }

  func t3GlassProminentButton() -> some View {
    modifier(T3GlassButtonStyleModifier(prominent: true))
  }

  func t3GlassCapsule() -> some View {
    modifier(T3GlassCapsuleModifier())
  }

  func t3GlassCard(cornerRadius: CGFloat = 12) -> some View {
    modifier(T3GlassRoundedRectModifier(cornerRadius: cornerRadius))
  }
}
