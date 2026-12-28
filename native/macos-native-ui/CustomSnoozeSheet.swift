import AppKit
import Foundation
import SwiftUI

// MARK: - Snooze Mode & Duration Units

private enum SnoozePickerMode: String, CaseIterable, Identifiable {
  case dateTime = "日期与时间"
  case countdown = "倒计时"

  var id: String { rawValue }
}

private enum SnoozeDurationUnit: String, CaseIterable, Identifiable {
  case minutes = "分钟"
  case hours = "小时"
  case days = "天"

  var id: String { rawValue }

  var secondsMultiplier: TimeInterval {
    switch self {
    case .minutes: return 60
    case .hours: return 3600
    case .days: return 86400
    }
  }
}

// MARK: - Custom Snooze SwiftUI View

private struct CustomSnoozeSheetView: View {
  let title: String
  let subtitle: String?
  let onCancel: () -> Void
  let onConfirm: (Date) -> Void

  @State private var mode: SnoozePickerMode = .dateTime
  @State private var selectedDate: Date
  @State private var durationAmount: Int = 1
  @State private var durationText: String = "1"
  @State private var durationUnit: SnoozeDurationUnit = .hours
  @State private var validationError: String?

  init(
    title: String,
    subtitle: String?,
    initialDate: Date,
    onCancel: @escaping () -> Void,
    onConfirm: @escaping (Date) -> Void
  ) {
    self.title = title
    self.subtitle = subtitle
    self._selectedDate = State(initialValue: initialDate)
    self.onCancel = onCancel
    self.onConfirm = onConfirm
  }

  private var computedTargetDate: Date {
    switch mode {
    case .dateTime:
      return selectedDate
    case .countdown:
      let clamped = max(1, durationAmount)
      return Date().addingTimeInterval(TimeInterval(clamped) * durationUnit.secondsMultiplier)
    }
  }

  private var isTargetValid: Bool {
    computedTargetDate.timeIntervalSinceNow > 5
  }

  private var formattedTargetTime: String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "zh_CN")
    formatter.dateStyle = .medium
    formatter.timeStyle = .short
    return formatter.string(from: computedTargetDate)
  }

  var body: some View {
    VStack(spacing: 0) {
      headerSection
      Divider()

      VStack(alignment: .leading, spacing: 14) {
        Picker("提醒方式", selection: $mode) {
          ForEach(SnoozePickerMode.allCases) { item in
            Text(item.rawValue).tag(item)
          }
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .onChange(of: mode) { _, _ in
          validationError = nil
        }

        if mode == .dateTime {
          dateModeContent
        } else {
          countdownModeContent
        }

        if let error = validationError {
          HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
              .foregroundStyle(.red)
            Text(error)
              .font(.callout)
              .foregroundStyle(.red)
            Spacer()
          }
          .padding(.horizontal, 12)
          .padding(.vertical, 8)
          .background(Color.red.opacity(0.10), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
      }
      .padding(18)

      Divider()
      footerSection
    }
    .frame(width: 400)
  }

  private var headerSection: some View {
    HStack(spacing: 12) {
      Image(systemName: "alarm.fill")
        .font(.system(size: 24, weight: .medium))
        .symbolRenderingMode(.hierarchical)
        .foregroundStyle(.tint)

      VStack(alignment: .leading, spacing: 2) {
        Text(title)
          .font(.headline)
        if let subtitle, !subtitle.isEmpty {
          Text(subtitle)
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .lineLimit(2)
        }
      }
      Spacer()
    }
    .padding(.horizontal, 18)
    .padding(.vertical, 14)
  }

  private var dateModeContent: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 8) {
        Button("1小时后") {
          selectedDate = Date().addingTimeInterval(3600)
          validationError = nil
        }
        .t3GlassButton()
        .controlSize(.small)

        Button("今晚18:00") {
          selectedDate = nextOccurrence(hour: 18, minute: 0, forceTomorrowIfPast: true)
          validationError = nil
        }
        .t3GlassButton()
        .controlSize(.small)

        Button("明早9:00") {
          selectedDate = tomorrowAt(hour: 9, minute: 0)
          validationError = nil
        }
        .t3GlassButton()
        .controlSize(.small)

        Spacer()
      }

      HStack {
        Spacer()
        DatePicker(
          "选择日期",
          selection: $selectedDate,
          displayedComponents: [.date]
        )
        .datePickerStyle(.graphical)
        .labelsHidden()
        Spacer()
      }
      .padding(8)
      .background(Color.primary.opacity(0.03), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

      LabeledContent("唤醒时间") {
        DatePicker(
          "时间",
          selection: $selectedDate,
          displayedComponents: [.hourAndMinute]
        )
        .labelsHidden()
        .datePickerStyle(.stepperField)
      }
      .onChange(of: selectedDate) { _, _ in
        if selectedDate.timeIntervalSinceNow > 5 {
          validationError = nil
        }
      }
    }
  }

  private var countdownModeContent: some View {
    VStack(alignment: .leading, spacing: 14) {
      GroupBox {
        VStack(alignment: .leading, spacing: 12) {
          LabeledContent("延后时长") {
            HStack(spacing: 8) {
              TextField("数值", text: $durationText)
                .textFieldStyle(.roundedBorder)
                .frame(width: 64)
                .multilineTextAlignment(.trailing)
                .onChange(of: durationText) { _, newValue in
                  let digits = newValue.filter { $0.isNumber }
                  if digits != newValue {
                    durationText = digits
                  }
                  if let parsed = Int(digits), parsed > 0 {
                    durationAmount = min(999, parsed)
                    validationError = nil
                  } else {
                    durationAmount = 0
                  }
                }

              Stepper(
                "",
                value: Binding(
                  get: { max(1, durationAmount) },
                  set: { newVal in
                    durationAmount = newVal
                    durationText = "\(newVal)"
                    validationError = nil
                  }
                ),
                in: 1...999
              )
              .labelsHidden()

              Picker("单位", selection: $durationUnit) {
                ForEach(SnoozeDurationUnit.allCases) { unit in
                  Text(unit.rawValue).tag(unit)
                }
              }
              .labelsHidden()
              .frame(width: 82)
            }
          }

          Divider()

          LabeledContent("预计唤醒时间") {
            Text(formattedTargetTime)
              .font(.callout.monospacedDigit())
              .foregroundStyle(.tint)
          }
        }
        .padding(.vertical, 4)
      }
    }
  }

  private var footerSection: some View {
    HStack {
      Text(formattedTargetTime)
        .font(.caption.monospacedDigit())
        .foregroundStyle(.secondary)
        .lineLimit(1)

      Spacer()

      Button("取消") {
        onCancel()
      }
      .keyboardShortcut(.cancelAction)

      Button("设定提醒") {
        attemptConfirm()
      }
      .t3GlassProminentButton()
      .keyboardShortcut(.defaultAction)
    }
    .padding(.horizontal, 18)
    .padding(.vertical, 12)
  }

  private func attemptConfirm() {
    if mode == .countdown && durationAmount <= 0 {
      validationError = "请输入大于 0 的有效延后时长。"
      performNativeHaptic("generic")
      return
    }
    let target = computedTargetDate
    guard target.timeIntervalSinceNow > 5 else {
      validationError = "提醒时间必须晚于当前时间。"
      performNativeHaptic("generic")
      return
    }
    validationError = nil
    onConfirm(target)
  }

  private func nextOccurrence(hour: Int, minute: Int, forceTomorrowIfPast: Bool) -> Date {
    let cal = Calendar.current
    let now = Date()
    var comps = cal.dateComponents([.year, .month, .day], from: now)
    comps.hour = hour
    comps.minute = minute
    comps.second = 0
    let todayCandidate = cal.date(from: comps) ?? now.addingTimeInterval(3600)
    if forceTomorrowIfPast && todayCandidate <= now {
      return cal.date(byAdding: .day, value: 1, to: todayCandidate) ?? todayCandidate
    }
    return todayCandidate
  }

  private func tomorrowAt(hour: Int, minute: Int) -> Date {
    let cal = Calendar.current
    let tomorrow = cal.date(byAdding: .day, value: 1, to: Date()) ?? Date().addingTimeInterval(86400)
    var comps = cal.dateComponents([.year, .month, .day], from: tomorrow)
    comps.hour = hour
    comps.minute = minute
    comps.second = 0
    return cal.date(from: comps) ?? tomorrow
  }
}

// MARK: - Custom Snooze Sheet Controller

@MainActor
final class CustomSnoozeController {
  static let shared = CustomSnoozeController()

  private var activePanel: NSPanel?
  private weak var activeParentWindow: NSWindow?

  private init() {}

  func showCustomSnooze(
    contentViewPtr: UInt64,
    requestId: Any?,
    payload: CustomSnoozePayload
  ) {
    let window = resolveWindow(contentViewPtr)
    showCustomSnooze(in: window, payload: payload) { isoString in
      if let isoString {
        MacUIBridge.shared.emitResponse(id: requestId, result: ["snoozedUntil": isoString])
      } else {
        MacUIBridge.shared.emitResponse(id: requestId, result: nil)
      }
    }
  }

  func showCustomSnooze(
    in ownerWindow: NSWindow?,
    payload: CustomSnoozePayload,
    completion: @escaping @MainActor (String?) -> Void
  ) {
    dismissActiveSheetIfNeeded()

    let initialDate: Date
    if let ms = payload.initialTimestampMs, ms > 0 {
      let candidate = Date(timeIntervalSince1970: ms / 1000.0)
      initialDate = candidate.timeIntervalSinceNow > 60 ? candidate : Date().addingTimeInterval(3600)
    } else {
      initialDate = Date().addingTimeInterval(3600)
    }

    var completed = false
    let finish: @MainActor (Date?) -> Void = { [weak self] chosenDate in
      guard !completed else { return }
      completed = true

      if let panel = self?.activePanel {
        if let parent = self?.activeParentWindow {
          parent.endSheet(panel)
        } else {
          panel.orderOut(nil)
          if NSApp.modalWindow === panel {
            NSApp.stopModal()
          }
        }
      }
      self?.activePanel = nil
      self?.activeParentWindow = nil

      if let chosenDate {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        completion(formatter.string(from: chosenDate))
      } else {
        completion(nil)
      }
    }

    let rootView = CustomSnoozeSheetView(
      title: payload.title,
      subtitle: payload.subtitle,
      initialDate: initialDate,
      onCancel: { finish(nil) },
      onConfirm: { date in finish(date) }
    )

    let hostingController = NSHostingController(rootView: rootView)
    let panel = NSPanel(contentViewController: hostingController)
    panel.styleMask = [.titled, .closable]
    panel.isReleasedWhenClosed = false
    panel.title = payload.title
    if let appearance = ownerWindow?.effectiveAppearance {
      panel.appearance = appearance
    }

    let fittingSize = hostingController.view.fittingSize
    panel.setContentSize(NSSize(width: max(400, fittingSize.width), height: max(360, fittingSize.height)))

    activePanel = panel
    activeParentWindow = ownerWindow

    if let ownerWindow {
      ownerWindow.beginSheet(panel) { _ in
        MainActor.assumeIsolated {
          if !completed {
            finish(nil)
          }
        }
      }
    } else {
      panel.center()
      panel.makeKeyAndOrderFront(nil)
      NSApp.runModal(for: panel)
      if !completed {
        finish(nil)
      }
    }
  }

  private func dismissActiveSheetIfNeeded() {
    if let panel = activePanel {
      if let parent = activeParentWindow {
        parent.endSheet(panel)
      } else {
        panel.orderOut(nil)
      }
      activePanel = nil
      activeParentWindow = nil
    }
  }

  func shutdown() {
    dismissActiveSheetIfNeeded()
  }
}
