import AppKit
import Combine
import Foundation
import SwiftUI

// MARK: - Control Center Tabs & Inventory Model

enum ControlCenterTab: String, CaseIterable, Identifiable {
  case appearance
  case interactions
  case inventory

  var id: String { rawValue }

  var title: String {
    switch self {
    case .appearance: return "外观与材质"
    case .interactions: return "原生交互体验"
    case .inventory: return "原生组件清单"
    }
  }

  var symbol: String {
    switch self {
    case .appearance: return "sparkles.rectangle.stack"
    case .interactions: return "hand.tap"
    case .inventory: return "square.grid.2x2"
    }
  }

  var subtitle: String {
    switch self {
    case .appearance: return "Liquid Glass 材质、侧边栏形态与系统色板"
    case .interactions: return "原生菜单、弹窗、悬浮 HUD 与触觉反馈开关"
    case .inventory: return "36 项 macOS 系统框架组件清单与实时实验台"
    }
  }
}

struct NativeComponentEntry: Identifiable, Hashable {
  let id: String
  let name: String
  let apiSymbol: String
  let framework: String
  let category: String
  let summary: String
  let minOS: String

  static let allEntries: [NativeComponentEntry] = [
    NativeComponentEntry(id: "ns-glass-effect", name: "液态玻璃容器视图", apiSymbol: "NSGlassEffectView", framework: "AppKit", category: "外观材质", summary: "macOS 26+ 原生光学折射与边缘高光玻璃层", minOS: "macOS 26"),
    NativeComponentEntry(id: "ns-visual-effect", name: "毛玻璃模糊视图", apiSymbol: "NSVisualEffectView", framework: "AppKit", category: "外观材质", summary: "窗口后景/窗内实时毛玻璃材质与降级兜底", minOS: "macOS 14"),
    NativeComponentEntry(id: "ca-shape-layer", name: "矢量镂空遮罩层", apiSymbol: "CAShapeLayer", framework: "QuartzCore", category: "外观材质", summary: "侧边栏浮点圆角 Even-Odd 精准镂空合成", minOS: "macOS 14"),
    NativeComponentEntry(id: "ca-transaction", name: "隐式动画事务", apiSymbol: "CATransaction", framework: "QuartzCore", category: "外观材质", summary: "窗口失活/缩放时零撕裂动画过渡与同步布局", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-menu", name: "液态玻璃原生菜单", apiSymbol: "NSMenu", framework: "AppKit", category: "菜单与导航", summary: "右键菜单与下拉菜单，含层级子菜单与系统快捷键", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-menu-header", name: "菜单分组标题", apiSymbol: "NSMenuItem.sectionHeader", framework: "AppKit", category: "菜单与导航", summary: "macOS 原生菜单分组标题样式", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-menu-badge", name: "菜单项角标", apiSymbol: "NSMenuItemBadge", framework: "AppKit", category: "菜单与导航", summary: "胶囊形数量与状态角标展示", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-menu-subtitle", name: "菜单项副标题", apiSymbol: "NSMenuItem.subtitle", framework: "AppKit", category: "菜单与导航", summary: "紧凑二级说明文案显示", minOS: "macOS 14.4"),
    NativeComponentEntry(id: "ns-alert", name: "窗口附着确认弹窗", apiSymbol: "NSAlert.beginSheetModal", framework: "AppKit", category: "弹窗与表单", summary: "高危删除与确认操作的标准 Sheet 模态面板", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-panel-sheet", name: "自定义延后表单面板", apiSymbol: "NSPanel + beginSheet", framework: "AppKit", category: "弹窗与表单", summary: "承载 SwiftUI 自定义延后时间选择器的原生 Sheet", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-hud-panel", name: "无焦点悬浮 HUD", apiSymbol: "NSPanel (.nonactivatingPanel)", framework: "AppKit", category: "反馈与提示", summary: "不抢占焦点的顶部液态玻璃胶囊通知条", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-status-item", name: "系统菜单栏常驻图标", apiSymbol: "NSStatusItem", framework: "AppKit", category: "菜单栏与系统", summary: "顶部菜单栏实时任务计数与快捷入口", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-popover", name: "菜单栏弹出浮窗", apiSymbol: "NSPopover", framework: "AppKit", category: "菜单栏与系统", summary: "点击状态栏展开的瞬态 SwiftUI 任务面板", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-color-sampler", name: "系统屏幕取色器", apiSymbol: "NSColorSampler", framework: "AppKit", category: "系统工具", summary: "跨屏幕像素级放大镜滴管取色", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-color-panel", name: "系统颜色选择器", apiSymbol: "NSColorPanel", framework: "AppKit", category: "系统工具", summary: "实时监听色值变化的系统原生调色盘", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-sharing-picker", name: "系统分享菜单", apiSymbol: "NSSharingServicePicker", framework: "AppKit", category: "系统工具", summary: "AirDrop、信息、邮件与备忘录原生分享", minOS: "macOS 14"),
    NativeComponentEntry(id: "ql-preview-panel", name: "快速查看预览面板", apiSymbol: "QLPreviewPanel", framework: "QuickLookUI", category: "系统工具", summary: "空格级本地文件/图片/PDF 原生高速预览", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-haptics", name: "触控板触觉反馈", apiSymbol: "NSHapticFeedbackManager", framework: "AppKit", category: "反馈与提示", summary: "Force Touch 对齐、层级变化与确认震动反馈", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-window-unified", name: "统一标题栏窗口", apiSymbol: "NSWindow (.unified)", framework: "AppKit", category: "窗口与布局", summary: "全尺寸内容视图与透明融合标题栏控制中心", minOS: "macOS 14"),
    NativeComponentEntry(id: "ns-hosting-ctrl", name: "SwiftUI 宿主控制器", apiSymbol: "NSHostingController", framework: "SwiftUI", category: "窗口与布局", summary: "进程内零 IPC 延迟挂载声明式 SwiftUI 视图树", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-glass-container", name: "玻璃特效融合容器", apiSymbol: "GlassEffectContainer", framework: "SwiftUI", category: "外观材质", summary: "将相邻液态玻璃控件编组实现动态光学融合", minOS: "macOS 26"),
    NativeComponentEntry(id: "sui-glass-effect", name: "声明式玻璃修饰符", apiSymbol: ".glassEffect()", framework: "SwiftUI", category: "外观材质", summary: "胶囊/圆角卡片一键启用 macOS 26 液态玻璃", minOS: "macOS 26"),
    NativeComponentEntry(id: "sui-glass-button", name: "液态玻璃按钮样式", apiSymbol: ".buttonStyle(.glass / .glassProminent)", framework: "SwiftUI", category: "交互控件", summary: "macOS 26 标准与强调态玻璃按钮，旧版自动降级", minOS: "macOS 26"),
    NativeComponentEntry(id: "sui-nav-split", name: "原生分栏导航视图", apiSymbol: "NavigationSplitView", framework: "SwiftUI", category: "窗口与布局", summary: "系统设置风格侧边栏 + 详情双栏自适应架构", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-sidebar-list", name: "侧边栏原生列表", apiSymbol: "List (.sidebar)", framework: "SwiftUI", category: "窗口与布局", summary: "带高亮选中背景与键盘焦点的标准侧边栏列表", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-toolbar", name: "统一工具栏控件组", apiSymbol: "ToolbarItemGroup + Menu", framework: "SwiftUI", category: "菜单与导航", summary: "标题栏原生操作按钮、下拉菜单与系统搜索框", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-searchable", name: "原生标题栏搜索框", apiSymbol: ".searchable (NSSearchField)", framework: "SwiftUI", category: "菜单与导航", summary: "自动集成 macOS 工具栏搜索框与清除交互", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-form-grouped", name: "系统设置分组表单", apiSymbol: "Form (.grouped) + Section", framework: "SwiftUI", category: "弹窗与表单", summary: "macOS 系统设置同款卡片式表单分组与分隔线", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-labeled-content", name: "标签值对齐容器", apiSymbol: "LabeledContent + GroupBox", framework: "SwiftUI", category: "弹窗与表单", summary: "HIG 标准左右对齐配置行与信息卡片框", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-disclosure", name: "折叠详情面板", apiSymbol: "DisclosureGroup", framework: "SwiftUI", category: "交互控件", summary: "渐进式展开底层架构与版本兼容说明", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-pickers", name: "分段与下拉选择器", apiSymbol: "Picker (.segmented / .menu)", framework: "SwiftUI", category: "交互控件", summary: "材质方案与侧边栏形态即时切换控件", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-controls", name: "开关滑块与步进器", apiSymbol: "Toggle / Slider / Stepper", framework: "SwiftUI", category: "交互控件", summary: "原生开关、无极着色滑块与圆角数值步进调节", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-date-color", name: "图形日历与取色控件", apiSymbol: "DatePicker / ColorPicker", framework: "SwiftUI", category: "交互控件", summary: "图形月历时间选择与系统强调色实时预览", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-indicators", name: "仪表盘进度与共享链", apiSymbol: "Gauge / ProgressView / ShareLink / ContentUnavailableView", framework: "SwiftUI", category: "反馈与提示", summary: "环形评分表、加载指示、原生分享按钮与空态视图", minOS: "macOS 14"),
    NativeComponentEntry(id: "sui-titlebar-overlay", name: "标题栏液态玻璃胶囊浮层", apiSymbol: "NSHostingView + .glassEffect(.regular.interactive())", framework: "SwiftUI", category: "窗口与布局", summary: "窗口右上角悬浮面板控制胶囊，独立于 Web 渲染层直接折射背景", minOS: "macOS 26"),
    NativeComponentEntry(id: "sui-thread-details-overlay", name: "线程详情液态玻璃检查器卡", apiSymbol: "NSHostingView + GlassEffectContainer", framework: "SwiftUI", category: "窗口与布局", summary: "右侧悬浮线程详情与资源监控卡片，实时折射下方对话内容", minOS: "macOS 26"),
  ]
}

// MARK: - Control Center Store

@MainActor
final class ControlCenterStore: ObservableObject {
  @Published var selectedTab: ControlCenterTab = .appearance
  @Published var preferences: NativePreferences = NativePreferences()
  @Published var palette: SystemPaletteModel = .fromSystemAccent()
  @Published var isDark: Bool = true
  @Published var previewAccentColor: Color = Color(nsColor: .controlAccentColor)
  @Published var searchText: String = ""
  @Published var selectedFrameworkFilter: String = "全部"
  @Published var previewSnoozeDate: Date = Date().addingTimeInterval(3600)
  @Published var architectureExpanded: Bool = false
  @Published var lastTestBenchMessage: String = "点击下方任意按钮，实时体验进程内 AppKit / SwiftUI 原生组件。"
  @Published var testBenchPulse: Int = 0

  var isSyncingFromHost: Bool = false

  var enabledNativeInteractionsCount: Int {
    let flags = [
      preferences.nativeContextMenus,
      preferences.nativeDropdownMenus,
      preferences.nativeConfirmSheets,
      preferences.nativeCustomSnooze,
      preferences.nativeHudToasts,
      preferences.nativeMenuBarItem,
      preferences.hapticsEnabled,
      preferences.nativeTitlebarControls,
      preferences.nativeThreadDetailsCard,
      preferences.composerLiquidGlass,
    ]
    return flags.filter { $0 }.count
  }

  var nativeScorePercentage: Double {
    let interactionWeight = Double(enabledNativeInteractionsCount) / 10.0 * 60.0
    let materialWeight: Double = preferences.glassMaterial == "solid" ? 20.0 : 40.0
    return min(100.0, interactionWeight + materialWeight)
  }

  var osVersionString: String {
    let v = ProcessInfo.processInfo.operatingSystemVersion
    return "macOS \(v.majorVersion).\(v.minorVersion).\(v.patchVersion)"
  }

  var reduceTransparencyEnabled: Bool {
    NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
  }

  var increaseContrastEnabled: Bool {
    NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
  }

  var supportsLiquidGlass: Bool {
    if #available(macOS 26.0, *) {
      return true
    }
    return false
  }

  var diagnosticsShareText: String {
    """
    HyperCode macOS 原生体验诊断报告
    系统版本: \(osVersionString)
    Liquid Glass: \(supportsLiquidGlass ? "已启用" : "降级毛玻璃")
    材质模式: \(preferences.glassMaterial) / 侧边栏: \(preferences.sidebarStyle)
    原生组件覆盖: \(NativeComponentEntry.allEntries.count) 项
    已启用原生交互: \(enabledNativeInteractionsCount)/10
    降低透明度: \(reduceTransparencyEnabled ? "开启" : "关闭") / 增加对比度: \(increaseContrastEnabled ? "开启" : "关闭")
    """
  }

  func applyHostPayload(_ payload: ControlCenterPayload) {
    isSyncingFromHost = true
    defer { isSyncingFromHost = false }

    if let tabStr = payload.tab, let tab = ControlCenterTab(rawValue: tabStr) {
      selectedTab = tab
    }
    if let prefs = payload.preferences {
      preferences = prefs
    }
    if let pal = payload.palette {
      palette = pal
      previewAccentColor = Color(t3Hex: pal.accentHex)
    } else {
      let live = SystemPaletteModel.fromSystemAccent()
      palette = live
      previewAccentColor = Color(t3Hex: live.accentHex)
    }
    if let dark = payload.isDark {
      isDark = dark
    }
  }

  func notifyPreferencesChanged() {
    guard !isSyncingFromHost else { return }
    MacUIBridge.shared.emitEvent(
      name: "preferences-changed",
      payload: preferences.toDictionary()
    )
  }

  func resetDefaults() {
    preferences = NativePreferences()
    notifyPreferencesChanged()
    lastTestBenchMessage = "已恢复全部默认原生外观与交互配置。"
    testBenchPulse += 1
  }
}

// MARK: - Control Center SwiftUI Views

private struct ControlCenterRootView: View {
  @ObservedObject var store: ControlCenterStore
  let ownerWindowProvider: () -> NSWindow?

  var body: some View {
    NavigationSplitView {
      List(ControlCenterTab.allCases, selection: Binding(
        get: { store.selectedTab },
        set: { newTab in
          if let newTab {
            store.selectedTab = newTab
          }
        }
      )) { tab in
        Label {
          VStack(alignment: .leading, spacing: 2) {
            Text(tab.title)
              .font(.system(size: 13, weight: .medium))
            Text(tab == .inventory ? "\(NativeComponentEntry.allEntries.count) 项系统能力" : tab.subtitle)
              .font(.caption2)
              .foregroundStyle(.secondary)
              .lineLimit(1)
          }
        } icon: {
          Image(systemName: tab.symbol)
            .symbolRenderingMode(.hierarchical)
        }
        .padding(.vertical, 3)
        .tag(tab)
      }
      .listStyle(.sidebar)
      .navigationSplitViewColumnWidth(min: 200, ideal: 220, max: 260)
    } detail: {
      Group {
        switch store.selectedTab {
        case .appearance:
          AppearanceTabView(store: store, ownerWindowProvider: ownerWindowProvider)
        case .interactions:
          InteractionsTabView(store: store)
        case .inventory:
          InventoryTabView(store: store, ownerWindowProvider: ownerWindowProvider)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .navigationTitle(store.selectedTab.title)
      .navigationSubtitle(store.selectedTab.subtitle)
    }
    .searchable(text: $store.searchText, placement: .toolbar, prompt: "搜索原生组件或 API...")
    .onChange(of: store.searchText) { _, newValue in
      if !newValue.isEmpty && store.selectedTab != .inventory {
        store.selectedTab = .inventory
      }
    }
    .toolbar {
      ToolbarItemGroup(placement: .primaryAction) {
        ShareLink(item: store.diagnosticsShareText) {
          Label("导出诊断", systemImage: "square.and.arrow.up")
        }
        .help("使用系统原生分享菜单导出诊断报告")

        Menu {
          Button {
            store.selectedTab = .appearance
          } label: {
            Label("外观与材质", systemImage: "sparkles.rectangle.stack")
          }
          Button {
            store.selectedTab = .interactions
          } label: {
            Label("原生交互体验", systemImage: "hand.tap")
          }
          Button {
            store.selectedTab = .inventory
          } label: {
            Label("原生组件清单", systemImage: "square.grid.2x2")
          }
          Divider()
          Button(role: .destructive) {
            store.resetDefaults()
          } label: {
            Label("恢复默认设置", systemImage: "arrow.counterclockwise")
          }
        } label: {
          Label("更多操作", systemImage: "ellipsis.circle")
        }
      }
    }
    .onChange(of: store.preferences) { _, _ in
      store.notifyPreferencesChanged()
    }
  }
}

// MARK: - Tab 1: 外观与材质

private struct AppearanceTabView: View {
  @ObservedObject var store: ControlCenterStore
  let ownerWindowProvider: () -> NSWindow?

  var body: some View {
    Form {
      Section("Liquid Glass 材质与侧边栏") {
        Picker("玻璃材质风格", selection: $store.preferences.glassMaterial) {
          Text("液态玻璃 · 标准 (Regular)").tag("liquid-regular")
          Text("液态玻璃 · 通透 (Clear)").tag("liquid-clear")
          Text("经典毛玻璃 (Vibrancy)").tag("vibrancy")
          Text("纯色背景 (Solid)").tag("solid")
        }
        .pickerStyle(.menu)

        Picker("侧边栏布局形态", selection: $store.preferences.sidebarStyle) {
          Text("贴边无边框 (flush)").tag("flush")
          Text("悬浮卡片 (floating)").tag("floating")
        }
        .pickerStyle(.segmented)
        .onChange(of: store.preferences.sidebarStyle) { _, newStyle in
          if newStyle == "floating" && store.preferences.cornerRadius < 8.0 {
            store.preferences.cornerRadius = 16.0
          }
        }

        LabeledContent("材质着色强度") {
          HStack(spacing: 12) {
            Slider(value: $store.preferences.tintStrength, in: 0.0...1.0, step: 0.05)
              .frame(maxWidth: 220)
            Text("\(Int(round(store.preferences.tintStrength * 100)))%")
              .font(.callout.monospacedDigit())
              .foregroundStyle(.secondary)
              .frame(width: 44, alignment: .trailing)
          }
        }

        LabeledContent("悬浮卡片圆角") {
          HStack(spacing: 10) {
            Slider(value: $store.preferences.cornerRadius, in: 0.0...28.0, step: 1.0)
              .frame(maxWidth: 180)
              .disabled(store.preferences.sidebarStyle != "floating")
            Stepper(
              value: $store.preferences.cornerRadius,
              in: 0.0...28.0,
              step: 1.0
            ) {
              Text("\(Int(round(store.preferences.cornerRadius))) pt")
                .font(.callout.monospacedDigit())
                .foregroundStyle(store.preferences.sidebarStyle == "floating" ? .primary : .tertiary)
                .frame(width: 46, alignment: .trailing)
            }
            .disabled(store.preferences.sidebarStyle != "floating")
          }
        }

        Toggle("启用交互式液态玻璃响应 (macOS 26/27)", isOn: $store.preferences.interactiveGlass)
          .toggleStyle(.switch)

        liveGlassPreviewStrip
      }

      Section("macOS 系统强调色 7 阶实时色板") {
        GroupBox {
          VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
              ForEach(store.palette.steps) { step in
                VStack(spacing: 5) {
                  RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(Color(t3Hex: step.hex))
                    .frame(height: 36)
                    .overlay(
                      RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .strokeBorder(Color.primary.opacity(0.12), lineWidth: 0.5)
                    )
                  Text(step.label)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                  Text(step.hex.uppercased())
                    .font(.system(size: 9.5, design: .monospaced))
                    .foregroundStyle(.tertiary)
                }
                .frame(maxWidth: .infinity)
              }
            }

            Divider()

            HStack {
              ColorPicker("实时强调色预览", selection: $store.previewAccentColor, supportsOpacity: false)

              Spacer()

              Button {
                NativeDialogsController.shared.runEyedropper { hex in
                  if let hex {
                    store.previewAccentColor = Color(t3Hex: hex)
                    store.palette = SystemPaletteModel.parse(["accentHex": hex])
                    if let win = ownerWindowProvider() {
                      HudToastController.shared.presentHudToast(
                        in: win,
                        payload: HudToastPayload(
                          title: "已吸取屏幕颜色 \(hex.uppercased())",
                          message: "7 阶系统色板已即时刷新",
                          tone: "success",
                          symbol: "eyedropper",
                          durationMs: 2200,
                          actionLabel: nil,
                          actionId: nil
                        )
                      )
                    }
                  }
                }
              } label: {
                Label("屏幕取色器", systemImage: "eyedropper")
              }
              .t3GlassButton()
              .controlSize(.small)
            }
          }
          .padding(.vertical, 4)
        }
      }

      Section("辅助功能与原生融合度") {
        HStack(spacing: 16) {
          Gauge(value: store.nativeScorePercentage, in: 0...100) {
            Text("原生度")
          } currentValueLabel: {
            Text("\(Int(round(store.nativeScorePercentage)))")
              .font(.system(size: 15, weight: .bold, design: .rounded))
          }
          .gaugeStyle(.accessoryCircular)
          .tint(Gradient(colors: [.accentColor, .cyan]))
          .frame(width: 58, height: 58)

          VStack(alignment: .leading, spacing: 6) {
            HStack {
              Text("原生组件融合指数")
                .font(.subheadline.weight(.medium))
              Spacer()
              Text("\(store.enabledNativeInteractionsCount)/10 项交互已开启")
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
            }
            ProgressView(value: store.nativeScorePercentage, total: 100.0)
              .tint(.accentColor)

            HStack(spacing: 8) {
              statusBadge(
                title: "降低透明度",
                value: store.reduceTransparencyEnabled ? "开启" : "关闭",
                active: store.reduceTransparencyEnabled
              )
              statusBadge(
                title: "增加对比度",
                value: store.increaseContrastEnabled ? "开启" : "关闭",
                active: store.increaseContrastEnabled
              )
              statusBadge(
                title: store.osVersionString,
                value: store.supportsLiquidGlass ? "Liquid Glass" : "Vibrancy",
                active: store.supportsLiquidGlass
              )
            }
          }
        }
        .padding(.vertical, 4)
      }
    }
    .formStyle(.grouped)
  }

  @ViewBuilder
  private var liveGlassPreviewStrip: some View {
    if #available(macOS 26.0, *) {
      GlassEffectContainer(spacing: 12) {
        HStack(spacing: 12) {
          Label("Liquid Glass 实时材质", systemImage: "sparkles")
            .font(.callout.weight(.medium))
            .symbolRenderingMode(.hierarchical)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .glassEffect(.regular, in: .capsule)

          Label(
            store.preferences.sidebarStyle == "floating" ? "悬浮圆角 \(Int(store.preferences.cornerRadius))pt" : "贴边无边框",
            systemImage: "sidebar.left"
          )
          .font(.callout)
          .padding(.horizontal, 14)
          .padding(.vertical, 8)
          .glassEffect(.regular, in: .capsule)

          Spacer()
        }
      }
      .padding(.vertical, 4)
    } else {
      HStack(spacing: 12) {
        Label("毛玻璃兼容模式 (macOS 14/15)", systemImage: "sparkles")
          .font(.callout.weight(.medium))
          .padding(.horizontal, 12)
          .padding(.vertical, 6)
          .t3GlassCapsule()
        Spacer()
      }
      .padding(.vertical, 4)
    }
  }

  private func statusBadge(title: String, value: String, active: Bool) -> some View {
    HStack(spacing: 4) {
      Circle()
        .fill(active ? Color.green : Color.secondary.opacity(0.45))
        .frame(width: 6, height: 6)
      Text("\(title): \(value)")
        .font(.caption2)
        .foregroundStyle(.secondary)
    }
    .padding(.horizontal, 8)
    .padding(.vertical, 3)
    .background(Color.primary.opacity(0.05), in: Capsule())
  }
}

// MARK: - Tab 2: 原生交互体验

private struct InteractionsTabView: View {
  @ObservedObject var store: ControlCenterStore

  var body: some View {
    Form {
      Section("窗内液态玻璃浮层") {
        Toggle(isOn: $store.preferences.nativeTitlebarControls) {
          VStack(alignment: .leading, spacing: 2) {
            Text("右上角原生液态玻璃胶囊")
            Text("使用 SwiftUI Liquid Glass 在窗口右上角渲染面板布局切换胶囊")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
        .toggleStyle(.switch)

        Toggle(isOn: $store.preferences.nativeThreadDetailsCard) {
          VStack(alignment: .leading, spacing: 2) {
            Text("右侧原生液态玻璃线程详情卡")
            Text("在对话区上方原生挂载悬浮检查器卡片，实时折射下方内容")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
        .toggleStyle(.switch)

        Toggle(isOn: $store.preferences.composerLiquidGlass) {
          VStack(alignment: .leading, spacing: 2) {
            Text("底部输入框光学折射液态玻璃")
            Text("为底部消息输入框启用液态玻璃质感与高光边缘")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
        .toggleStyle(.switch)
      }

      Section("菜单与弹出浮层") {
        Toggle(isOn: $store.preferences.nativeContextMenus) {
          VStack(alignment: .leading, spacing: 2) {
            Text("原生右键菜单 (NSMenu)")
            Text("使用系统级 Liquid Glass 菜单、SF Symbols 与二级子菜单")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
        .toggleStyle(.switch)

        Toggle(isOn: $store.preferences.nativeDropdownMenus) {
          VStack(alignment: .leading, spacing: 2) {
            Text("原生下拉菜单 (NSMenu)")
            Text("延后提醒、线程操作与工具栏下拉采用原生 AppKit 渲染")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
        .toggleStyle(.switch)
      }

      Section("弹窗、表单与悬浮提示") {
        Toggle(isOn: $store.preferences.nativeConfirmSheets) {
          VStack(alignment: .leading, spacing: 2) {
            Text("原生窗口确认弹窗 (NSAlert Sheet)")
            Text("高危删除与不可逆确认以窗口附着 Sheet 弹出，支持红色危险按钮")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
        .toggleStyle(.switch)

        Toggle(isOn: $store.preferences.nativeCustomSnooze) {
          VStack(alignment: .leading, spacing: 2) {
            Text("原生自定义延后提醒面板 (SwiftUI DatePicker)")
            Text("使用图形日历与倒计时步进器精确设定唤醒时间")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
        .toggleStyle(.switch)

        Toggle(isOn: $store.preferences.nativeHudToasts) {
          VStack(alignment: .leading, spacing: 2) {
            Text("液态玻璃悬浮提示 (HUD NSPanel)")
            Text("不抢占焦点的胶囊浮层，支持 SF Symbol 弹性动效与快捷按钮")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
        .toggleStyle(.switch)
      }

      Section("系统集成与触觉反馈") {
        Toggle(isOn: $store.preferences.nativeMenuBarItem) {
          VStack(alignment: .leading, spacing: 2) {
            Text("菜单栏常驻状态图标 (NSStatusItem + NSPopover)")
            Text("在顶部菜单栏实时显示活跃线程数量并支持一键跳转")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
        .toggleStyle(.switch)

        Toggle(isOn: $store.preferences.hapticsEnabled) {
          VStack(alignment: .leading, spacing: 2) {
            Text("触控板触觉反馈 (NSHapticFeedbackManager)")
            Text("在菜单确认、时间对齐与状态切换时提供轻柔触觉反馈")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
        .toggleStyle(.switch)
      }

      Section("快捷时间选择预览") {
        LabeledContent("默认延后目标预览") {
          DatePicker(
            "默认延后时间",
            selection: $store.previewSnoozeDate,
            displayedComponents: [.date, .hourAndMinute]
          )
          .labelsHidden()
        }
      }

      Section("架构说明") {
        DisclosureGroup("进程内 AppKit + SwiftUI 桥接与系统兼容机制", isExpanded: $store.architectureExpanded) {
          VStack(alignment: .leading, spacing: 8) {
            Text("1. 所有命令均经由异步主队列派发，AppKit 模态菜单或 Sheet 绝不阻塞 Electron 事件循环。")
            Text("2. 响应与主动事件通过非阻塞 Unix Socketpair 以单行 NDJSON 回传，内置线程锁防交错。")
            Text("3. macOS 26/27 自动启用 Liquid Glass、GlassEffectContainer 与玻璃按钮样式；macOS 14/15 无缝回退至 NSVisualEffectView 经典毛玻璃。")
          }
          .font(.caption)
          .foregroundStyle(.secondary)
          .padding(.vertical, 6)
        }
      }
    }
    .formStyle(.grouped)
  }
}

// MARK: - Tab 3: 原生组件清单与实时实验台

private struct InventoryTabView: View {
  @ObservedObject var store: ControlCenterStore
  let ownerWindowProvider: () -> NSWindow?

  private let frameworks = ["全部", "AppKit", "SwiftUI", "QuickLookUI", "QuartzCore"]

  private var filteredEntries: [NativeComponentEntry] {
    NativeComponentEntry.allEntries.filter { entry in
      let matchesFramework = store.selectedFrameworkFilter == "全部"
        || entry.framework == store.selectedFrameworkFilter
      if !matchesFramework { return false }
      let query = store.searchText.trimmingCharacters(in: .whitespacesAndNewlines)
      if query.isEmpty { return true }
      return entry.name.localizedCaseInsensitiveContains(query)
        || entry.apiSymbol.localizedCaseInsensitiveContains(query)
        || entry.framework.localizedCaseInsensitiveContains(query)
        || entry.category.localizedCaseInsensitiveContains(query)
        || entry.summary.localizedCaseInsensitiveContains(query)
    }
  }

  var body: some View {
    VStack(spacing: 0) {
      testBenchHeader
      Divider()

      if filteredEntries.isEmpty {
        ContentUnavailableView.search(text: store.searchText)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        ScrollView {
          VStack(alignment: .leading, spacing: 12) {
            HStack {
              Picker("框架筛选", selection: $store.selectedFrameworkFilter) {
                ForEach(frameworks, id: \.self) { fw in
                  Text(fw).tag(fw)
                }
              }
              .pickerStyle(.segmented)
              .labelsHidden()

              Spacer()

              Text("共 \(filteredEntries.count) / \(NativeComponentEntry.allEntries.count) 项")
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
            }

            LazyVGrid(
              columns: [GridItem(.adaptive(minimum: 270), spacing: 10)],
              spacing: 10
            ) {
              ForEach(filteredEntries) { item in
                componentCard(item)
              }
            }
          }
          .padding(16)
        }
      }
    }
  }

  private var testBenchHeader: some View {
    GroupBox {
      VStack(alignment: .leading, spacing: 10) {
        HStack(spacing: 8) {
          Image(systemName: "flask.fill")
            .foregroundStyle(.tint)
            .symbolRenderingMode(.hierarchical)
            .symbolEffect(.bounce, value: store.testBenchPulse)
          Text("原生组件实时实验台")
            .font(.headline)
          Spacer()
          Text(store.lastTestBenchMessage)
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }

        testBenchButtons
      }
      .padding(.vertical, 2)
    }
    .padding(14)
  }

  @ViewBuilder
  private var testBenchButtons: some View {
    if #available(macOS 26.0, *) {
      GlassEffectContainer(spacing: 8) {
        testBenchButtonRow
      }
    } else {
      testBenchButtonRow
    }
  }

  private var testBenchButtonRow: some View {
    LazyVGrid(
      columns: [
        GridItem(.flexible(), spacing: 8),
        GridItem(.flexible(), spacing: 8),
        GridItem(.flexible(), spacing: 8),
      ],
      spacing: 8
    ) {
      Button {
        let win = ownerWindowProvider()
        let contentView = win?.contentView
        let pt: NSPoint
        if let win, let view = contentView {
          let screenPt = NSEvent.mouseLocation
          let winPt = win.convertPoint(fromScreen: screenPt)
          pt = view.convert(winPt, from: nil)
        } else {
          pt = NSEvent.mouseLocation
        }
        let chosen = NativeMenuController.shared.showDemoMenu(at: pt, in: contentView)
        store.lastTestBenchMessage = chosen.map { "原生 NSMenu 选中: \($0)" } ?? "原生 NSMenu 已关闭"
        store.testBenchPulse += 1
      } label: {
        Label("原生 NSMenu", systemImage: "filemenu.and.selection")
          .frame(maxWidth: .infinity)
      }
      .t3GlassProminentButton()
      .controlSize(.regular)

      Button {
        let payload = AlertSheetPayload(
          message: "确认归档当前演示线程？",
          detail: "这是附着在控制中心窗口上的原生 AppKit NSAlert Sheet，支持系统快捷键与高危红色按钮。",
          destructive: true,
          initialFocus: "cancel",
          confirmLabel: "归档并删除",
          cancelLabel: "取消",
          iconSymbol: "trash"
        )
        NativeDialogsController.shared.showAlertSheet(in: ownerWindowProvider(), payload: payload) { confirmed in
          store.lastTestBenchMessage = confirmed ? "NSAlert Sheet: 用户点击了确认" : "NSAlert Sheet: 用户已取消"
          store.testBenchPulse += 1
        }
      } label: {
        Label("NSAlert Sheet", systemImage: "exclamationmark.bubble")
          .frame(maxWidth: .infinity)
      }
      .t3GlassButton()
      .controlSize(.regular)

      Button {
        let payload = CustomSnoozePayload(
          initialTimestampMs: Date().addingTimeInterval(3600).timeIntervalSince1970 * 1000.0,
          title: "自定义延后提醒（实验台）",
          subtitle: "体验原生 SwiftUI 图形日历与倒计时步进器"
        )
        CustomSnoozeController.shared.showCustomSnooze(in: ownerWindowProvider(), payload: payload) { iso in
          store.lastTestBenchMessage = iso.map { "已设定延后至: \($0)" } ?? "自定义延后面板已取消"
          store.testBenchPulse += 1
        }
      } label: {
        Label("自定义延后", systemImage: "alarm")
          .frame(maxWidth: .infinity)
      }
      .t3GlassButton()
      .controlSize(.regular)

      Button {
        NativeDialogsController.shared.runEyedropper { hex in
          store.lastTestBenchMessage = hex.map { "屏幕取色结果: \($0.uppercased())" } ?? "取色已取消"
          if let hex {
            store.previewAccentColor = Color(t3Hex: hex)
          }
          store.testBenchPulse += 1
        }
      } label: {
        Label("屏幕取色器", systemImage: "eyedropper")
          .frame(maxWidth: .infinity)
      }
      .t3GlassButton()
      .controlSize(.regular)

      Button {
        let payload = HudToastPayload(
          title: "Liquid Glass 悬浮提示",
          message: "原生非抢焦 NSPanel 胶囊通知",
          tone: "success",
          symbol: "sparkles",
          durationMs: 2800,
          actionLabel: "撤销",
          actionId: "demo-undo"
        )
        HudToastController.shared.presentHudToast(in: ownerWindowProvider(), payload: payload)
        store.lastTestBenchMessage = "已弹出顶部 Liquid Glass HUD Toast"
        store.testBenchPulse += 1
      } label: {
        Label("HUD Toast", systemImage: "bell.badge")
          .frame(maxWidth: .infinity)
      }
      .t3GlassButton()
      .controlSize(.regular)

      Button {
        performNativeHaptic("alignment")
        store.lastTestBenchMessage = "已触发 NSHapticFeedbackManager (.alignment)"
        store.testBenchPulse += 1
      } label: {
        Label("触觉反馈", systemImage: "waveform")
          .frame(maxWidth: .infinity)
      }
      .t3GlassButton()
      .controlSize(.regular)
    }
  }

  private func componentCard(_ item: NativeComponentEntry) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 6) {
        Text(item.name)
          .font(.system(size: 13, weight: .semibold))
          .lineLimit(1)
        Spacer()
        Text(item.framework)
          .font(.caption2.weight(.medium))
          .foregroundStyle(frameworkColor(item.framework))
          .padding(.horizontal, 7)
          .padding(.vertical, 2)
          .background(frameworkColor(item.framework).opacity(0.12), in: Capsule())
      }

      Text(item.apiSymbol)
        .font(.system(size: 11, design: .monospaced))
        .foregroundStyle(.secondary)
        .lineLimit(1)

      Text(item.summary)
        .font(.caption)
        .foregroundStyle(.secondary)
        .lineLimit(2)

      HStack {
        Text(item.category)
          .font(.caption2)
          .foregroundStyle(.tertiary)
        Spacer()
        Text(item.minOS)
          .font(.caption2.monospacedDigit())
          .foregroundStyle(.tertiary)
      }
    }
    .padding(11)
    .background(Color.primary.opacity(0.035), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    .overlay(
      RoundedRectangle(cornerRadius: 10, style: .continuous)
        .strokeBorder(Color.primary.opacity(0.08), lineWidth: 0.5)
    )
  }

  private func frameworkColor(_ framework: String) -> Color {
    switch framework {
    case "AppKit": return .blue
    case "SwiftUI": return .purple
    case "QuickLookUI": return .orange
    case "QuartzCore": return .teal
    default: return .secondary
    }
  }
}

// MARK: - Control Center Window Controller

@MainActor
final class ControlCenterController: NSObject, NSWindowDelegate {
  static let shared = ControlCenterController()

  private let store = ControlCenterStore()
  private var window: NSWindow?

  var hapticsEnabled: Bool {
    store.preferences.hapticsEnabled
  }

  private override init() {
    super.init()
  }

  func openControlCenter(
    contentViewPtr: UInt64,
    requestId: Any?,
    payload: ControlCenterPayload
  ) {
    store.applyHostPayload(payload)

    let win = ensureWindow()
    applyAppearance(to: win, isDark: payload.isDark, ownerViewPtr: contentViewPtr)

    if !win.isVisible {
      if let ownerWin = resolveWindow(contentViewPtr) {
        let ownerFrame = ownerWin.frame
        let size = win.frame.size
        let origin = NSPoint(
          x: ownerFrame.midX - size.width / 2.0,
          y: ownerFrame.midY - size.height / 2.0
        )
        win.setFrameOrigin(origin)
      } else {
        win.center()
      }
    }

    win.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    MacUIBridge.shared.emitResponse(id: requestId, result: true)
  }

  func syncControlCenter(
    requestId: Any?,
    payload: ControlCenterPayload
  ) {
    store.applyHostPayload(payload)
    if let win = window {
      applyAppearance(to: win, isDark: payload.isDark, ownerViewPtr: 0)
    }
    MacUIBridge.shared.emitResponse(id: requestId, result: true)
  }

  private func ensureWindow() -> NSWindow {
    if let existing = window {
      return existing
    }

    let rootView = ControlCenterRootView(
      store: store,
      ownerWindowProvider: { [weak self] in self?.window }
    )
    let hostingController = NSHostingController(rootView: rootView)

    let created = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 860, height: 620),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered,
      defer: false
    )
    created.title = "HyperCode 原生体验控制中心"
    created.minSize = NSSize(width: 780, height: 560)
    created.titlebarAppearsTransparent = true
    created.toolbarStyle = .unified
    created.isReleasedWhenClosed = false
    created.contentViewController = hostingController
    created.delegate = self

    window = created
    return created
  }

  private func applyAppearance(to win: NSWindow, isDark: Bool?, ownerViewPtr: UInt64) {
    if let isDark {
      win.appearance = NSAppearance(named: isDark ? .darkAqua : .aqua)
    } else if let ownerAppearance = resolveWindow(ownerViewPtr)?.effectiveAppearance {
      win.appearance = ownerAppearance
    }
  }

  func windowWillClose(_ notification: Notification) {
    MacUIBridge.shared.emitEvent(name: "control-center-closed", payload: [:])
  }

  func shutdown() {
    window?.delegate = nil
    window?.orderOut(nil)
    window?.close()
    window = nil
  }
}
