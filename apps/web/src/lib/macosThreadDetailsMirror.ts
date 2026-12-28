import type {
  DesktopMacosThreadDetailsAccessoryAction,
  DesktopMacosThreadDetailsOverlay,
  DesktopMacosThreadDetailsRow,
  DesktopMacosThreadDetailsSection,
} from "@t3tools/contracts/ipc";

import { registerMacosThreadDetailsHandlers } from "./macosNativeUi";
import {
  MACOS_WEB_OVERLAY_OBSERVER_ATTRIBUTES,
  createMacosOverlayElementTracker,
  measureMacosOverlayOcclusion,
} from "./macosOverlayOcclusion";
import { observeResize } from "./observeResize";

type Tone = NonNullable<DesktopMacosThreadDetailsRow["tone"]>;

const DEFAULT_CORNER_RADIUS = 16;
const TRANSITION_TRACK_MS = 220;

const EMPTY_OVERLAY: DesktopMacosThreadDetailsOverlay = {
  visible: false,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  cornerRadius: DEFAULT_CORNER_RADIUS,
  sections: [],
};

function roundHalfPx(value: number): number {
  return Math.round(value * 2) / 2;
}

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.hidden) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return el.getClientRects().length > 0;
}

function isSrOnlyElement(el: Element): boolean {
  return el.classList.contains("sr-only") && !el.classList.contains("not-sr-only");
}

function extractVisibleText(root: Node): string {
  const parts: string[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent;
      if (text) parts.push(text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === "svg" || tag === "style" || tag === "script") return;
    if (isSrOnlyElement(el)) return;
    if (el instanceof HTMLElement) {
      if (el.hidden) return;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return;
    }
    for (const child of el.childNodes) {
      walk(child);
    }
  };

  walk(root);
  return parts.join("").replace(/\s+/g, " ").trim();
}

function isControlDisabled(el: HTMLElement): boolean {
  if (el instanceof HTMLButtonElement && el.disabled) return true;
  return el.getAttribute("aria-disabled") === "true";
}

function hasChevronIcon(el: HTMLElement): boolean {
  if (el.querySelector('[data-slot="select-icon"]') !== null) return true;
  const svgs = el.querySelectorAll("svg");
  for (const svg of svgs) {
    const cls = svg.getAttribute("class") ?? "";
    if (cls.includes("lucide-chevron")) return true;
  }
  return false;
}

function detectToneFromClassName(className: string): Tone {
  if (
    className.includes("text-error") ||
    className.includes("bg-error") ||
    className.includes("text-destructive")
  ) {
    return "negative";
  }
  if (className.includes("text-warning") || className.includes("bg-warning")) {
    return "warning";
  }
  if (className.includes("text-success") || className.includes("bg-success")) {
    return "positive";
  }
  if (className.includes("text-primary") || className.includes("bg-primary")) {
    return "accent";
  }
  return "default";
}

function detectToneFromElement(el: Element): Tone {
  const own = detectToneFromClassName(el.getAttribute("class") ?? "");
  if (own !== "default") return own;
  for (const child of el.querySelectorAll("[class]")) {
    const childTone = detectToneFromClassName(child.getAttribute("class") ?? "");
    if (childTone !== "default") return childTone;
  }
  return "default";
}

function parseFirstPercent(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const match = /(\d+(?:\.\d+)?)%/.exec(raw);
  if (!match) return undefined;
  const value = Number.parseFloat(match[1]!);
  return Number.isFinite(value)
    ? Math.max(0, Math.min(100, Math.round(value * 10) / 10))
    : undefined;
}

function detectSvgIconName(container: Element, fallback?: string): string | undefined {
  const svg = container.querySelector("svg");
  if (!svg) return fallback;
  const cls = svg.getAttribute("class") ?? "";
  if (cls.includes("lucide-laptop") || cls.includes("lucide-monitor")) return "laptop";
  if (cls.includes("lucide-server")) return "server";
  if (cls.includes("lucide-folder")) return "folder";
  if (cls.includes("lucide-git-branch")) return "git-branch";
  if (cls.includes("lucide-git-commit")) return "git-commit";
  if (cls.includes("lucide-file-diff")) return "file-diff";
  if (cls.includes("lucide-wrench")) return "wrench";
  if (cls.includes("lucide-bot")) return "bot";
  if (cls.includes("lucide-panel-right")) return "panel-right";
  if (cls.includes("lucide-ellipsis") || cls.includes("lucide-more-horizontal"))
    return "more-horizontal";
  if (cls.includes("lucide-plus")) return "plus";
  if (cls.includes("lucide-check")) return "check";
  if (cls.includes("lucide-circle-dot")) return "circle-dot";
  if (cls.includes("lucide-circle")) return "circle";
  if (cls.includes("lucide-code")) return "code";
  if (cls.includes("lucide-play")) return "play";
  if (cls.includes("lucide-terminal")) return "terminal";
  if (cls.includes("lucide-sliders")) return "sliders";
  if (cls.includes("lucide-external-link") || cls.includes("lucide-square-arrow-out-up-right")) {
    return "external-link";
  }
  return fallback;
}

interface ExtractorContext {
  readonly actionMap: Map<string, HTMLElement>;
  nextActionIndex: number;
}

function registerAction(ctx: ExtractorContext, prefix: string, el: HTMLElement): string {
  const id = `${prefix}:${ctx.nextActionIndex++}`;
  ctx.actionMap.set(id, el);
  return id;
}

function extractContextControlRow(
  blockEl: HTMLElement,
  blockId: string,
  icon: string,
  ctx: ExtractorContext,
): DesktopMacosThreadDetailsRow | null {
  const control =
    blockEl.querySelector<HTMLElement>("[data-composer-context-control]") ??
    blockEl.querySelector<HTMLElement>("button, span");
  if (!control || !isElementVisible(control)) return null;
  const label = extractVisibleText(control);
  if (!label) return null;

  const isInteractive = control.tagName === "BUTTON" || control.getAttribute("role") === "button";
  const disabled = isInteractive && isControlDisabled(control);
  const actionId = isInteractive ? registerAction(ctx, blockId, control) : undefined;
  return {
    kind: "action",
    label,
    icon,
    chevron: isInteractive && hasChevronIcon(control) ? "down" : "none",
    ...(actionId !== undefined ? { actionId } : {}),
    ...(disabled ? { disabled: true } : {}),
  };
}

function buildSplitActionRow(
  primary: HTMLButtonElement,
  secondary: HTMLButtonElement | undefined,
  prefix: string,
  icon: string,
  ctx: ExtractorContext,
): DesktopMacosThreadDetailsRow | null {
  const label = extractVisibleText(primary);
  if (!label) return null;

  const primaryDisabled = isControlDisabled(primary);
  const actionId = registerAction(ctx, prefix, primary);

  if (secondary) {
    const secondaryActionId = registerAction(ctx, `${prefix}-secondary`, secondary);
    const secondaryDisabled = isControlDisabled(secondary);
    const secondaryLabel = secondary.getAttribute("aria-label") || undefined;
    return {
      kind: "action",
      label,
      icon,
      actionId,
      secondaryActionId,
      chevron: "down",
      ...(primaryDisabled ? { disabled: true } : {}),
      ...(secondaryDisabled ? { secondaryDisabled: true } : {}),
      ...(secondaryLabel ? { secondaryLabel } : {}),
    };
  }

  return {
    kind: "action",
    label,
    icon,
    actionId,
    chevron: hasChevronIcon(primary) ? "down" : "none",
    ...(primaryDisabled ? { disabled: true } : {}),
  };
}

function extractSplitActionBlockRows(
  blockEl: HTMLElement,
  blockId: string,
  defaultIcon: string,
  ctx: ExtractorContext,
): DesktopMacosThreadDetailsRow[] {
  const rows: DesktopMacosThreadDetailsRow[] = [];
  const group = blockEl.querySelector<HTMLElement>('[role="group"]');
  if (group && isElementVisible(group)) {
    const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>("button")).filter(
      isElementVisible,
    );
    const primary = buttons[0];
    const secondary = buttons[1];
    if (primary) {
      const icon = detectSvgIconName(primary, defaultIcon) ?? defaultIcon;
      const row = buildSplitActionRow(primary, secondary, blockId, icon, ctx);
      if (row) rows.push(row);
    }
    return rows;
  }

  for (const btn of blockEl.querySelectorAll<HTMLButtonElement>("button")) {
    if (!isElementVisible(btn)) continue;
    const label = extractVisibleText(btn);
    if (!label) continue;
    const actionId = registerAction(ctx, blockId, btn);
    const icon = detectSvgIconName(btn, defaultIcon);
    rows.push({
      kind: "action",
      label,
      ...(icon ? { icon } : {}),
      actionId,
      chevron: hasChevronIcon(btn) ? "down" : "none",
      ...(isControlDisabled(btn) ? { disabled: true } : {}),
    });
  }
  return rows;
}

function extractBranchBlockRows(
  blockEl: HTMLElement,
  ctx: ExtractorContext,
): DesktopMacosThreadDetailsRow[] {
  const rows: DesktopMacosThreadDetailsRow[] = [];
  const controls = blockEl.querySelectorAll<HTMLElement>("button, a[href]");
  for (const el of controls) {
    if (!isElementVisible(el)) continue;
    const label = extractVisibleText(el);
    if (!label) continue;
    const actionId = registerAction(ctx, "branch", el);
    const icon = detectSvgIconName(el, "git-branch");
    const chevron: DesktopMacosThreadDetailsRow["chevron"] =
      hasChevronIcon(el) || el.getAttribute("aria-haspopup") !== null ? "down" : "none";
    rows.push({
      kind: "action",
      label,
      ...(icon ? { icon } : {}),
      actionId,
      chevron,
      ...(isControlDisabled(el) ? { disabled: true } : {}),
    });
  }
  return rows;
}

function extractGitBlockRows(
  blockEl: HTMLElement,
  ctx: ExtractorContext,
): DesktopMacosThreadDetailsRow[] {
  const rows: DesktopMacosThreadDetailsRow[] = [];
  const consumed = new Set<HTMLElement>();

  // Split Git action control (e.g. Commit / Push / Create PR)
  const splitGroup = blockEl.querySelector<HTMLElement>(
    ":scope > div > [role='group'], :scope > [role='group']",
  );
  if (splitGroup && isElementVisible(splitGroup)) {
    const buttons = Array.from(splitGroup.querySelectorAll<HTMLButtonElement>("button")).filter(
      isElementVisible,
    );
    for (const btn of buttons) consumed.add(btn);
    const primary = buttons[0];
    const secondary = buttons[1];
    if (primary) {
      const icon = detectSvgIconName(primary, "git-commit") ?? "git-commit";
      const row = buildSplitActionRow(primary, secondary, "git-action", icon, ctx);
      if (row) rows.push(row);
    }
  }

  for (const btn of blockEl.querySelectorAll<HTMLButtonElement>("button")) {
    if (consumed.has(btn) || !isElementVisible(btn)) continue;
    const diffGroup = btn.querySelector<HTMLElement>('[role="group"]');
    if (diffGroup && isElementVisible(diffGroup)) {
      const statSpans = Array.from(diffGroup.querySelectorAll<HTMLElement>("span"));
      const additions = statSpans
        .map((s) => s.textContent?.trim() ?? "")
        .find((t) => t.startsWith("+"));
      const deletions = statSpans
        .map((s) => s.textContent?.trim() ?? "")
        .find((t) => t.startsWith("-"));

      // Extract label and optional base branch label excluding the diff stat group.
      const labelWrapper = diffGroup.parentElement;
      let label = "";
      let secondary: string | undefined;
      if (labelWrapper) {
        const directSpans = Array.from(labelWrapper.children).filter(
          (child): child is HTMLElement =>
            child instanceof HTMLElement && child !== diffGroup && isElementVisible(child),
        );
        label = directSpans[0] ? extractVisibleText(directSpans[0]) : "";
        const baseText = directSpans[1] ? extractVisibleText(directSpans[1]) : "";
        if (baseText) secondary = baseText;
      }
      if (!label) {
        label = extractVisibleText(btn).replace(/\+\S+/g, "").replace(/-\S+/g, "").trim();
      }
      if (!label) continue;
      const actionId = registerAction(ctx, "git-changes", btn);
      rows.push({
        kind: "action",
        label,
        icon: "file-diff",
        actionId,
        chevron: "none",
        ...(secondary ? { secondary } : {}),
        ...(additions ? { additions } : {}),
        ...(deletions ? { deletions } : {}),
        ...(isControlDisabled(btn) ? { disabled: true } : {}),
      });
      continue;
    }

    const label = extractVisibleText(btn);
    if (!label) continue;
    const actionId = registerAction(ctx, "git", btn);
    rows.push({
      kind: "action",
      label,
      icon: detectSvgIconName(btn, "file-diff") ?? "file-diff",
      actionId,
      chevron: hasChevronIcon(btn) ? "down" : "none",
      ...(isControlDisabled(btn) ? { disabled: true } : {}),
    });
  }

  return rows;
}

function extractRelationshipsSections(
  blockEl: HTMLElement,
  ctx: ExtractorContext,
): DesktopMacosThreadDetailsSection[] {
  const sections: DesktopMacosThreadDetailsSection[] = [];
  const sectionEls = blockEl.querySelectorAll<HTMLElement>("section");

  for (const [sectionIndex, sectionEl] of Array.from(sectionEls).entries()) {
    if (!isElementVisible(sectionEl)) continue;
    const rows: DesktopMacosThreadDetailsRow[] = [];
    const headerConsumed = new Set<HTMLElement>();

    const heading = sectionEl.querySelector<HTMLElement>("h3");
    if (heading && isElementVisible(heading)) {
      const headerRow = heading.parentElement;
      const accessoryActions: DesktopMacosThreadDetailsAccessoryAction[] = [];
      if (headerRow) {
        for (const btn of headerRow.querySelectorAll<HTMLButtonElement>("button")) {
          headerConsumed.add(btn);
          if (!isElementVisible(btn)) continue;
          const actionId = registerAction(ctx, "rel-accessory", btn);
          const icon = btn.hasAttribute("data-lineage-subagents")
            ? "panel-right"
            : (detectSvgIconName(btn, "more-horizontal") ?? "more-horizontal");
          const label = btn.getAttribute("aria-label") || extractVisibleText(btn) || icon;
          accessoryActions.push({ actionId, icon, label });
        }
      }
      const headingLabel = extractVisibleText(heading);
      if (headingLabel) {
        rows.push({
          kind: "heading",
          label: headingLabel,
          ...(accessoryActions.length > 0 ? { accessoryActions } : {}),
        });
      }
    }

    // Group toggle buttons (e.g. "Previous agents" with bot icon, count, chevron) and item links/buttons.
    const interactive = sectionEl.querySelectorAll<HTMLElement>("button, a[href]");
    for (const el of interactive) {
      if (headerConsumed.has(el) || !isElementVisible(el)) continue;
      // Skip hover-only hidden stop buttons (opacity-0 when not hovered).
      if (window.getComputedStyle(el).opacity === "0") continue;

      const ariaExpanded = el.getAttribute("aria-expanded");
      if (ariaExpanded !== null) {
        // Collapsible lineage group header (e.g., Previous agents)
        const spans = Array.from(el.children).filter(
          (child): child is HTMLElement => child instanceof HTMLElement && isElementVisible(child),
        );
        const label = spans[0] ? extractVisibleText(spans[0]) : extractVisibleText(el);
        let trailingText: string | undefined;
        let badge: string | undefined;
        for (const span of spans.slice(1)) {
          const text = extractVisibleText(span);
          if (!text) continue;
          if (/^\d+$/.test(text)) {
            trailingText = text;
          } else {
            badge = text;
          }
        }
        const actionId = registerAction(ctx, "rel-group", el);
        rows.push({
          kind: "action",
          label: label || extractVisibleText(el),
          icon: detectSvgIconName(el, "bot") ?? "bot",
          actionId,
          chevron: ariaExpanded === "true" ? "down" : "right",
          ...(trailingText ? { trailingText } : {}),
          ...(badge ? { badge } : {}),
        });
        continue;
      }

      const label = extractVisibleText(el);
      if (!label) continue;
      const actionId = registerAction(ctx, "rel-item", el);
      const isShowMore = detectSvgIconName(el) === "plus";
      rows.push({
        kind: "action",
        label,
        icon: detectSvgIconName(el, "bot") ?? "bot",
        actionId,
        chevron: "none",
        ...(isShowMore ? { muted: true } : {}),
        ...(isControlDisabled(el) ? { disabled: true } : {}),
      });
    }

    if (rows.length > 0) {
      sections.push({
        id: sectionEl.hasAttribute("data-thread-side-chats-panel")
          ? "side-chats"
          : `relationships-${sectionIndex}`,
        rows,
      });
    }
  }

  return sections;
}

function extractTasksBlockRows(
  blockEl: HTMLElement,
  ctx: ExtractorContext,
): DesktopMacosThreadDetailsRow[] {
  const rows: DesktopMacosThreadDetailsRow[] = [];
  const section = blockEl.querySelector<HTMLElement>("section");
  if (!section || !isElementVisible(section)) return rows;

  // Compact density: single row with "Tasks", current step/All done, and "done/total".
  if (section.hasAttribute("data-thread-details-compact-rows")) {
    const compactRow = section.querySelector<HTMLElement>(":scope > div:last-child");
    if (compactRow && isElementVisible(compactRow)) {
      const spans = Array.from(compactRow.children).filter(
        (child): child is HTMLElement => child instanceof HTMLElement && isElementVisible(child),
      );
      const label = spans[0] ? extractVisibleText(spans[0]) : "";
      if (!label) return rows;
      const secondary = spans[1] ? extractVisibleText(spans[1]) : undefined;
      const countEl = spans[2];
      const trailingText = countEl ? extractVisibleText(countEl) : undefined;
      const trailingTone = countEl ? detectToneFromElement(countEl) : "default";
      rows.push({
        kind: "heading",
        label,
        ...(secondary ? { secondary } : {}),
        ...(trailingText ? { trailingText } : {}),
        ...(trailingTone !== "default" ? { trailingTone } : {}),
      });
    }
    return rows;
  }

  // Full density: heading with count + chevron toggle button, plus task list items.
  const heading = section.querySelector<HTMLElement>("h3");
  const toggleBtn = heading?.parentElement?.querySelector<HTMLButtonElement>("button") ?? null;
  if (heading && isElementVisible(heading)) {
    const label = extractVisibleText(heading);
    const countSpan = toggleBtn?.querySelector<HTMLElement>("span") ?? null;
    const trailingText = countSpan ? extractVisibleText(countSpan) : undefined;
    const trailingTone = countSpan ? detectToneFromElement(countSpan) : "default";
    const expanded = toggleBtn?.getAttribute("aria-expanded") === "true";
    const actionId =
      toggleBtn && isElementVisible(toggleBtn)
        ? registerAction(ctx, "tasks-toggle", toggleBtn)
        : undefined;
    rows.push({
      kind: "heading",
      label,
      ...(actionId !== undefined ? { actionId } : {}),
      ...(trailingText ? { trailingText } : {}),
      ...(trailingTone !== "default" ? { trailingTone } : {}),
      chevron: toggleBtn ? (expanded ? "down" : "right") : "none",
    });
  }

  const list = section.querySelector<HTMLElement>("[data-thread-details-task-list]");
  if (list && isElementVisible(list)) {
    for (const item of list.querySelectorAll<HTMLLIElement>(":scope > li")) {
      if (!isElementVisible(item)) continue;
      const hasStatusIcon = item.querySelector("svg") !== null;
      if (!hasStatusIcon) {
        const text = extractVisibleText(item);
        if (text) {
          rows.push({ kind: "text", label: text, muted: true });
        }
        continue;
      }

      const children = Array.from(item.children).filter(
        (child): child is HTMLElement => child instanceof HTMLElement,
      );
      const iconWrapper = children[0];
      const textSpan = children[1];
      const durationSpan = children[2];
      const label = textSpan ? extractVisibleText(textSpan) : extractVisibleText(item);
      if (!label) continue;

      const icon = iconWrapper ? detectSvgIconName(iconWrapper, "circle") : undefined;
      const tone = iconWrapper ? detectToneFromElement(iconWrapper) : "default";
      const muted = (textSpan?.getAttribute("class") ?? "").includes("text-muted-foreground/60");
      const trailingText =
        durationSpan && isElementVisible(durationSpan)
          ? extractVisibleText(durationSpan)
          : undefined;

      rows.push({
        kind: "text",
        label,
        ...(icon ? { icon } : {}),
        ...(tone !== "default" ? { tone } : {}),
        ...(muted ? { muted: true } : {}),
        ...(trailingText ? { trailingText } : {}),
      });
    }
  }

  return rows;
}

function extractUsageRowMeter(
  rowEl: HTMLElement,
  prefix: string,
  ctx: ExtractorContext,
): DesktopMacosThreadDetailsRow | null {
  if (!isElementVisible(rowEl)) return null;
  const children = Array.from(rowEl.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement && isElementVisible(child),
  );
  if (children.length < 2) return null;

  const label = extractVisibleText(children[0]!);
  if (!label) return null;

  const isThreeCol = children.length >= 3;
  const barTrack = isThreeCol ? children[1]! : null;
  const valueEl = children[children.length - 1]!;
  const valueText = extractVisibleText(valueEl);

  let percent: number | undefined;
  let markerPercent: number | undefined;
  let tone = detectToneFromElement(valueEl);

  if (barTrack) {
    percent = 0;
    for (const child of barTrack.children) {
      if (!(child instanceof HTMLElement)) continue;
      const styleAttr = child.getAttribute("style") ?? "";
      const widthPct = parseFirstPercent(child.style.width || styleAttr);
      const leftPct = parseFirstPercent(child.style.left || child.style.insetInlineStart);
      if (child.style.left || child.style.insetInlineStart || styleAttr.includes("left:")) {
        if (leftPct !== undefined) markerPercent = leftPct;
      } else if (widthPct !== undefined) {
        percent = widthPct;
        const barTone = detectToneFromElement(child);
        if (barTone !== "default") tone = barTone;
      }
    }
  }

  const isInteractive = rowEl.tagName === "A" || rowEl.tagName === "BUTTON";
  const actionId = isInteractive ? registerAction(ctx, prefix, rowEl) : undefined;

  return {
    kind: "meter",
    label,
    ...(valueText ? { valueText } : {}),
    ...(percent !== undefined ? { percent } : {}),
    ...(markerPercent !== undefined ? { markerPercent } : {}),
    ...(tone !== "default" ? { tone } : {}),
    muted: true,
    ...(actionId !== undefined ? { actionId } : {}),
  };
}

function extractUsageBlockRows(
  blockEl: HTMLElement,
  ctx: ExtractorContext,
): DesktopMacosThreadDetailsRow[] {
  const rows: DesktopMacosThreadDetailsRow[] = [];

  // Handle "Limits -> Set up" button or unavailable UsageRow if present.
  for (const setupBtn of blockEl.querySelectorAll<HTMLButtonElement>(
    "button:not([aria-expanded])",
  )) {
    if (!isElementVisible(setupBtn)) continue;
    const label = extractVisibleText(setupBtn);
    if (!label) continue;
    const actionId = registerAction(ctx, "usage-setup", setupBtn);
    rows.push({
      kind: "action",
      label,
      icon: "gauge",
      actionId,
      chevron: "none",
    });
  }

  // Handle collapsible provider limit groups.
  const triggers = blockEl.querySelectorAll<HTMLButtonElement>("button[aria-expanded]");
  for (const trigger of triggers) {
    if (!isElementVisible(trigger)) continue;
    const expanded = trigger.getAttribute("aria-expanded") === "true";
    const spans = Array.from(trigger.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement && isElementVisible(child),
    );
    // First text container holds provider label (+ optional weekly window/account label).
    let label = "";
    let trailingText: string | undefined;
    let trailingTone: Tone = "default";
    for (const span of spans) {
      const text = extractVisibleText(span);
      if (!text) continue;
      if (!label) {
        label = text;
      } else if (!trailingText) {
        trailingText = text;
        trailingTone = detectToneFromElement(span);
      }
    }
    if (!label) label = extractVisibleText(trigger);

    const actionId = registerAction(ctx, "usage-group", trigger);
    rows.push({
      kind: "heading",
      label,
      icon: "gauge",
      actionId,
      chevron: expanded ? "down" : "right",
      ...(trailingText ? { trailingText } : {}),
      ...(trailingTone !== "default" ? { trailingTone } : {}),
    });

    if (!expanded) continue;

    // CollapsiblePanel sits as the next sibling inside the Collapsible wrapper.
    const collapsibleRoot = trigger.parentElement;
    if (!collapsibleRoot) continue;
    const links = collapsibleRoot.querySelectorAll<HTMLAnchorElement>("a[href]");
    for (const link of links) {
      if (!isElementVisible(link)) continue;
      const compact = !link.classList.contains("basis-full");

      // Backdrop fill + pace marker live inside the first aria-hidden span.
      const backdrop = link.querySelector<HTMLElement>(':scope > span[aria-hidden="true"]');
      let percent: number | undefined;
      let markerPercent: number | undefined;
      let tone: Tone = "default";
      if (backdrop) {
        for (const barChild of backdrop.children) {
          if (!(barChild instanceof HTMLElement)) continue;
          const styleAttr = barChild.getAttribute("style") ?? "";
          if (
            barChild.style.insetInlineStart ||
            styleAttr.includes("inset-inline-start") ||
            styleAttr.includes("left:")
          ) {
            markerPercent = parseFirstPercent(barChild.style.insetInlineStart || styleAttr);
          } else if (barChild.style.width || styleAttr.includes("width:")) {
            percent = parseFirstPercent(barChild.style.width || styleAttr);
            const barTone = detectToneFromElement(barChild);
            if (barTone !== "default") tone = barTone;
          }
        }
      }

      const contentSpans = Array.from(link.children).filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement &&
          child.getAttribute("aria-hidden") !== "true" &&
          isElementVisible(child),
      );
      const pillLabel = contentSpans[0] ? extractVisibleText(contentSpans[0]) : "";
      const valueEl = contentSpans[contentSpans.length - 1];
      const valueText = valueEl && valueEl !== contentSpans[0] ? extractVisibleText(valueEl) : "";
      if (valueEl) {
        const valueTone = detectToneFromElement(valueEl);
        if (valueTone !== "default") tone = valueTone;
      }
      if (percent === undefined) {
        percent =
          parseFirstPercent(valueText) ?? parseFirstPercent(link.getAttribute("aria-valuenow"));
      }
      if (!pillLabel && !valueText) continue;

      const pillActionId = registerAction(ctx, "usage-pill", link);
      rows.push({
        kind: "usage-pill",
        label: pillLabel || valueText,
        actionId: pillActionId,
        compact,
        ...(valueText ? { valueText } : {}),
        ...(percent !== undefined ? { percent } : {}),
        ...(markerPercent !== undefined ? { markerPercent } : {}),
        ...(tone !== "default" ? { tone } : {}),
      });
    }
  }

  // Fallback for standalone UsageRow (e.g. unavailable notice link) when no collapsible groups exist.
  if (triggers.length === 0) {
    for (const rowEl of blockEl.querySelectorAll<HTMLElement>('[role="img"], a[href]')) {
      const meter = extractUsageRowMeter(rowEl, "usage-row", ctx);
      if (meter) rows.push(meter);
    }
  }

  return rows;
}

function extractMetersBlockRows(
  blockEl: HTMLElement,
  prefix: string,
  ctx: ExtractorContext,
): DesktopMacosThreadDetailsRow[] {
  const rows: DesktopMacosThreadDetailsRow[] = [];
  for (const rowEl of blockEl.querySelectorAll<HTMLElement>('[role="img"], a[href]')) {
    const meter = extractUsageRowMeter(rowEl, prefix, ctx);
    if (meter) rows.push(meter);
  }
  return rows;
}

function extractGenericBlockRows(
  blockEl: HTMLElement,
  blockId: string,
  ctx: ExtractorContext,
): DesktopMacosThreadDetailsRow[] {
  const rows: DesktopMacosThreadDetailsRow[] = [];
  const headerConsumed = new Set<HTMLElement>();

  const heading = blockEl.querySelector<HTMLElement>("h3");
  if (heading && isElementVisible(heading)) {
    const headerRow = heading.parentElement;
    const accessoryActions: DesktopMacosThreadDetailsAccessoryAction[] = [];
    if (headerRow) {
      for (const btn of headerRow.querySelectorAll<HTMLButtonElement>("button")) {
        headerConsumed.add(btn);
        if (!isElementVisible(btn)) continue;
        const actionId = registerAction(ctx, `${blockId}-accessory`, btn);
        const icon = detectSvgIconName(btn, "more-horizontal") ?? "more-horizontal";
        const label = btn.getAttribute("aria-label") || extractVisibleText(btn) || icon;
        accessoryActions.push({ actionId, icon, label });
      }
    }
    const label = extractVisibleText(heading);
    if (label) {
      rows.push({
        kind: "heading",
        label,
        ...(accessoryActions.length > 0 ? { accessoryActions } : {}),
      });
    }
  }

  const consumed = new Set<HTMLElement>(headerConsumed);
  for (const el of blockEl.querySelectorAll<HTMLElement>("button, a[href]")) {
    if (consumed.has(el) || !isElementVisible(el)) continue;
    if (el.getAttribute("aria-roledescription") === "sortable") continue;

    const splitGroup = el.closest<HTMLElement>('[role="group"]');
    if (splitGroup && blockEl.contains(splitGroup) && el instanceof HTMLButtonElement) {
      const groupButtons = Array.from(
        splitGroup.querySelectorAll<HTMLButtonElement>("button"),
      ).filter(isElementVisible);
      if (groupButtons.length >= 2 && groupButtons[0] === el) {
        for (const btn of groupButtons) consumed.add(btn);
        const icon = detectSvgIconName(el, "git-commit") ?? "git-commit";
        const splitRow = buildSplitActionRow(el, groupButtons[1], blockId, icon, ctx);
        if (splitRow) {
          rows.push(splitRow);
          continue;
        }
      }
    }

    const label = extractVisibleText(el);
    if (!label) continue;
    const actionId = registerAction(ctx, blockId, el);
    const icon = detectSvgIconName(el);
    rows.push({
      kind: "action",
      label,
      ...(icon ? { icon } : {}),
      actionId,
      chevron: hasChevronIcon(el) ? "down" : "none",
      ...(isControlDisabled(el) ? { disabled: true } : {}),
    });
  }

  return rows;
}

function extractCardSections(cardElement: HTMLElement): {
  readonly sections: DesktopMacosThreadDetailsSection[];
  readonly actionMap: Map<string, HTMLElement>;
} {
  const ctx: ExtractorContext = {
    actionMap: new Map<string, HTMLElement>(),
    nextActionIndex: 0,
  };
  const sections: DesktopMacosThreadDetailsSection[] = [];

  const units = cardElement.querySelectorAll<HTMLElement>("[data-thread-details-unit]");
  for (const [unitIndex, unit] of Array.from(units).entries()) {
    if (!isElementVisible(unit)) continue;
    const unitRows: DesktopMacosThreadDetailsRow[] = [];
    const blockWrappers = unit.querySelectorAll<HTMLElement>("[data-thread-details-block-id]");

    for (const wrapper of blockWrappers) {
      const blockId = wrapper.dataset.threadDetailsBlockId ?? "";
      const blockContent = wrapper.querySelector<HTMLElement>("[data-thread-details-block]");
      if (!blockContent || !isElementVisible(blockContent)) continue;

      switch (blockId) {
        case "environment": {
          const row = extractContextControlRow(blockContent, "environment", "laptop", ctx);
          if (row) unitRows.push(row);
          break;
        }
        case "workspace": {
          const row = extractContextControlRow(blockContent, "workspace", "folder", ctx);
          if (row) unitRows.push(row);
          break;
        }
        case "openIn":
          unitRows.push(...extractSplitActionBlockRows(blockContent, "openIn", "code", ctx));
          break;
        case "scripts":
          unitRows.push(...extractSplitActionBlockRows(blockContent, "scripts", "wrench", ctx));
          break;
        case "branch":
          unitRows.push(...extractBranchBlockRows(blockContent, ctx));
          break;
        case "git":
          unitRows.push(...extractGitBlockRows(blockContent, ctx));
          break;
        case "relationships":
          sections.push(...extractRelationshipsSections(blockContent, ctx));
          break;
        case "tasks":
          unitRows.push(...extractTasksBlockRows(blockContent, ctx));
          break;
        case "usage":
          unitRows.push(...extractUsageBlockRows(blockContent, ctx));
          break;
        case "context":
          unitRows.push(...extractMetersBlockRows(blockContent, "context", ctx));
          break;
        case "machineLoad":
          unitRows.push(...extractMetersBlockRows(blockContent, "machineLoad", ctx));
          break;
        default:
          unitRows.push(...extractGenericBlockRows(blockContent, blockId || "block", ctx));
          break;
      }
    }

    if (unitRows.length > 0) {
      const firstBlockId = blockWrappers[0]?.dataset.threadDetailsBlockId ?? `section-${unitIndex}`;
      sections.push({
        id: `${firstBlockId}-${unitIndex}`,
        rows: unitRows,
      });
    }
  }

  // Fallback when all sections are hidden and the empty-state "Choose what to show" button renders.
  if (sections.length === 0) {
    for (const btn of cardElement.querySelectorAll<HTMLButtonElement>("button")) {
      if (btn.getAttribute("aria-roledescription") === "sortable") continue;
      if (!isElementVisible(btn)) continue;
      const label = extractVisibleText(btn);
      if (!label) continue;
      const actionId = registerAction(ctx, "empty", btn);
      sections.push({
        id: "empty-actions",
        rows: [
          {
            kind: "action",
            label,
            icon: detectSvgIconName(btn, "sliders") ?? "sliders",
            actionId,
            chevron: "none",
          },
        ],
      });
    }
  }

  return { sections, actionMap: ctx.actionMap };
}

/**
 * Mirrors the live `[data-thread-details-card]` DOM structure and bounds to the native
 * macOS SwiftUI Liquid Glass overlay, forwarding clicks and right-click context menus back
 * to the real DOM controls while keeping the card in native Liquid Glass style across all
 * popups via spatial occlusion cutouts (never reverting the card to the flat DOM style).
 */
export function attachMacosThreadDetailsMirror(cardElement: HTMLElement): () => void {
  const bridge = window.desktopBridge?.macosNativeUi;
  if (!bridge?.updateThreadDetailsOverlay) return () => {};

  const doc = cardElement.ownerDocument;
  let disposed = false;
  let rafId = 0;
  let transitionUntil = 0;
  let lastSerialized = "";
  let actionMap = new Map<string, HTMLElement>();

  const setNativeOverlayActive = (active: boolean) => {
    if (active) {
      if (cardElement.dataset.macosNativeOverlay !== "active") {
        cardElement.dataset.macosNativeOverlay = "active";
      }
    } else if (cardElement.dataset.macosNativeOverlay !== undefined) {
      delete cardElement.dataset.macosNativeOverlay;
    }
  };

  const pushSnapshot = (next: DesktopMacosThreadDetailsOverlay, hideDomCard: boolean) => {
    setNativeOverlayActive(hideDomCard);
    const serialized = JSON.stringify(next);
    if (serialized === lastSerialized) return;
    lastSerialized = serialized;
    void bridge.updateThreadDetailsOverlay?.(next).catch(() => undefined);
  };

  const runFrame = () => {
    rafId = 0;
    measureAndSync();
    if (!disposed && performance.now() < transitionUntil) {
      rafId = window.requestAnimationFrame(runFrame);
    }
  };

  const scheduleSync = () => {
    if (disposed || rafId !== 0) return;
    rafId = window.requestAnimationFrame(runFrame);
  };

  const overlayTracker = createMacosOverlayElementTracker(scheduleSync);

  const measureAndSync = () => {
    if (disposed) return;

    if (!cardElement.isConnected) {
      overlayTracker.sync([]);
      actionMap = new Map();
      pushSnapshot(EMPTY_OVERLAY, false);
      return;
    }

    const style = window.getComputedStyle(cardElement);
    if (style.display === "none" || style.visibility === "hidden") {
      overlayTracker.sync([]);
      actionMap = new Map();
      pushSnapshot(EMPTY_OVERLAY, false);
      return;
    }

    const rect = cardElement.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) {
      overlayTracker.sync([]);
      actionMap = new Map();
      pushSnapshot(EMPTY_OVERLAY, false);
      return;
    }

    const occlusion = measureMacosOverlayOcclusion(doc, rect, {
      // Exclude the ThreadDetailsCard's own popover wrapper when in popover mode.
      shouldIgnore: (el) => el === cardElement || el.contains(cardElement),
    });
    overlayTracker.sync(occlusion.trackedElements);

    if (occlusion.fullyOccluded) {
      actionMap = new Map();
      // Keep the DOM card hidden while a full-window modal backdrop covers the card so the
      // original flat DOM style never flashes into view during modal open/close transitions.
      pushSnapshot(EMPTY_OVERLAY, true);
      return;
    }

    const extracted = extractCardSections(cardElement);
    actionMap = extracted.actionMap;
    if (extracted.sections.length === 0) {
      pushSnapshot(EMPTY_OVERLAY, false);
      return;
    }

    const parsedRadius = Number.parseFloat(style.borderTopLeftRadius);
    const cornerRadius =
      Number.isFinite(parsedRadius) && parsedRadius > 0
        ? roundHalfPx(parsedRadius)
        : DEFAULT_CORNER_RADIUS;

    pushSnapshot(
      {
        visible: true,
        x: roundHalfPx(rect.left),
        y: roundHalfPx(rect.top),
        width: roundHalfPx(rect.width),
        height: roundHalfPx(rect.height),
        cornerRadius,
        sections: extracted.sections,
        ...(occlusion.occludedRects.length > 0 ? { occludedRects: occlusion.occludedRects } : {}),
      },
      true,
    );
  };

  const trackTransition = () => {
    transitionUntil = Math.max(transitionUntil, performance.now() + TRANSITION_TRACK_MS);
    scheduleSync();
  };

  const unsubscribeHandlers = registerMacosThreadDetailsHandlers({
    onAction: (actionId) => {
      if (disposed) return;
      const target = actionMap.get(actionId);
      if (!target || !target.isConnected || isControlDisabled(target)) return;
      target.scrollIntoView({ block: "nearest" });
      if (target instanceof HTMLAnchorElement) {
        target.click();
      } else {
        const targetRect = target.getBoundingClientRect();
        target.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            detail: 1,
            button: 0,
            clientX: targetRect.left + targetRect.width / 2,
            clientY: targetRect.top + targetRect.height / 2,
            view: window,
          }),
        );
      }
      scheduleSync();
    },
    onContextMenu: (x, y) => {
      if (disposed || !cardElement.isConnected) return;
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: x,
        clientY: y,
        button: 2,
      });
      cardElement.dispatchEvent(event);
      scheduleSync();
    },
  });

  const resizeTargets: Element[] = [cardElement, doc.documentElement];
  if (cardElement.parentElement) resizeTargets.push(cardElement.parentElement);
  const stopResizeObserve = observeResize(resizeTargets, scheduleSync);

  const cardObserver = new MutationObserver(scheduleSync);
  cardObserver.observe(cardElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [
      "class",
      "style",
      "aria-expanded",
      "aria-disabled",
      "disabled",
      "data-density",
    ],
  });

  const bodyObserver = new MutationObserver(scheduleSync);
  if (doc.body) {
    bodyObserver.observe(doc.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [...MACOS_WEB_OVERLAY_OBSERVER_ATTRIBUTES],
    });
  }

  const parentPanel = cardElement.closest<HTMLElement>("[data-thread-details-panel]");
  parentPanel?.addEventListener("transitionstart", trackTransition);
  parentPanel?.addEventListener("transitionend", scheduleSync);
  doc.body?.addEventListener("transitionend", scheduleSync);
  window.addEventListener("resize", scheduleSync);
  window.addEventListener("scroll", scheduleSync, true);

  measureAndSync();

  return () => {
    disposed = true;
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    unsubscribeHandlers();
    overlayTracker.dispose();
    stopResizeObserve();
    cardObserver.disconnect();
    bodyObserver.disconnect();
    parentPanel?.removeEventListener("transitionstart", trackTransition);
    parentPanel?.removeEventListener("transitionend", scheduleSync);
    doc.body?.removeEventListener("transitionend", scheduleSync);
    window.removeEventListener("resize", scheduleSync);
    window.removeEventListener("scroll", scheduleSync, true);
    actionMap = new Map();
    if (doc.documentElement.dataset.macosNativeThreadDetails !== "true") {
      setNativeOverlayActive(false);
    }
    void bridge.updateThreadDetailsOverlay?.(EMPTY_OVERLAY).catch(() => undefined);
  };
}
