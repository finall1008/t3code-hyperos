import { NativeThemeHost } from "./NativeThemeHost.android";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";

import { msg, useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { m } from "../../i18n/messages";
import { HyperDialogView } from "../../native/HyperOS.android";
import type { Alert, AlertButton } from "react-native";
import type { ConfirmDialogRequest, TextInputDialogRequest } from "./Dialog.types";

export type { ConfirmDialogRequest, TextInputDialogRequest } from "./Dialog.types";

type AlertRequest = {
  readonly choiceList?: boolean;
  readonly title: Parameters<typeof Alert.alert>[0];
  readonly message: Parameters<typeof Alert.alert>[1];
  readonly buttons: Parameters<typeof Alert.alert>[2];
  readonly options: Parameters<typeof Alert.alert>[3];
};

type DialogRequest =
  | { readonly kind: "alert"; readonly request: AlertRequest }
  | { readonly kind: "confirm"; readonly request: ConfirmDialogRequest }
  | { readonly kind: "text-input"; readonly request: TextInputDialogRequest };

type PresentedDialog = DialogRequest & { readonly id: number };

// App services raise dialogs before the root mounts, so the request lives in
// the module and the Host renders whatever is current. One dialog shows at a
// time: a new request replaces the presented one.
let presented: PresentedDialog | null = null;
let nextPresentationId = 0;
const listeners = new Set<() => void>();

function setPresented(next: PresentedDialog | null) {
  presented = next;
  for (const listener of listeners) listener();
}

function submitRequest(dialog: DialogRequest) {
  const replaced = presented;
  setPresented({ ...dialog, id: ++nextPresentationId });
  // A replaced dialog closed without an answer, which its owner hears as a dismissal.
  if (replaced) closeUnanswered(replaced);
}

function closeUnanswered(dialog: DialogRequest) {
  if (dialog.kind === "alert") dialog.request.options?.onDismiss?.();
  else dialog.request.onCancel?.();
}

/** Closes the dialog only if it is still the one the action came from. */
function dismiss(id: number) {
  if (presented?.id !== id) return false;
  setPresented(null);
  return true;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getPresented() {
  return presented;
}

export function alert(...[title, message, buttons, options]: Parameters<typeof Alert.alert>): void {
  const actions = buttons?.length ? buttons.slice(0, 3) : [{ text: m(msg("OK")) }];
  const normalized = actions.map((action, index) =>
    index === actions.length - 1 ? { ...action, text: action.text || m(msg("OK")) } : action,
  );
  submitRequest({
    kind: "alert",
    request: { title, message, buttons: normalized, options },
  });
}

export function choose(title: string, choices: readonly AlertButton[]): void {
  submitRequest({
    kind: "alert",
    request: {
      title,
      message: undefined,
      choiceList: true,
      buttons: [...choices, { text: m(msg("Cancel")), style: "cancel" }],
      options: { cancelable: true },
    },
  });
}

export function confirm(request: ConfirmDialogRequest): void {
  submitRequest({ kind: "confirm", request });
}

export function prompt(request: TextInputDialogRequest): void {
  submitRequest({ kind: "text-input", request });
}

export function Host() {
  const gt = useGT();
  const presented = useSyncExternalStore(subscribe, getPresented, getPresented);

  const handleCancel = () => {
    if (!presented || !dismiss(presented.id)) return;
    closeUnanswered(presented);
  };

  const handleConfirm = (inputValue: string) => {
    if (!presented || !dismiss(presented.id)) return;
    if (presented.kind === "confirm") {
      presented.request.onConfirm();
    } else if (presented.kind === "text-input") {
      presented.request.onConfirm(inputValue);
    }
  };

  if (!presented) return null;

  // TeakUI's Miuix dialog carries every kind: alerts, confirmations, and text prompts.
  if (presented.kind === "alert") {
    const buttons = presented.request.buttons ?? [{ text: gt`OK` }];
    return (
      <HyperDialogPresentation
        key={presented.id}
        title={presented.request.title ?? ""}
        message={presented.request.message ?? undefined}
        actions={buttons.map((button) => ({
          text: button.text ?? gt`OK`,
          style: button.style ?? "default",
        }))}
        onAction={(index) => {
          dismiss(presented.id);
          buttons[index]?.onPress?.();
        }}
        onDismiss={() => {
          if (presented.request.options?.cancelable === false) return;
          handleCancel();
        }}
      />
    );
  }

  const request = presented.request;
  const input =
    presented.kind === "text-input"
      ? { value: presented.request.initialValue, placeholder: presented.request.placeholder }
      : undefined;
  return (
    <HyperDialogPresentation
      key={presented.id}
      title={request.title}
      message={request.message ?? undefined}
      actions={[
        { text: request.cancelText ?? gt`Cancel`, style: "cancel" },
        {
          text: request.confirmText,
          style: "destructive" in request && request.destructive ? "destructive" : "default",
        },
      ]}
      {...(input ? { input } : {})}
      onAction={(index, value) =>
        index === 0 ? handleCancel() : handleConfirm(value ?? input?.value ?? "")
      }
      onDismiss={handleCancel}
    />
  );
}

function HyperDialogPresentation(props: {
  readonly title: string;
  readonly message?: string;
  readonly actions: ReadonlyArray<{ readonly text: string; readonly style: string }>;
  readonly input?: { readonly value: string; readonly placeholder?: string };
  readonly onAction: (index: number, value: string | undefined) => void;
  readonly onDismiss: () => void;
}) {
  const { themeAppearance } = useAppearancePreferences();
  return (
    <NativeThemeHost ignoreSafeAreaKeyboardInsets style={{ height: 0, width: 0 }}>
      <HyperDialogView
        style={{ height: 0, width: 0 }}
        show
        title={props.title}
        {...(props.message ? { message: props.message } : {})}
        {...(props.input
          ? {
              inputValue: props.input.value,
              ...(props.input.placeholder ? { inputPlaceholder: props.input.placeholder } : {}),
            }
          : {})}
        actions={props.actions}
        dark={themeAppearance === "dark"}
        onAction={(event) => props.onAction(event.nativeEvent.index, event.nativeEvent.value)}
        onDismiss={props.onDismiss}
      />
    </NativeThemeHost>
  );
}
