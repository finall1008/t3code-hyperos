import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { UsageLimitSourceSnapshot } from "@t3tools/contracts/providerUsageLimits";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";
import { buildRearCardUsageSnapshot } from "./rearCardUsageSnapshot";

const checkedAt = "2026-09-05T12:00:00.000Z";
const checkedSec = Math.floor(Date.parse(checkedAt) / 1000);

function makeProvider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: {
      status: "authenticated",
      email: "secret-user@example.com",
      label: "ChatGPT Plus Subscription",
    },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [
        {
          id: "primary",
          kind: "session",
          label: "5h window",
          usedPercent: 42,
          windowDurationMins: 300,
          resetsAt: "2026-09-05T15:00:00.000Z",
        },
        {
          id: "secondary",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 18,
          windowDurationMins: 10080,
          resetsAt: "2026-09-10T00:00:00.000Z",
        },
      ],
    },
    ...overrides,
  };
}

describe("rear card usage snapshots", () => {
  it("exports pooled providers and HTTP quota sources without emails or secrets", () => {
    const httpSource: UsageLimitSourceSnapshot = {
      id: UsageLimitSourceId.make("team-http"),
      kind: "http",
      label: "Custom Quota",
      checkedAt,
      accounts: [],
      quotaAccounts: [
        {
          id: "acct-1",
          label: "Shared Pool",
          windows: [
            {
              id: "daily",
              kind: "other",
              label: "Daily",
              usedPercent: 64,
              resetsAt: "2026-09-06T00:00:00.000Z",
            },
          ],
        },
      ],
    };

    const presentations = new Map([
      [
        EnvironmentId.make("env-1"),
        {
          entry: { target: { label: "MacBook Pro" } },
          serverConfig: {
            providers: [
              makeProvider(),
              makeProvider({
                instanceId: ProviderInstanceId.make("claude-a"),
                driver: ProviderDriverKind.make("claudeAgent"),
                auth: { status: "authenticated", email: "a@secret.org", label: "Max" },
                usageLimits: {
                  checkedAt,
                  resetCredits: { availableCount: 2 },
                  windows: [
                    {
                      id: "five_hour",
                      kind: "session",
                      label: "Session",
                      usedPercent: 25,
                      windowDurationMins: 300,
                    },
                  ],
                },
              }),
              makeProvider({
                instanceId: ProviderInstanceId.make("claude-b"),
                driver: ProviderDriverKind.make("claudeAgent"),
                auth: { status: "authenticated", email: "b@secret.org", label: "Max" },
                usageLimits: {
                  checkedAt,
                  windows: [
                    {
                      id: "five_hour",
                      kind: "session",
                      label: "Session",
                      usedPercent: 75,
                      windowDurationMins: 300,
                    },
                  ],
                },
              }),
              makeProvider({
                instanceId: ProviderInstanceId.make("cursor"),
                driver: ProviderDriverKind.make("cursor"),
                auth: { status: "authenticated", email: "cursor@secret.org", label: "Pro" },
                usageLimits: {
                  checkedAt,
                  windows: [
                    { id: "totalPercentUsed", kind: "monthly", label: "Total", usedPercent: 30 },
                    { id: "autoPercentUsed", kind: "monthly", label: "Auto", usedPercent: 10 },
                    { id: "apiPercentUsed", kind: "monthly", label: "API", usedPercent: 50 },
                  ],
                },
              }),
            ],
            usageLimitSources: [httpSource],
          },
        },
      ],
    ]);

    const snapshot = buildRearCardUsageSnapshot(presentations, {
      now: Date.parse(checkedAt),
      connectedEnvironments: 1,
      totalEnvironments: 1,
    });

    expect(snapshot.schemaVersion).toBe(1);
    expect(snapshot.generatedAt).toBe(checkedSec);
    expect(snapshot.sourceState).toBe("live");
    expect(snapshot.items.map((item) => item.id)).toEqual([
      "pool:codex",
      "pool:claudeAgent",
      "pool:cursor",
      "http:env-1:team-http:acct-1",
    ]);

    const codex = snapshot.items[0]!;
    expect(codex.plan).toBe("ChatGPT Plus Subscription");
    expect(codex.windows[0]).toMatchObject({
      id: "session",
      kind: "session",
      title: "5h window",
      usedPercent: 42,
      windowSeconds: 18000,
      resetAt: Math.floor(Date.parse("2026-09-05T15:00:00.000Z") / 1000),
    });

    const claude = snapshot.items[1]!;
    expect(claude.windows[0]?.usedPercent).toBe(50);
    expect(claude.details).toEqual(["2 accounts · pooled", "2 reset credits left"]);

    const cursor = snapshot.items[2]!;
    expect(cursor.windows.map((window) => window.id)).toEqual([
      "autoPercentUsed",
      "apiPercentUsed",
    ]);

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("secret-user@example.com");
    expect(serialized).not.toContain("@secret.org");
  });

  it("marks snapshot as cached_offline when environments exist but none are connected", () => {
    const presentations = new Map([
      [
        EnvironmentId.make("env-1"),
        {
          entry: { target: { label: "Offline Mac" } },
          serverConfig: { providers: [makeProvider()] },
        },
      ],
    ]);
    const snapshot = buildRearCardUsageSnapshot(presentations, {
      connectedEnvironments: 0,
      totalEnvironments: 1,
    });
    expect(snapshot.sourceState).toBe("cached_offline");
  });

  it("marks snapshot as empty when no environments exist", () => {
    const snapshot = buildRearCardUsageSnapshot(new Map(), {
      connectedEnvironments: 0,
      totalEnvironments: 0,
    });
    expect(snapshot.sourceState).toBe("empty");
    expect(snapshot.items).toEqual([]);
  });
});
