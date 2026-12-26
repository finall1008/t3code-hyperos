import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import * as Atom from "effect/reactivity/Atom";
import { useLocale, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent } from "react";

import { environmentCatalog } from "../connection/catalog";
import type { MessageResolver } from "../i18n/messages";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentPresentations } from "../state/presentation";
import { serverEnvironment } from "../state/server";
import { buildRearCardUsageSnapshot, type RearCardUsageSnapshot } from "./rearCardUsageSnapshot";
import {
  completeRearCardUsageRefresh,
  publishRearCardUsageSnapshot,
  subscribeRearCardUsageRefreshRequests,
} from "./t3UsageBridgeNative";

const REFRESH_TIMEOUT_MS = 10_000;

const snapshotAtoms = new Map<string, ReturnType<typeof makeSnapshotAtom>>();

function makeSnapshotAtom(resolve: MessageResolver) {
  return Atom.make((get) => {
    const presentations = get(environmentPresentations.presentationsAtom);
    const withProviders = get(environmentPresentations.presentationsWithProvidersAtom);
    let connectedEnvironments = 0;
    for (const presentation of presentations.values()) {
      if (presentation.connection.phase === "connected") connectedEnvironments += 1;
    }
    return buildRearCardUsageSnapshot(withProviders, {
      connectedEnvironments,
      totalEnvironments: presentations.size,
      resolve,
    });
  }).pipe(Atom.withEquality((a, b) => JSON.stringify(a) === JSON.stringify(b)));
}

function snapshotAtom(locale: string, resolve: MessageResolver) {
  let atom = snapshotAtoms.get(locale);
  if (atom === undefined) {
    atom = makeSnapshotAtom(resolve);
    snapshotAtoms.set(locale, atom);
  }
  return atom;
}

export function buildCurrentRearCardUsageSnapshot(resolve: MessageResolver): RearCardUsageSnapshot {
  const presentations = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  const withProviders = appAtomRegistry.get(
    environmentPresentations.presentationsWithProvidersAtom,
  );
  let connectedEnvironments = 0;
  for (const presentation of presentations.values()) {
    if (presentation.connection.phase === "connected") connectedEnvironments += 1;
  }
  return buildRearCardUsageSnapshot(withProviders, {
    now: Date.now(),
    connectedEnvironments,
    totalEnvironments: presentations.size,
    resolve,
  });
}

async function refreshConnectedEnvironments(resolve: MessageResolver): Promise<string> {
  const presentations = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  const connectedIds = [...presentations]
    .filter(([, presentation]) => presentation.connection.phase === "connected")
    .map(([environmentId]) => environmentId);

  if (connectedIds.length > 0) {
    const refreshAll = Promise.allSettled(
      connectedIds.map((environmentId) =>
        runAtomCommand(
          appAtomRegistry,
          serverEnvironment.refreshProviders,
          { environmentId, input: { limitsOnly: true } },
          { label: serverEnvironment.refreshProviders.label, reportFailure: false },
        ),
      ),
    );
    await Promise.race([
      refreshAll,
      new Promise<void>((resolveTimer) => {
        setTimeout(resolveTimer, REFRESH_TIMEOUT_MS);
      }),
    ]);
  }
  return JSON.stringify(buildCurrentRearCardUsageSnapshot(resolve));
}

export function RearCardUsageCoordinator() {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const resolve = useMessages();
  const locale = useLocale();
  const snapshot = useAtomValue(snapshotAtom(locale, resolve));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes redacted usage snapshots to the local Android ContentProvider for rear-card-bridge
  useEffect(() => {
    if (!catalog.isReady) return;
    try {
      publishRearCardUsageSnapshot(JSON.stringify(snapshot), true);
    } catch (error) {
      console.warn("Could not publish rear card usage snapshot", error);
    }
  }, [catalog.isReady, snapshot]);

  const handleRefreshRequest = useEffectEvent((requestId: string) => {
    void refreshConnectedEnvironments(resolve)
      .then((json) => {
        publishRearCardUsageSnapshot(json, false);
        completeRearCardUsageRefresh(requestId, json);
      })
      .catch(() => {
        completeRearCardUsageRefresh(requestId, null);
      });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to live refresh requests from the exported Android ContentProvider
  useEffect(() => {
    return subscribeRearCardUsageRefreshRequests(({ requestId }) => {
      handleRefreshRequest(requestId);
    });
  }, []);

  return null;
}
