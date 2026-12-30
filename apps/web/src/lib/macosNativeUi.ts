import {
  DEFAULT_MACOS_NATIVE_UI_PREFERENCES,
  type DesktopMacosNativeUiCapabilities,
  type DesktopMacosNativeUiEvent,
  type DesktopMacosNativeUiPreferences,
} from "@t3tools/contracts/ipc";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useSyncExternalStore } from "react";

import { isElectron } from "../env";
import type { AppRouter } from "../router";
import { isMacPlatform } from "./utils";

let cachedCapabilities: DesktopMacosNativeUiCapabilities | null = null;
let cachedPreferences: DesktopMacosNativeUiPreferences = DEFAULT_MACOS_NATIVE_UI_PREFERENCES;

const preferenceListeners = new Set<() => void>();
const hudActionHandlers = new Map<string, () => void>();
const titlebarControlHandlers = new Set<(id: string, slotId?: string) => void>();
const threadDetailsHandlers = new Set<{
  readonly onAction: (actionId: string) => void;
  readonly onContextMenu: (x: number, y: number) => void;
}>();
let activeRouter: AppRouter | null = null;

function getMacosNativeUiBridge() {
  if (typeof window === "undefined") return null;
  if (!isElectron || !isMacPlatform(navigator.platform)) return null;
  return window.desktopBridge?.macosNativeUi ?? null;
}

export function getMacosNativeUiCapabilities(): DesktopMacosNativeUiCapabilities {
  if (cachedCapabilities !== null) return cachedCapabilities;
  const bridge = getMacosNativeUiBridge();
  if (!bridge) {
    cachedCapabilities = {
      available: false,
      swiftUi: false,
      liquidGlass: false,
      interactiveGlass: false,
      quickLook: false,
      colorSampler: false,
      statusItem: false,
      haptics: false,
      osVersion: "",
    };
    return cachedCapabilities;
  }
  try {
    cachedCapabilities = bridge.getCapabilities();
  } catch {
    cachedCapabilities = {
      available: false,
      swiftUi: false,
      liquidGlass: false,
      interactiveGlass: false,
      quickLook: false,
      colorSampler: false,
      statusItem: false,
      haptics: false,
      osVersion: "",
    };
  }
  return cachedCapabilities;
}

export function isMacosNativeUiAvailable(): boolean {
  const bridge = getMacosNativeUiBridge();
  if (!bridge) return false;
  return getMacosNativeUiCapabilities().available;
}

export function getMacosNativeUiPreferences(): DesktopMacosNativeUiPreferences {
  return cachedPreferences;
}

function preferencesEqual(
  a: DesktopMacosNativeUiPreferences,
  b: DesktopMacosNativeUiPreferences,
): boolean {
  return (
    a.glassMaterial === b.glassMaterial &&
    a.sidebarStyle === b.sidebarStyle &&
    a.tintStrength === b.tintStrength &&
    a.cornerRadius === b.cornerRadius &&
    a.interactiveGlass === b.interactiveGlass &&
    a.nativeContextMenus === b.nativeContextMenus &&
    a.nativeDropdownMenus === b.nativeDropdownMenus &&
    a.nativeConfirmSheets === b.nativeConfirmSheets &&
    a.nativeCustomSnooze === b.nativeCustomSnooze &&
    a.nativeHudToasts === b.nativeHudToasts &&
    a.nativeMenuBarItem === b.nativeMenuBarItem &&
    a.hapticsEnabled === b.hapticsEnabled &&
    a.nativeTitlebarControls === b.nativeTitlebarControls &&
    a.nativeThreadDetailsCard === b.nativeThreadDetailsCard &&
    a.composerLiquidGlass === b.composerLiquidGlass
  );
}

export function applyMacosNativeUiPreferencesToDocument(
  prefs: DesktopMacosNativeUiPreferences,
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.macosSidebarStyle = prefs.sidebarStyle;
  root.dataset.macosGlassMaterial = prefs.glassMaterial;
  root.dataset.macosComposerGlass = prefs.composerLiquidGlass ? "true" : "false";
  root.dataset.macosNativeTitlebarControls = prefs.nativeTitlebarControls ? "true" : "false";
  root.dataset.macosNativeThreadDetails = prefs.nativeThreadDetailsCard ? "true" : "false";
  if (prefs.cornerRadius > 0) {
    root.style.setProperty("--macos-sidebar-custom-radius", `${prefs.cornerRadius}px`);
  } else {
    root.style.removeProperty("--macos-sidebar-custom-radius");
  }
}

function updateCachedPreferences(next: DesktopMacosNativeUiPreferences): void {
  const changed = !preferencesEqual(cachedPreferences, next);
  cachedPreferences = next;
  applyMacosNativeUiPreferencesToDocument(next);
  if (!changed) return;
  for (const listener of preferenceListeners) listener();
}

export function subscribeMacosNativeUiPreferences(listener: () => void): () => void {
  preferenceListeners.add(listener);
  return () => {
    preferenceListeners.delete(listener);
  };
}

export function useMacosNativeUiPreferences(): DesktopMacosNativeUiPreferences {
  return useSyncExternalStore(
    subscribeMacosNativeUiPreferences,
    getMacosNativeUiPreferences,
    getMacosNativeUiPreferences,
  );
}

function isMacDesktop(): boolean {
  if (typeof window === "undefined") return false;
  return isElectron && isMacPlatform(navigator.platform) && Boolean(window.desktopBridge);
}

export function shouldUseMacosNativeContextMenu(): boolean {
  if (!isMacDesktop()) return false;
  return cachedPreferences.nativeContextMenus;
}

export function shouldUseMacosNativeDropdownMenu(): boolean {
  if (!isMacDesktop()) return false;
  return cachedPreferences.nativeDropdownMenus;
}

export function useShouldUseMacosNativeDropdownMenu(): boolean {
  const prefs = useMacosNativeUiPreferences();
  return isMacDesktop() && prefs.nativeDropdownMenus;
}

export function shouldUseMacosNativeConfirmSheet(): boolean {
  if (!isMacDesktop() || !window.desktopBridge?.confirmDialog) return false;
  return cachedPreferences.nativeConfirmSheets;
}

export function shouldUseMacosNativeCustomSnooze(): boolean {
  if (!isMacDesktop() || !window.desktopBridge?.macosNativeUi?.showCustomSnooze) return false;
  return cachedPreferences.nativeCustomSnooze;
}

export function shouldUseMacosNativeHudToast(): boolean {
  if (!isMacDesktop() || !window.desktopBridge?.macosNativeUi?.showHudToast) return false;
  return cachedPreferences.nativeHudToasts;
}

export function shouldUseMacosHaptics(): boolean {
  if (!isMacDesktop() || !window.desktopBridge?.macosGlass?.performHaptic) return false;
  return cachedPreferences.hapticsEnabled;
}

export function useShouldUseMacosNativeTitlebarControls(): boolean {
  const prefs = useMacosNativeUiPreferences();
  return (
    isMacosNativeUiAvailable() &&
    Boolean(window.desktopBridge?.macosNativeUi?.updateTitlebarControlsOverlay) &&
    prefs.nativeTitlebarControls
  );
}

export function useShouldUseMacosNativeThreadDetailsCard(): boolean {
  const prefs = useMacosNativeUiPreferences();
  return (
    isMacosNativeUiAvailable() &&
    Boolean(window.desktopBridge?.macosNativeUi?.updateThreadDetailsOverlay) &&
    prefs.nativeThreadDetailsCard
  );
}

export function registerMacosTitlebarControlHandler(
  handler: (id: string, slotId?: string) => void,
): () => void {
  titlebarControlHandlers.add(handler);
  return () => {
    titlebarControlHandlers.delete(handler);
  };
}

export function registerMacosThreadDetailsHandlers(handlers: {
  readonly onAction: (actionId: string) => void;
  readonly onContextMenu: (x: number, y: number) => void;
}): () => void {
  threadDetailsHandlers.add(handlers);
  return () => {
    threadDetailsHandlers.delete(handlers);
  };
}

export function registerMacosHudAction(actionId: string, handler: () => void): () => void {
  hudActionHandlers.set(actionId, handler);
  return () => {
    if (hudActionHandlers.get(actionId) === handler) {
      hudActionHandlers.delete(actionId);
    }
  };
}

export function attachMacosNativeUiRouter(router: AppRouter): void {
  activeRouter = router;
}

function handleOpenThreadEvent(rawThreadId: string): void {
  const router = activeRouter;
  if (!router) return;
  void Promise.all([import("../rpc/atomRegistry"), import("../state/threads")]).then(
    ([{ appAtomRegistry }, { environmentThreadShells }]) => {
      const threadRefs = appAtomRegistry.get(environmentThreadShells.threadRefsAtom);
      const matched = threadRefs.find(
        (ref) => scopedThreadKey(ref) === rawThreadId || ref.threadId === rawThreadId,
      );
      if (matched) {
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: matched.environmentId, threadId: matched.threadId },
        });
        return;
      }
      const separatorIndex = rawThreadId.indexOf(":");
      if (separatorIndex > 0) {
        const environmentId = rawThreadId.slice(0, separatorIndex);
        const threadId = rawThreadId.slice(separatorIndex + 1);
        if (environmentId && threadId) {
          void router.navigate({
            to: "/$environmentId/$threadId",
            params: { environmentId, threadId },
          });
        }
      }
    },
  );
}

function handleNativeUiEvent(event: DesktopMacosNativeUiEvent): void {
  switch (event.type) {
    case "preferences-changed":
      updateCachedPreferences(event.preferences);
      break;
    case "open-settings":
      if (activeRouter && !/^\/settings(\/|$)/.test(activeRouter.state.location.pathname)) {
        void activeRouter.navigate({ to: "/settings" });
      }
      break;
    case "open-thread":
      handleOpenThreadEvent(event.threadId);
      break;
    case "new-thread":
      if (activeRouter) {
        void activeRouter.navigate({ to: "/" });
      }
      break;
    case "hud-action": {
      const handler = hudActionHandlers.get(event.actionId);
      hudActionHandlers.delete(event.actionId);
      handler?.();
      break;
    }
    case "reveal-window":
      window.focus();
      break;
    case "color-changed":
      break;
    case "titlebar-control-action":
      for (const handler of titlebarControlHandlers) handler(event.id, event.slotId);
      break;
    case "thread-details-action":
      for (const handlers of threadDetailsHandlers) handlers.onAction(event.actionId);
      break;
    case "thread-details-context-menu":
      for (const handlers of threadDetailsHandlers) handlers.onContextMenu(event.x, event.y);
      break;
  }
}

let startedNativeUiRefCount = 0;
let stopNativeUiSubscription: (() => void) | null = null;

/**
 * Hydrates macOS native UI preferences and subscribes to AppKit/SwiftUI events
 * (Control Center, Menu Bar, HUD actions). Safe to call once at app bootstrap.
 */
export function startMacosNativeUi(router?: AppRouter): () => void {
  if (router) {
    activeRouter = router;
  }
  const bridge = getMacosNativeUiBridge();
  if (!bridge) return () => {};

  startedNativeUiRefCount += 1;
  if (startedNativeUiRefCount === 1) {
    applyMacosNativeUiPreferencesToDocument(cachedPreferences);
    let active = true;
    const unsubscribe = bridge.onEvent(handleNativeUiEvent);
    void bridge
      .getPreferences()
      .then((prefs) => {
        if (active) updateCachedPreferences(prefs);
      })
      .catch(() => undefined);

    stopNativeUiSubscription = () => {
      active = false;
      unsubscribe();
      stopNativeUiSubscription = null;
    };
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    startedNativeUiRefCount = Math.max(0, startedNativeUiRefCount - 1);
    if (startedNativeUiRefCount === 0) {
      stopNativeUiSubscription?.();
      if (typeof document !== "undefined") {
        delete document.documentElement.dataset.macosSidebarStyle;
        delete document.documentElement.dataset.macosGlassMaterial;
        delete document.documentElement.dataset.macosComposerGlass;
        delete document.documentElement.dataset.macosNativeTitlebarControls;
        delete document.documentElement.dataset.macosNativeThreadDetails;
        document.documentElement.style.removeProperty("--macos-sidebar-custom-radius");
      }
    }
  };
}
