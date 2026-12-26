import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  buildPinnedIslandPayload,
  sanitizePinnedIslandPaths,
  threadIslandPath,
} from "./pinnedIslandPayload";

function makeRuntime(
  status: NonNullable<EnvironmentThreadShell["runtime"]>["status"],
): NonNullable<EnvironmentThreadShell["runtime"]> {
  return {
    status,
    activeRunId: null,
    activityStartedAt: null,
    lastError: null,
    lastErrorClass: null,
    updatedAt: "2026-12-16T10:00:00.000Z",
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
  };
}

function makeThread(
  overrides: Omit<Partial<EnvironmentThreadShell>, "id" | "title"> & {
    readonly id: string;
    readonly title: string;
  },
): EnvironmentThreadShell {
  const { id, title, ...rest } = overrides;
  return {
    environmentId: EnvironmentId.make("env-1"),
    id: ThreadId.make(id),
    projectId: ProjectId.make("proj-1"),
    title,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: null as unknown as EnvironmentThreadShell["modelSelection"],
    runtimeMode: "auto" as EnvironmentThreadShell["runtimeMode"],
    interactionMode: "default" as EnvironmentThreadShell["interactionMode"],
    branch: null,
    worktreePath: null,
    lineage: null as unknown as EnvironmentThreadShell["lineage"],
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    handoff: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: null,
    runtime: makeRuntime("running"),
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 1,
    visibleItemCount: 1,
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    deletedAt: null,
    source: {} as EnvironmentThreadShell["source"],
    ...rest,
  };
}

describe("buildPinnedIslandPayload", () => {
  const projectTitlesByKey = new Map<string, string>([["env-1:proj-1", "t3code-hyperos"]]);

  it("sanitizes invalid or duplicate thread paths", () => {
    expect(
      sanitizePinnedIslandPaths([
        " /threads/env-1/thr-1 ",
        "/threads/env-1/thr-1",
        "/settings/notifications",
        "/threads/env-1/thr-2?foo=1",
        "/threads/env-1/thr-3#hash",
        "/threads/env-1/thr-4",
      ]),
    ).toEqual(["/threads/env-1/thr-1", "/threads/env-1/thr-4"]);
  });

  it("returns null when no pinned thread exists or all are archived", () => {
    const archived = makeThread({
      id: "thr-1",
      title: "Archived",
      archivedAt: "2026-12-16T10:05:00.000Z",
    });

    expect(
      buildPinnedIslandPayload({
        pinnedPaths: [threadIslandPath("env-1", "thr-1")],
        threads: [archived],
        projectTitlesByKey,
      }),
    ).toBeNull();
  });

  it("orders pinned threads by urgency so approval preempts working and completed", () => {
    const working = makeThread({
      id: "thr-work",
      title: "Build island",
      runtime: makeRuntime("running"),
    });
    const approval = makeThread({
      id: "thr-approve",
      title: "Run migration",
      hasPendingApprovals: true,
    });
    const done = makeThread({
      id: "thr-done",
      title: "Refactor tests",
      runtime: null,
    });

    const result = buildPinnedIslandPayload({
      pinnedPaths: [
        threadIslandPath("env-1", "thr-done"),
        threadIslandPath("env-1", "thr-work"),
        threadIslandPath("env-1", "thr-approve"),
      ],
      threads: [working, approval, done],
      projectTitlesByKey,
    });

    expect(result).not.toBeNull();
    expect(result?.active).toBe(true);
    expect(result?.data.activity_phase).toBe("waiting_for_approval");
    expect(result?.data.activity_path).toBe("/threads/env-1/thr-approve");
    expect(result?.data.activity_chip_override).toBe("Approve");
    expect(result?.data.activity_action_label).toBe("Approve");
    expect(result?.data.activity_active_count).toBe("2");
    expect(result?.data.activity_attention_count).toBe("1");
    expect(result?.data.activity_summary_override).toBe("1 needs you");
    expect(result?.data.activity_line_0).toBe("Approval\tRun migration\tt3code-hyperos");
    expect(result?.data.activity_line_1).toBe("Working\tBuild island\tt3code-hyperos");
    expect(result?.data.activity_line_2).toBe("Done\tRefactor tests\tt3code-hyperos");
  });

  it("marks all-finished pinned threads inactive and attaches expiry timestamp", () => {
    const done = makeThread({
      id: "thr-done",
      title: "Ship release",
      runtime: null,
    });

    const result = buildPinnedIslandPayload({
      pinnedPaths: [threadIslandPath("env-1", "thr-done")],
      threads: [done],
      projectTitlesByKey,
      terminalExpiresAtMs: 1_797_415_000_000,
    });

    expect(result).not.toBeNull();
    expect(result?.active).toBe(false);
    expect(result?.data.active).toBe("false");
    expect(result?.data.activity_phase).toBe("completed");
    expect(result?.data.activity_chip_override).toBe("Done");
    expect(result?.data.activity_expires_at).toBe("1797415000000");
    expect(result?.data.activity_action_label).toBeUndefined();
  });

  it("uses multi-live chip when multiple active threads are working", () => {
    const first = makeThread({ id: "thr-1", title: "Task A" });
    const second = makeThread({ id: "thr-2", title: "Task B" });

    const result = buildPinnedIslandPayload({
      pinnedPaths: [threadIslandPath("env-1", "thr-1"), threadIslandPath("env-1", "thr-2")],
      threads: [first, second],
      projectTitlesByKey,
    });

    expect(result?.data.activity_chip_override).toBe("2 live");
    expect(result?.data.activity_summary_override).toBe("2 working");
    expect(result?.data.activity_subtext_override).toBe("t3code-hyperos · 2 active");
  });
});
