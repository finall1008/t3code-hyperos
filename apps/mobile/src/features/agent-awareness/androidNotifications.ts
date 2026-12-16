import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import { Linking, Platform } from "react-native";

interface AndroidAgentNotifications {
  configure(deviceId: string, userId: string, scheme: string, ongoingEnabled: boolean): void;
  clear(): void;
  setThreadOnScreen?(path: string | null): void;
  openLiveUpdateSettings?(): boolean;
  showShowcaseActivity?(scheme: string, data: Record<string, string>): void;
  canPostPromotedNotifications?(): boolean;
  getPinnedThreadPaths?(): string[];
  setPinnedThreadPaths?(paths: string[]): void;
  syncPinnedActivity?(scheme: string, data: Record<string, string>): void;
  cancelPinnedActivity?(): void;
  ensurePinnedForegroundService?(): void;
  addListener?(
    eventName: "onPinnedThreadsChanged" | "onPinnedIslandKeepalive",
    listener: (event?: { readonly paths?: ReadonlyArray<string> }) => void,
  ): { remove(): void };
}

const native =
  Platform.OS === "android"
    ? requireOptionalNativeModule<AndroidAgentNotifications>("T3AgentNotifications")
    : null;

export function supportsAndroidAgentNotifications(): boolean {
  return typeof native?.configure === "function" && typeof native?.clear === "function";
}

export function supportsAndroidPinnedIsland(): boolean {
  return (
    Platform.OS === "android" &&
    typeof native?.setPinnedThreadPaths === "function" &&
    typeof native?.syncPinnedActivity === "function"
  );
}

function appScheme(): string {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? "t3code";
}

export function configureAndroidAgentNotifications(
  deviceId: string,
  userId: string,
  ongoingEnabled: boolean,
): void {
  native?.configure?.(deviceId, userId, appScheme(), ongoingEnabled);
}

export function showAndroidShowcaseAgentActivity(data: Record<string, string>): boolean {
  if (!native?.showShowcaseActivity) return false;
  native.showShowcaseActivity(appScheme(), data);
  return true;
}

export function clearAndroidAgentNotifications(): void {
  native?.clear?.();
}

export function setAndroidThreadOnScreen(path: string | null): void {
  native?.setThreadOnScreen?.(path);
}

export function canPostAndroidPromotedNotifications(): boolean {
  return native?.canPostPromotedNotifications?.() === true;
}

export function getAndroidPinnedThreadPaths(): ReadonlyArray<string> {
  return native?.getPinnedThreadPaths?.() ?? [];
}

export function setAndroidPinnedThreadPaths(paths: ReadonlyArray<string>): void {
  native?.setPinnedThreadPaths?.([...paths]);
}

export function syncAndroidPinnedAgentActivity(data: Record<string, string>): void {
  native?.syncPinnedActivity?.(appScheme(), data);
}

export function cancelAndroidPinnedAgentActivity(): void {
  native?.cancelPinnedActivity?.();
}

export function ensureAndroidPinnedForegroundService(): void {
  native?.ensurePinnedForegroundService?.();
}

export function subscribeAndroidPinnedThreadPaths(
  listener: (paths: ReadonlyArray<string>) => void,
): () => void {
  const subscription = native?.addListener?.("onPinnedThreadsChanged", (event) => {
    listener(Array.isArray(event?.paths) ? event.paths : []);
  });
  return () => {
    subscription?.remove();
  };
}

export function subscribeAndroidPinnedIslandKeepalive(listener: () => void): () => void {
  const subscription = native?.addListener?.("onPinnedIslandKeepalive", () => {
    listener();
  });
  return () => {
    subscription?.remove();
  };
}

export function supportsAndroidLiveUpdateSettings(): boolean {
  return Platform.OS === "android" && Number(Platform.Version) >= 36;
}

export async function openAndroidLiveUpdateSettings(): Promise<void> {
  if (!native?.openLiveUpdateSettings?.()) {
    await Linking.openSettings();
  }
}
