// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- Manages the persistent WinUI 3 companion child process and lightweight DWM theme revision polling.
import * as NodeChildProcess from "node:child_process";

import type {
  ContextMenuItem,
  DesktopWindowsFluentBackdropMaterial,
  DesktopWindowsFluentCapabilities,
  DesktopWindowsFluentControlCenterInput,
  DesktopWindowsFluentInfoBar,
  DesktopWindowsFluentPalette,
  DesktopWindowsFluentPreferences,
  DesktopWindowsFluentSidebarRect,
} from "@t3tools/contracts/ipc";
import {
  DesktopWindowsFluentBackdropMaterialSchema,
  DesktopWindowsFluentPaletteSchema,
  DesktopWindowsFluentPreferencesSchema,
} from "@t3tools/contracts/ipc";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import {
  WINDOWS_FLUENT_PALETTE_CHANGE_CHANNEL,
  WINDOWS_FLUENT_PREFERENCES_CHANGE_CHANNEL,
} from "../ipc/channels.ts";

export interface WindowsFluentConfirmDialogOptions {
  readonly title?: string;
  readonly message: string;
  readonly detail?: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly destructive: boolean;
  readonly defaultConfirm: boolean;
  readonly isDark?: boolean;
}

export interface WindowsFluentContextMenuOptions {
  readonly items: readonly ContextMenuItem[];
  readonly position?: { readonly x: number; readonly y: number };
  readonly isDark?: boolean;
}

interface NativeWindowsFluentApi {
  readonly capabilities: () => number;
  readonly attach: (hwnd: bigint, isDark: number, material: number, backdropRgb: number) => number;
  readonly setAppearance: (
    hwnd: bigint,
    isDark: number,
    material: number,
    backdropRgb: number,
  ) => number;
  readonly updateSidebar: (
    hwnd: bigint,
    x: number,
    y: number,
    width: number,
    height: number,
    cornerRadius: number,
    visible: number,
  ) => number;
  readonly getSystemPaletteJson: (outBuf: Buffer, outBufLen: number) => number;
  readonly getThemeRevision: (hwnd: bigint) => number;
  readonly detach: (hwnd: bigint) => number;
}

interface TrackedWindowState {
  readonly handle: bigint;
  isDark: boolean;
  material: DesktopWindowsFluentBackdropMaterial;
  backdropRgb: number;
  lastCssRect: DesktopWindowsFluentSidebarRect | null;
  lastThemeRevision: number;
}

interface WinUiContextMenuItemDto {
  readonly id: string;
  readonly label: string;
  readonly checked?: boolean;
  readonly disabled: boolean;
  readonly destructive: boolean;
  readonly separatorBefore: boolean;
  readonly children?: readonly WinUiContextMenuItemDto[];
}

interface PendingHostRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: Error) => void;
  readonly timer: ReturnType<typeof setTimeout> | undefined;
}

const DEFAULT_LIGHT_BACKDROP_RGB = 0xf3f3f3;
const DEFAULT_DARK_BACKDROP_RGB = 0x202020;
const PALETTE_JSON_BUFFER_BYTES = 1024;
const THEME_REVISION_POLL_INTERVAL_MS = 600;
const HOST_RPC_SHORT_TIMEOUT_MS = 2_500;
const HOST_SHUTDOWN_KILL_GRACE_MS = 500;

const T3_WINUI_CAP_DWM_FLUENT = 1 << 0;
const T3_WINUI_CAP_MICA = 1 << 1;
const T3_WINUI_CAP_ACRYLIC = 1 << 2;
const T3_WINUI_CAP_WINRT_PALETTE = 1 << 3;
const T3_WINUI_CAP_ROUNDED_CORNERS = 1 << 4;

const decodePaletteJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(DesktopWindowsFluentPaletteSchema),
);
const decodePreferences = Schema.decodeUnknownOption(DesktopWindowsFluentPreferencesSchema);
const isBackdropMaterial = Schema.is(DesktopWindowsFluentBackdropMaterialSchema);

const { logInfo, logWarning } = makeComponentLogger("windows-fluent");

function materialToNativeInt(material: DesktopWindowsFluentBackdropMaterial): number {
  switch (material) {
    case "none":
      return 0;
    case "mica":
      return 1;
    case "mica-alt":
      return 2;
    case "acrylic":
      return 3;
  }
}

function materialToElectronBackgroundMaterial(
  material: DesktopWindowsFluentBackdropMaterial,
): "none" | "mica" | "tabbed" | "acrylic" {
  switch (material) {
    case "none":
      return "none";
    case "mica":
      return "mica";
    case "mica-alt":
      return "tabbed";
    case "acrylic":
      return "acrylic";
  }
}

function applyElectronBackgroundMaterial(
  window: Electron.BrowserWindow,
  material: DesktopWindowsFluentBackdropMaterial,
): void {
  if (window.isDestroyed()) return;
  if (typeof window.setBackgroundMaterial === "function") {
    try {
      window.setBackgroundMaterial(materialToElectronBackgroundMaterial(material));
    } catch {
      // Ignore on unsupported OS builds or mocked windows.
    }
  }
}

export function readNativeWindowHandle(window: Electron.BrowserWindow): bigint | null {
  if (window.isDestroyed()) return null;
  const buffer = window.getNativeWindowHandle();
  if (buffer.length === 8) return buffer.readBigUInt64LE(0);
  if (buffer.length === 4) return BigInt(buffer.readUInt32LE(0));
  return null;
}

export function defaultBackdropRgb(isDark: boolean): number {
  return isDark ? DEFAULT_DARK_BACKDROP_RGB : DEFAULT_LIGHT_BACKDROP_RGB;
}

export function parseBackdropRgb(color: string | undefined, isDark: boolean): number {
  if (typeof color !== "string") return defaultBackdropRgb(isDark);
  const trimmed = color.trim();
  const hexMatch = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch?.[1]) {
    return Number.parseInt(hexMatch[1], 16);
  }
  const rgbMatch = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(
    trimmed,
  );
  if (rgbMatch) {
    const clamp = (value: string | undefined) =>
      Math.max(0, Math.min(255, Math.round(Number(value ?? 0))));
    const r = clamp(rgbMatch[1]);
    const g = clamp(rgbMatch[2]);
    const b = clamp(rgbMatch[3]);
    return (r << 16) | (g << 8) | b;
  }
  return defaultBackdropRgb(isDark);
}

function normalizeWinUiContextMenuItems(
  items: readonly ContextMenuItem[],
): WinUiContextMenuItemDto[] {
  const normalized: WinUiContextMenuItemDto[] = [];
  for (const item of items) {
    if (typeof item.id !== "string" || typeof item.label !== "string") continue;
    if (item.header === true) continue;
    const label =
      typeof item.detail === "string" && item.detail.length > 0
        ? `${item.label} (${item.detail})`
        : item.label;
    if (item.children) {
      const children = normalizeWinUiContextMenuItems(item.children);
      if (children.length === 0) continue;
      normalized.push({
        id: item.id,
        label,
        ...(typeof item.checked === "boolean" ? { checked: item.checked } : {}),
        disabled: item.disabled === true,
        destructive: item.destructive === true,
        separatorBefore: item.separatorBefore === true,
        children,
      });
      continue;
    }
    normalized.push({
      id: item.id,
      label,
      ...(typeof item.checked === "boolean" ? { checked: item.checked } : {}),
      disabled: item.disabled === true,
      destructive: item.destructive === true,
      separatorBefore: item.separatorBefore === true,
    });
  }
  return normalized;
}

class WindowsFluentLoadError extends Schema.TaggedError<WindowsFluentLoadError>()(
  "WindowsFluentLoadError",
  {
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to load Windows Fluent native helper at ${this.path}.`;
  }
}

class WindowsFluentHostRpcError extends Schema.TaggedError<WindowsFluentHostRpcError>()(
  "WindowsFluentHostRpcError",
  {
    method: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `WinUI 3 host RPC '${this.method}' failed.`;
  }
}

const EMPTY_CAPABILITIES: DesktopWindowsFluentCapabilities = {
  available: false,
  mica: false,
  micaAlt: false,
  acrylic: false,
  roundedCorners: false,
  winrtPalette: false,
  winuiHost: false,
  winuiComponents: [],
};

export class WindowsFluent extends Context.Service<
  WindowsFluent,
  {
    readonly capabilities: DesktopWindowsFluentCapabilities;
    readonly getSystemPalette: () => DesktopWindowsFluentPalette | null;
    readonly isAttached: (window: Electron.BrowserWindow) => boolean;
    readonly attach: (
      window: Electron.BrowserWindow,
      options: {
        readonly isDark: boolean;
        readonly material?: DesktopWindowsFluentBackdropMaterial;
        readonly backdropRgb?: number;
      },
    ) => Effect.Effect<boolean>;
    readonly updateSidebar: (
      window: Electron.BrowserWindow,
      rect: DesktopWindowsFluentSidebarRect,
    ) => Effect.Effect<void>;
    readonly reapplyZoom: (window: Electron.BrowserWindow) => Effect.Effect<void>;
    readonly setAppearance: (
      window: Electron.BrowserWindow,
      options: {
        readonly isDark: boolean;
        readonly material?: DesktopWindowsFluentBackdropMaterial;
        readonly backdropRgb?: number;
      },
    ) => Effect.Effect<void>;
    readonly detach: (window: Electron.BrowserWindow) => Effect.Effect<void>;
    readonly showInfoBar: (
      window: Electron.BrowserWindow,
      info: DesktopWindowsFluentInfoBar,
    ) => Effect.Effect<void>;
    readonly openControlCenter: (
      window: Electron.BrowserWindow,
      input?: DesktopWindowsFluentControlCenterInput,
    ) => Effect.Effect<void>;
    readonly showConfirmDialog: (
      window: Electron.BrowserWindow | undefined,
      options: WindowsFluentConfirmDialogOptions,
    ) => Effect.Effect<Option.Option<boolean>>;
    readonly showContextMenu: (
      window: Electron.BrowserWindow,
      options: WindowsFluentContextMenuOptions,
    ) => Effect.Effect<Option.Option<string | null>>;
  }
>()("@t3tools/desktop/window/WindowsFluent") {}

async function loadNativeApi(dllPath: string): Promise<NativeWindowsFluentApi> {
  const koffiModule = await import("koffi");
  const koffi = koffiModule.default ?? koffiModule;
  const library = koffi.load(dllPath);
  const capabilities = library.func("t3_winui_capabilities", "int32", []);
  const attach = library.func("t3_winui_attach", "int32", ["uint64", "int32", "int32", "uint32"]);
  const setAppearance = library.func("t3_winui_set_appearance", "int32", [
    "uint64",
    "int32",
    "int32",
    "uint32",
  ]);
  const updateSidebar = library.func("t3_winui_update_sidebar", "int32", [
    "uint64",
    "double",
    "double",
    "double",
    "double",
    "double",
    "int32",
  ]);
  const getSystemPaletteJson = library.func("t3_winui_get_system_palette_json", "int32", [
    "void *",
    "int32",
  ]);
  const getThemeRevision = library.func("t3_winui_get_theme_revision", "uint32", ["uint64"]);
  const detach = library.func("t3_winui_detach", "int32", ["uint64"]);

  return {
    capabilities: () => Number(capabilities()),
    attach: (hwnd, isDark, material, backdropRgb) =>
      Number(attach(hwnd, isDark, material, backdropRgb)),
    setAppearance: (hwnd, isDark, material, backdropRgb) =>
      Number(setAppearance(hwnd, isDark, material, backdropRgb)),
    updateSidebar: (hwnd, x, y, width, height, cornerRadius, visible) =>
      Number(updateSidebar(hwnd, x, y, width, height, cornerRadius, visible)),
    getSystemPaletteJson: (outBuf, outBufLen) => Number(getSystemPaletteJson(outBuf, outBufLen)),
    getThemeRevision: (hwnd) => Number(getThemeRevision(hwnd)),
    detach: (hwnd) => Number(detach(hwnd)),
  };
}

export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;

  let api: NativeWindowsFluentApi | null = null;
  let dllAvailable = false;
  let micaCapable = false;
  let micaAltCapable = false;
  let acrylicCapable = false;
  let roundedCornersCapable = false;
  let winrtPaletteCapable = false;

  let hostExePath: string | null = null;
  let hostProcess: NodeChildProcess.ChildProcessWithoutNullStreams | null = null;
  let winuiHostReady = false;
  let winuiHostComponents: readonly string[] = [];
  let hostStdoutBuffer = "";
  let nextRpcId = 1;
  let shuttingDown = false;
  const pendingRpcs = new Map<string, PendingHostRpc>();

  let currentMaterial: DesktopWindowsFluentBackdropMaterial = "mica-alt";
  let currentCompactDensity = false;
  let lastKnownIsDark = true;

  const trackedWindows = new WeakMap<Electron.BrowserWindow, TrackedWindowState>();
  const activeWindows = new Set<Electron.BrowserWindow>();
  let themePollTimer: ReturnType<typeof setInterval> | null = null;
  const paletteBuffer = Buffer.alloc(PALETTE_JSON_BUFFER_BYTES);

  const readCapabilities = (): DesktopWindowsFluentCapabilities => ({
    available: dllAvailable || winuiHostReady,
    mica: micaCapable,
    micaAlt: micaAltCapable,
    acrylic: acrylicCapable,
    roundedCorners: roundedCornersCapable,
    winrtPalette: winrtPaletteCapable,
    winuiHost: winuiHostReady,
    winuiComponents: [...winuiHostComponents],
  });

  const readSystemPalette = (): DesktopWindowsFluentPalette | null => {
    if (api === null) return null;
    try {
      const bytesWritten = api.getSystemPaletteJson(paletteBuffer, paletteBuffer.length);
      if (bytesWritten <= 0 || bytesWritten > paletteBuffer.length) return null;
      const jsonText = paletteBuffer.subarray(0, bytesWritten).toString("utf8");
      const decoded = decodePaletteJson(jsonText);
      return Option.isSome(decoded) ? decoded.value : null;
    } catch {
      return null;
    }
  };

  const stopThemePolling = () => {
    if (themePollTimer !== null) {
      clearInterval(themePollTimer);
      themePollTimer = null;
    }
  };

  const ensureThemePolling = () => {
    if (api === null || themePollTimer !== null || activeWindows.size === 0) return;
    themePollTimer = setInterval(() => {
      if (api === null || activeWindows.size === 0) {
        stopThemePolling();
        return;
      }
      let changed = false;
      for (const window of activeWindows) {
        if (window.isDestroyed()) {
          activeWindows.delete(window);
          trackedWindows.delete(window);
          continue;
        }
        const state = trackedWindows.get(window);
        if (!state) {
          activeWindows.delete(window);
          continue;
        }
        try {
          const revision = api.getThemeRevision(state.handle);
          if (revision !== state.lastThemeRevision) {
            state.lastThemeRevision = revision;
            changed = true;
          }
        } catch {
          // Ignore transient native read failures.
        }
      }
      if (activeWindows.size === 0) {
        stopThemePolling();
        return;
      }
      if (changed) {
        const palette = readSystemPalette();
        if (palette !== null) {
          for (const window of activeWindows) {
            if (!window.isDestroyed()) {
              window.webContents.send(WINDOWS_FLUENT_PALETTE_CHANGE_CHANNEL, palette);
            }
          }
        }
      }
    }, THEME_REVISION_POLL_INTERVAL_MS);
    themePollTimer.unref?.();
  };

  const rejectAllPendingRpcs = (reason: string) => {
    for (const [id, pending] of pendingRpcs) {
      if (pending.timer !== undefined) clearTimeout(pending.timer);
      pendingRpcs.delete(id);
      pending.reject(new Error(reason));
    }
  };

  const applyPreferencesFromHost = (prefs: DesktopWindowsFluentPreferences) => {
    currentMaterial = prefs.material;
    currentCompactDensity = prefs.compactDensity;
    for (const window of activeWindows) {
      if (window.isDestroyed()) {
        activeWindows.delete(window);
        trackedWindows.delete(window);
        continue;
      }
      const state = trackedWindows.get(window);
      if (state) {
        state.material = prefs.material;
        applyElectronBackgroundMaterial(window, state.material);
        if (api !== null) {
          try {
            api.setAppearance(
              state.handle,
              state.isDark ? 1 : 0,
              materialToNativeInt(state.material),
              state.backdropRgb,
            );
          } catch {
            // Best-effort live update.
          }
        }
      }
      window.webContents.send(WINDOWS_FLUENT_PREFERENCES_CHANGE_CHANNEL, prefs);
    }
  };

  const handleHostLine = (rawLine: string) => {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (typeof parsed !== "object" || parsed === null) return;
    const message = parsed as Record<string, unknown>;

    if (message.type === "ready") {
      winuiHostReady = true;
      if (Array.isArray(message.components)) {
        winuiHostComponents = message.components.filter(
          (entry): entry is string => typeof entry === "string",
        );
      }
      void sendHostRpc("setTheme", { isDark: lastKnownIsDark }, HOST_RPC_SHORT_TIMEOUT_MS).catch(
        () => undefined,
      );
      return;
    }

    if (message.type === "event") {
      if (message.event === "appearanceChanged") {
        const decoded = decodePreferences(message.data);
        if (Option.isSome(decoded)) {
          applyPreferencesFromHost(decoded.value);
        }
      }
      return;
    }

    if (typeof message.id === "string" || typeof message.id === "number") {
      const id = String(message.id);
      const pending = pendingRpcs.get(id);
      if (!pending) return;
      pendingRpcs.delete(id);
      if (pending.timer !== undefined) clearTimeout(pending.timer);
      if (message.ok === true) {
        pending.resolve(message.result);
      } else {
        const errorText =
          typeof message.error === "string" ? message.error : "Unknown WinUI host error";
        pending.reject(new Error(errorText));
      }
    }
  };

  const spawnHostProcess = (): NodeChildProcess.ChildProcessWithoutNullStreams | null => {
    if (shuttingDown || hostExePath === null) return null;
    if (hostProcess !== null && hostProcess.exitCode === null && !hostProcess.killed) {
      return hostProcess;
    }

    try {
      const child = NodeChildProcess.spawn(hostExePath, [], {
        cwd: environment.path.dirname(hostExePath),
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      hostProcess = child;
      hostStdoutBuffer = "";

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        hostStdoutBuffer += chunk;
        let newlineIndex = hostStdoutBuffer.indexOf("\n");
        while (newlineIndex !== -1) {
          const line = hostStdoutBuffer.slice(0, newlineIndex);
          hostStdoutBuffer = hostStdoutBuffer.slice(newlineIndex + 1);
          handleHostLine(line);
          newlineIndex = hostStdoutBuffer.indexOf("\n");
        }
      });

      child.stderr.setEncoding("utf8");
      child.stderr.on("data", () => {
        // Drain stderr so the companion process never blocks on a full pipe buffer.
      });

      child.on("error", (error) => {
        if (hostProcess === child) {
          hostProcess = null;
          winuiHostReady = false;
        }
        rejectAllPendingRpcs(`WinUI host error: ${error.message}`);
      });

      child.on("exit", (code, signal) => {
        if (hostProcess === child) {
          hostProcess = null;
          winuiHostReady = false;
        }
        rejectAllPendingRpcs(
          `WinUI host exited (code=${String(code ?? "null")}, signal=${String(signal ?? "null")})`,
        );
      });

      return child;
    } catch {
      hostProcess = null;
      winuiHostReady = false;
      return null;
    }
  };

  const sendHostRpc = (
    method: string,
    params: Record<string, unknown> | undefined,
    timeoutMs: number | null,
  ): Promise<unknown> => {
    const child = spawnHostProcess();
    if (child === null || child.stdin.destroyed) {
      return Promise.reject(new Error("WinUI host process is not available."));
    }

    const id = String(nextRpcId++);
    const payload =
      params === undefined
        ? JSON.stringify({ id, method })
        : JSON.stringify({ id, method, params });

    return new Promise<unknown>((resolve, reject) => {
      const timer =
        timeoutMs !== null
          ? setTimeout(() => {
              pendingRpcs.delete(id);
              reject(new Error(`WinUI host RPC '${method}' timed out after ${timeoutMs}ms.`));
            }, timeoutMs)
          : undefined;
      timer?.unref?.();

      pendingRpcs.set(id, { resolve, reject, timer });

      try {
        child.stdin.write(`${payload}\n`, "utf8", (error) => {
          if (error) {
            const pending = pendingRpcs.get(id);
            if (pending) {
              pendingRpcs.delete(id);
              if (pending.timer !== undefined) clearTimeout(pending.timer);
              pending.reject(error);
            }
          }
        });
      } catch (error) {
        const pending = pendingRpcs.get(id);
        if (pending) {
          pendingRpcs.delete(id);
          if (pending.timer !== undefined) clearTimeout(pending.timer);
          pending.reject(error instanceof Error ? error : new Error(String(error)));
        }
      }
    });
  };

  const shutdownHost = () => {
    shuttingDown = true;
    stopThemePolling();
    const child = hostProcess;
    hostProcess = null;
    winuiHostReady = false;
    rejectAllPendingRpcs("WinUI host shutting down.");

    if (child === null || child.exitCode !== null || child.killed) return;
    try {
      const id = String(nextRpcId++);
      if (!child.stdin.destroyed) {
        child.stdin.write(`${JSON.stringify({ id, method: "shutdown" })}\n`, "utf8");
        child.stdin.end();
      }
    } catch {
      // Fall through to force kill timer.
    }
    const killTimer = setTimeout(() => {
      if (child.exitCode === null && !child.killed) {
        try {
          child.kill();
        } catch {
          // Process already terminated.
        }
      }
    }, HOST_SHUTDOWN_KILL_GRACE_MS);
    killTimer.unref?.();
  };

  if (environment.platform === "win32") {
    const dllCandidatePath = environment.isPackaged
      ? environment.path.join(
          environment.resourcesPath,
          "windows-winui-fluent",
          "t3_windows_fluent.dll",
        )
      : environment.path.join(
          environment.rootDir,
          "native",
          "windows-winui-fluent",
          "build",
          environment.processArch,
          "t3_windows_fluent.dll",
        );

    const dllExists = yield* fileSystem
      .exists(dllCandidatePath)
      .pipe(Effect.orElseSucceed(() => false));
    if (dllExists) {
      const loaded = yield* Effect.tryPromise({
        try: () => loadNativeApi(dllCandidatePath),
        catch: (cause) => new WindowsFluentLoadError({ path: dllCandidatePath, cause }),
      }).pipe(
        Effect.catch((error) =>
          logWarning("failed to load Windows Fluent native helper", {
            path: error.path,
            cause: error.cause,
          }).pipe(Effect.as(null)),
        ),
      );

      if (loaded !== null) {
        api = loaded;
        const flags = loaded.capabilities();
        dllAvailable = (flags & T3_WINUI_CAP_DWM_FLUENT) !== 0;
        micaCapable = (flags & T3_WINUI_CAP_MICA) !== 0;
        micaAltCapable = (flags & T3_WINUI_CAP_MICA) !== 0;
        acrylicCapable = (flags & T3_WINUI_CAP_ACRYLIC) !== 0;
        winrtPaletteCapable = (flags & T3_WINUI_CAP_WINRT_PALETTE) !== 0;
        roundedCornersCapable = (flags & T3_WINUI_CAP_ROUNDED_CORNERS) !== 0;
        yield* logInfo("loaded Windows Fluent native helper", {
          path: dllCandidatePath,
          capabilities: readCapabilities(),
        });
      }
    }

    const hostCandidatePath = environment.isPackaged
      ? environment.path.join(
          environment.resourcesPath,
          "windows-winui-host",
          "HyperCode.WinUI.exe",
        )
      : environment.path.join(
          environment.rootDir,
          "native",
          "windows-winui-host",
          "build",
          environment.processArch,
          "HyperCode.WinUI.exe",
        );

    const hostExists = yield* fileSystem
      .exists(hostCandidatePath)
      .pipe(Effect.orElseSucceed(() => false));
    if (hostExists) {
      hostExePath = hostCandidatePath;
      const spawned = spawnHostProcess();
      if (spawned !== null) {
        yield* logInfo("spawned Windows WinUI 3 companion host", {
          path: hostCandidatePath,
          pid: spawned.pid ?? null,
        });
      }
    }

    if (typeof Electron.app?.once === "function") {
      Electron.app.once("will-quit", shutdownHost);
    }
  }

  yield* Effect.addFinalizer(() => Effect.sync(shutdownHost));

  const pushSidebarRect = (
    nativeApi: NativeWindowsFluentApi,
    window: Electron.BrowserWindow,
    state: TrackedWindowState,
    rect: DesktopWindowsFluentSidebarRect,
  ) => {
    if (window.isDestroyed()) return;
    const zoom = window.webContents.getZoomFactor();
    nativeApi.updateSidebar(
      state.handle,
      rect.x * zoom,
      rect.y * zoom,
      rect.width * zoom,
      rect.height * zoom,
      rect.cornerRadius * zoom,
      rect.visible ? 1 : 0,
    );
  };

  return WindowsFluent.of({
    get capabilities() {
      return readCapabilities();
    },
    getSystemPalette: readSystemPalette,
    isAttached: (window) => trackedWindows.has(window),
    attach: Effect.fn("WindowsFluent.attach")(function* (window, options) {
      if (api === null || !dllAvailable || window.isDestroyed()) return false;
      const handle = readNativeWindowHandle(window);
      if (handle === null || handle === 0n) return false;
      const material = options.material ?? currentMaterial;
      const backdropRgb = options.backdropRgb ?? defaultBackdropRgb(options.isDark);
      applyElectronBackgroundMaterial(window, material);
      const attached = yield* Effect.sync(() =>
        api!.attach(handle, options.isDark ? 1 : 0, materialToNativeInt(material), backdropRgb),
      );
      if (attached === 0) return false;
      lastKnownIsDark = options.isDark;
      currentMaterial = material;
      const initialRevision = yield* Effect.sync(() => {
        try {
          return api!.getThemeRevision(handle);
        } catch {
          return 0;
        }
      });
      trackedWindows.set(window, {
        handle,
        isDark: options.isDark,
        material,
        backdropRgb,
        lastCssRect: null,
        lastThemeRevision: initialRevision,
      });
      activeWindows.add(window);
      ensureThemePolling();
      window.once("closed", () => {
        activeWindows.delete(window);
        trackedWindows.delete(window);
        if (activeWindows.size === 0) {
          stopThemePolling();
        }
      });
      if (winuiHostReady) {
        void sendHostRpc("setTheme", { isDark: options.isDark }, HOST_RPC_SHORT_TIMEOUT_MS).catch(
          () => undefined,
        );
      }
      return true;
    }),
    updateSidebar: Effect.fn("WindowsFluent.updateSidebar")(function* (window, rect) {
      if (api === null || window.isDestroyed()) return;
      const state = trackedWindows.get(window);
      if (!state) return;
      state.lastCssRect = rect;
      yield* Effect.sync(() => {
        pushSidebarRect(api!, window, state, rect);
      });
    }),
    reapplyZoom: Effect.fn("WindowsFluent.reapplyZoom")(function* (window) {
      if (api === null || window.isDestroyed()) return;
      const state = trackedWindows.get(window);
      if (!state || state.lastCssRect === null) return;
      yield* Effect.sync(() => {
        pushSidebarRect(api!, window, state, state.lastCssRect!);
      });
    }),
    setAppearance: Effect.fn("WindowsFluent.setAppearance")(function* (window, options) {
      lastKnownIsDark = options.isDark;
      if (options.material !== undefined && isBackdropMaterial(options.material)) {
        currentMaterial = options.material;
      }
      if (winuiHostReady) {
        void sendHostRpc("setTheme", { isDark: options.isDark }, HOST_RPC_SHORT_TIMEOUT_MS).catch(
          () => undefined,
        );
      }
      if (api === null || window.isDestroyed()) return;
      const state = trackedWindows.get(window);
      if (!state) return;
      const darkChanged = state.isDark !== options.isDark;
      state.isDark = options.isDark;
      if (options.material !== undefined) {
        state.material = options.material;
      }
      if (options.backdropRgb !== undefined) {
        state.backdropRgb = options.backdropRgb;
      } else {
        state.backdropRgb = defaultBackdropRgb(options.isDark);
      }
      yield* Effect.sync(() => {
        // Apply DWMWA_USE_IMMERSIVE_DARK_MODE first so DWM knows the target light/dark Mica tint.
        api!.setAppearance(
          state.handle,
          state.isDark ? 1 : 0,
          materialToNativeInt(state.material),
          state.backdropRgb,
        );
        if (darkChanged && state.material !== "none") {
          // Cycling Electron's backgroundMaterial forces DWM to re-tint live Mica/MicaAlt immediately.
          applyElectronBackgroundMaterial(window, "none");
        }
        applyElectronBackgroundMaterial(window, state.material);
        api!.setAppearance(
          state.handle,
          state.isDark ? 1 : 0,
          materialToNativeInt(state.material),
          state.backdropRgb,
        );
      });
    }),
    detach: Effect.fn("WindowsFluent.detach")(function* (window) {
      activeWindows.delete(window);
      if (activeWindows.size === 0) {
        stopThemePolling();
      }
      if (api === null) return;
      const state = trackedWindows.get(window);
      if (!state) return;
      trackedWindows.delete(window);
      yield* Effect.sync(() => {
        api!.detach(state.handle);
      });
    }),
    showInfoBar: Effect.fn("WindowsFluent.showInfoBar")(function* (window, info) {
      if (!winuiHostReady || window.isDestroyed()) return;
      const ownerHwnd = readNativeWindowHandle(window);
      const state = trackedWindows.get(window);
      yield* Effect.tryPromise({
        try: () =>
          sendHostRpc(
            "showInfoBar",
            {
              ...(ownerHwnd !== null && ownerHwnd !== 0n
                ? { ownerHwnd: ownerHwnd.toString() }
                : {}),
              title: info.title,
              message: info.message,
              ...(info.severity !== undefined ? { severity: info.severity } : {}),
              ...(info.durationMs !== undefined ? { durationMs: info.durationMs } : {}),
              isDark: state?.isDark ?? lastKnownIsDark,
            },
            HOST_RPC_SHORT_TIMEOUT_MS,
          ),
        catch: (cause) => new WindowsFluentHostRpcError({ method: "showInfoBar", cause }),
      }).pipe(
        Effect.catch((error) =>
          logWarning("failed to display WinUI 3 InfoBar", { cause: error.cause }),
        ),
        Effect.asVoid,
      );
    }),
    openControlCenter: Effect.fn("WindowsFluent.openControlCenter")(function* (window, input) {
      if (!winuiHostReady || window.isDestroyed()) return;
      const ownerHwnd = readNativeWindowHandle(window);
      const state = trackedWindows.get(window);
      const palette = readSystemPalette();
      const material = input?.material ?? state?.material ?? currentMaterial;
      const compactDensity = input?.compactDensity ?? currentCompactDensity;
      currentMaterial = material;
      currentCompactDensity = compactDensity;

      yield* Effect.tryPromise({
        try: () =>
          sendHostRpc(
            "openControlCenter",
            {
              ...(ownerHwnd !== null && ownerHwnd !== 0n
                ? { ownerHwnd: ownerHwnd.toString() }
                : {}),
              isDark: state?.isDark ?? lastKnownIsDark,
              material,
              compactDensity,
              ...(palette?.accent ? { accentHex: palette.accent } : {}),
              capabilities: readCapabilities(),
            },
            HOST_RPC_SHORT_TIMEOUT_MS,
          ),
        catch: (cause) => new WindowsFluentHostRpcError({ method: "openControlCenter", cause }),
      }).pipe(
        Effect.catch((error) =>
          logWarning("failed to open WinUI 3 Fluent Control Center", { cause: error.cause }),
        ),
        Effect.asVoid,
      );
    }),
    showConfirmDialog: Effect.fn("WindowsFluent.showConfirmDialog")(function* (window, options) {
      if (!winuiHostReady) return Option.none<boolean>();
      const ownerHwnd =
        window !== undefined && !window.isDestroyed() ? readNativeWindowHandle(window) : null;
      const state = window !== undefined ? trackedWindows.get(window) : undefined;
      return yield* Effect.tryPromise({
        try: () =>
          sendHostRpc(
            "confirmDialog",
            {
              ...(ownerHwnd !== null && ownerHwnd !== 0n
                ? { ownerHwnd: ownerHwnd.toString() }
                : {}),
              ...(options.title !== undefined ? { title: options.title } : {}),
              message: options.message,
              ...(options.detail !== undefined && options.detail.length > 0
                ? { detail: options.detail }
                : {}),
              confirmLabel: options.confirmLabel,
              cancelLabel: options.cancelLabel,
              destructive: options.destructive,
              defaultConfirm: options.defaultConfirm,
              isDark: options.isDark ?? state?.isDark ?? lastKnownIsDark,
            },
            null,
          ),
        catch: (cause) => new WindowsFluentHostRpcError({ method: "confirmDialog", cause }),
      }).pipe(
        Effect.map((result) => {
          if (
            typeof result === "object" &&
            result !== null &&
            "confirmed" in result &&
            typeof (result as { confirmed?: unknown }).confirmed === "boolean"
          ) {
            return Option.some((result as { confirmed: boolean }).confirmed);
          }
          return Option.none<boolean>();
        }),
        Effect.catch((error) =>
          logWarning("WinUI 3 ContentDialog failed; falling back to Electron dialog", {
            cause: error.cause,
          }).pipe(Effect.as(Option.none<boolean>())),
        ),
      );
    }),
    showContextMenu: Effect.fn("WindowsFluent.showContextMenu")(function* (window, options) {
      if (!winuiHostReady || window.isDestroyed()) return Option.none<string | null>();
      const normalizedItems = normalizeWinUiContextMenuItems(options.items);
      if (normalizedItems.length === 0) {
        return Option.some<string | null>(null);
      }
      const ownerHwnd = readNativeWindowHandle(window);
      const state = trackedWindows.get(window);
      const zoomFactor = window.webContents.getZoomFactor();

      let positionParams: Record<string, unknown>;
      if (
        options.position !== undefined &&
        Number.isFinite(options.position.x) &&
        Number.isFinite(options.position.y) &&
        options.position.x >= 0 &&
        options.position.y >= 0 &&
        Number.isFinite(zoomFactor)
      ) {
        positionParams = {
          x: Math.floor(options.position.x * zoomFactor),
          y: Math.floor(options.position.y * zoomFactor),
        };
      } else {
        const cursor = Electron.screen.getCursorScreenPoint();
        positionParams = {
          x: 0,
          y: 0,
          screenX: cursor.x,
          screenY: cursor.y,
          isDip: true,
          useCursorPos: true,
        };
      }

      return yield* Effect.tryPromise({
        try: () =>
          sendHostRpc(
            "showContextMenu",
            {
              ...(ownerHwnd !== null && ownerHwnd !== 0n
                ? { ownerHwnd: ownerHwnd.toString() }
                : {}),
              ...positionParams,
              isDark: options.isDark ?? state?.isDark ?? lastKnownIsDark,
              items: normalizedItems,
            },
            null,
          ),
        catch: (cause) => new WindowsFluentHostRpcError({ method: "showContextMenu", cause }),
      }).pipe(
        Effect.map((result) => {
          if (typeof result === "object" && result !== null && "selectedId" in result) {
            const selectedId = (result as { selectedId?: unknown }).selectedId;
            if (typeof selectedId === "string" || selectedId === null) {
              return Option.some<string | null>(selectedId);
            }
          }
          return Option.none<string | null>();
        }),
        Effect.catch((error) =>
          logWarning("WinUI 3 MenuFlyout failed; falling back to Electron menu", {
            cause: error.cause,
          }).pipe(Effect.as(Option.none<string | null>())),
        ),
      );
    }),
  });
});

export const layer = Layer.effect(WindowsFluent, make);

export const noopLayer = Layer.succeed(
  WindowsFluent,
  WindowsFluent.of({
    capabilities: EMPTY_CAPABILITIES,
    getSystemPalette: () => null,
    isAttached: () => false,
    attach: Effect.fn("WindowsFluent.attach")(() => Effect.succeed(false)),
    updateSidebar: Effect.fn("WindowsFluent.updateSidebar")(() => Effect.void),
    reapplyZoom: Effect.fn("WindowsFluent.reapplyZoom")(() => Effect.void),
    setAppearance: Effect.fn("WindowsFluent.setAppearance")(() => Effect.void),
    detach: Effect.fn("WindowsFluent.detach")(() => Effect.void),
    showInfoBar: Effect.fn("WindowsFluent.showInfoBar")(() => Effect.void),
    openControlCenter: Effect.fn("WindowsFluent.openControlCenter")(() => Effect.void),
    showConfirmDialog: Effect.fn("WindowsFluent.showConfirmDialog")(() =>
      Effect.succeed(Option.none<boolean>()),
    ),
    showContextMenu: Effect.fn("WindowsFluent.showContextMenu")(() =>
      Effect.succeed(Option.none<string | null>()),
    ),
  }),
);
