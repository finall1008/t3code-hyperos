#pragma once

#include <stdint.h>

#ifdef _WIN32
#  ifdef T3_WINUI_FLUENT_EXPORTS
#    define T3_WINUI_API __declspec(dllexport)
#  else
#    define T3_WINUI_API __declspec(dllimport)
#  endif
#else
#  define T3_WINUI_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

// Capability bitmask returned by t3_winui_capabilities().
enum T3WinUiCapabilityFlags {
  T3_WINUI_CAP_DWM_FLUENT = 1 << 0,      // DWM composition & Win32 Fluent available
  T3_WINUI_CAP_MICA = 1 << 1,            // Windows 11 Mica / MicaAlt (build >= 22621)
  T3_WINUI_CAP_ACRYLIC = 1 << 2,         // Desktop Acrylic backdrop (build >= 22621)
  T3_WINUI_CAP_WINRT_PALETTE = 1 << 3,   // WinRT UISettings live accent palette available
  T3_WINUI_CAP_ROUNDED_CORNERS = 1 << 4, // Windows 11 rounded corners (build >= 22000)
};

// System backdrop material modes accepted by t3_winui_attach() and t3_winui_set_appearance().
enum T3WinUiBackdropMaterial {
  T3_WINUI_MATERIAL_NONE = 0,     // DWMSBT_NONE (1)
  T3_WINUI_MATERIAL_MICA = 1,     // DWMSBT_MAINWINDOW (2)
  T3_WINUI_MATERIAL_MICA_ALT = 2, // DWMSBT_TABBEDWINDOW (4)
  T3_WINUI_MATERIAL_ACRYLIC = 3,  // DWMSBT_TRANSIENTWINDOW (3)
};

T3_WINUI_API int32_t t3_winui_capabilities(void);

T3_WINUI_API int32_t t3_winui_attach(
  uint64_t hwndValue,
  int32_t isDark,
  int32_t material,
  uint32_t backdropRgb
);

T3_WINUI_API int32_t t3_winui_set_appearance(
  uint64_t hwndValue,
  int32_t isDark,
  int32_t material,
  uint32_t backdropRgb
);

T3_WINUI_API int32_t t3_winui_update_sidebar(
  uint64_t hwndValue,
  double x,
  double y,
  double width,
  double height,
  double cornerRadius,
  int32_t visible
);

T3_WINUI_API int32_t t3_winui_get_system_palette_json(char* outBuf, int32_t outBufLen);

T3_WINUI_API uint32_t t3_winui_get_theme_revision(uint64_t hwndValue);

T3_WINUI_API int32_t t3_winui_detach(uint64_t hwndValue);

#ifdef __cplusplus
}
#endif
