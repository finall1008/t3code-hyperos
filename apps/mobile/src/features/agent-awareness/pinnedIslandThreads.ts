import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import * as Notifications from "expo-notifications";
import { msg } from "gt-react-native";
import { Linking } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  canPostAndroidPromotedNotifications,
  cancelAndroidPinnedAgentActivity,
  getAndroidPinnedThreadPaths,
  openAndroidLiveUpdateSettings,
  setAndroidPinnedThreadPaths,
  supportsAndroidLiveUpdateSettings,
  supportsAndroidPinnedIsland,
} from "./androidNotifications";
import { sanitizePinnedIslandPaths, threadIslandPath } from "./pinnedIslandPayload";

export interface PinnedIslandFeedback {
  readonly id: number;
  readonly kind: "pinned" | "unpinned";
}

let nextFeedbackId = 0;

export const pinnedIslandPathsAtom = Atom.make<ReadonlyArray<string>>(
  supportsAndroidPinnedIsland() ? sanitizePinnedIslandPaths(getAndroidPinnedThreadPaths()) : [],
).pipe(Atom.keepAlive, Atom.withLabel("mobile-pinned-island-paths"));

export const pinnedIslandFeedbackAtom = Atom.make<PinnedIslandFeedback | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-pinned-island-feedback"),
);

export function clearPinnedIslandFeedback(id?: number): void {
  const current = appAtomRegistry.get(pinnedIslandFeedbackAtom);
  if (current === null) return;
  if (id !== undefined && current.id !== id) return;
  appAtomRegistry.set(pinnedIslandFeedbackAtom, null);
}

function reportPinnedIslandFeedback(kind: PinnedIslandFeedback["kind"]): void {
  nextFeedbackId += 1;
  appAtomRegistry.set(pinnedIslandFeedbackAtom, { id: nextFeedbackId, kind });
}

export function isThreadPinnedToIsland(
  paths: ReadonlyArray<string>,
  environmentId: EnvironmentId | string,
  threadId: ThreadId | string,
): boolean {
  return paths.includes(threadIslandPath(environmentId, threadId));
}

export function syncPinnedIslandPathsFromNative(paths: ReadonlyArray<string>): void {
  const next = sanitizePinnedIslandPaths(paths);
  const current = appAtomRegistry.get(pinnedIslandPathsAtom);
  if (current.length === next.length && current.every((item, index) => item === next[index])) {
    return;
  }
  appAtomRegistry.set(pinnedIslandPathsAtom, next);
}

function pinThreadToIsland(
  environmentId: EnvironmentId | string,
  threadId: ThreadId | string,
): void {
  const path = threadIslandPath(environmentId, threadId);
  const current = appAtomRegistry.get(pinnedIslandPathsAtom);
  const next = sanitizePinnedIslandPaths([path, ...current.filter((item) => item !== path)]);
  appAtomRegistry.set(pinnedIslandPathsAtom, next);
  setAndroidPinnedThreadPaths(next);
}

export function unpinIslandPath(path: string): void {
  const current = appAtomRegistry.get(pinnedIslandPathsAtom);
  const next = current.filter((item) => item !== path);
  if (next.length === current.length) return;
  appAtomRegistry.set(pinnedIslandPathsAtom, next);
  if (next.length === 0) {
    cancelAndroidPinnedAgentActivity();
  } else {
    setAndroidPinnedThreadPaths(next);
  }
}

export function clearPinnedIslandThreads(): void {
  appAtomRegistry.set(pinnedIslandPathsAtom, []);
  cancelAndroidPinnedAgentActivity();
}

let promptedLiveUpdateSettings = false;

export async function toggleThreadOnSuperIsland(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id">,
): Promise<boolean> {
  if (!supportsAndroidPinnedIsland()) return false;
  const current = appAtomRegistry.get(pinnedIslandPathsAtom);
  if (isThreadPinnedToIsland(current, thread.environmentId, thread.id)) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    unpinIslandPath(threadIslandPath(thread.environmentId, thread.id));
    reportPinnedIslandFeedback("unpinned");
    return false;
  }

  let permissions = await Notifications.getPermissionsAsync();
  if (!permissions.granted) {
    permissions = await Notifications.requestPermissionsAsync();
  }
  if (!permissions.granted) {
    Dialog.alert(
      m(msg("Notification permission needed")),
      m(msg("Enable notifications in system Settings to pin a thread to Super Island.")),
      [
        { text: m(msg("Cancel")), style: "cancel" },
        { text: m(msg("Open Settings")), onPress: () => void Linking.openSettings() },
      ],
    );
    return false;
  }

  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  pinThreadToIsland(thread.environmentId, thread.id);

  if (
    supportsAndroidLiveUpdateSettings() &&
    !canPostAndroidPromotedNotifications() &&
    !promptedLiveUpdateSettings
  ) {
    promptedLiveUpdateSettings = true;
    Dialog.alert(
      m(msg("Enable Live Updates for Super Island")),
      m(
        msg(
          "This thread is pinned as a notification. Allow Live Updates in system Settings to show it on Super Island.",
        ),
      ),
      [
        { text: m(msg("Later")), style: "cancel" },
        {
          text: m(msg("Open Settings")),
          onPress: () => {
            void openAndroidLiveUpdateSettings();
          },
        },
      ],
    );
  } else {
    reportPinnedIslandFeedback("pinned");
  }
  return true;
}
