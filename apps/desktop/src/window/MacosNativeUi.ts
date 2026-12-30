import * as NodeNet from "node:net";

import {
  DEFAULT_MACOS_NATIVE_UI_PREFERENCES,
  DesktopMacosGlassMaterialSchema,
  DesktopMacosNativeUiPreferencesSchema,
  DesktopMacosSidebarStyleSchema,
  type ContextMenuItem,
  type ContextMenuSource,
  type DesktopMacosColorPickerInput,
  type DesktopMacosCustomSnoozeInput,
  type DesktopMacosCustomSnoozeResult,
  type DesktopMacosHudToastInput,
  type DesktopMacosMenuBarState,
  type DesktopMacosNativeUiCapabilities,
  type DesktopMacosNativeUiEvent,
  type DesktopMacosNativeUiPreferences,
  type DesktopMacosQuickLookInput,
  type DesktopMacosShareInput,
  type DesktopMacosThreadDetailsOverlay,
  type DesktopMacosTitlebarControlsOverlay,
} from "@t3tools/contracts/ipc";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";

export interface MacosNativeMenuInput {
  readonly items: readonly ContextMenuItem[];
  readonly position?: { readonly x: number; readonly y: number } | undefined;
  readonly source?: ContextMenuSource | undefined;
}

export interface MacosNativeAlertSheetInput {
  readonly message: string;
  readonly detail?: string | undefined;
  readonly destructive?: boolean | undefined;
  readonly initialFocus?: "confirm" | "cancel" | undefined;
  readonly confirmLabel?: string | undefined;
  readonly cancelLabel?: string | undefined;
  readonly iconSymbol?: string | undefined;
}

export type MacosControlCenterTab = "appearance" | "interactions" | "inventory";

export class MacosNativeUiLoadError extends Schema.TaggedError<MacosNativeUiLoadError>()(
  "MacosNativeUiLoadError",
  {
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to load macOS Native UI helper at ${this.path}.`;
  }
}

export class MacosNativeUiCommandError extends Schema.TaggedError<MacosNativeUiCommandError>()(
  "MacosNativeUiCommandError",
  {
    command: Schema.String,
    reason: Schema.String,
  },
) {
  override get message(): string {
    return `macOS Native UI command "${this.command}" failed: ${this.reason}`;
  }
}

interface NativeUiApi {
  readonly capabilities: () => number;
  readonly osVersion: () => string;
  readonly init: () => number;
  readonly command: (contentViewPtr: bigint, json: string) => number;
  readonly shutdown: () => void;
}

interface PendingRequest {
  readonly command: string;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: MacosNativeUiCommandError) => void;
}

const FFI_LIBRARY_KEY = "t3-macos-native-ui";
const OS_VERSION_BUFFER_SIZE = 128;
const PREFERENCES_FILENAME = "macos-native-ui.json";
const DEFAULT_REQUEST_TIMEOUT = Duration.minutes(10);
const DEFAULT_TITLEBAR_CONTROLS_SLOT_ID = "primary";

function resolveTitlebarControlsSlotId(slotId: string | undefined): string {
  const trimmed = slotId?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_TITLEBAR_CONTROLS_SLOT_ID;
}

const encodePreferencesJson = Schema.encodeEffect(
  Schema.fromJsonString(DesktopMacosNativeUiPreferencesSchema),
);
const encodeCommandJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const DEFAULT_CAPABILITIES: DesktopMacosNativeUiCapabilities = {
  available: false,
  swiftUi: false,
  liquidGlass: false,
  interactiveGlass: false,
  quickLook: false,
  colorSampler: false,
  statusItem: false,
  haptics: false,
  osVersion: "",
};

const isGlassMaterial = Schema.is(DesktopMacosGlassMaterialSchema);
const isSidebarStyle = Schema.is(DesktopMacosSidebarStyleSchema);

const { logInfo, logWarning } = makeComponentLogger("macos-native-ui");

function readNativeContentViewPointer(window: Electron.BrowserWindow | null | undefined): bigint {
  if (!window || window.isDestroyed()) return 0n;
  const buffer = window.getNativeWindowHandle();
  if (buffer.length === 8) return buffer.readBigUInt64LE(0);
  if (buffer.length === 4) return BigInt(buffer.readUInt32LE(0));
  return 0n;
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function normalizePreferences(
  raw: unknown,
  base: DesktopMacosNativeUiPreferences = DEFAULT_MACOS_NATIVE_UI_PREFERENCES,
): DesktopMacosNativeUiPreferences {
  if (typeof raw !== "object" || raw === null) {
    return base;
  }
  const obj = raw as Record<string, unknown>;
  const boolOr = (key: keyof DesktopMacosNativeUiPreferences, fallback: boolean): boolean =>
    typeof obj[key] === "boolean" ? obj[key] : fallback;

  return {
    glassMaterial: isGlassMaterial(obj.glassMaterial) ? obj.glassMaterial : base.glassMaterial,
    sidebarStyle: isSidebarStyle(obj.sidebarStyle) ? obj.sidebarStyle : base.sidebarStyle,
    tintStrength: clampNumber(obj.tintStrength, base.tintStrength, 0, 1),
    cornerRadius: clampNumber(obj.cornerRadius, base.cornerRadius, 0, 32),
    interactiveGlass: boolOr("interactiveGlass", base.interactiveGlass),
    nativeContextMenus: boolOr("nativeContextMenus", base.nativeContextMenus),
    nativeDropdownMenus: boolOr("nativeDropdownMenus", base.nativeDropdownMenus),
    nativeConfirmSheets: boolOr("nativeConfirmSheets", base.nativeConfirmSheets),
    nativeCustomSnooze: boolOr("nativeCustomSnooze", base.nativeCustomSnooze),
    nativeHudToasts: boolOr("nativeHudToasts", base.nativeHudToasts),
    nativeMenuBarItem: boolOr("nativeMenuBarItem", base.nativeMenuBarItem),
    hapticsEnabled: boolOr("hapticsEnabled", base.hapticsEnabled),
    nativeTitlebarControls: boolOr("nativeTitlebarControls", base.nativeTitlebarControls),
    nativeThreadDetailsCard: boolOr("nativeThreadDetailsCard", base.nativeThreadDetailsCard),
    composerLiquidGlass: boolOr("composerLiquidGlass", base.composerLiquidGlass),
  };
}

function parseCapabilities(flags: number, osVersion: string): DesktopMacosNativeUiCapabilities {
  return {
    available: (flags & 1) !== 0,
    swiftUi: (flags & 2) !== 0,
    liquidGlass: (flags & 4) !== 0,
    interactiveGlass: (flags & 8) !== 0,
    quickLook: (flags & 16) !== 0,
    colorSampler: (flags & 32) !== 0,
    statusItem: (flags & 64) !== 0,
    haptics: (flags & 128) !== 0,
    osVersion,
  };
}

function extractSelectedMenuId(result: unknown): Option.Option<string> {
  if (typeof result === "string" && result.length > 0) {
    return Option.some(result);
  }
  if (typeof result === "object" && result !== null) {
    const record = result as Record<string, unknown>;
    if (typeof record.selectedId === "string" && record.selectedId.length > 0) {
      return Option.some(record.selectedId);
    }
    if (typeof record.id === "string" && record.id.length > 0) {
      return Option.some(record.id);
    }
  }
  return Option.none();
}

function extractConfirmed(result: unknown): boolean {
  if (typeof result === "boolean") return result;
  if (typeof result === "object" && result !== null) {
    const record = result as Record<string, unknown>;
    if (typeof record.confirmed === "boolean") return record.confirmed;
  }
  return false;
}

function extractCustomSnoozeResult(result: unknown): DesktopMacosCustomSnoozeResult {
  if (typeof result === "object" && result !== null) {
    const record = result as Record<string, unknown>;
    if (typeof record.snoozedUntil === "string" && record.snoozedUntil.length > 0) {
      return { snoozedUntil: record.snoozedUntil };
    }
  }
  return null;
}

function extractColorHex(result: unknown): string | null {
  if (typeof result === "string" && result.length > 0) return result;
  if (typeof result === "object" && result !== null) {
    const record = result as Record<string, unknown>;
    if (typeof record.hex === "string" && record.hex.length > 0) return record.hex;
    if (typeof record.color === "string" && record.color.length > 0) return record.color;
  }
  return null;
}

function extractBooleanResult(result: unknown): boolean {
  if (typeof result === "boolean") return result;
  if (typeof result === "object" && result !== null) {
    const record = result as Record<string, unknown>;
    if (typeof record.shown === "boolean") return record.shown;
    if (typeof record.ok === "boolean") return record.ok;
    if (typeof record.shared === "boolean") return record.shared;
  }
  return false;
}

async function loadNativeUiApi(dylibPath: string): Promise<NativeUiApi> {
  const { DataType, load, open } = await import("ffi-rs");
  open({ library: FFI_LIBRARY_KEY, path: dylibPath });

  return {
    capabilities: () =>
      load({
        library: FFI_LIBRARY_KEY,
        funcName: "t3_macui_capabilities",
        retType: DataType.I32,
        paramsType: [],
        paramsValue: [],
      }),
    osVersion: () => {
      try {
        const buffer = Buffer.alloc(OS_VERSION_BUFFER_SIZE);
        const written = load({
          library: FFI_LIBRARY_KEY,
          funcName: "t3_macui_os_version",
          retType: DataType.I32,
          paramsType: [DataType.U8Array, DataType.I32],
          paramsValue: [buffer, buffer.length],
        });
        if (written <= 0) return "";
        const limit = Math.min(written, buffer.length);
        const nul = buffer.indexOf(0);
        const end = nul >= 0 && nul < limit ? nul : limit;
        return buffer.toString("utf8", 0, end);
      } catch {
        return "";
      }
    },
    init: () =>
      load({
        library: FFI_LIBRARY_KEY,
        funcName: "t3_macui_init",
        retType: DataType.I32,
        paramsType: [],
        paramsValue: [],
      }),
    command: (contentViewPtr, json) =>
      load({
        library: FFI_LIBRARY_KEY,
        funcName: "t3_macui_command",
        retType: DataType.I32,
        paramsType: [DataType.BigInt, DataType.String],
        paramsValue: [contentViewPtr, json],
      }),
    shutdown: () => {
      try {
        load({
          library: FFI_LIBRARY_KEY,
          funcName: "t3_macui_shutdown",
          retType: DataType.Void,
          paramsType: [],
          paramsValue: [],
        });
      } catch {}
    },
  };
}

export class MacosNativeUi extends Context.Service<
  MacosNativeUi,
  {
    readonly capabilities: DesktopMacosNativeUiCapabilities;
    readonly getPreferences: Effect.Effect<DesktopMacosNativeUiPreferences>;
    readonly setPreferences: (
      partial: Partial<DesktopMacosNativeUiPreferences>,
    ) => Effect.Effect<DesktopMacosNativeUiPreferences>;
    readonly setAppearance: (isDark: boolean) => Effect.Effect<void>;
    readonly showNativeMenu: (
      window: Electron.BrowserWindow,
      input: MacosNativeMenuInput,
    ) => Effect.Effect<Option.Option<string>, MacosNativeUiCommandError>;
    readonly showAlertSheet: (
      window: Electron.BrowserWindow,
      input: MacosNativeAlertSheetInput,
    ) => Effect.Effect<boolean, MacosNativeUiCommandError>;
    readonly showCustomSnooze: (
      window: Electron.BrowserWindow,
      input?: DesktopMacosCustomSnoozeInput,
    ) => Effect.Effect<DesktopMacosCustomSnoozeResult>;
    readonly showHudToast: (
      window: Electron.BrowserWindow | null,
      input: DesktopMacosHudToastInput,
    ) => Effect.Effect<void>;
    readonly pickColor: (
      window: Electron.BrowserWindow | null,
      input?: DesktopMacosColorPickerInput,
    ) => Effect.Effect<string | null>;
    readonly showQuickLook: (
      window: Electron.BrowserWindow | null,
      input: DesktopMacosQuickLookInput,
    ) => Effect.Effect<boolean>;
    readonly showSharePicker: (
      window: Electron.BrowserWindow,
      input: DesktopMacosShareInput,
    ) => Effect.Effect<boolean>;
    readonly openControlCenter: (
      window: Electron.BrowserWindow | null,
      tab?: MacosControlCenterTab,
    ) => Effect.Effect<void>;
    readonly updateMenuBarState: (
      window: Electron.BrowserWindow | null,
      state: DesktopMacosMenuBarState,
    ) => Effect.Effect<void>;
    readonly updateTitlebarControlsOverlay: (
      window: Electron.BrowserWindow,
      state: DesktopMacosTitlebarControlsOverlay,
    ) => Effect.Effect<void>;
    readonly updateThreadDetailsOverlay: (
      window: Electron.BrowserWindow,
      state: DesktopMacosThreadDetailsOverlay,
    ) => Effect.Effect<void>;
    readonly reapplyZoom: (window: Electron.BrowserWindow) => Effect.Effect<void>;
    readonly subscribeEvents: (listener: (event: DesktopMacosNativeUiEvent) => void) => () => void;
    readonly shutdown: Effect.Effect<void>;
  }
>()("@t3tools/desktop/window/MacosNativeUi") {}

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const context = yield* Effect.context<FileSystem.FileSystem>();
  const runFork = Effect.runForkWith(context);

  const preferencesPath = environment.path.join(environment.stateDir, PREFERENCES_FILENAME);
  let preferences: DesktopMacosNativeUiPreferences = yield* fileSystem
    .readFileString(preferencesPath)
    .pipe(
      Effect.map((raw) => {
        try {
          return normalizePreferences(JSON.parse(raw), DEFAULT_MACOS_NATIVE_UI_PREFERENCES);
        } catch {
          return DEFAULT_MACOS_NATIVE_UI_PREFERENCES;
        }
      }),
      Effect.orElseSucceed(() => DEFAULT_MACOS_NATIVE_UI_PREFERENCES),
    );

  const persistPreferences = Effect.fn("MacosNativeUi.persistPreferences")(function* (
    next: DesktopMacosNativeUiPreferences,
  ) {
    yield* fileSystem.makeDirectory(environment.stateDir, { recursive: true }).pipe(Effect.ignore);
    const encoded = yield* encodePreferencesJson(next).pipe(Effect.orElseSucceed(() => null));
    if (encoded === null) return;
    yield* fileSystem.writeFileString(preferencesPath, `${encoded}\n`).pipe(
      Effect.catch((error) =>
        logWarning("failed to persist macOS Native UI preferences", {
          path: preferencesPath,
          cause: error,
        }),
      ),
    );
  });

  const eventListeners = new Set<(event: DesktopMacosNativeUiEvent) => void>();
  const pendingRequests = new Map<string, PendingRequest>();
  const windowOverlays = new WeakMap<
    Electron.BrowserWindow,
    {
      titlebarControls?: Map<string, DesktopMacosTitlebarControlsOverlay>;
      threadDetails?: DesktopMacosThreadDetailsOverlay;
    }
  >();
  let nextRequestId = 1;
  let api: NativeUiApi | null = null;
  let socket: NodeNet.Socket | null = null;
  let capabilities: DesktopMacosNativeUiCapabilities = DEFAULT_CAPABILITIES;
  let isShutDown = false;

  const emitEvent = (event: DesktopMacosNativeUiEvent) => {
    for (const listener of eventListeners) {
      try {
        listener(event);
      } catch {}
    }
  };

  const rejectAllPending = (reason: string) => {
    for (const [id, pending] of pendingRequests) {
      pending.reject(new MacosNativeUiCommandError({ command: pending.command, reason }));
      pendingRequests.delete(id);
    }
  };

  const handleNativeMessage = (rawLine: string) => {
    let message: unknown;
    try {
      message = JSON.parse(rawLine);
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null) return;
    const record = message as Record<string, unknown>;

    if (record.type === "response" && typeof record.id === "string") {
      const pending = pendingRequests.get(record.id);
      if (!pending) return;
      pendingRequests.delete(record.id);
      if (typeof record.error === "string" && record.error.length > 0) {
        pending.reject(
          new MacosNativeUiCommandError({ command: pending.command, reason: record.error }),
        );
      } else {
        pending.resolve(record.result);
      }
      return;
    }

    if (record.type === "event" && typeof record.event === "string") {
      const payload =
        typeof record.payload === "object" && record.payload !== null
          ? (record.payload as Record<string, unknown>)
          : {};

      switch (record.event) {
        case "preferences-changed": {
          const updated = normalizePreferences(payload, preferences);
          preferences = updated;
          runFork(persistPreferences(updated));
          emitEvent({ type: "preferences-changed", preferences: updated });
          break;
        }
        case "open-thread": {
          if (typeof payload.threadId === "string" && payload.threadId.length > 0) {
            emitEvent({ type: "open-thread", threadId: payload.threadId });
          }
          break;
        }
        case "open-settings": {
          emitEvent({ type: "open-settings" });
          break;
        }
        case "reveal-window": {
          emitEvent({ type: "reveal-window" });
          break;
        }
        case "new-thread": {
          emitEvent({ type: "new-thread" });
          break;
        }
        case "hud-action": {
          if (typeof payload.actionId === "string" && payload.actionId.length > 0) {
            emitEvent({ type: "hud-action", actionId: payload.actionId });
          }
          break;
        }
        case "color-changed": {
          if (typeof payload.hex === "string" && payload.hex.length > 0) {
            emitEvent({ type: "color-changed", hex: payload.hex });
          }
          break;
        }
        case "titlebar-control-action": {
          if (typeof payload.id === "string" && payload.id.length > 0) {
            const slotId =
              typeof payload.slotId === "string" && payload.slotId.trim().length > 0
                ? payload.slotId.trim()
                : undefined;
            emitEvent(
              slotId !== undefined
                ? { type: "titlebar-control-action", id: payload.id, slotId }
                : { type: "titlebar-control-action", id: payload.id },
            );
          }
          break;
        }
        case "thread-details-action": {
          if (typeof payload.actionId === "string" && payload.actionId.length > 0) {
            emitEvent({ type: "thread-details-action", actionId: payload.actionId });
          }
          break;
        }
        case "thread-details-context-menu": {
          if (
            typeof payload.x === "number" &&
            Number.isFinite(payload.x) &&
            typeof payload.y === "number" &&
            Number.isFinite(payload.y)
          ) {
            emitEvent({ type: "thread-details-context-menu", x: payload.x, y: payload.y });
          }
          break;
        }
      }
    }
  };

  const sendFireAndForget = (
    window: Electron.BrowserWindow | null,
    command: string,
    payload: unknown,
  ): boolean => {
    if (api === null || !capabilities.available || isShutDown) return false;
    const handle = readNativeContentViewPointer(window);
    const id = String(nextRequestId++);
    try {
      const status = api.command(handle, encodeCommandJson({ id, command, payload }));
      return status !== 0;
    } catch {
      return false;
    }
  };

  const sendRequest = (
    window: Electron.BrowserWindow | null,
    command: string,
    payload: unknown,
  ): Effect.Effect<unknown, MacosNativeUiCommandError> => {
    if (api === null || !capabilities.available || isShutDown) {
      return Effect.fail(new MacosNativeUiCommandError({ command, reason: "unavailable" }));
    }
    const nativeApi = api;
    return Effect.callback<unknown, MacosNativeUiCommandError>((resume) => {
      const id = String(nextRequestId++);
      const handle = readNativeContentViewPointer(window);

      pendingRequests.set(id, {
        command,
        resolve: (value) => resume(Effect.succeed(value)),
        reject: (error) => resume(Effect.fail(error)),
      });

      let status = 0;
      try {
        status = nativeApi.command(handle, encodeCommandJson({ id, command, payload }));
      } catch {
        status = 0;
      }

      if (status === 0 && pendingRequests.delete(id)) {
        resume(
          Effect.fail(new MacosNativeUiCommandError({ command, reason: "dispatch-rejected" })),
        );
      }

      return Effect.sync(() => {
        pendingRequests.delete(id);
      });
    }).pipe(
      Effect.timeoutOrElse({
        duration: DEFAULT_REQUEST_TIMEOUT,
        orElse: () => Effect.fail(new MacosNativeUiCommandError({ command, reason: "timeout" })),
      }),
    );
  };

  if (environment.platform === "darwin") {
    const candidatePath = environment.isPackaged
      ? environment.path.join(
          environment.resourcesPath,
          "macos-native-ui",
          "libt3_macos_native_ui.dylib",
        )
      : environment.path.join(
          environment.rootDir,
          "native",
          "macos-native-ui",
          "build",
          environment.processArch,
          "libt3_macos_native_ui.dylib",
        );

    const exists = yield* fileSystem.exists(candidatePath).pipe(Effect.orElseSucceed(() => false));
    if (exists) {
      const loaded = yield* Effect.tryPromise({
        try: () => loadNativeUiApi(candidatePath),
        catch: (cause) => new MacosNativeUiLoadError({ path: candidatePath, cause }),
      }).pipe(
        Effect.catch((error) =>
          logWarning("failed to load macOS Native UI helper", {
            path: error.path,
            cause: error.cause,
          }).pipe(Effect.as(null)),
        ),
      );
      if (loaded !== null) {
        const flags = loaded.capabilities();
        const osVersion = loaded.osVersion();
        const parsedCapabilities = parseCapabilities(flags, osVersion);
        if (parsedCapabilities.available) {
          const fd = loaded.init();
          if (fd >= 0) {
            api = loaded;
            capabilities = parsedCapabilities;
            let remainder = "";
            const nativeSocket = new NodeNet.Socket({ fd, readable: true, writable: false });
            // Never block Electron app shutdown on the native UI event pipe.
            nativeSocket.unref();
            nativeSocket.setEncoding("utf8");
            nativeSocket.on("data", (chunk: string) => {
              remainder += chunk;
              let newlineIndex = remainder.indexOf("\n");
              while (newlineIndex >= 0) {
                const line = remainder.slice(0, newlineIndex).trim();
                remainder = remainder.slice(newlineIndex + 1);
                if (line.length > 0) {
                  handleNativeMessage(line);
                }
                newlineIndex = remainder.indexOf("\n");
              }
            });
            nativeSocket.on("error", () => {
              nativeSocket.destroy();
              if (socket === nativeSocket) socket = null;
              rejectAllPending("socket-error");
            });
            nativeSocket.on("close", () => {
              if (socket === nativeSocket) socket = null;
              rejectAllPending("socket-closed");
            });
            socket = nativeSocket;
            sendFireAndForget(null, "sync-preferences", preferences);
            yield* logInfo("loaded macOS Native UI helper", {
              path: candidatePath,
              capabilities,
            });
          } else {
            yield* logWarning("macOS Native UI helper init returned invalid fd", {
              path: candidatePath,
              fd,
            });
          }
        }
      }
    }
  }

  const shutdown = Effect.sync(() => {
    if (isShutDown) return;
    isShutDown = true;
    rejectAllPending("shutdown");
    socket?.destroy();
    socket = null;
    if (api !== null) {
      api.shutdown();
      api = null;
    }
  });

  yield* Effect.addFinalizer(() => shutdown);

  return MacosNativeUi.of({
    capabilities,
    getPreferences: Effect.sync(() => preferences),
    setPreferences: Effect.fn("MacosNativeUi.setPreferences")(function* (partial) {
      const updated = normalizePreferences(partial, preferences);
      preferences = updated;
      yield* persistPreferences(updated);
      yield* Effect.sync(() => {
        sendFireAndForget(null, "sync-preferences", updated);
        emitEvent({ type: "preferences-changed", preferences: updated });
      });
      return updated;
    }),
    setAppearance: Effect.fn("MacosNativeUi.setAppearance")(function* (isDark) {
      yield* Effect.sync(() => {
        sendFireAndForget(null, "set-appearance", { isDark });
      });
    }),
    showNativeMenu: Effect.fn("MacosNativeUi.showNativeMenu")(function* (window, input) {
      const result = yield* sendRequest(window, "show-menu", {
        items: input.items,
        ...(input.position !== undefined ? { position: input.position } : {}),
        source: input.source ?? "mouse",
        zoomFactor: window.isDestroyed() ? 1 : window.webContents.getZoomFactor(),
      });
      return extractSelectedMenuId(result);
    }),
    showAlertSheet: Effect.fn("MacosNativeUi.showAlertSheet")(function* (window, input) {
      const result = yield* sendRequest(window, "show-alert-sheet", input);
      return extractConfirmed(result);
    }),
    showCustomSnooze: Effect.fn("MacosNativeUi.showCustomSnooze")(function* (window, input) {
      return yield* sendRequest(window, "show-custom-snooze", input ?? {}).pipe(
        Effect.map(extractCustomSnoozeResult),
        Effect.orElseSucceed(() => null),
      );
    }),
    showHudToast: Effect.fn("MacosNativeUi.showHudToast")(function* (window, input) {
      yield* Effect.sync(() => {
        sendFireAndForget(window, "show-hud-toast", input);
      });
    }),
    pickColor: Effect.fn("MacosNativeUi.pickColor")(function* (window, input) {
      return yield* sendRequest(window, "pick-color", input ?? {}).pipe(
        Effect.map(extractColorHex),
        Effect.orElseSucceed(() => null),
      );
    }),
    showQuickLook: Effect.fn("MacosNativeUi.showQuickLook")(function* (window, input) {
      return yield* sendRequest(window, "show-quick-look", input).pipe(
        Effect.map(extractBooleanResult),
        Effect.orElseSucceed(() => false),
      );
    }),
    showSharePicker: Effect.fn("MacosNativeUi.showSharePicker")(function* (window, input) {
      return yield* sendRequest(window, "show-share-picker", {
        ...input,
        zoomFactor: window.isDestroyed() ? 1 : window.webContents.getZoomFactor(),
      }).pipe(
        Effect.map(extractBooleanResult),
        Effect.orElseSucceed(() => false),
      );
    }),
    openControlCenter: Effect.fn("MacosNativeUi.openControlCenter")(function* (window, tab) {
      yield* Effect.sync(() => {
        sendFireAndForget(window, "open-control-center", {
          tab: tab ?? "appearance",
          preferences,
          capabilities,
        });
      });
    }),
    updateMenuBarState: Effect.fn("MacosNativeUi.updateMenuBarState")(function* (window, state) {
      yield* Effect.sync(() => {
        sendFireAndForget(window, "update-menu-bar-state", state);
      });
    }),
    updateTitlebarControlsOverlay: Effect.fn("MacosNativeUi.updateTitlebarControlsOverlay")(
      function* (window, state) {
        yield* Effect.sync(() => {
          const slotId = resolveTitlebarControlsSlotId(state.slotId);
          const normalizedState: DesktopMacosTitlebarControlsOverlay = {
            ...state,
            slotId,
          };
          const cached = windowOverlays.get(window) ?? {};
          const slots =
            cached.titlebarControls ?? new Map<string, DesktopMacosTitlebarControlsOverlay>();
          if (normalizedState.visible) {
            slots.set(slotId, normalizedState);
          } else {
            slots.delete(slotId);
          }
          cached.titlebarControls = slots;
          windowOverlays.set(window, cached);
          sendFireAndForget(window, "update-titlebar-controls-overlay", {
            ...normalizedState,
            zoomFactor: window.isDestroyed() ? 1 : window.webContents.getZoomFactor(),
          });
        });
      },
    ),
    updateThreadDetailsOverlay: Effect.fn("MacosNativeUi.updateThreadDetailsOverlay")(
      function* (window, state) {
        yield* Effect.sync(() => {
          const cached = windowOverlays.get(window) ?? {};
          cached.threadDetails = state;
          windowOverlays.set(window, cached);
          sendFireAndForget(window, "update-thread-details-overlay", {
            ...state,
            zoomFactor: window.isDestroyed() ? 1 : window.webContents.getZoomFactor(),
          });
        });
      },
    ),
    reapplyZoom: Effect.fn("MacosNativeUi.reapplyZoom")(function* (window) {
      yield* Effect.sync(() => {
        if (window.isDestroyed()) return;
        const cached = windowOverlays.get(window);
        if (!cached) return;
        const zoomFactor = window.webContents.getZoomFactor();
        if (cached.titlebarControls !== undefined) {
          for (const [slotId, overlay] of cached.titlebarControls) {
            if (!overlay.visible) continue;
            sendFireAndForget(window, "update-titlebar-controls-overlay", {
              ...overlay,
              slotId,
              zoomFactor,
            });
          }
        }
        if (cached.threadDetails !== undefined) {
          sendFireAndForget(window, "update-thread-details-overlay", {
            ...cached.threadDetails,
            zoomFactor,
          });
        }
      });
    }),
    subscribeEvents: (listener) => {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
    shutdown,
  });
});

export const layer = Layer.effect(MacosNativeUi, make);

export const noopLayer = Layer.succeed(
  MacosNativeUi,
  MacosNativeUi.of({
    capabilities: DEFAULT_CAPABILITIES,
    getPreferences: Effect.succeed(DEFAULT_MACOS_NATIVE_UI_PREFERENCES),
    setPreferences: Effect.fn("MacosNativeUi.setPreferences")((partial) =>
      Effect.succeed(normalizePreferences(partial, DEFAULT_MACOS_NATIVE_UI_PREFERENCES)),
    ),
    setAppearance: Effect.fn("MacosNativeUi.setAppearance")(() => Effect.void),
    showNativeMenu: Effect.fn("MacosNativeUi.showNativeMenu")(() => Effect.succeedNone),
    showAlertSheet: Effect.fn("MacosNativeUi.showAlertSheet")(() => Effect.succeed(false)),
    showCustomSnooze: Effect.fn("MacosNativeUi.showCustomSnooze")(() => Effect.succeed(null)),
    showHudToast: Effect.fn("MacosNativeUi.showHudToast")(() => Effect.void),
    pickColor: Effect.fn("MacosNativeUi.pickColor")(() => Effect.succeed(null)),
    showQuickLook: Effect.fn("MacosNativeUi.showQuickLook")(() => Effect.succeed(false)),
    showSharePicker: Effect.fn("MacosNativeUi.showSharePicker")(() => Effect.succeed(false)),
    openControlCenter: Effect.fn("MacosNativeUi.openControlCenter")(() => Effect.void),
    updateMenuBarState: Effect.fn("MacosNativeUi.updateMenuBarState")(() => Effect.void),
    updateTitlebarControlsOverlay: Effect.fn("MacosNativeUi.updateTitlebarControlsOverlay")(
      () => Effect.void,
    ),
    updateThreadDetailsOverlay: Effect.fn("MacosNativeUi.updateThreadDetailsOverlay")(
      () => Effect.void,
    ),
    reapplyZoom: Effect.fn("MacosNativeUi.reapplyZoom")(() => Effect.void),
    subscribeEvents: () => () => {},
    shutdown: Effect.void,
  }),
);
