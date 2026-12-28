import type {
  DesktopWindowsFluentAppearance,
  DesktopWindowsFluentBackdropMaterial,
  DesktopWindowsFluentCapabilities,
  DesktopWindowsFluentControlCenterInput,
  DesktopWindowsFluentInfoBar,
  DesktopWindowsFluentPalette,
  DesktopWindowsFluentPreferences,
  DesktopWindowsFluentSidebarRect,
} from "@t3tools/contracts/ipc";

import { isElectron } from "../env";
import { subscribeThemeCss } from "../themeCss";
import { observeResize } from "./observeResize";
import { isWindowsPlatform } from "./utils";

export type {
  DesktopWindowsFluentAppearance,
  DesktopWindowsFluentBackdropMaterial,
  DesktopWindowsFluentCapabilities,
  DesktopWindowsFluentControlCenterInput,
  DesktopWindowsFluentInfoBar,
  DesktopWindowsFluentPalette,
  DesktopWindowsFluentPreferences,
  DesktopWindowsFluentSidebarRect,
};

export interface DesktopWindowsFluentInfoBarOptions {
  readonly title: string;
  readonly message?: string;
  readonly severity?: DesktopWindowsFluentInfoBar["severity"];
  readonly durationMs?: number;
}

const MATERIAL_STORAGE_KEY = "hypercode_winui_material";
const DENSITY_STORAGE_KEY = "hypercode_winui_density";
const DEV_PREVIEW_STORAGE_KEY = "hypercode_winui_preview";

const DEFAULT_MATERIAL: DesktopWindowsFluentBackdropMaterial = "mica-alt";
const DEFAULT_SIDEBAR_CORNER_RADIUS = 8;
const TRANSITION_TRACKING_MAX_MS = 450;

const VALID_MATERIALS = new Set<DesktopWindowsFluentBackdropMaterial>([
  "mica-alt",
  "mica",
  "acrylic",
  "none",
]);

const DEFAULT_CAPABILITIES: DesktopWindowsFluentCapabilities = {
  available: false,
  mica: false,
  micaAlt: false,
  acrylic: false,
  roundedCorners: false,
  winrtPalette: false,
  winuiHost: false,
  winuiComponents: [],
};

const DEV_PREVIEW_CAPABILITIES: DesktopWindowsFluentCapabilities = {
  available: true,
  mica: true,
  micaAlt: true,
  acrylic: true,
  roundedCorners: true,
  winrtPalette: false,
  winuiHost: false,
  winuiComponents: [],
};

// Official Windows 11 Fluent Design 2 default blue accent ramp.
const DEFAULT_LIGHT_ACCENT = "#0067c0";
const DEFAULT_DARK_ACCENT = "#60cdff";

let cachedCapabilities: DesktopWindowsFluentCapabilities | null = null;
let currentPreferences: DesktopWindowsFluentPreferences | null = null;
let currentPalette: DesktopWindowsFluentPalette | null = null;

function isValidMaterial(value: unknown): value is DesktopWindowsFluentBackdropMaterial {
  return (
    typeof value === "string" && VALID_MATERIALS.has(value as DesktopWindowsFluentBackdropMaterial)
  );
}

function readLocalStorageSafe(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocalStorageSafe(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore restricted storage environments.
  }
}

function readDevPreviewOverride(): {
  enabled: boolean;
  material?: DesktopWindowsFluentBackdropMaterial;
} {
  if (typeof window === "undefined") return { enabled: false };
  try {
    const params = new URLSearchParams(window.location.search);
    const queryValue = params.get("winui")?.trim().toLowerCase();
    if (queryValue === "0" || queryValue === "false" || queryValue === "off") {
      return { enabled: false };
    }
    if (queryValue) {
      if (isValidMaterial(queryValue)) {
        return { enabled: true, material: queryValue };
      }
      if (queryValue === "1" || queryValue === "true" || queryValue === "on") {
        return { enabled: true };
      }
    }
  } catch {
    // Ignore malformed search strings.
  }

  const stored = readLocalStorageSafe(DEV_PREVIEW_STORAGE_KEY)?.trim().toLowerCase();
  if (!stored || stored === "0" || stored === "false" || stored === "off") {
    return { enabled: false };
  }
  if (isValidMaterial(stored)) {
    return { enabled: true, material: stored };
  }
  if (stored === "1" || stored === "true" || stored === "on") {
    return { enabled: true };
  }
  return { enabled: false };
}

function getWindowsFluentBridge() {
  if (typeof window === "undefined" || typeof navigator === "undefined") return null;
  if (!isElectron || !isWindowsPlatform(navigator.platform)) return null;
  return window.desktopBridge?.windowsFluent ?? null;
}

export function getWindowsFluentCapabilities(): DesktopWindowsFluentCapabilities {
  if (cachedCapabilities !== null) return cachedCapabilities;

  const bridge = getWindowsFluentBridge();
  if (bridge) {
    try {
      const capabilities = bridge.getCapabilities();
      if (capabilities.available) {
        cachedCapabilities = capabilities;
        return cachedCapabilities;
      }
    } catch {
      // Fall through to preview check or disabled defaults.
    }
  }

  if (readDevPreviewOverride().enabled) {
    cachedCapabilities = DEV_PREVIEW_CAPABILITIES;
    return cachedCapabilities;
  }

  cachedCapabilities = DEFAULT_CAPABILITIES;
  return cachedCapabilities;
}

export function isWindowsFluentEnabled(): boolean {
  return getWindowsFluentCapabilities().available;
}

function readStoredPreferences(): DesktopWindowsFluentPreferences {
  const preview = readDevPreviewOverride();
  const storedMaterial = readLocalStorageSafe(MATERIAL_STORAGE_KEY);
  const material: DesktopWindowsFluentBackdropMaterial =
    preview.material ?? (isValidMaterial(storedMaterial) ? storedMaterial : DEFAULT_MATERIAL);
  const storedDensity = readLocalStorageSafe(DENSITY_STORAGE_KEY);
  const compactDensity = storedDensity === "compact";
  return { material, compactDensity };
}

function persistPreferences(preferences: DesktopWindowsFluentPreferences): void {
  writeLocalStorageSafe(MATERIAL_STORAGE_KEY, preferences.material);
  writeLocalStorageSafe(
    DENSITY_STORAGE_KEY,
    preferences.compactDensity ? "compact" : "comfortable",
  );
}

export function getWindowsFluentPreferences(): DesktopWindowsFluentPreferences {
  if (currentPreferences === null) {
    currentPreferences = readStoredPreferences();
  }
  return currentPreferences;
}

function resolveEffectiveMaterial(
  requested: DesktopWindowsFluentBackdropMaterial,
  capabilities: DesktopWindowsFluentCapabilities,
  palette: DesktopWindowsFluentPalette | null,
): DesktopWindowsFluentBackdropMaterial {
  if (requested === "none") return "none";
  if (palette && (!palette.transparencyEnabled || palette.highContrast)) {
    return "none";
  }
  if (requested === "mica-alt") {
    if (capabilities.micaAlt) return "mica-alt";
    if (capabilities.mica) return "mica";
    if (capabilities.acrylic) return "acrylic";
    return "none";
  }
  if (requested === "mica") {
    if (capabilities.mica) return "mica";
    if (capabilities.micaAlt) return "mica-alt";
    if (capabilities.acrylic) return "acrylic";
    return "none";
  }
  if (requested === "acrylic") {
    if (capabilities.acrylic) return "acrylic";
    if (capabilities.micaAlt) return "mica-alt";
    if (capabilities.mica) return "mica";
    return "none";
  }
  return "none";
}

export async function openWindowsFluentControlCenter(): Promise<void> {
  const bridge = getWindowsFluentBridge();
  if (!bridge) return;
  try {
    const preferences = getWindowsFluentPreferences();
    await bridge.openControlCenter({
      material: preferences.material,
      compactDensity: preferences.compactDensity,
    });
  } catch {
    // Ignore when control center is unavailable.
  }
}

export async function showWindowsFluentInfoBar(
  options: DesktopWindowsFluentInfoBarOptions,
): Promise<void> {
  const bridge = getWindowsFluentBridge();
  if (!bridge) return;
  try {
    await bridge.showInfoBar({
      title: options.title,
      message: options.message ?? "",
      ...(options.severity === undefined ? {} : { severity: options.severity }),
      ...(options.durationMs === undefined ? {} : { durationMs: options.durationMs }),
    });
  } catch {
    // Ignore when native InfoBar is unavailable.
  }
}

let colorParseCanvasContext: CanvasRenderingContext2D | null | undefined;

function parseColorViaCanvas(raw: string): string | undefined {
  if (colorParseCanvasContext === undefined) {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      colorParseCanvasContext = canvas.getContext("2d", { willReadFrequently: true });
    } catch {
      colorParseCanvasContext = null;
    }
  }
  const ctx = colorParseCanvasContext;
  if (!ctx) return undefined;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = raw;
  ctx.fillRect(0, 0, 1, 1);
  const pixel = ctx.getImageData(0, 0, 1, 1).data;
  if ((pixel[3] ?? 0) === 0) return undefined;
  const hex = (value: number) => value.toString(16).padStart(2, "0");
  return `#${hex(pixel[0] ?? 0)}${hex(pixel[1] ?? 0)}${hex(pixel[2] ?? 0)}`;
}

function parseColorToHex(raw: string): string | undefined {
  const trimmed = raw.trim();
  const hexMatch = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(trimmed);
  if (hexMatch) {
    return `#${hexMatch[1]!.toLowerCase()}`;
  }
  const shortHexMatch = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (shortHexMatch) {
    const [r, g, b] = shortHexMatch[1]!.toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(trimmed);
  if (rgbMatch) {
    const channel = (value: string | undefined) =>
      Math.max(0, Math.min(255, Math.round(Number(value ?? 0))))
        .toString(16)
        .padStart(2, "0");
    return `#${channel(rgbMatch[1])}${channel(rgbMatch[2])}${channel(rgbMatch[3])}`;
  }
  const srgbMatch = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i.exec(trimmed);
  if (srgbMatch) {
    const channel = (value: string | undefined) =>
      Math.max(0, Math.min(255, Math.round(Number(value ?? 0) * 255)))
        .toString(16)
        .padStart(2, "0");
    return `#${channel(srgbMatch[1])}${channel(srgbMatch[2])}${channel(srgbMatch[3])}`;
  }
  return parseColorViaCanvas(trimmed);
}

function hexToRgb(hex: string): readonly [number, number, number] | null {
  const normalized = parseColorToHex(hex);
  if (!normalized) return null;
  const r = Number.parseInt(normalized.slice(1, 3), 16);
  const g = Number.parseInt(normalized.slice(3, 5), 16);
  const b = Number.parseInt(normalized.slice(5, 7), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
  return [r, g, b];
}

function relativeLuminance(rgb: readonly [number, number, number]): number {
  const linearize = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(rgb[0]) + 0.7152 * linearize(rgb[1]) + 0.0722 * linearize(rgb[2]);
}

function contrastRatio(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const lumA = relativeLuminance(a);
  const lumB = relativeLuminance(b);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

const WHITE_RGB: readonly [number, number, number] = [255, 255, 255];
const BLACK_RGB: readonly [number, number, number] = [0, 0, 0];
const DARK_SURFACE_RGB: readonly [number, number, number] = [32, 32, 32];

function computeAccentTextHex(accentHex: string): "#ffffff" | "#000000" {
  const rgb = hexToRgb(accentHex);
  if (!rgb) return "#ffffff";
  const whiteContrast = contrastRatio(rgb, WHITE_RGB);
  const blackContrast = contrastRatio(rgb, BLACK_RGB);
  return blackContrast > whiteContrast ? "#000000" : "#ffffff";
}

function resolveAccentForTheme(
  palette: DesktopWindowsFluentPalette | null,
  isDark: boolean,
): {
  readonly accent: string;
  readonly hover: string;
  readonly pressed: string;
  readonly text: "#ffffff" | "#000000";
} {
  if (!palette) {
    const accent = isDark ? DEFAULT_DARK_ACCENT : DEFAULT_LIGHT_ACCENT;
    return {
      accent,
      hover: isDark ? "#58bce9" : "#1975c5",
      pressed: isDark ? "#51abd5" : "#3183ca",
      text: computeAccentTextHex(accent),
    };
  }

  const base = parseColorToHex(palette.accent) ?? DEFAULT_LIGHT_ACCENT;
  const light1 = parseColorToHex(palette.accentLight1) ?? base;
  const light2 = parseColorToHex(palette.accentLight2) ?? light1;
  const dark1 = parseColorToHex(palette.accentDark1) ?? base;
  const dark2 = parseColorToHex(palette.accentDark2) ?? dark1;

  if (isDark) {
    // WinUI 3 dark mode uses SystemAccentColorLight2 for luminous accent fills/text.
    const light2Rgb = hexToRgb(light2);
    const light1Rgb = hexToRgb(light1);
    const accent =
      light2Rgb && contrastRatio(light2Rgb, DARK_SURFACE_RGB) >= 4.5
        ? light2
        : light1Rgb && contrastRatio(light1Rgb, DARK_SURFACE_RGB) >= 4.5
          ? light1
          : light2;
    const hover = light1;
    const pressed = base;
    return {
      accent,
      hover,
      pressed,
      text: computeAccentTextHex(accent),
    };
  }

  // WinUI 3 light mode uses AccentDark1 when base accent has insufficient contrast on light surfaces.
  const baseRgb = hexToRgb(base);
  const accent = baseRgb && contrastRatio(baseRgb, WHITE_RGB) >= 4.5 ? base : dark1;
  const hover = accent === dark1 ? dark2 : dark1;
  const pressed = dark2;
  return {
    accent,
    hover,
    pressed,
    text: computeAccentTextHex(accent),
  };
}

const ACCENT_CSS_PROPS = [
  "--winui-accent",
  "--winui-accent-hover",
  "--winui-accent-pressed",
  "--winui-accent-text",
  "--winui-accent-base",
  "--winui-accent-light1",
  "--winui-accent-light2",
  "--winui-accent-light3",
  "--winui-accent-dark1",
  "--winui-accent-dark2",
  "--winui-accent-dark3",
  "--winui-accent-soft",
  "--winui-accent-soft-strong",
  "--winui-accent-border",
] as const;

function applyAccentCssProperties(
  root: HTMLElement,
  palette: DesktopWindowsFluentPalette | null,
  isDark: boolean,
): void {
  const resolved = resolveAccentForTheme(palette, isDark);
  const accentRgb = hexToRgb(resolved.accent);

  root.style.setProperty("--winui-accent", resolved.accent);
  root.style.setProperty("--winui-accent-hover", resolved.hover);
  root.style.setProperty("--winui-accent-pressed", resolved.pressed);
  root.style.setProperty("--winui-accent-text", resolved.text);

  if (palette) {
    const base = parseColorToHex(palette.accent) ?? resolved.accent;
    const light1 = parseColorToHex(palette.accentLight1) ?? base;
    const light2 = parseColorToHex(palette.accentLight2) ?? light1;
    const light3 = parseColorToHex(palette.accentLight3) ?? light2;
    const dark1 = parseColorToHex(palette.accentDark1) ?? base;
    const dark2 = parseColorToHex(palette.accentDark2) ?? dark1;
    const dark3 = parseColorToHex(palette.accentDark3) ?? dark2;

    root.style.setProperty("--winui-accent-base", base);
    root.style.setProperty("--winui-accent-light1", light1);
    root.style.setProperty("--winui-accent-light2", light2);
    root.style.setProperty("--winui-accent-light3", light3);
    root.style.setProperty("--winui-accent-dark1", dark1);
    root.style.setProperty("--winui-accent-dark2", dark2);
    root.style.setProperty("--winui-accent-dark3", dark3);
  } else {
    root.style.setProperty("--winui-accent-base", "#0067c0");
    root.style.setProperty("--winui-accent-light1", "#0078d4");
    root.style.setProperty("--winui-accent-light2", "#60cdff");
    root.style.setProperty("--winui-accent-light3", "#99ebff");
    root.style.setProperty("--winui-accent-dark1", "#005fb8");
    root.style.setProperty("--winui-accent-dark2", "#003e92");
    root.style.setProperty("--winui-accent-dark3", "#001a68");
  }

  if (accentRgb) {
    const [r, g, b] = accentRgb;
    root.style.setProperty(
      "--winui-accent-soft",
      `rgb(${r} ${g} ${b} / ${isDark ? "16%" : "10%"})`,
    );
    root.style.setProperty(
      "--winui-accent-soft-strong",
      `rgb(${r} ${g} ${b} / ${isDark ? "24%" : "16%"})`,
    );
    root.style.setProperty(
      "--winui-accent-border",
      `rgb(${r} ${g} ${b} / ${isDark ? "42%" : "32%"})`,
    );
  }
}

function resolveThemeBackdropHex(probe: HTMLElement): string | undefined {
  const computed = window.getComputedStyle(probe).backgroundColor;
  return parseColorToHex(computed);
}

/**
 * Enables Windows 11 WinUI 3 / Fluent Design 2 CSS hooks on `<html>`, injects live WinRT system
 * accent palette variables, mirrors window focus and high-contrast state, and keeps the native
 * DWM Mica Alt / Mica / Acrylic backdrop synchronized with the active theme and preferences.
 */
export function startWindowsFluent(): () => void {
  if (typeof document === "undefined") return () => {};
  const capabilities = getWindowsFluentCapabilities();
  if (!capabilities.available) return () => {};

  const bridge = getWindowsFluentBridge();
  const root = document.documentElement;
  let disposed = false;

  const preferences = getWindowsFluentPreferences();

  const applyRootAttributes = () => {
    const prefs = getWindowsFluentPreferences();
    const effectiveMaterial = resolveEffectiveMaterial(
      prefs.material,
      capabilities,
      currentPalette,
    );
    root.dataset.windowsFluent = effectiveMaterial;
    root.dataset.windowsFluentDensity = prefs.compactDensity ? "compact" : "comfortable";
    const highContrast =
      currentPalette?.highContrast ??
      (typeof window.matchMedia === "function" &&
        window.matchMedia("(forced-colors: active)").matches);
    root.dataset.windowsFluentHighContrast = highContrast ? "true" : "false";
    return effectiveMaterial;
  };

  applyRootAttributes();

  const initialFocused = window.desktopBridge?.getWindowFocusState?.() ?? document.hasFocus();
  root.dataset.windowFocused = initialFocused ? "true" : "false";

  const unsubscribeFocus =
    window.desktopBridge?.onWindowFocusChange?.((focused) => {
      root.dataset.windowFocused = focused ? "true" : "false";
    }) ?? (() => {});

  const onWindowFocus = () => {
    root.dataset.windowFocused = "true";
  };
  const onWindowBlur = () => {
    root.dataset.windowFocused = "false";
  };
  window.addEventListener("focus", onWindowFocus);
  window.addEventListener("blur", onWindowBlur);

  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "position:fixed;width:0;height:0;opacity:0;pointer-events:none;background-color:var(--background);";

  const mountProbe = () => {
    if (!probe.isConnected && document.body) {
      document.body.appendChild(probe);
    }
  };

  let lastAppearanceKey = "";
  let scheduledFrame = 0;

  const syncAppearance = () => {
    scheduledFrame = 0;
    if (disposed) return;
    mountProbe();
    const isDark = root.classList.contains("dark");
    const effectiveMaterial = applyRootAttributes();
    applyAccentCssProperties(root, currentPalette, isDark);

    const backdropColor = probe.isConnected ? resolveThemeBackdropHex(probe) : undefined;
    const key = `${isDark ? "1" : "0"}:${effectiveMaterial}:${backdropColor ?? ""}`;
    if (key === lastAppearanceKey) return;
    lastAppearanceKey = key;

    void bridge
      ?.setBackdropAppearance({
        isDark,
        material: effectiveMaterial,
        ...(backdropColor === undefined ? {} : { backdropColor }),
      })
      .catch(() => undefined);
  };

  const scheduleAppearanceSync = () => {
    if (disposed || scheduledFrame !== 0) return;
    scheduledFrame = window.requestAnimationFrame(syncAppearance);
  };

  const handlePaletteUpdate = (palette: DesktopWindowsFluentPalette | null) => {
    if (disposed || !palette) return;
    currentPalette = palette;
    scheduleAppearanceSync();
  };

  const handlePreferencesUpdate = (nextPreferences: DesktopWindowsFluentPreferences) => {
    if (disposed) return;
    const normalized: DesktopWindowsFluentPreferences = {
      material: isValidMaterial(nextPreferences.material)
        ? nextPreferences.material
        : DEFAULT_MATERIAL,
      compactDensity: Boolean(nextPreferences.compactDensity),
    };
    currentPreferences = normalized;
    persistPreferences(normalized);
    // Force backdrop sync even if theme class did not change.
    lastAppearanceKey = "";
    scheduleAppearanceSync();
  };

  // Apply initial fallback accent right away before async palette resolves.
  applyAccentCssProperties(root, currentPalette, root.classList.contains("dark"));

  // Hydrate live WinRT system palette.
  if (bridge && typeof bridge.getSystemPalette === "function") {
    try {
      handlePaletteUpdate(bridge.getSystemPalette());
    } catch {
      // Fall back to default Fluent accent palette.
    }
  }

  const unsubscribePalette =
    bridge?.onSystemPaletteChange?.((palette) => {
      handlePaletteUpdate(palette);
    }) ?? (() => {});

  const unsubscribePreferences =
    bridge?.onPreferencesChange?.((nextPrefs) => {
      handlePreferencesUpdate(nextPrefs);
    }) ?? (() => {});

  // Keep local high-contrast attribute in sync if OS switches forced-colors dynamically.
  const forcedColorsMedia =
    typeof window.matchMedia === "function" ? window.matchMedia("(forced-colors: active)") : null;
  const onForcedColorsChange = () => {
    scheduleAppearanceSync();
  };
  forcedColorsMedia?.addEventListener?.("change", onForcedColorsChange);

  const observer = new MutationObserver(scheduleAppearanceSync);
  observer.observe(root, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  const unsubscribeThemeCss = subscribeThemeCss(scheduleAppearanceSync);

  // Sync persisted preferences immediately on boot.
  persistPreferences(preferences);

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", scheduleAppearanceSync, { once: true });
  } else {
    scheduleAppearanceSync();
  }

  return () => {
    disposed = true;
    if (scheduledFrame !== 0) window.cancelAnimationFrame(scheduledFrame);
    observer.disconnect();
    unsubscribeThemeCss();
    unsubscribePalette();
    unsubscribePreferences();
    unsubscribeFocus();
    forcedColorsMedia?.removeEventListener?.("change", onForcedColorsChange);
    window.removeEventListener("focus", onWindowFocus);
    window.removeEventListener("blur", onWindowBlur);
    probe.remove();
    for (const prop of ACCENT_CSS_PROPS) {
      root.style.removeProperty(prop);
    }
    delete root.dataset.windowsFluent;
    delete root.dataset.windowsFluentDensity;
    delete root.dataset.windowsFluentHighContrast;
    delete root.dataset.windowFocused;
  };
}

function roundHalfPx(value: number): number {
  return Math.round(value * 2) / 2;
}

function rectsEqual(
  a: DesktopWindowsFluentSidebarRect | null,
  b: DesktopWindowsFluentSidebarRect,
): boolean {
  if (a === null) return false;
  return (
    a.visible === b.visible &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.cornerRadius === b.cornerRadius
  );
}

/**
 * Synchronizes the NavigationView sidebar's rendered geometry (including live resize drag and
 * collapse/expand CSS transitions) to the native Windows Fluent backdrop host.
 */
export function attachWindowsFluentSidebarTracker(options: {
  readonly readHidden: () => boolean;
}): () => void {
  const bridge = getWindowsFluentBridge();
  if (!bridge || !isWindowsFluentEnabled()) return () => {};

  let disposed = false;
  let lastSent: DesktopWindowsFluentSidebarRect | null = null;
  let rafId = 0;
  let transitionUntil = 0;
  let currentContainer: HTMLElement | null = null;
  let currentInner: HTMLElement | null = null;
  let currentSidebarRoot: HTMLElement | null = null;
  let currentWrapper: HTMLElement | null = null;

  const sendRect = (next: DesktopWindowsFluentSidebarRect) => {
    if (rectsEqual(lastSent, next)) return;
    lastSent = next;
    void bridge.updateSidebarRect(next).catch(() => undefined);
  };

  const sendHiddenRect = () => {
    sendRect({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      cornerRadius: DEFAULT_SIDEBAR_CORNER_RADIUS,
      visible: false,
    });
  };

  const measureAndSend = () => {
    if (disposed) return;

    if (options.readHidden()) {
      sendHiddenRect();
      return;
    }

    const container = document.querySelector<HTMLElement>(
      '[data-app-sidebar][data-slot="sidebar-container"]',
    );
    const inner = container?.querySelector<HTMLElement>('[data-slot="sidebar-inner"]') ?? null;
    if (!container || !inner) {
      sendHiddenRect();
      return;
    }

    const style = window.getComputedStyle(container);
    if (style.display === "none" || style.visibility === "hidden") {
      sendHiddenRect();
      return;
    }

    const bounds = inner.getBoundingClientRect();
    const visibleRight = Math.min(window.innerWidth, bounds.right);
    const visibleTop = Math.max(0, bounds.top);
    const visibleBottom = Math.min(window.innerHeight, bounds.bottom);
    const visibleHeight = visibleBottom - visibleTop;

    if (visibleRight <= 2 || bounds.width < 4 || visibleHeight < 4) {
      sendHiddenRect();
      return;
    }

    const parsedRadius = Number.parseFloat(window.getComputedStyle(inner).borderTopLeftRadius);
    const cornerRadius =
      Number.isFinite(parsedRadius) && parsedRadius > 0
        ? roundHalfPx(parsedRadius)
        : DEFAULT_SIDEBAR_CORNER_RADIUS;

    sendRect({
      x: roundHalfPx(bounds.left),
      y: roundHalfPx(visibleTop),
      width: roundHalfPx(bounds.width),
      height: roundHalfPx(visibleHeight),
      cornerRadius,
      visible: true,
    });
  };

  const runFrameLoop = () => {
    rafId = 0;
    measureAndSend();
    if (!disposed && performance.now() < transitionUntil) {
      rafId = window.requestAnimationFrame(runFrameLoop);
    }
  };

  const scheduleSingleFrame = () => {
    if (disposed || rafId !== 0) return;
    rafId = window.requestAnimationFrame(runFrameLoop);
  };

  const trackTransition = (durationMs = TRANSITION_TRACKING_MAX_MS) => {
    transitionUntil = Math.max(transitionUntil, performance.now() + durationMs);
    scheduleSingleFrame();
  };

  let stopResizeObserve: (() => void) | null = null;

  const attributeObserver = new MutationObserver(() => {
    trackTransition(300);
  });

  const onTransitionStart = () => {
    trackTransition(TRANSITION_TRACKING_MAX_MS);
  };
  const onTransitionEnd = () => {
    transitionUntil = 0;
    scheduleSingleFrame();
  };

  const bindDomTargets = () => {
    const container = document.querySelector<HTMLElement>(
      '[data-app-sidebar][data-slot="sidebar-container"]',
    );
    const inner = container?.querySelector<HTMLElement>('[data-slot="sidebar-inner"]') ?? null;
    const sidebarRoot = container?.closest<HTMLElement>('[data-slot="sidebar"]') ?? null;
    const wrapper = container?.closest<HTMLElement>('[data-slot="sidebar-wrapper"]') ?? null;

    if (
      container === currentContainer &&
      inner === currentInner &&
      sidebarRoot === currentSidebarRoot &&
      wrapper === currentWrapper
    ) {
      return;
    }

    if (currentContainer) {
      currentContainer.removeEventListener("transitionstart", onTransitionStart);
      currentContainer.removeEventListener("transitionend", onTransitionEnd);
      currentContainer.removeEventListener("transitioncancel", onTransitionEnd);
    }

    stopResizeObserve?.();
    stopResizeObserve = null;
    attributeObserver.disconnect();

    currentContainer = container;
    currentInner = inner;
    currentSidebarRoot = sidebarRoot;
    currentWrapper = wrapper;

    const resizeTargets: Element[] = [document.documentElement];
    if (container) {
      resizeTargets.push(container);
      attributeObserver.observe(container, {
        attributes: true,
        attributeFilter: ["style", "class"],
      });
      container.addEventListener("transitionstart", onTransitionStart);
      container.addEventListener("transitionend", onTransitionEnd);
      container.addEventListener("transitioncancel", onTransitionEnd);
    }
    if (inner) {
      resizeTargets.push(inner);
    }
    stopResizeObserve = observeResize(resizeTargets, () => {
      scheduleSingleFrame();
    });
    if (sidebarRoot) {
      attributeObserver.observe(sidebarRoot, {
        attributes: true,
        attributeFilter: ["data-state", "data-collapsible", "inert"],
      });
    }
    if (wrapper) {
      attributeObserver.observe(wrapper, {
        attributes: true,
        attributeFilter: ["data-sidebar-state", "data-sidebar-drag-state", "style"],
      });
    }
  };

  const domObserver = new MutationObserver(() => {
    bindDomTargets();
    scheduleSingleFrame();
  });
  domObserver.observe(document.body, { childList: true, subtree: true });

  window.addEventListener("resize", scheduleSingleFrame);

  bindDomTargets();
  measureAndSend();

  return () => {
    disposed = true;
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    domObserver.disconnect();
    stopResizeObserve?.();
    stopResizeObserve = null;
    attributeObserver.disconnect();
    window.removeEventListener("resize", scheduleSingleFrame);
    if (currentContainer) {
      currentContainer.removeEventListener("transitionstart", onTransitionStart);
      currentContainer.removeEventListener("transitionend", onTransitionEnd);
      currentContainer.removeEventListener("transitioncancel", onTransitionEnd);
    }
    void bridge
      .updateSidebarRect({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        cornerRadius: DEFAULT_SIDEBAR_CORNER_RADIUS,
        visible: false,
      })
      .catch(() => undefined);
  };
}
