import type { DesktopMacosOverlayCutoutRect } from "@t3tools/contracts/ipc";

import { observeResize } from "./observeResize";

const MACOS_WEB_OVERLAY_SELECTOR = [
  '[data-slot="dialog-backdrop"]',
  '[data-slot="alert-dialog-backdrop"]',
  '[data-slot="dialog-popup"]',
  '[data-slot="alert-dialog-popup"]',
  "[data-app-modal]",
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[data-slot="menu-popup"]',
  '[data-slot="popover-popup"]',
  '[data-slot="combobox-popup"]',
  '[data-slot="select-popup"]',
  '[data-context-menu="true"]',
].join(", ");

export const MACOS_WEB_OVERLAY_OBSERVER_ATTRIBUTES = [
  "hidden",
  "data-open",
  "data-closed",
  "data-starting-style",
  "data-ending-style",
  "data-anchor-hidden",
] as const;

export interface MacosOverlayOcclusionResult {
  readonly fullyOccluded: boolean;
  readonly occludedRects: readonly DesktopMacosOverlayCutoutRect[];
  readonly trackedElements: readonly HTMLElement[];
}

function roundHalfPx(value: number): number {
  return Math.round(value * 2) / 2;
}

function resolveVisualOverlayElement(el: HTMLElement): HTMLElement {
  // ComboboxPopup's visible glass frame and border-radius live on its immediate `.dropdown-glass` wrapper.
  if (
    el.dataset.slot === "combobox-popup" &&
    el.parentElement instanceof HTMLElement &&
    el.parentElement.classList.contains("dropdown-glass")
  ) {
    return el.parentElement;
  }
  return el;
}

function isOverlayClosingOrHidden(el: HTMLElement): boolean {
  if (!el.isConnected || el.hidden) return true;
  if (
    el.hasAttribute("data-ending-style") ||
    el.hasAttribute("data-closed") ||
    el.hasAttribute("data-anchor-hidden")
  ) {
    return true;
  }
  const positioner = el.closest<HTMLElement>('[data-slot$="-positioner"]');
  if (
    positioner &&
    (positioner.hidden ||
      positioner.hasAttribute("data-ending-style") ||
      positioner.hasAttribute("data-anchor-hidden"))
  ) {
    return true;
  }
  return false;
}

function isOverlayElementVisible(el: HTMLElement, visualEl: HTMLElement): boolean {
  if (isOverlayClosingOrHidden(el)) return false;
  const style = window.getComputedStyle(visualEl);
  if (style.display === "none" || style.visibility === "hidden") return false;
  if (
    style.opacity === "0" &&
    !el.hasAttribute("data-starting-style") &&
    !el.hasAttribute("data-open")
  ) {
    return false;
  }
  return true;
}

function rectsIntersect(a: DOMRectReadOnly, b: DOMRectReadOnly): boolean {
  return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
}

function rectCoversTarget(outer: DOMRectReadOnly, target: DOMRectReadOnly): boolean {
  return (
    outer.left <= target.left + 1 &&
    outer.top <= target.top + 1 &&
    outer.right >= target.right - 1 &&
    outer.bottom >= target.bottom - 1
  );
}

function isRectContainedIn(
  inner: DesktopMacosOverlayCutoutRect,
  outer: DesktopMacosOverlayCutoutRect,
): boolean {
  return (
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5
  );
}

/**
 * Measures which visible Web floating overlays (popovers, menus, comboboxes, modals) actually
 * intersect `targetRect` so native AppKit/SwiftUI overlays only mask the overlapping region
 * instead of hiding or reverting to DOM style for unrelated popups elsewhere in the window.
 */
export function measureMacosOverlayOcclusion(
  doc: Document,
  targetRect: DOMRectReadOnly,
  options?: {
    readonly shouldIgnore?: (el: HTMLElement) => boolean;
  },
): MacosOverlayOcclusionResult {
  const candidates = doc.querySelectorAll<HTMLElement>(MACOS_WEB_OVERLAY_SELECTOR);
  const rawRects: DesktopMacosOverlayCutoutRect[] = [];
  const trackedSet = new Set<HTMLElement>();
  let fullyOccluded = false;

  for (const el of candidates) {
    if (options?.shouldIgnore?.(el)) continue;
    const visualEl = resolveVisualOverlayElement(el);
    if (!isOverlayElementVisible(el, visualEl)) continue;

    const rect = visualEl.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) continue;
    if (!rectsIntersect(rect, targetRect)) continue;

    trackedSet.add(visualEl);
    const positioner = el.closest<HTMLElement>('[data-slot$="-positioner"]');
    if (positioner) trackedSet.add(positioner);

    if (rectCoversTarget(rect, targetRect)) {
      fullyOccluded = true;
      continue;
    }

    const style = window.getComputedStyle(visualEl);
    const parsedRadius = Number.parseFloat(style.borderTopLeftRadius);
    const cornerRadius =
      Number.isFinite(parsedRadius) && parsedRadius > 0 ? roundHalfPx(parsedRadius) : 0;

    rawRects.push({
      x: roundHalfPx(rect.left),
      y: roundHalfPx(rect.top),
      width: roundHalfPx(rect.width),
      height: roundHalfPx(rect.height),
      cornerRadius,
    });
  }

  if (fullyOccluded) {
    return {
      fullyOccluded: true,
      occludedRects: [],
      trackedElements: Array.from(trackedSet),
    };
  }

  // Drop inner rects completely enclosed by another cutout rect (e.g. popup inside a wrapper).
  const occludedRects = rawRects.filter(
    (candidate, index) =>
      !rawRects.some(
        (other, otherIndex) => otherIndex !== index && isRectContainedIn(candidate, other),
      ),
  );

  return {
    fullyOccluded: false,
    occludedRects,
    trackedElements: Array.from(trackedSet),
  };
}

/**
 * Dynamically observes resize and style/class reposition mutations only for Web overlays currently
 * overlapping a native macOS overlay, keeping zero idle observer overhead when unoccluded.
 */
export function createMacosOverlayElementTracker(onChange: () => void): {
  readonly sync: (elements: readonly HTMLElement[]) => void;
  readonly dispose: () => void;
} {
  let currentElements: readonly HTMLElement[] = [];
  let stopResize: (() => void) | null = null;
  const mutationObserver = new MutationObserver(onChange);

  const clear = () => {
    stopResize?.();
    stopResize = null;
    mutationObserver.disconnect();
    currentElements = [];
  };

  return {
    sync: (nextElements) => {
      if (
        nextElements.length === currentElements.length &&
        nextElements.every((el, idx) => el === currentElements[idx])
      ) {
        return;
      }
      clear();
      if (nextElements.length === 0) return;
      currentElements = nextElements;
      stopResize = observeResize(nextElements, onChange);
      for (const el of nextElements) {
        mutationObserver.observe(el, {
          attributes: true,
          attributeFilter: ["style", "class", "data-starting-style", "data-ending-style"],
        });
      }
    },
    dispose: clear,
  };
}
