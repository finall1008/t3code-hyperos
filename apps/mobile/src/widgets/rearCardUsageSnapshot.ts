import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";
import { cursorUsageWindowDetails } from "@t3tools/shared/usageLimitsCopy";
import { mSource, msg, part, plural } from "gt-react-native";

import { providerColors } from "../features/usage/providerColors";
import type { MessageResolver } from "../i18n/messages";

const PROVIDER_KINDS: readonly UsageProviderKind[] = [
  "codex",
  "claude",
  "grok",
  "cursor",
  "opencode",
  "antigravity",
  "pi",
  "muse",
];

function usageProviderKind(driver: string): UsageProviderKind | null {
  if (driver === "claudeAgent") return "claude";
  return PROVIDER_KINDS.find((kind) => kind === driver) ?? null;
}

export type RearCardUsageSourceState =
  | "live"
  | "empty"
  | "cached_offline"
  | "cached_app_stopped"
  | "cached_timeout";

export interface RearCardUsageWindow {
  readonly id: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly title: string;
  readonly usedPercent: number;
  readonly windowSeconds: number;
  readonly resetAt?: number;
}

export interface RearCardUsageItem {
  readonly id: string;
  readonly kind: "pool" | "http";
  readonly driver: string;
  readonly name: string;
  readonly plan?: string;
  readonly accentColor?: string;
  readonly updatedAt: number;
  readonly windows: readonly RearCardUsageWindow[];
  readonly details?: readonly string[];
  readonly hint?: string;
}

export interface RearCardUsageSnapshot {
  readonly schemaVersion: 1;
  readonly generatedAt: number;
  readonly sourceState: RearCardUsageSourceState;
  readonly items: readonly RearCardUsageItem[];
}

const DEFAULT_WINDOW_SECONDS: Record<ServerProviderUsageWindow["kind"], number> = {
  session: 5 * 3600,
  weekly: 7 * 24 * 3600,
  monthly: 30 * 24 * 3600,
  other: 0,
};

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function toEpochSeconds(millis: number): number | undefined {
  if (!Number.isFinite(millis) || millis <= 0) return undefined;
  return Math.floor(millis / 1000);
}

function windowDurationSeconds(window: LimitPoolWindow): number {
  for (const member of window.members) {
    const mins = member.window.windowDurationMins;
    if (typeof mins === "number" && Number.isFinite(mins) && mins > 0) {
      return Math.round(mins * 60);
    }
  }
  return DEFAULT_WINDOW_SECONDS[window.kind] ?? 0;
}

function safePoolPlan(pool: LimitPool): string | undefined {
  const plans = new Set(
    pool.accounts
      .map((account) => account.plan?.trim() ?? "")
      .filter((plan) => plan.length > 0 && !plan.includes("@")),
  );
  if (plans.size === 1) return [...plans][0];
  return undefined;
}

function poolAccentColor(pool: LimitPool): string | undefined {
  for (const account of pool.accounts) {
    const accent = normalizeProviderAccentColor(account.accentColor);
    if (accent) return accent;
  }
  const kind = usageProviderKind(pool.driver);
  return kind ? providerColors("dark")[kind] : undefined;
}

function poolUpdatedAtSeconds(accounts: readonly LimitAccount[]): number {
  const times = accounts
    .map((account) => Date.parse(account.limits.checkedAt))
    .filter((ts) => Number.isFinite(ts) && ts > 0);
  if (times.length === 0) return 0;
  return Math.floor(Math.max(...times) / 1000);
}

function poolDetails(pool: LimitPool, resolve: MessageResolver): readonly string[] | undefined {
  const lines: string[] = [];
  if (pool.accounts.length > 1) {
    lines.push(
      resolve(
        msg`${plural(
          { count: pool.accounts.length },
          {
            one: part`${{ count: pool.accounts.length }} account · pooled`,
            other: part`${{ count: pool.accounts.length }} accounts · pooled`,
          },
        )}`,
      ),
    );
  }
  const totalCredits = pool.accounts.reduce(
    (sum, account) => sum + (account.limits.resetCredits?.availableCount ?? 0),
    0,
  );
  if (totalCredits > 0) {
    lines.push(
      resolve(
        msg`${plural(
          { count: totalCredits },
          {
            one: part`${{ count: totalCredits }} reset credit left`,
            other: part`${{ count: totalCredits }} reset credits left`,
          },
        )}`,
      ),
    );
  }
  return lines.length > 0 ? lines : undefined;
}

function mapPoolWindow(
  pool: LimitPool,
  window: LimitPoolWindow,
  resolve: MessageResolver,
): RearCardUsageWindow {
  const cursorDetails =
    pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, resolve) : undefined;
  const title = cursorDetails?.label ?? window.label;
  const resetAt = window.resets[0] ? toEpochSeconds(window.resets[0].at) : undefined;
  return {
    id: window.id,
    kind: window.kind,
    title,
    usedPercent: clampPercent(window.usedPercent),
    windowSeconds: windowDurationSeconds(window),
    ...(resetAt !== undefined ? { resetAt } : {}),
  };
}

function sanitizeLabel(label: string, fallback: string): string {
  const trimmed = label.trim();
  if (!trimmed || trimmed.includes("@")) return fallback;
  return trimmed;
}

export function buildRearCardUsageSnapshot(
  presentations: LimitPresentations,
  options: {
    readonly now?: number;
    readonly connectedEnvironments?: number;
    readonly totalEnvironments?: number;
    readonly resolve?: MessageResolver;
  } = {},
): RearCardUsageSnapshot {
  const now = options.now ?? 0;
  const resolve = options.resolve ?? mSource;
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const poolItems: RearCardUsageItem[] = pools.map((pool) => {
    const windows = displayLimitWindows(pool).map((window) => mapPoolWindow(pool, window, resolve));
    const plan = safePoolPlan(pool);
    const accentColor = poolAccentColor(pool);
    const details = poolDetails(pool, resolve);
    const name = providerClients.get(pool.driver)?.label ?? pool.driver;
    return {
      id: `pool:${pool.driver}`,
      kind: "pool",
      driver: pool.driver,
      name,
      ...(plan ? { plan } : {}),
      ...(accentColor ? { accentColor } : {}),
      updatedAt: poolUpdatedAtSeconds(pool.accounts),
      windows,
      ...(details ? { details } : {}),
    };
  });

  const httpSources = collectHttpQuotaSources(presentations);
  const httpItems: RearCardUsageItem[] = httpSources.flatMap((source) => {
    const updatedAt = toEpochSeconds(Date.parse(source.checkedAt)) ?? 0;
    const plan = sanitizeLabel(source.label, "HTTP");
    return (source.quotaAccounts ?? []).map((account) => ({
      id: `http:${source.key}:${account.id}`,
      kind: "http" as const,
      driver: "http",
      name: sanitizeLabel(account.label, account.id),
      plan,
      accentColor: "#5b9bbd",
      updatedAt,
      windows: account.windows.map((window) => {
        const resetAt = window.resetsAt ? toEpochSeconds(Date.parse(window.resetsAt)) : undefined;
        return {
          id: window.id,
          kind: window.kind,
          title: window.label,
          usedPercent: clampPercent(window.usedPercent),
          windowSeconds: DEFAULT_WINDOW_SECONDS[window.kind] ?? 0,
          ...(resetAt !== undefined ? { resetAt } : {}),
        };
      }),
    }));
  });

  const items = [...poolItems, ...httpItems];
  const totalEnvs = options.totalEnvironments ?? presentations.size;
  const connectedEnvs = options.connectedEnvironments ?? totalEnvs;
  const sourceState: RearCardUsageSourceState =
    totalEnvs === 0 ? "empty" : connectedEnvs === 0 && items.length > 0 ? "cached_offline" : "live";
  const generatedAt = items.reduce((max, item) => Math.max(max, item.updatedAt), 0);

  return {
    schemaVersion: 1,
    generatedAt,
    sourceState,
    items,
  };
}
