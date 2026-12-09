import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export interface T3UsageBridgeRefreshRequestEvent {
  readonly requestId: string;
}

interface T3UsageBridgeNativeModule {
  isEnabled(): boolean;
  setEnabled(enabled: boolean): void;
  isBridgeInstalled(): boolean;
  getLastPublishedAt(): number;
  publishSnapshot(json: string, notify: boolean): void;
  completeRefresh(requestId: string, json: string | null): void;
  addListener(
    eventName: "onRefreshRequested",
    listener: (event: T3UsageBridgeRefreshRequestEvent) => void,
  ): { remove: () => void };
}

function getNativeModule(): T3UsageBridgeNativeModule | null {
  if (Platform.OS !== "android") return null;
  return requireOptionalNativeModule<T3UsageBridgeNativeModule>("T3UsageBridge");
}

export function isT3UsageBridgeAvailable(): boolean {
  return getNativeModule() !== null;
}

export function isT3UsageBridgeEnabled(): boolean {
  return getNativeModule()?.isEnabled() ?? false;
}

export function setT3UsageBridgeEnabled(enabled: boolean): void {
  getNativeModule()?.setEnabled(enabled);
}

export function isRearCardBridgeInstalled(): boolean {
  return getNativeModule()?.isBridgeInstalled() ?? false;
}

export function getT3UsageBridgeLastPublishedAt(): number {
  return getNativeModule()?.getLastPublishedAt() ?? 0;
}

export function publishRearCardUsageSnapshot(json: string, notify: boolean): void {
  getNativeModule()?.publishSnapshot(json, notify);
}

export function completeRearCardUsageRefresh(requestId: string, json: string | null): void {
  getNativeModule()?.completeRefresh(requestId, json);
}

export function subscribeRearCardUsageRefreshRequests(
  listener: (event: T3UsageBridgeRefreshRequestEvent) => void,
): () => void {
  const native = getNativeModule();
  if (!native) return () => {};
  const subscription = native.addListener("onRefreshRequested", listener);
  return () => {
    subscription.remove();
  };
}
