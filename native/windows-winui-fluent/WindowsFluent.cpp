#ifndef T3_WINUI_FLUENT_EXPORTS
#  define T3_WINUI_FLUENT_EXPORTS
#endif

#ifndef NOMINMAX
#  define NOMINMAX
#endif

#include "WindowsFluent.h"

#include <windows.h>
#include <unknwn.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <objbase.h>
#include <roapi.h>
#include <uxtheme.h>

#include <winrt/Windows.UI.ViewManagement.h>
#include <winrt/Windows.UI.h>
#include <winrt/base.h>

#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>

namespace {

// DWM window attribute IDs (explicitly defined to avoid SDK target-version macro drift).
constexpr DWORD kDwmwaUseImmersiveDarkModeBefore20H1 = 19;
constexpr DWORD kDwmwaUseImmersiveDarkMode = 20;
constexpr DWORD kDwmwaWindowCornerPreference = 33;
constexpr DWORD kDwmwaBorderColor = 34;
constexpr DWORD kDwmwaSystemBackdropType = 38;

// DWM window corner preference values.
constexpr DWORD kDwmwcpRound = 2;

// DWM system backdrop type values.
constexpr DWORD kDwmsbtNone = 1;
constexpr DWORD kDwmsbtMainWindow = 2;      // Mica
constexpr DWORD kDwmsbtTransientWindow = 3; // Desktop Acrylic
constexpr DWORD kDwmsbtTabbedWindow = 4;    // Mica Alt

// Special DWM color value letting Windows 11 draw its native Fluent hairline border.
constexpr COLORREF kDwmwaColorDefault = 0xFFFFFFFFu;

// Unique subclass ID: 'T3FL'.
constexpr UINT_PTR kSubclassId = 0x5433464Cu;

// Windows 11 OS build thresholds.
constexpr uint32_t kWin11InitialBuild = 22000u;
constexpr uint32_t kWin11BackdropBuild = 22621u;

struct SidebarRect {
  double x = 0.0;
  double y = 0.0;
  double width = 0.0;
  double height = 0.0;
  double cornerRadius = 16.0;
  bool visible = false;
};

struct WindowState {
  HWND hwnd = nullptr;
  bool isDark = true;
  int32_t material = T3_WINUI_MATERIAL_MICA;
  uint32_t backdropRgb = 0;
  bool subclassInstalled = false;
  std::atomic<uint32_t> themeRevision{0};
  SidebarRect sidebar{};
};

struct RgbColor {
  uint8_t r = 0;
  uint8_t g = 0;
  uint8_t b = 0;
};

struct SystemPalette {
  // Windows 11 default blue accent ramp fallback.
  RgbColor accent{0x00, 0x78, 0xd4};
  RgbColor accentLight1{0x2b, 0x88, 0xd8};
  RgbColor accentLight2{0x6c, 0xb8, 0xf6};
  RgbColor accentLight3{0xa6, 0xd8, 0xff};
  RgbColor accentDark1{0x00, 0x5a, 0x9e};
  RgbColor accentDark2{0x00, 0x45, 0x78};
  RgbColor accentDark3{0x00, 0x30, 0x56};
  bool transparencyEnabled = true;
  bool highContrast = false;
  bool isDarkSystem = true;
  uint32_t buildNumber = 0;
  bool fromWinRt = false;
};

std::mutex g_windowsMutex;
std::unordered_map<HWND, std::shared_ptr<WindowState>> g_windows;
std::atomic<uint32_t> g_globalThemeRevision{0};

// Safe RAII WinRT/COM initialization guard that handles RPC_E_CHANGED_MODE gracefully
// (e.g., when invoked on Electron's STA main thread or an already-initialized MTA thread).
class ScopedWinRtApartment {
 public:
  ScopedWinRtApartment() noexcept {
    HRESULT hr = RoInitialize(RO_INIT_MULTITHREADED);
    if (hr == S_OK || hr == S_FALSE) {
      roInitialized_ = true;
      ready_ = true;
      return;
    }
    if (hr == RPC_E_CHANGED_MODE) {
      // Thread already belongs to an STA apartment; WinRT UI/Accessibility settings work fine.
      ready_ = true;
      return;
    }
    // Fallback to COM STA init if RoInitialize returned another error.
    hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    if (hr == S_OK || hr == S_FALSE) {
      coInitialized_ = true;
      ready_ = true;
    } else if (hr == RPC_E_CHANGED_MODE) {
      ready_ = true;
    }
  }

  ~ScopedWinRtApartment() noexcept {
    if (roInitialized_) {
      RoUninitialize();
    } else if (coInitialized_) {
      CoUninitialize();
    }
  }

  ScopedWinRtApartment(const ScopedWinRtApartment&) = delete;
  ScopedWinRtApartment& operator=(const ScopedWinRtApartment&) = delete;

  bool IsReady() const noexcept { return ready_; }

 private:
  bool roInitialized_ = false;
  bool coInitialized_ = false;
  bool ready_ = false;
};

HWND ToHwnd(uint64_t hwndValue) noexcept {
  if (hwndValue == 0) {
    return nullptr;
  }
  return reinterpret_cast<HWND>(static_cast<uintptr_t>(hwndValue));
}

bool IsCurrentThreadWindowOwner(HWND hwnd) noexcept {
  DWORD windowThreadId = GetWindowThreadProcessId(hwnd, nullptr);
  return windowThreadId != 0 && windowThreadId == GetCurrentThreadId();
}

// Read the true Windows OS build number via ntdll!RtlGetVersion to avoid GetVersionEx manifest lies.
uint32_t GetWindowsBuildNumber() noexcept {
  static const uint32_t cachedBuild = []() noexcept -> uint32_t {
    using RtlGetVersionFn = LONG(WINAPI*)(PRTL_OSVERSIONINFOW);
    HMODULE ntdll = GetModuleHandleW(L"ntdll.dll");
    if (ntdll != nullptr) {
      auto rtlGetVersion =
        reinterpret_cast<RtlGetVersionFn>(GetProcAddress(ntdll, "RtlGetVersion"));
      if (rtlGetVersion != nullptr) {
        RTL_OSVERSIONINFOW info{};
        info.dwOSVersionInfoSize = sizeof(info);
        if (rtlGetVersion(&info) == 0 && info.dwBuildNumber > 0) {
          return static_cast<uint32_t>(info.dwBuildNumber);
        }
      }
    }
    return 0;
  }();
  return cachedBuild;
}

DWORD MapMaterialToDwmBackdrop(int32_t material) noexcept {
  switch (material) {
    case T3_WINUI_MATERIAL_MICA:
      return kDwmsbtMainWindow;
    case T3_WINUI_MATERIAL_MICA_ALT:
      return kDwmsbtTabbedWindow;
    case T3_WINUI_MATERIAL_ACRYLIC:
      return kDwmsbtTransientWindow;
    case T3_WINUI_MATERIAL_NONE:
    default:
      return kDwmsbtNone;
  }
}

int32_t NormalizeMaterial(int32_t material) noexcept {
  if (material >= T3_WINUI_MATERIAL_NONE && material <= T3_WINUI_MATERIAL_ACRYLIC) {
    return material;
  }
  return T3_WINUI_MATERIAL_NONE;
}

bool IsColorDark(const winrt::Windows::UI::Color& c) noexcept {
  // Official Windows UWP/WinUI luminance heuristic for system theme detection.
  return ((5 * static_cast<int>(c.G)) + (2 * static_cast<int>(c.R)) + static_cast<int>(c.B)) <=
         (8 * 128);
}

RgbColor FromWinRtColor(const winrt::Windows::UI::Color& c) noexcept {
  return RgbColor{c.R, c.G, c.B};
}

bool QueryHighContrastWin32Fallback() noexcept {
  HIGHCONTRASTW hc{};
  hc.cbSize = sizeof(hc);
  if (SystemParametersInfoW(SPI_GETHIGHCONTRAST, sizeof(hc), &hc, 0) != FALSE) {
    return (hc.dwFlags & HCF_HIGHCONTRASTON) != 0;
  }
  return false;
}

bool QueryAdvancedEffectsEnabled() noexcept {
  try {
    ScopedWinRtApartment apartment;
    if (!apartment.IsReady()) {
      return true;
    }
    winrt::Windows::UI::ViewManagement::UISettings uiSettings;
    return uiSettings.AdvancedEffectsEnabled();
  } catch (...) {
    return true;
  }
}

SystemPalette QuerySystemPalette() noexcept {
  SystemPalette palette{};
  palette.buildNumber = GetWindowsBuildNumber();
  palette.highContrast = QueryHighContrastWin32Fallback();

  try {
    ScopedWinRtApartment apartment;
    if (!apartment.IsReady()) {
      return palette;
    }

    using winrt::Windows::UI::ViewManagement::AccessibilitySettings;
    using winrt::Windows::UI::ViewManagement::UIColorType;
    using winrt::Windows::UI::ViewManagement::UISettings;

    UISettings uiSettings;
    palette.accent = FromWinRtColor(uiSettings.GetColorValue(UIColorType::Accent));
    palette.accentLight1 = FromWinRtColor(uiSettings.GetColorValue(UIColorType::AccentLight1));
    palette.accentLight2 = FromWinRtColor(uiSettings.GetColorValue(UIColorType::AccentLight2));
    palette.accentLight3 = FromWinRtColor(uiSettings.GetColorValue(UIColorType::AccentLight3));
    palette.accentDark1 = FromWinRtColor(uiSettings.GetColorValue(UIColorType::AccentDark1));
    palette.accentDark2 = FromWinRtColor(uiSettings.GetColorValue(UIColorType::AccentDark2));
    palette.accentDark3 = FromWinRtColor(uiSettings.GetColorValue(UIColorType::AccentDark3));

    const auto background = uiSettings.GetColorValue(UIColorType::Background);
    palette.isDarkSystem = IsColorDark(background);
    palette.transparencyEnabled = uiSettings.AdvancedEffectsEnabled();
    palette.fromWinRt = true;

    try {
      AccessibilitySettings accessibility;
      palette.highContrast = accessibility.HighContrast();
    } catch (...) {
      // Keep Win32 SystemParametersInfoW fallback value.
    }
  } catch (...) {
    // Keep sensible Windows 11 blue fallback palette.
  }

  return palette;
}

std::string FormatRgbHex(const RgbColor& c) {
  char buf[8];
  std::snprintf(buf, sizeof(buf), "#%02x%02x%02x", c.r, c.g, c.b);
  return std::string(buf);
}

std::string FormatSystemPaletteJson(const SystemPalette& p) {
  std::string out;
  out.reserve(320);
  out += "{\"accent\":\"";
  out += FormatRgbHex(p.accent);
  out += "\",\"accentLight1\":\"";
  out += FormatRgbHex(p.accentLight1);
  out += "\",\"accentLight2\":\"";
  out += FormatRgbHex(p.accentLight2);
  out += "\",\"accentLight3\":\"";
  out += FormatRgbHex(p.accentLight3);
  out += "\",\"accentDark1\":\"";
  out += FormatRgbHex(p.accentDark1);
  out += "\",\"accentDark2\":\"";
  out += FormatRgbHex(p.accentDark2);
  out += "\",\"accentDark3\":\"";
  out += FormatRgbHex(p.accentDark3);
  out += "\",\"transparencyEnabled\":";
  out += p.transparencyEnabled ? "true" : "false";
  out += ",\"highContrast\":";
  out += p.highContrast ? "true" : "false";
  out += ",\"isDarkSystem\":";
  out += p.isDarkSystem ? "true" : "false";
  out += ",\"buildNumber\":";
  out += std::to_string(p.buildNumber);
  out += "}";
  return out;
}

bool ApplyWindowAppearance(
  HWND hwnd,
  bool isDark,
  int32_t requestedMaterial,
  uint32_t /*backdropRgb*/,
  bool triggerFrameChanged
) noexcept {
  if (hwnd == nullptr || IsWindow(hwnd) == FALSE) {
    return false;
  }

  const uint32_t buildNumber = GetWindowsBuildNumber();
  const int32_t normalizedMaterial = NormalizeMaterial(requestedMaterial);
  const bool transparencyEnabled =
    (normalizedMaterial == T3_WINUI_MATERIAL_NONE) ? false : QueryAdvancedEffectsEnabled();
  const int32_t effectiveMaterial =
    transparencyEnabled ? normalizedMaterial : T3_WINUI_MATERIAL_NONE;

  // NOTE: Do NOT call DwmExtendFrameIntoClientArea(-1,-1,-1,-1) here because Electron's
  // native `backgroundMaterial` option manages the Chromium DirectComposition alpha swapchain
  // and non-client glass frame; overriding MARGINS externally causes an opaque black surface
  // under `titleBarStyle: "hidden"`.

  // Immersive dark mode titlebar / chrome (attribute 20, fallback to 19 on older Win10 builds).
  const BOOL darkValue = isDark ? TRUE : FALSE;
  HRESULT hr =
    DwmSetWindowAttribute(hwnd, kDwmwaUseImmersiveDarkMode, &darkValue, sizeof(darkValue));
  if (FAILED(hr)) {
    DwmSetWindowAttribute(
      hwnd,
      kDwmwaUseImmersiveDarkModeBefore20H1,
      &darkValue,
      sizeof(darkValue)
    );
  }

  // Windows 11 rounded corners & crisp native 1px Fluent hairline border.
  if (buildNumber >= kWin11InitialBuild) {
    const DWORD cornerPref = kDwmwcpRound;
    DwmSetWindowAttribute(
      hwnd,
      kDwmwaWindowCornerPreference,
      &cornerPref,
      sizeof(cornerPref)
    );

    const COLORREF borderColor = kDwmwaColorDefault;
    DwmSetWindowAttribute(hwnd, kDwmwaBorderColor, &borderColor, sizeof(borderColor));
  }

  // Windows 11 22H2+ system backdrop material (Mica / Mica Alt / Desktop Acrylic / None).
  if (buildNumber >= kWin11BackdropBuild) {
    const DWORD backdropType = MapMaterialToDwmBackdrop(effectiveMaterial);
    DwmSetWindowAttribute(hwnd, kDwmwaSystemBackdropType, &backdropType, sizeof(backdropType));
  }

  (void)triggerFrameChanged;

  return true;
}

LRESULT CALLBACK WindowSubclassProc(
  HWND hwnd,
  UINT uMsg,
  WPARAM wParam,
  LPARAM lParam,
  UINT_PTR uIdSubclass,
  DWORD_PTR /*dwRefData*/
) {
  if (uMsg == WM_NCDESTROY) {
    {
      std::lock_guard<std::mutex> lock(g_windowsMutex);
      g_windows.erase(hwnd);
    }
    RemoveWindowSubclass(hwnd, WindowSubclassProc, uIdSubclass);
    return DefSubclassProc(hwnd, uMsg, wParam, lParam);
  }

  if (uMsg == WM_DWMCOLORIZATIONCOLORCHANGED || uMsg == WM_SETTINGCHANGE) {
    g_globalThemeRevision.fetch_add(1, std::memory_order_relaxed);

    bool found = false;
    bool isDark = true;
    int32_t material = T3_WINUI_MATERIAL_NONE;
    uint32_t backdropRgb = 0;

    {
      std::lock_guard<std::mutex> lock(g_windowsMutex);
      auto it = g_windows.find(hwnd);
      if (it != g_windows.end() && it->second != nullptr) {
        found = true;
        it->second->themeRevision.fetch_add(1, std::memory_order_relaxed);
        isDark = it->second->isDark;
        material = it->second->material;
        backdropRgb = it->second->backdropRgb;
      }
    }

    if (found) {
      ApplyWindowAppearance(hwnd, isDark, material, backdropRgb, false);
    }
  }

  return DefSubclassProc(hwnd, uMsg, wParam, lParam);
}

} // namespace

extern "C" {

T3_WINUI_API int32_t t3_winui_capabilities(void) {
  try {
    int32_t flags = 0;

    BOOL compositionEnabled = FALSE;
    if (SUCCEEDED(DwmIsCompositionEnabled(&compositionEnabled)) && compositionEnabled != FALSE) {
      flags |= T3_WINUI_CAP_DWM_FLUENT;
    }

    const uint32_t buildNumber = GetWindowsBuildNumber();
    if (buildNumber >= kWin11InitialBuild) {
      flags |= T3_WINUI_CAP_ROUNDED_CORNERS;
    }
    if (buildNumber >= kWin11BackdropBuild) {
      flags |= T3_WINUI_CAP_MICA;
      flags |= T3_WINUI_CAP_ACRYLIC;
    }

    // Probe WinRT UISettings availability safely.
    try {
      ScopedWinRtApartment apartment;
      if (apartment.IsReady()) {
        winrt::Windows::UI::ViewManagement::UISettings uiSettings;
        (void)uiSettings.GetColorValue(winrt::Windows::UI::ViewManagement::UIColorType::Accent);
        flags |= T3_WINUI_CAP_WINRT_PALETTE;
      }
    } catch (...) {
      // WinRT UISettings unavailable on this host.
    }

    return flags;
  } catch (...) {
    return 0;
  }
}

T3_WINUI_API int32_t t3_winui_attach(
  uint64_t hwndValue,
  int32_t isDark,
  int32_t material,
  uint32_t backdropRgb
) {
  try {
    HWND hwnd = ToHwnd(hwndValue);
    if (hwnd == nullptr || IsWindow(hwnd) == FALSE) {
      return 0;
    }

    const bool darkBool = (isDark != 0);
    const int32_t normalizedMaterial = NormalizeMaterial(material);
    bool needSubclass = false;
    std::shared_ptr<WindowState> state;

    {
      std::lock_guard<std::mutex> lock(g_windowsMutex);
      auto& entry = g_windows[hwnd];
      if (!entry) {
        entry = std::make_shared<WindowState>();
        entry->hwnd = hwnd;
      }
      entry->isDark = darkBool;
      entry->material = normalizedMaterial;
      entry->backdropRgb = backdropRgb;
      needSubclass = !entry->subclassInstalled;
      state = entry;
    }

    if (needSubclass && IsCurrentThreadWindowOwner(hwnd)) {
      if (SetWindowSubclass(hwnd, WindowSubclassProc, kSubclassId, 0) != FALSE) {
        std::lock_guard<std::mutex> lock(g_windowsMutex);
        auto it = g_windows.find(hwnd);
        if (it != g_windows.end() && it->second == state) {
          it->second->subclassInstalled = true;
        }
      }
    }

    return ApplyWindowAppearance(hwnd, darkBool, normalizedMaterial, backdropRgb, true) ? 1 : 0;
  } catch (...) {
    return 0;
  }
}

T3_WINUI_API int32_t t3_winui_set_appearance(
  uint64_t hwndValue,
  int32_t isDark,
  int32_t material,
  uint32_t backdropRgb
) {
  try {
    HWND hwnd = ToHwnd(hwndValue);
    if (hwnd == nullptr || IsWindow(hwnd) == FALSE) {
      return 0;
    }

    const bool darkBool = (isDark != 0);
    const int32_t normalizedMaterial = NormalizeMaterial(material);

    {
      std::lock_guard<std::mutex> lock(g_windowsMutex);
      auto it = g_windows.find(hwnd);
      if (it != g_windows.end() && it->second != nullptr) {
        it->second->isDark = darkBool;
        it->second->material = normalizedMaterial;
        it->second->backdropRgb = backdropRgb;
      }
    }

    return ApplyWindowAppearance(hwnd, darkBool, normalizedMaterial, backdropRgb, true) ? 1 : 0;
  } catch (...) {
    return 0;
  }
}

T3_WINUI_API int32_t t3_winui_update_sidebar(
  uint64_t hwndValue,
  double x,
  double y,
  double width,
  double height,
  double cornerRadius,
  int32_t visible
) {
  try {
    HWND hwnd = ToHwnd(hwndValue);
    if (hwnd == nullptr || IsWindow(hwnd) == FALSE) {
      return 0;
    }

    std::lock_guard<std::mutex> lock(g_windowsMutex);
    auto& entry = g_windows[hwnd];
    if (!entry) {
      entry = std::make_shared<WindowState>();
      entry->hwnd = hwnd;
    }
    entry->sidebar.x = x;
    entry->sidebar.y = y;
    entry->sidebar.width = width;
    entry->sidebar.height = height;
    entry->sidebar.cornerRadius = cornerRadius > 0.0 ? cornerRadius : 16.0;
    entry->sidebar.visible = (visible != 0);
    return 1;
  } catch (...) {
    return 0;
  }
}

T3_WINUI_API int32_t t3_winui_get_system_palette_json(char* outBuf, int32_t outBufLen) {
  try {
    if (outBuf == nullptr || outBufLen <= 0) {
      return 0;
    }

    const SystemPalette palette = QuerySystemPalette();
    const std::string json = FormatSystemPaletteJson(palette);

    if (json.size() + 1u > static_cast<size_t>(outBufLen)) {
      return 0;
    }

    std::memcpy(outBuf, json.data(), json.size());
    outBuf[json.size()] = '\0';
    return static_cast<int32_t>(json.size());
  } catch (...) {
    return 0;
  }
}

T3_WINUI_API uint32_t t3_winui_get_theme_revision(uint64_t hwndValue) {
  try {
    if (hwndValue == 0) {
      return g_globalThemeRevision.load(std::memory_order_relaxed);
    }

    HWND hwnd = ToHwnd(hwndValue);
    std::lock_guard<std::mutex> lock(g_windowsMutex);
    auto it = g_windows.find(hwnd);
    if (it != g_windows.end() && it->second != nullptr) {
      return it->second->themeRevision.load(std::memory_order_relaxed);
    }
    return g_globalThemeRevision.load(std::memory_order_relaxed);
  } catch (...) {
    return 0;
  }
}

T3_WINUI_API int32_t t3_winui_detach(uint64_t hwndValue) {
  try {
    HWND hwnd = ToHwnd(hwndValue);
    if (hwnd == nullptr) {
      return 1;
    }

    bool hadSubclass = false;
    {
      std::lock_guard<std::mutex> lock(g_windowsMutex);
      auto it = g_windows.find(hwnd);
      if (it != g_windows.end()) {
        if (it->second != nullptr) {
          hadSubclass = it->second->subclassInstalled;
        }
        g_windows.erase(it);
      }
    }

    if (hadSubclass && IsWindow(hwnd) != FALSE && IsCurrentThreadWindowOwner(hwnd)) {
      RemoveWindowSubclass(hwnd, WindowSubclassProc, kSubclassId);
    }

    return 1;
  } catch (...) {
    return 0;
  }
}

} // extern "C"
