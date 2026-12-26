import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  resolveThreadListStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { mSource, msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export const PINNED_ISLAND_MAX_THREADS = 16;
export const PINNED_ISLAND_VISIBLE_ROWS = 5;
export const PINNED_ISLAND_TERMINAL_TTL_MS = 2 * 60_000;

type ActivityPhaseKey =
  | "starting"
  | "running"
  | "waiting_for_approval"
  | "waiting_for_input"
  | "stale"
  | "completed"
  | "failed";

interface MappedThreadStatus {
  readonly phase: ActivityPhaseKey;
  readonly englishStatus: string;
  readonly statusLabel: string;
  readonly priority: number;
  readonly active: boolean;
  readonly needsUser: boolean;
  readonly failed: boolean;
}

export interface PinnedIslandPayloadInput {
  readonly pinnedPaths: ReadonlyArray<string>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projectTitlesByKey: ReadonlyMap<string, string>;
  readonly terminalExpiresAtMs?: number | null;
  readonly resolve?: MessageResolver;
}

export interface PinnedIslandPayloadResult {
  readonly data: Record<string, string>;
  readonly active: boolean;
  readonly matchedPaths: ReadonlyArray<string>;
}

export function threadIslandPath(
  environmentId: EnvironmentId | string,
  threadId: ThreadId | string,
): string {
  return `/threads/${String(environmentId)}/${String(threadId)}`;
}

export function sanitizePinnedIslandPaths(paths: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of paths) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("/threads/") || trimmed.includes("?") || trimmed.includes("#")) {
      continue;
    }
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= PINNED_ISLAND_MAX_THREADS) break;
  }
  return result;
}

function mapStatus(status: ThreadListStatus, resolve: MessageResolver): MappedThreadStatus {
  switch (status) {
    case "approval":
      return {
        phase: "waiting_for_approval",
        englishStatus: "Approval",
        statusLabel: resolve(msg({ context: "agent waits for an approval" })`Approval`),
        priority: 0,
        active: true,
        needsUser: true,
        failed: false,
      };
    case "input":
    case "action":
    case "request":
      return {
        phase: "waiting_for_input",
        englishStatus: "Input",
        statusLabel: resolve(msg({ context: "agent waits for user input" })`Input`),
        priority: 1,
        active: true,
        needsUser: true,
        failed: false,
      };
    case "failed":
    case "limited":
      return {
        phase: "failed",
        englishStatus: "Failed",
        statusLabel: resolve(msg({ context: "agent work status" })`Failed`),
        priority: 2,
        active: false,
        needsUser: false,
        failed: true,
      };
    case "preparing":
      return {
        phase: "starting",
        englishStatus: "Connecting",
        statusLabel: resolve(msg({ context: "agent work status" })`Starting`),
        priority: 3,
        active: true,
        needsUser: false,
        failed: false,
      };
    case "working":
      return {
        phase: "running",
        englishStatus: "Working",
        statusLabel: resolve(msg({ context: "agent work status" })`Working`),
        priority: 4,
        active: true,
        needsUser: false,
        failed: false,
      };
    case "waiting":
    case "connecting":
    case "reconnecting":
    case "offline":
      return {
        phase: "stale",
        englishStatus: "Waiting",
        statusLabel: resolve(msg({ context: "agent work status" })`Waiting`),
        priority: 5,
        active: true,
        needsUser: false,
        failed: false,
      };
    case "ready":
      return {
        phase: "completed",
        englishStatus: "Done",
        statusLabel: resolve(msg({ context: "agent work status" })`Done`),
        priority: 6,
        active: false,
        needsUser: false,
        failed: false,
      };
  }
}

function localizedChip(
  phase: ActivityPhaseKey,
  active: boolean,
  activeCount: number,
  resolve: MessageResolver,
): string {
  if (!active) {
    return phase === "failed"
      ? resolve(msg({ context: "short Super Island status chip" })`Failed`)
      : resolve(msg({ context: "short Super Island status chip" })`Done`);
  }
  switch (phase) {
    case "waiting_for_approval":
      return resolve(msg({ context: "short Super Island status chip" })`Approve`);
    case "waiting_for_input":
      return resolve(msg({ context: "short Super Island status chip" })`Answer`);
    case "stale":
      return resolve(msg({ context: "short Super Island status chip" })`Waiting`);
    case "failed":
      return resolve(msg({ context: "short Super Island status chip" })`Failed`);
    case "completed":
      return resolve(msg({ context: "short Super Island status chip" })`Done`);
    case "starting":
    case "running":
      if (activeCount > 1) {
        const count = activeCount > 9 ? "9+" : String(activeCount);
        return resolve(
          msg({
            context: "short Super Island status chip for multiple active threads",
          })`${{ count }} live`,
        );
      }
      return resolve(msg({ context: "short Super Island status chip" })`Working`);
  }
}

function localizedActionLabel(
  phase: ActivityPhaseKey,
  active: boolean,
  resolve: MessageResolver,
): string | null {
  if (!active) return null;
  if (phase === "waiting_for_approval") {
    return resolve(msg({ context: "notification action button" })`Approve`);
  }
  if (phase === "waiting_for_input") {
    return resolve(msg({ context: "notification action button" })`Answer`);
  }
  return resolve(msg({ context: "verb, opens a thread from notification" })`Open`);
}

function localizedMultiSummary(
  counts: {
    readonly attentionCount: number;
    readonly activeCount: number;
    readonly failedCount: number;
  },
  resolve: MessageResolver,
): string {
  if (counts.attentionCount > 0) {
    return resolve(
      msg`${plural(
        { count: counts.attentionCount },
        {
          one: part`${{ count: counts.attentionCount }} needs you`,
          other: part`${{ count: counts.attentionCount }} need you`,
        },
      )}`,
    );
  }
  if (counts.activeCount > 0 && counts.failedCount > 0) {
    return resolve(msg`${{ count: counts.failedCount }} failed`);
  }
  if (counts.activeCount > 0) {
    return resolve(msg`${{ count: counts.activeCount }} working`);
  }
  if (counts.failedCount > 0) {
    return resolve(msg`Finished, ${{ count: counts.failedCount }} failed`);
  }
  return resolve(msg("All finished"));
}

function cleanField(value: string): string {
  return value.replaceAll(/[\t\r\n]+/g, " ").trim();
}

export function buildPinnedIslandPayload(
  input: PinnedIslandPayloadInput,
): PinnedIslandPayloadResult | null {
  const resolve = input.resolve ?? mSource;
  if (input.pinnedPaths.length === 0) return null;

  const threadByPath = new Map<string, EnvironmentThreadShell>();
  for (const thread of input.threads) {
    if (thread.deletedAt !== null || thread.archivedAt !== null) continue;
    threadByPath.set(threadIslandPath(thread.environmentId, thread.id), thread);
  }

  const ordered = input.pinnedPaths
    .map((path, index) => {
      const thread = threadByPath.get(path);
      if (!thread) return null;
      const mapped = mapStatus(resolveThreadListStatus(thread), resolve);
      const projectKey = `${thread.environmentId}:${thread.projectId}`;
      const projectTitle = cleanField(input.projectTitlesByKey.get(projectKey) ?? "");
      return { path, index, thread, mapped, projectTitle };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  if (ordered.length === 0) return null;

  ordered.sort((a, b) => a.mapped.priority - b.mapped.priority || a.index - b.index);
  const visible = ordered.slice(0, PINNED_ISLAND_VISIBLE_ROWS);
  const hero = visible[0]!;

  const activeCount = ordered.filter((entry) => entry.mapped.active).length;
  const attentionCount = ordered.filter((entry) => entry.mapped.needsUser).length;
  const failedCount = ordered.filter((entry) => entry.mapped.failed).length;
  const active = activeCount > 0;

  const data: Record<string, string> = {
    active: active ? "true" : "false",
    activity_phase: hero.mapped.phase,
    activity_path: hero.path,
    activity_active_count: String(activeCount),
    activity_attention_count: String(attentionCount),
    activity_chip_override: localizedChip(hero.mapped.phase, active, activeCount, resolve),
    activity_dismiss_label: resolve(
      msg({ context: "notification button that removes pinned Super Island card" })`Unpin`,
    ),
  };

  const actionLabel = localizedActionLabel(hero.mapped.phase, active, resolve);
  if (actionLabel !== null) {
    data.activity_action_label = actionLabel;
  }

  if (visible.length > 1) {
    data.activity_summary_override = localizedMultiSummary(
      { attentionCount, activeCount, failedCount },
      resolve,
    );
    const distinctProjects = new Set(visible.map((entry) => entry.projectTitle).filter(Boolean));
    const singleProject = distinctProjects.size === 1 ? hero.projectTitle : "";
    const countLabel = active
      ? resolve(
          msg({ context: "number of agents working" })`${plural(
            { count: activeCount },
            {
              one: part`${{ count: activeCount }} active`,
              other: part`${{ count: activeCount }} active`,
            },
          )}`,
        )
      : resolve(
          msg`${plural(
            { count: ordered.length },
            {
              one: part`${{ count: ordered.length }} thread`,
              other: part`${{ count: ordered.length }} threads`,
            },
          )}`,
        );
    data.activity_subtext_override = [singleProject, countLabel].filter(Boolean).join(" · ");
  }

  if (!active && input.terminalExpiresAtMs != null) {
    data.activity_expires_at = String(input.terminalExpiresAtMs);
  }

  visible.forEach((entry, index) => {
    const title = cleanField(entry.thread.title) || resolve(msg("Thread"));
    data[`activity_line_${index}`] =
      `${entry.mapped.englishStatus}\t${title}\t${entry.projectTitle}`;
    data[`activity_line_label_${index}`] = entry.mapped.statusLabel;
  });

  return {
    data,
    active,
    matchedPaths: ordered.map((entry) => entry.path),
  };
}
