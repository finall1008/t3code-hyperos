import type { DesktopMacosCustomSnoozeInput } from "@t3tools/contracts/ipc";
import { create } from "zustand";

import { shouldUseMacosNativeCustomSnooze } from "../lib/macosNativeUi";

export type SnoozeChoice = { readonly snoozedUntil: string };
type Request = { readonly resolve: (choice: SnoozeChoice | null) => void };

export const useCustomSnoozeRequest = create<{ request: Request | null }>(() => ({
  request: null,
}));

function requestWebCustomSnooze(): Promise<SnoozeChoice | null> {
  useCustomSnoozeRequest.getState().request?.resolve(null);
  return new Promise((resolve) => useCustomSnoozeRequest.setState({ request: { resolve } }));
}

export function requestCustomSnooze(
  input?: DesktopMacosCustomSnoozeInput,
): Promise<SnoozeChoice | null> {
  const showNativeCustomSnooze = window.desktopBridge?.macosNativeUi?.showCustomSnooze;
  if (shouldUseMacosNativeCustomSnooze() && showNativeCustomSnooze) {
    return showNativeCustomSnooze(input).catch(() => requestWebCustomSnooze());
  }
  return requestWebCustomSnooze();
}

export function finishCustomSnooze(choice: SnoozeChoice | null) {
  const request = useCustomSnoozeRequest.getState().request;
  useCustomSnoozeRequest.setState({ request: null });
  request?.resolve(choice);
}
