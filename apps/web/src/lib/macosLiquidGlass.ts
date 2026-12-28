import type {
  DesktopMacosGlassCapabilities,
  DesktopMacosHapticPattern,
  DesktopMacosSidebarGlassRect,
  DesktopMacosSystemPalette,
} from "@t3tools/contracts/ipc";

import { isElectron } from "../env";
import { subscribeThemeCss } from "../themeCss";
import { attachMacosComposerLiquidGlass } from "./macosComposerLiquidGlass";
import {
  getMacosNativeUiPreferences,
  shouldUseMacosHaptics,
  startMacosNativeUi,
  subscribeMacosNativeUiPreferences,
} from "./macosNativeUi";
import { observeResize } from "./observeResize";
import { isMacPlatform } from "./utils";

const DEFAULT_GLASS_CORNER_RADIUS = 16;
const TRANSITION_TRACKING_MAX_MS = 450;

let cachedCapabilities: DesktopMacosGlassCapabilities | null = null;

function getMacosGlassBridge() {
  if (typeof window === "undefined") return null;
  if (!isElectron || !isMacPlatform(navigator.platform)) return null;
  return window.desktopBridge?.macosGlass ?? null;
}

export function getMacosGlassCapabilities(): DesktopMacosGlassCapabilities {
  if (cachedCapabilities !== null) return cachedCapabilities;
  const bridge = getMacosGlassBridge();
  if (!bridge) {
    cachedCapabilities = { available: false, liquidGlass: false, interactive: false };
    return cachedCapabilities;
  }
  try {
    cachedCapabilities = bridge.getCapabilities();
  } catch {
    cachedCapabilities = { available: false, liquidGlass: false, interactive: false };
  }
  return cachedCapabilities;
}

export function isMacosLiquidGlassEnabled(): boolean {
  return getMacosGlassCapabilities().available;
}

/** Triggers a subtle macOS trackpad haptic feedback pattern when enabled in preferences. */
export function triggerMacosHaptic(pattern: DesktopMacosHapticPattern = "alignment"): void {
  if (!shouldUseMacosHaptics()) return;
  void getMacosGlassBridge()
    ?.performHaptic?.(pattern)
    .catch(() => undefined);
}

const SYSTEM_PALETTE_CSS_PROPS = [
  "--macos-accent",
  "--macos-accent-light-1",
  "--macos-accent-light-2",
  "--macos-accent-light-3",
  "--macos-accent-dark-1",
  "--macos-accent-dark-2",
  "--macos-accent-dark-3",
  "--macos-accent-hover",
  "--macos-accent-soft",
  "--macos-accent-soft-strong",
  "--macos-accent-border",
] as const;

function applySystemPaletteToRoot(root: HTMLElement, palette: DesktopMacosSystemPalette): void {
  root.style.setProperty("--macos-accent", palette.accent);
  root.style.setProperty("--macos-accent-light-1", palette.accentLight1);
  root.style.setProperty("--macos-accent-light-2", palette.accentLight2);
  root.style.setProperty("--macos-accent-light-3", palette.accentLight3);
  root.style.setProperty("--macos-accent-dark-1", palette.accentDark1);
  root.style.setProperty("--macos-accent-dark-2", palette.accentDark2);
  root.style.setProperty("--macos-accent-dark-3", palette.accentDark3);
  root.style.setProperty(
    "--macos-accent-hover",
    palette.isDark ? palette.accentLight1 : palette.accentDark1,
  );
  root.style.setProperty(
    "--macos-accent-soft",
    `color-mix(in srgb, ${palette.accent} ${palette.isDark ? "22%" : "14%"}, transparent)`,
  );
  root.style.setProperty(
    "--macos-accent-soft-strong",
    `color-mix(in srgb, ${palette.accent} ${palette.isDark ? "30%" : "20%"}, transparent)`,
  );
  root.style.setProperty(
    "--macos-accent-border",
    `color-mix(in srgb, ${palette.accent} ${palette.isDark ? "44%" : "28%"}, transparent)`,
  );
  root.dataset.macosReduceTransparency = palette.reduceTransparency ? "true" : "false";
  root.dataset.macosIncreaseContrast = palette.increaseContrast ? "true" : "false";
}

function clearSystemPaletteFromRoot(root: HTMLElement): void {
  for (const prop of SYSTEM_PALETTE_CSS_PROPS) {
    root.style.removeProperty(prop);
  }
  delete root.dataset.macosReduceTransparency;
  delete root.dataset.macosIncreaseContrast;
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

function resolveThemeBackdropHex(probe: HTMLElement): string | undefined {
  const computed = window.getComputedStyle(probe).backgroundColor;
  return parseColorToHex(computed);
}

/**
 * Enables macOS Liquid Glass / vibrancy CSS hooks on `<html>`, mirrors window focus state,
 * live macOS system accent palette, and native UI preferences, and keeps the native window
 * backdrop synchronized with the active theme.
 */
export function startMacosLiquidGlass(): () => void {
  if (typeof document === "undefined") return () => {};
  const stopNativeUi = startMacosNativeUi();
  const capabilities = getMacosGlassCapabilities();
  if (!capabilities.available) return stopNativeUi;

  const root = document.documentElement;
  root.dataset.macosGlass = capabilities.liquidGlass ? "liquid" : "vibrancy";

  const glassBridge = getMacosGlassBridge();
  try {
    const initialPalette = glassBridge?.getSystemPalette?.();
    if (initialPalette) {
      applySystemPaletteToRoot(root, initialPalette);
    }
  } catch {
    // Ignore palette lookup errors on older desktop builds.
  }

  const unsubscribePalette =
    glassBridge?.onSystemPaletteChange?.((palette) => {
      applySystemPaletteToRoot(root, palette);
    }) ?? (() => {});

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

  const stopComposerGlass = attachMacosComposerLiquidGlass();

  const mountProbe = () => {
    if (!document.body) return;
    if (!probe.isConnected) {
      document.body.appendChild(probe);
    }
  };

  let lastAppearanceKey = "";
  let scheduledFrame = 0;

  const syncBackdropAppearance = () => {
    scheduledFrame = 0;
    mountProbe();
    const isDark = root.classList.contains("dark");
    const backdropColor = probe.isConnected ? resolveThemeBackdropHex(probe) : undefined;
    const key = `${isDark ? "1" : "0"}:${backdropColor ?? ""}`;
    if (key === lastAppearanceKey) return;
    lastAppearanceKey = key;
    void getMacosGlassBridge()
      ?.setBackdropAppearance({
        isDark,
        ...(backdropColor === undefined ? {} : { backdropColor }),
      })
      .catch(() => undefined);
  };

  const scheduleAppearanceSync = () => {
    if (scheduledFrame !== 0) return;
    scheduledFrame = window.requestAnimationFrame(syncBackdropAppearance);
  };

  const observer = new MutationObserver(scheduleAppearanceSync);
  observer.observe(root, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  const unsubscribeThemeCss = subscribeThemeCss(scheduleAppearanceSync);

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", scheduleAppearanceSync, { once: true });
  } else {
    scheduleAppearanceSync();
  }

  return () => {
    if (scheduledFrame !== 0) window.cancelAnimationFrame(scheduledFrame);
    observer.disconnect();
    unsubscribeThemeCss();
    unsubscribePalette();
    unsubscribeFocus();
    stopComposerGlass();
    stopNativeUi();
    window.removeEventListener("focus", onWindowFocus);
    window.removeEventListener("blur", onWindowBlur);
    probe.remove();
    clearSystemPaletteFromRoot(root);
    delete root.dataset.macosGlass;
    delete root.dataset.windowFocused;
  };
}

function roundHalfPx(value: number): number {
  return Math.round(value * 2) / 2;
}

function rectsEqual(a: DesktopMacosSidebarGlassRect | null, b: DesktopMacosSidebarGlassRect) {
  if (a === null) return false;
  return (
    a.visible === b.visible &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.cornerRadius === b.cornerRadius &&
    Boolean(a.flush) === Boolean(b.flush)
  );
}

/**
 * Synchronizes the sidebar's rendered geometry (flush edge-to-edge by default, or floating card
 * when opted in, including live resize drag and collapse/expand CSS transitions) to the native
 * macOS NSGlassEffectView layer.
 */
export function attachMacosSidebarGlassTracker(options: {
  readonly readHidden: () => boolean;
}): () => void {
  const bridge = getMacosGlassBridge();
  if (!bridge || !isMacosLiquidGlassEnabled()) return () => {};

  let disposed = false;
  let lastSent: DesktopMacosSidebarGlassRect | null = null;
  let rafId = 0;
  let transitionUntil = 0;
  let currentContainer: HTMLElement | null = null;
  let currentInner: HTMLElement | null = null;
  let currentSidebarRoot: HTMLElement | null = null;
  let currentWrapper: HTMLElement | null = null;

  const sendRect = (next: DesktopMacosSidebarGlassRect) => {
    if (rectsEqual(lastSent, next)) return;
    lastSent = next;
    void bridge.updateSidebarRect(next).catch(() => undefined);
  };

  const sendHidden = (isFlush: boolean) => {
    sendRect({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      cornerRadius: isFlush ? 0 : DEFAULT_GLASS_CORNER_RADIUS,
      visible: false,
      flush: isFlush,
    });
  };

  const measureAndSend = () => {
    if (disposed) return;

    const prefs = getMacosNativeUiPreferences();
    const isFlush = prefs.sidebarStyle !== "floating";

    if (options.readHidden()) {
      sendHidden(isFlush);
      return;
    }

    const container = document.querySelector<HTMLElement>(
      '[data-app-sidebar][data-slot="sidebar-container"]',
    );
    const inner = container?.querySelector<HTMLElement>('[data-slot="sidebar-inner"]') ?? null;
    if (!container || !inner) {
      sendHidden(isFlush);
      return;
    }

    const style = window.getComputedStyle(container);
    if (style.display === "none" || style.visibility === "hidden") {
      sendHidden(isFlush);
      return;
    }

    const bounds = inner.getBoundingClientRect();
    const visibleRight = Math.min(window.innerWidth, bounds.right);
    const visibleTop = Math.max(0, bounds.top);
    const visibleBottom = Math.min(window.innerHeight, bounds.bottom);
    const visibleHeight = visibleBottom - visibleTop;

    // Allow negative left coordinates during slide-out collapse so the glass surface
    // glides smoothly past the left edge of the window alongside its DOM content.
    if (visibleRight <= 2 || bounds.width < 4 || visibleHeight < 4) {
      sendHidden(isFlush);
      return;
    }

    if (isFlush) {
      const anchoredAtLeftEdge = bounds.left >= -0.5 && bounds.left <= 2;
      sendRect({
        x: anchoredAtLeftEdge ? 0 : roundHalfPx(bounds.left),
        y: 0,
        width: anchoredAtLeftEdge
          ? roundHalfPx(Math.max(0, visibleRight))
          : roundHalfPx(bounds.width),
        height: roundHalfPx(window.innerHeight),
        cornerRadius: 0,
        visible: true,
        flush: true,
      });
      return;
    }

    const parsedRadius = Number.parseFloat(window.getComputedStyle(inner).borderTopLeftRadius);
    const fallbackRadius =
      prefs.cornerRadius > 0 ? prefs.cornerRadius : DEFAULT_GLASS_CORNER_RADIUS;
    const cornerRadius =
      Number.isFinite(parsedRadius) && parsedRadius > 0
        ? roundHalfPx(parsedRadius)
        : fallbackRadius;

    sendRect({
      x: roundHalfPx(bounds.left),
      y: roundHalfPx(visibleTop),
      width: roundHalfPx(bounds.width),
      height: roundHalfPx(visibleHeight),
      cornerRadius,
      visible: true,
      flush: false,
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
    // State or drag attribute toggles may initiate a CSS transition.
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

  const unsubscribePreferences = subscribeMacosNativeUiPreferences(() => {
    scheduleSingleFrame();
  });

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
    unsubscribePreferences();
    window.removeEventListener("resize", scheduleSingleFrame);
    if (currentContainer) {
      currentContainer.removeEventListener("transitionstart", onTransitionStart);
      currentContainer.removeEventListener("transitionend", onTransitionEnd);
      currentContainer.removeEventListener("transitioncancel", onTransitionEnd);
    }
    const isFlush = getMacosNativeUiPreferences().sidebarStyle !== "floating";
    void bridge
      .updateSidebarRect({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        cornerRadius: isFlush ? 0 : DEFAULT_GLASS_CORNER_RADIUS,
        visible: false,
        flush: isFlush,
      })
      .catch(() => undefined);
  };
}
