import type {
  DesktopMacosTitlebarControlItem,
  DesktopMacosTitlebarControlsOverlay,
} from "@t3tools/contracts/ipc";
import {
  PanelBottomIcon,
  PanelRightIcon,
  SquareMenuIcon,
  Maximize2Icon,
  Minimize2Icon,
} from "lucide-react";
import { useGT } from "gt-react";
import {
  memo,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  registerMacosTitlebarControlHandler,
  useShouldUseMacosNativeTitlebarControls,
} from "~/lib/macosNativeUi";
import {
  MACOS_WEB_OVERLAY_OBSERVER_ATTRIBUTES,
  createMacosOverlayElementTracker,
  measureMacosOverlayOcclusion,
} from "~/lib/macosOverlayOcclusion";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { requestWorkspaceContentFocus } from "~/lib/workspaceFocus";

import type { ThreadPanelPresentation } from "../../rightPanelLayout";
import { BackgroundThreadContext } from "./backgroundThread";
import { PopoverCreateHandle, PopoverTrigger } from "../ui/popover";
import { useMobileSidebarSheetMounted } from "../ui/sidebar";
import { Toggle } from "../ui/toggle";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { preloadThreadTerminalDrawer } from "../PersistentThreadTerminals";

/** Matches the right inset of `ThreadPanelHeaderControl`. */
const THREAD_PANEL_HEADER_INSET_PX = 12;

const DEFAULT_NATIVE_OVERLAY_SLOT_ID = "primary";

function createEmptyTitlebarOverlay(slotId: string): DesktopMacosTitlebarControlsOverlay {
  return {
    slotId,
    visible: false,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    buttons: [],
  };
}

function roundHalfPx(value: number): number {
  return Math.round(value * 2) / 2;
}

export interface PanelLayoutControlsProps {
  nativeOverlaySlotId?: string;
  showThreadPanelControl?: boolean;
  showTerminalControl?: boolean;
  showRightPanelControl?: boolean;
  terminalAvailable: boolean;
  terminalOpen: boolean;
  terminalShortcutLabel: string | null;
  threadPanelOpen: boolean;
  threadPanelPresentation: ThreadPanelPresentation;
  threadPanelPopoverHandle?: ReturnType<typeof PopoverCreateHandle>;
  threadPanelShortcutLabel: string | null;
  rightPanelAvailable: boolean;
  rightPanelOpen: boolean;
  rightPanelShortcutLabel: string | null;
  rightPanelUnavailableLabel?: string;
  onToggleTerminal: () => void;
  onToggleThreadPanel: () => void;
  onToggleRightPanel: () => void;
}

export const PanelLayoutControls = memo(function PanelLayoutControls({
  nativeOverlaySlotId = DEFAULT_NATIVE_OVERLAY_SLOT_ID,
  showThreadPanelControl = true,
  showTerminalControl = true,
  showRightPanelControl = true,
  terminalAvailable,
  terminalOpen,
  terminalShortcutLabel,
  threadPanelOpen,
  threadPanelPresentation,
  threadPanelPopoverHandle,
  threadPanelShortcutLabel,
  rightPanelAvailable,
  rightPanelOpen,
  rightPanelShortcutLabel,
  rightPanelUnavailableLabel,
  onToggleTerminal,
  onToggleThreadPanel,
  onToggleRightPanel,
}: PanelLayoutControlsProps) {
  const gt = useGT();
  const ownerWindow = useOwnerWindow();
  const ownerDocument = ownerWindow.document;
  const backgroundThread = use(BackgroundThreadContext);
  const closeFromPanelByPointer = useRef(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isMainWindow = typeof window !== "undefined" && ownerWindow === window;
  const shouldBridgeNative =
    useShouldUseMacosNativeTitlebarControls() &&
    isMainWindow &&
    (showRightPanelControl || nativeOverlaySlotId !== DEFAULT_NATIVE_OVERLAY_SLOT_ID) &&
    !backgroundThread;
  const [nativeOverlayActive, setNativeOverlayActive] = useState(shouldBridgeNative);

  const threadPanelAriaLabel = gt`Toggle thread details panel`;
  const terminalAriaLabel = gt`Toggle terminal drawer`;
  const rightPanelAriaLabel = gt`Toggle right panel`;

  const syncButtonsRef = useRef<((buttons: DesktopMacosTitlebarControlItem[]) => void) | null>(
    null,
  );

  const buildOverlayButtons = useEffectEvent((): DesktopMacosTitlebarControlItem[] => {
    const items: DesktopMacosTitlebarControlItem[] = [];
    if (showThreadPanelControl) {
      items.push({
        id: "thread-details",
        symbol: "square-menu",
        label: threadPanelAriaLabel,
        active: threadPanelOpen,
        disabled: false,
      });
    }
    if (showTerminalControl) {
      items.push({
        id: "terminal",
        symbol: "panel-bottom",
        label: terminalAriaLabel,
        active: terminalOpen,
        disabled: !terminalAvailable,
      });
    }
    if (showRightPanelControl) {
      items.push({
        id: "right-panel",
        symbol: "panel-right",
        label: rightPanelAriaLabel,
        active: rightPanelOpen,
        disabled: !rightPanelAvailable,
      });
    }
    return items;
  });

  const handleNativeControlAction = useEffectEvent((id: string) => {
    if (id === "thread-details") {
      if (!showThreadPanelControl) return;
      if (threadPanelPresentation === "popover") {
        const toggleBtn = containerRef.current?.querySelector<HTMLButtonElement>(
          "[data-thread-panel-toggle] button",
        );
        if (toggleBtn) {
          toggleBtn.click();
          return;
        }
      }
      onToggleThreadPanel();
      return;
    }
    if (id === "terminal") {
      if (!showTerminalControl || !terminalAvailable) return;
      preloadThreadTerminalDrawer();
      onToggleTerminal();
      return;
    }
    if (id === "right-panel") {
      if (!showRightPanelControl || !rightPanelAvailable) return;
      onToggleRightPanel();
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs the titlebar pill geometry and button state to the native macOS SwiftUI Liquid Glass overlay
  useEffect(() => {
    if (!shouldBridgeNative) return;
    const bridge = window.desktopBridge?.macosNativeUi;
    const container = containerRef.current;
    if (!bridge?.updateTitlebarControlsOverlay || !container) return;

    const emptyOverlay = createEmptyTitlebarOverlay(nativeOverlaySlotId);
    const chatColumn = container.closest<HTMLElement>("[data-chat-column]");
    const header = container.closest<HTMLElement>("header");
    let disposed = false;
    let rafId = 0;
    let lastSerialized = "";
    let currentButtons = buildOverlayButtons();

    const pushState = (next: DesktopMacosTitlebarControlsOverlay, hideDomControls: boolean) => {
      setNativeOverlayActive((prev) => (prev === hideDomControls ? prev : hideDomControls));
      const serialized = JSON.stringify(next);
      if (serialized === lastSerialized) return;
      lastSerialized = serialized;
      void bridge.updateTitlebarControlsOverlay?.(next).catch(() => undefined);
    };

    const scheduleMeasure = () => {
      if (disposed || rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        measureAndSend();
      });
    };

    const overlayTracker = createMacosOverlayElementTracker(scheduleMeasure);

    const measureAndSend = () => {
      if (disposed) return;
      if (!container.isConnected || currentButtons.length === 0) {
        overlayTracker.sync([]);
        pushState(emptyOverlay, false);
        return;
      }
      if (
        chatColumn !== null &&
        (chatColumn.hasAttribute("inert") ||
          chatColumn.getAttribute("data-chat-column-maximized-away") === "true" ||
          chatColumn.getBoundingClientRect().width < 4)
      ) {
        overlayTracker.sync([]);
        pushState(emptyOverlay, false);
        return;
      }
      const style = window.getComputedStyle(container);
      if (style.display === "none" || style.visibility === "hidden") {
        overlayTracker.sync([]);
        pushState(emptyOverlay, false);
        return;
      }
      const rect = container.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) {
        overlayTracker.sync([]);
        pushState(emptyOverlay, false);
        return;
      }
      const occlusion = measureMacosOverlayOcclusion(ownerDocument, rect, {
        // Keep the titlebar toggle button reachable when only the ThreadDetailsCard popover is open.
        shouldIgnore: (el) => el.querySelector("[data-thread-details-card]") !== null,
      });
      overlayTracker.sync(occlusion.trackedElements);
      if (occlusion.fullyOccluded) {
        pushState(emptyOverlay, true);
        return;
      }
      pushState(
        {
          slotId: nativeOverlaySlotId,
          visible: true,
          x: roundHalfPx(rect.left),
          y: roundHalfPx(rect.top),
          width: roundHalfPx(rect.width),
          height: roundHalfPx(rect.height),
          buttons: currentButtons,
          ...(occlusion.occludedRects.length > 0 ? { occludedRects: occlusion.occludedRects } : {}),
        },
        true,
      );
    };

    syncButtonsRef.current = (nextButtons) => {
      currentButtons = nextButtons;
      scheduleMeasure();
    };

    const unsubscribeAction = registerMacosTitlebarControlHandler((id, slotId) => {
      if (slotId !== undefined && slotId !== nativeOverlaySlotId) return;
      handleNativeControlAction(id);
    });

    const resizeTargets = new Set<Element>([container, ownerDocument.documentElement]);
    if (container.parentElement) resizeTargets.add(container.parentElement);
    if (header) resizeTargets.add(header);
    if (chatColumn) resizeTargets.add(chatColumn);
    const stopResizeObserve = observeResize([...resizeTargets], scheduleMeasure);
    const bodyObserver = new MutationObserver(scheduleMeasure);
    if (ownerDocument.body) {
      bodyObserver.observe(ownerDocument.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [...MACOS_WEB_OVERLAY_OBSERVER_ATTRIBUTES],
      });
    }
    ownerDocument.body?.addEventListener("transitionend", scheduleMeasure);
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("scroll", scheduleMeasure, true);

    scheduleMeasure();

    return () => {
      disposed = true;
      syncButtonsRef.current = null;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      unsubscribeAction();
      overlayTracker.dispose();
      stopResizeObserve();
      bodyObserver.disconnect();
      ownerDocument.body?.removeEventListener("transitionend", scheduleMeasure);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("scroll", scheduleMeasure, true);
      setNativeOverlayActive(false);
      void bridge.updateTitlebarControlsOverlay?.(emptyOverlay).catch(() => undefined);
    };
  }, [shouldBridgeNative, ownerDocument, nativeOverlaySlotId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes updated button active/disabled flags to the mounted native macOS titlebar overlay without tearing it down
  useEffect(() => {
    if (!shouldBridgeNative) return;
    const nextButtons: DesktopMacosTitlebarControlItem[] = [];
    if (showThreadPanelControl) {
      nextButtons.push({
        id: "thread-details",
        symbol: "square-menu",
        label: threadPanelAriaLabel,
        active: threadPanelOpen,
        disabled: false,
      });
    }
    if (showTerminalControl) {
      nextButtons.push({
        id: "terminal",
        symbol: "panel-bottom",
        label: terminalAriaLabel,
        active: terminalOpen,
        disabled: !terminalAvailable,
      });
    }
    if (showRightPanelControl) {
      nextButtons.push({
        id: "right-panel",
        symbol: "panel-right",
        label: rightPanelAriaLabel,
        active: rightPanelOpen,
        disabled: !rightPanelAvailable,
      });
    }
    syncButtonsRef.current?.(nextButtons);
  }, [
    shouldBridgeNative,
    showThreadPanelControl,
    threadPanelAriaLabel,
    threadPanelOpen,
    showTerminalControl,
    terminalAriaLabel,
    terminalOpen,
    terminalAvailable,
    showRightPanelControl,
    rightPanelAriaLabel,
    rightPanelOpen,
    rightPanelAvailable,
  ]);

  const effectiveNativeOverlayActive = shouldBridgeNative && nativeOverlayActive;

  const threadPanelToggle = (
    <Toggle
      className="relative shrink-0 [-webkit-app-region:no-drag]"
      pressed={threadPanelOpen}
      onPressedChange={threadPanelPresentation === "popover" ? undefined : onToggleThreadPanel}
      aria-label={threadPanelAriaLabel}
      variant="ghost"
      size="sm"
    >
      <SquareMenuIcon className="size-4" />
    </Toggle>
  );
  const threadPanelControl = (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" data-thread-panel-toggle />}
      label={
        threadPanelShortcutLabel
          ? gt`Toggle thread details (${{ shortcut: threadPanelShortcutLabel }})`
          : gt`Toggle thread details`
      }
      side="bottom"
    >
      {threadPanelPresentation === "popover" ? (
        <PopoverTrigger handle={threadPanelPopoverHandle} render={threadPanelToggle} />
      ) : (
        threadPanelToggle
      )}
    </SharedTooltipTrigger>
  );

  return (
    <div
      ref={containerRef}
      className={cn(
        "flex h-full shrink-0 items-center gap-1 [-webkit-app-region:no-drag]",
        effectiveNativeOverlayActive && "min-w-8 justify-center opacity-0 pointer-events-none",
      )}
      data-panel-layout-controls
    >
      {showThreadPanelControl ? threadPanelControl : null}
      {showTerminalControl ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={
            terminalAvailable
              ? terminalShortcutLabel
                ? gt`Toggle terminal drawer (${{ shortcut: terminalShortcutLabel }})`
                : gt`Toggle terminal drawer`
              : gt`Terminal drawer is unavailable`
          }
          side="bottom"
        >
          <Toggle
            className="shrink-0 [-webkit-app-region:no-drag]"
            pressed={terminalOpen}
            onPointerEnter={terminalAvailable ? preloadThreadTerminalDrawer : undefined}
            onFocus={terminalAvailable ? preloadThreadTerminalDrawer : undefined}
            onPressedChange={onToggleTerminal}
            aria-label={gt`Toggle terminal drawer`}
            variant="ghost"
            size="sm"
            disabled={!terminalAvailable}
          >
            <PanelBottomIcon className="size-4" />
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
      {showRightPanelControl ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={
            rightPanelAvailable
              ? rightPanelShortcutLabel
                ? gt`Toggle right panel (${{ shortcut: rightPanelShortcutLabel }})`
                : gt`Toggle right panel`
              : (rightPanelUnavailableLabel ?? gt`Right panel is unavailable`)
          }
          side="bottom"
        >
          <Toggle
            className="shrink-0 [-webkit-app-region:no-drag]"
            pressed={rightPanelOpen}
            onPointerDown={() => {
              // The press moves focus onto this button, so read where it was first.
              closeFromPanelByPointer.current =
                rightPanelOpen &&
                ownerDocument.activeElement?.closest('[data-workspace-area="panel"]') != null;
            }}
            onPressedChange={(_pressed, { event }) => {
              // Not `instanceof MouseEvent`: a click in a thread pop-out is that window's event.
              const isPointerClick =
                "detail" in event && typeof event.detail === "number" && event.detail > 0;
              const shouldFocusChat = isPointerClick && closeFromPanelByPointer.current;
              closeFromPanelByPointer.current = false;
              onToggleRightPanel();
              if (shouldFocusChat) requestWorkspaceContentFocus(ownerDocument);
            }}
            aria-label={gt`Toggle right panel`}
            data-right-panel-toggle
            variant="ghost"
            size="sm"
            disabled={!rightPanelAvailable}
          >
            <PanelRightIcon className="size-4" />
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
});

export const RightPanelMaximizeControl = memo(function RightPanelMaximizeControl({
  maximized,
  onToggle,
  shortcutLabel,
}: {
  maximized: boolean;
  onToggle: () => void;
  shortcutLabel: string | null;
}) {
  const gt = useGT();
  const label = maximized ? gt`Restore panel size` : gt`Maximize panel`;
  const tooltipLabel = shortcutLabel
    ? maximized
      ? gt`Restore panel size (${{ shortcut: shortcutLabel }})`
      : gt`Maximize panel (${{ shortcut: shortcutLabel }})`
    : label;
  return (
    <SharedTooltipTrigger
      render={
        <Toggle
          className="shrink-0 [-webkit-app-region:no-drag]"
          pressed={maximized}
          onPressedChange={onToggle}
          aria-label={label}
          variant="ghost"
          size="sm"
        >
          {maximized ? <Minimize2Icon className="size-4" /> : <Maximize2Icon className="size-4" />}
        </Toggle>
      }
      label={tooltipLabel}
      side="bottom"
    />
  );
});

/** The thread panel toggle on a header whose right side the inline right panel covers. */
export function ThreadPanelHeaderControl(props: PanelLayoutControlsProps) {
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  return (
    <div
      className={cn(
        "absolute top-[var(--workspace-controls-top)] right-[calc(env(safe-area-inset-right)+0.75rem)] z-50 flex h-[var(--workspace-topbar-height)] items-center [-webkit-app-region:no-drag]",
        mobileSidebarSheetMounted && "hidden",
      )}
      data-workspace-titlebar-controls
    >
      <PanelLayoutControls
        {...props}
        nativeOverlaySlotId="thread-header"
        showTerminalControl={false}
        showRightPanelControl={false}
      />
    </div>
  );
}

/** The window's top-right panel controls, with the maximize toggle while the panel is open. */
export function WorkspaceTitlebarControls(props: {
  readonly showMaximizeControl: boolean;
  readonly rightPanelOpen: boolean;
  readonly animationsActive: boolean;
  readonly maximized: boolean;
  readonly onToggleMaximized: () => void;
  readonly maximizeShortcutLabel: string | null;
  readonly children: ReactNode;
}) {
  const { rightPanelOpen, maximized } = props;
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const previous = useRef({ rightPanelOpen, maximized });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the toggle's slide before the commit that swapped it in paints; the animation is cancelled on change or unmount.
  useLayoutEffect(() => {
    const { rightPanelOpen: wasOpen, maximized: wasMaximized } = previous.current;
    previous.current = { rightPanelOpen, maximized };
    if (!wasOpen || rightPanelOpen || wasMaximized) return;
    const toggle = controlsRef.current?.querySelector("[data-thread-panel-toggle]");
    const panel = toggle?.ownerDocument.querySelector("[data-preview-panel-mode='inline']");
    const timing = panel?.getAnimations()[0]?.effect?.getTiming();
    if (!toggle || !panel || !timing) return;
    // The header's toggle was just removed, so slide this one in from where it sat.
    const headerRight = panel.getBoundingClientRect().left - THREAD_PANEL_HEADER_INSET_PX;
    const offset = headerRight - toggle.getBoundingClientRect().right;
    const animation = toggle.animate(
      [{ transform: `translateX(${offset}px)` }, { transform: "none" }],
      { ...timing, easing: getComputedStyle(panel).transitionTimingFunction },
    );
    return () => animation.cancel();
  }, [rightPanelOpen, maximized]);

  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  return (
    <div
      ref={controlsRef}
      className={cn(
        "pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] z-50 mr-px flex h-[var(--workspace-topbar-height)] items-center gap-1 [-webkit-app-region:no-drag]",
        mobileSidebarSheetMounted && "hidden",
      )}
      data-workspace-titlebar-controls
    >
      {props.showMaximizeControl ? (
        <span
          aria-hidden={!props.rightPanelOpen}
          // Fading out on close would show it beside the thread details toggle that replaces it.
          className={cn(
            "flex shrink-0",
            props.rightPanelOpen &&
              props.animationsActive &&
              "motion-safe:transition-opacity motion-safe:duration-(--panel-animation-duration) motion-safe:ease-out",
            props.rightPanelOpen
              ? "pointer-events-auto opacity-100"
              : "pointer-events-none absolute right-full mr-1 opacity-0",
          )}
          inert={!props.rightPanelOpen}
        >
          <RightPanelMaximizeControl
            maximized={props.maximized}
            onToggle={props.onToggleMaximized}
            shortcutLabel={props.maximizeShortcutLabel}
          />
        </span>
      ) : null}
      <div className="pointer-events-auto flex h-full items-center">{props.children}</div>
    </div>
  );
}
