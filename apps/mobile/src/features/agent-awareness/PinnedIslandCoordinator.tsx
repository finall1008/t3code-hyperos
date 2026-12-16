import { useAtomValue } from "@effect/atom-react";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { Atom } from "effect/reactivity";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useRef } from "react";
import { View } from "react-native";

import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { Toast } from "../../components/ui/Toast";
import { useToolbarLayout } from "../../components/ui/useToolbarLayout";
import type { MessageResolver } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentProjects } from "../../state/projects";
import { environmentThreadShells } from "../../state/threads";
import {
  cancelAndroidPinnedAgentActivity,
  subscribeAndroidPinnedThreadPaths,
  supportsAndroidPinnedIsland,
  syncAndroidPinnedAgentActivity,
} from "./androidNotifications";
import { subscribeAgentNotificationThreadOnScreen } from "./notificationNavigation";
import {
  buildPinnedIslandPayload,
  PINNED_ISLAND_TERMINAL_TTL_MS,
  threadIslandPath,
} from "./pinnedIslandPayload";
import {
  clearPinnedIslandFeedback,
  pinnedIslandFeedbackAtom,
  pinnedIslandPathsAtom,
  syncPinnedIslandPathsFromNative,
  unpinIslandPath,
} from "./pinnedIslandThreads";

const payloadAtoms = new Map<string, ReturnType<typeof makePayloadAtom>>();

function makePayloadAtom(resolve: MessageResolver) {
  return Atom.make((get) => {
    const pinnedPaths = get(pinnedIslandPathsAtom);
    if (pinnedPaths.length === 0) return null;

    const threads = get(environmentThreadShells.threadShellsAtom);
    const projects = get(environmentProjects.projectsAtom);
    const projectTitlesByKey = new Map<string, string>();
    for (const project of projects) {
      projectTitlesByKey.set(`${project.environmentId}:${project.id}`, project.title);
    }

    return buildPinnedIslandPayload({
      pinnedPaths,
      threads,
      projectTitlesByKey,
      resolve,
    });
  }).pipe(Atom.withEquality((a, b) => JSON.stringify(a) === JSON.stringify(b)));
}

function payloadAtomForLocale(locale: string, resolve: MessageResolver) {
  let atom = payloadAtoms.get(locale);
  if (atom === undefined) {
    atom = makePayloadAtom(resolve);
    payloadAtoms.set(locale, atom);
  }
  return atom;
}

function maybeAutoUnpinCompletedThreadOnOpen(path: string | null): void {
  if (!path || !supportsAndroidPinnedIsland()) return;
  const pinnedPaths = appAtomRegistry.get(pinnedIslandPathsAtom);
  if (!pinnedPaths.includes(path)) return;

  const thread = appAtomRegistry
    .get(environmentThreadShells.threadShellsAtom)
    .find((row) => threadIslandPath(row.environmentId, row.id) === path);
  if (!thread) return;

  if (resolveThreadListStatus(thread) === "ready") {
    unpinIslandPath(path);
  }
}

function PinnedIslandFeedbackBanner(props: {
  readonly message: string;
  readonly description?: string;
}) {
  const { paddingTop, height, paddingBottom } = useToolbarLayout();
  return (
    <View
      pointerEvents="none"
      className="absolute z-[100]"
      style={{ top: paddingTop + height + paddingBottom + 8, left: 16, right: 16 }}
    >
      <Toast
        message={props.message}
        description={props.description}
        singleLine={props.description === undefined}
      />
    </View>
  );
}

export function PinnedIslandCoordinator() {
  const supported = supportsAndroidPinnedIsland();
  const gt = useGT();
  const locale = useLocale();
  const resolve = useMessages();
  const pinnedPaths = useAtomValue(pinnedIslandPathsAtom);
  const feedback = useAtomValue(pinnedIslandFeedbackAtom);
  const payload = useAtomValue(payloadAtomForLocale(locale, resolve));
  const terminalStateRef = useRef<{ readonly key: string; readonly expiresAt: number } | null>(
    null,
  );
  const lastPublishedRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-dismisses transient Super Island toggle toast after 2.6 seconds
  useEffect(() => {
    if (feedback === null) return;
    const timer = setTimeout(() => {
      clearPinnedIslandFeedback(feedback.id);
    }, 2_600);
    return () => clearTimeout(timer);
  }, [feedback]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to native Dismiss/Clear events and route changes to keep pinned island state synchronized
  useEffect(() => {
    if (!supported) return;
    const unsubscribeNative = subscribeAndroidPinnedThreadPaths((paths) => {
      syncPinnedIslandPathsFromNative(paths);
    });
    const unsubscribeNavigation = subscribeAgentNotificationThreadOnScreen((path) => {
      maybeAutoUnpinCompletedThreadOnOpen(path);
    });
    return () => {
      unsubscribeNative();
      unsubscribeNavigation();
    };
  }, [supported]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes on-demand pinned thread state to the native Android promoted Live Update notification
  useEffect(() => {
    if (!supported) return;
    if (pinnedPaths.length === 0 || payload === null) {
      terminalStateRef.current = null;
      if (lastPublishedRef.current !== null) {
        lastPublishedRef.current = null;
        if (pinnedPaths.length === 0) {
          cancelAndroidPinnedAgentActivity();
        }
      }
      return;
    }

    const data: Record<string, string> = { ...payload.data };
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;

    if (!payload.active) {
      const terminalKey = JSON.stringify(payload.data);
      const existing = terminalStateRef.current;
      const expiresAt =
        existing !== null && existing.key === terminalKey
          ? existing.expiresAt
          : Date.now() + PINNED_ISLAND_TERMINAL_TTL_MS;
      terminalStateRef.current = { key: terminalKey, expiresAt };
      data.activity_expires_at = String(expiresAt);

      const remainingMs = Math.max(0, expiresAt - Date.now());
      expiryTimer = setTimeout(() => {
        if (terminalStateRef.current?.key === terminalKey) {
          for (const path of payload.matchedPaths) {
            unpinIslandPath(path);
          }
        }
      }, remainingMs);
    } else {
      terminalStateRef.current = null;
    }

    const serialized = JSON.stringify(data);
    if (serialized !== lastPublishedRef.current) {
      lastPublishedRef.current = serialized;
      syncAndroidPinnedAgentActivity(data);
    }

    return () => {
      if (expiryTimer !== null) clearTimeout(expiryTimer);
    };
  }, [supported, pinnedPaths.length, payload]);

  if (feedback === null) return null;
  return (
    <OverlayPortal>
      <PinnedIslandFeedbackBanner
        message={
          feedback.kind === "pinned" ? gt`Pinned to Super Island` : gt`Removed from Super Island`
        }
        description={
          feedback.kind === "pinned" ? gt`Shows at the top after you leave the app` : undefined
        }
      />
    </OverlayPortal>
  );
}
