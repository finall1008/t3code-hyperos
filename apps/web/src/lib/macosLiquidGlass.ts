import type {
  DesktopMacosGlassCapabilities,
  DesktopMacosSidebarGlassRect,
} from "@t3tools/contracts/ipc";

import { isElectron } from "../env";
import { subscribeThemeCss } from "../themeCss";
import { observeResize } from "./observeResize";
import { isMacPlatform } from "./utils";

const DEFAULT_GLASS_CORNER_RADIUS = 16;
const TRANSITION_TRACKING_MAX_MS = 450;

let cachedCapabilities: DesktopMacosGlassCapabilities | null = null;

function getMacosGlassBridge() {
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
 * Enables macOS Liquid Glass / vibrancy CSS hooks on `<html>`, mirrors window focus state for
 * inactive styling, and keeps the native window backdrop synchronized with the active theme.
 */
export function startMacosLiquidGlass(): () => void {
  if (typeof document === "undefined") return () => {};
  const capabilities = getMacosGlassCapabilities();
  if (!capabilities.available) return () => {};

  const root = document.documentElement;
  root.dataset.macosGlass = capabilities.liquidGlass ? "liquid" : "vibrancy";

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
    unsubscribeFocus();
    window.removeEventListener("focus", onWindowFocus);
    window.removeEventListener("blur", onWindowBlur);
    probe.remove();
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
    a.cornerRadius === b.cornerRadius
  );
}

/**
 * Synchronizes the floating sidebar's rendered geometry (including live resize drag and
 * collapse/expand CSS transitions) to the native macOS NSGlassEffectView layer.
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

  const measureAndSend = () => {
    if (disposed) return;

    if (options.readHidden()) {
      sendRect({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        cornerRadius: DEFAULT_GLASS_CORNER_RADIUS,
        visible: false,
      });
      return;
    }

    const container = document.querySelector<HTMLElement>(
      '[data-app-sidebar][data-slot="sidebar-container"]',
    );
    const inner = container?.querySelector<HTMLElement>('[data-slot="sidebar-inner"]') ?? null;
    if (!container || !inner) {
      sendRect({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        cornerRadius: DEFAULT_GLASS_CORNER_RADIUS,
        visible: false,
      });
      return;
    }

    const style = window.getComputedStyle(container);
    if (style.display === "none" || style.visibility === "hidden") {
      sendRect({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        cornerRadius: DEFAULT_GLASS_CORNER_RADIUS,
        visible: false,
      });
      return;
    }

    const bounds = inner.getBoundingClientRect();
    const visibleRight = Math.min(window.innerWidth, bounds.right);
    const visibleTop = Math.max(0, bounds.top);
    const visibleBottom = Math.min(window.innerHeight, bounds.bottom);
    const visibleHeight = visibleBottom - visibleTop;

    // Allow negative left coordinates during slide-out collapse so the rounded glass card
    // glides smoothly past the left edge of the window alongside its DOM content.
    if (visibleRight <= 2 || bounds.width < 4 || visibleHeight < 4) {
      sendRect({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        cornerRadius: DEFAULT_GLASS_CORNER_RADIUS,
        visible: false,
      });
      return;
    }

    const parsedRadius = Number.parseFloat(window.getComputedStyle(inner).borderTopLeftRadius);
    const cornerRadius =
      Number.isFinite(parsedRadius) && parsedRadius > 0
        ? roundHalfPx(parsedRadius)
        : DEFAULT_GLASS_CORNER_RADIUS;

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
        cornerRadius: DEFAULT_GLASS_CORNER_RADIUS,
        visible: false,
      })
      .catch(() => undefined);
  };
}
