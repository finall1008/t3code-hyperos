import type { ContextMenuItem, ContextMenuSource } from "@t3tools/contracts/ipc";

import { triggerMacosHaptic } from "./macosLiquidGlass";

export type MacosNativeMenuAnchor = HTMLElement | { readonly x: number; readonly y: number } | null;

function resolveAnchorPosition(
  anchor: MacosNativeMenuAnchor | undefined,
): { x: number; y: number } | undefined {
  if (!anchor) return undefined;
  if (anchor instanceof HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0 && rect.left === 0 && rect.top === 0) {
      return undefined;
    }
    return {
      x: Math.round(rect.left),
      y: Math.round(rect.bottom + 4),
    };
  }
  return {
    x: Math.round(anchor.x),
    y: Math.round(anchor.y),
  };
}

/**
 * Displays a native macOS AppKit `NSMenu` anchored cleanly beneath a trigger control
 * (or at explicit coordinates / cursor position), with optional subtle alignment haptic.
 */
export async function showMacosNativeMenu<T extends string>(
  items: readonly ContextMenuItem<T>[],
  anchor?: MacosNativeMenuAnchor,
  source?: ContextMenuSource,
): Promise<T | null> {
  if (items.length === 0) return null;
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  if (!bridge) return null;

  triggerMacosHaptic("alignment");
  const position = resolveAnchorPosition(anchor);
  const selected = await bridge.showContextMenu(items, position, source);
  return selected as T | null;
}
