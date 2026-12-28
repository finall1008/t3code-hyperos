import * as NodeNet from "node:net";

import {
  DesktopMacosSystemPaletteSchema,
  type DesktopMacosGlassConfig,
  type DesktopMacosHapticPattern,
  type DesktopMacosSystemPalette,
} from "@t3tools/contracts/ipc";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";

export interface MacosSidebarGlassRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly cornerRadius: number;
  readonly visible: boolean;
  readonly flush?: boolean | undefined;
}

export interface MacosGlassCapabilities {
  readonly available: boolean;
  readonly liquidGlass: boolean;
  readonly interactive: boolean;
}

interface NativeLiquidGlassApi {
  readonly capabilities: () => number;
  readonly attach: (contentViewPtr: bigint, isDark: number, backdropRgb: number) => number;
  readonly updateSidebar: (
    contentViewPtr: bigint,
    x: number,
    y: number,
    width: number,
    height: number,
    cornerRadius: number,
    visible: number,
  ) => number;
  readonly setAppearance: (contentViewPtr: bigint, isDark: number, backdropRgb: number) => number;
  readonly setConfig: (
    contentViewPtr: bigint,
    material: number,
    flush: number,
    tintStrength: number,
    cornerRadius: number,
    interactive: number,
  ) => number;
  readonly getSystemPaletteJson: () => string | null;
  readonly paletteEventFd: () => number;
  readonly performHaptic: (pattern: number) => void;
  readonly detach: (contentViewPtr: bigint) => number;
}

interface TrackedWindowState {
  readonly handle: bigint;
  isDark: boolean;
  backdropRgb: number;
  sidebarStyle: DesktopMacosGlassConfig["sidebarStyle"];
  lastCssRect: MacosSidebarGlassRect | null;
}

const DEFAULT_LIGHT_BACKDROP_RGB = 0xffffff;
const DEFAULT_DARK_BACKDROP_RGB = 0x111113;
const FFI_LIBRARY_KEY = "t3-macos-liquid-glass";
const WORKSPACE_TOPBAR_HEIGHT = 52;
const MACOS_WINDOW_BUTTON_RADIUS = 7;
const PALETTE_BUFFER_SIZE = 4096;

const GLASS_MATERIAL_TO_INT: Readonly<Record<DesktopMacosGlassConfig["material"], number>> = {
  "liquid-regular": 0,
  "liquid-clear": 1,
  vibrancy: 2,
  solid: 3,
};

const HAPTIC_PATTERN_TO_INT: Readonly<Record<DesktopMacosHapticPattern, number>> = {
  generic: 0,
  alignment: 1,
  "level-change": 2,
};

const decodeSystemPalette = Schema.decodeUnknownOption(DesktopMacosSystemPaletteSchema);

const { logInfo, logWarning } = makeComponentLogger("macos-liquid-glass");

function updateMacosTrafficLights(
  window: Electron.BrowserWindow,
  sidebarStyle: DesktopMacosGlassConfig["sidebarStyle"],
): void {
  if (window.isDestroyed() || window.isFullScreen()) return;
  const zoom = window.webContents.getZoomFactor();
  const position = {
    x: sidebarStyle === "flush" ? 16 : 22,
    y: Math.round((WORKSPACE_TOPBAR_HEIGHT * zoom) / 2 - MACOS_WINDOW_BUTTON_RADIUS),
  };
  if (typeof window.setWindowButtonPosition === "function") {
    window.setWindowButtonPosition(position);
  }
}

function parseSystemPaletteJson(raw: string | null): DesktopMacosSystemPalette | null {
  if (raw === null || raw.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Option.getOrNull(decodeSystemPalette(parsed));
  } catch {
    return null;
  }
}

function readNativeContentViewPointer(window: Electron.BrowserWindow): bigint | null {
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

class MacosLiquidGlassLoadError extends Schema.TaggedError<MacosLiquidGlassLoadError>()(
  "MacosLiquidGlassLoadError",
  {
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to load macOS Liquid Glass native helper at ${this.path}.`;
  }
}

export class MacosLiquidGlass extends Context.Service<
  MacosLiquidGlass,
  {
    readonly capabilities: MacosGlassCapabilities;
    readonly isAttached: (window: Electron.BrowserWindow) => boolean;
    readonly attach: (
      window: Electron.BrowserWindow,
      options: { readonly isDark: boolean; readonly backdropRgb?: number },
    ) => Effect.Effect<boolean>;
    readonly updateSidebar: (
      window: Electron.BrowserWindow,
      rect: MacosSidebarGlassRect,
    ) => Effect.Effect<void>;
    readonly reapplyZoom: (window: Electron.BrowserWindow) => Effect.Effect<void>;
    readonly setAppearance: (
      window: Electron.BrowserWindow,
      options: { readonly isDark: boolean; readonly backdropRgb?: number },
    ) => Effect.Effect<void>;
    readonly setConfig: (
      window: Electron.BrowserWindow,
      config: DesktopMacosGlassConfig,
    ) => Effect.Effect<void>;
    readonly getSystemPalette: () => DesktopMacosSystemPalette | null;
    readonly subscribeSystemPalette: (
      listener: (palette: DesktopMacosSystemPalette) => void,
    ) => () => void;
    readonly performHaptic: (pattern: DesktopMacosHapticPattern) => Effect.Effect<void>;
    readonly detach: (window: Electron.BrowserWindow) => Effect.Effect<void>;
  }
>()("@t3tools/desktop/window/MacosLiquidGlass") {}

async function loadNativeApi(dylibPath: string): Promise<NativeLiquidGlassApi> {
  const { DataType, load, open } = await import("ffi-rs");
  open({ library: FFI_LIBRARY_KEY, path: dylibPath });
  const missingSymbols = new Set<string>();

  const callOptional = <T>(funcName: string, fallback: T, invoke: () => T): T => {
    if (missingSymbols.has(funcName)) return fallback;
    try {
      return invoke();
    } catch {
      missingSymbols.add(funcName);
      return fallback;
    }
  };

  return {
    capabilities: () =>
      load({
        library: FFI_LIBRARY_KEY,
        funcName: "t3_glass_capabilities",
        retType: DataType.I32,
        paramsType: [],
        paramsValue: [],
      }),
    attach: (contentViewPtr, isDark, backdropRgb) =>
      load({
        library: FFI_LIBRARY_KEY,
        funcName: "t3_glass_attach",
        retType: DataType.I32,
        paramsType: [DataType.BigInt, DataType.I32, DataType.U32],
        paramsValue: [contentViewPtr, isDark, backdropRgb],
      }),
    updateSidebar: (contentViewPtr, x, y, width, height, cornerRadius, visible) =>
      load({
        library: FFI_LIBRARY_KEY,
        funcName: "t3_glass_update_sidebar",
        retType: DataType.I32,
        paramsType: [
          DataType.BigInt,
          DataType.Double,
          DataType.Double,
          DataType.Double,
          DataType.Double,
          DataType.Double,
          DataType.I32,
        ],
        paramsValue: [contentViewPtr, x, y, width, height, cornerRadius, visible],
      }),
    setAppearance: (contentViewPtr, isDark, backdropRgb) =>
      load({
        library: FFI_LIBRARY_KEY,
        funcName: "t3_glass_set_appearance",
        retType: DataType.I32,
        paramsType: [DataType.BigInt, DataType.I32, DataType.U32],
        paramsValue: [contentViewPtr, isDark, backdropRgb],
      }),
    setConfig: (contentViewPtr, material, flush, tintStrength, cornerRadius, interactive) =>
      callOptional("t3_glass_set_config", 0, () =>
        load({
          library: FFI_LIBRARY_KEY,
          funcName: "t3_glass_set_config",
          retType: DataType.I32,
          paramsType: [
            DataType.BigInt,
            DataType.I32,
            DataType.I32,
            DataType.Double,
            DataType.Double,
            DataType.I32,
          ],
          paramsValue: [contentViewPtr, material, flush, tintStrength, cornerRadius, interactive],
        }),
      ),
    getSystemPaletteJson: () =>
      callOptional("t3_glass_get_system_palette", null, () => {
        const buffer = Buffer.alloc(PALETTE_BUFFER_SIZE);
        const written = load({
          library: FFI_LIBRARY_KEY,
          funcName: "t3_glass_get_system_palette",
          retType: DataType.I32,
          paramsType: [DataType.U8Array, DataType.I32],
          paramsValue: [buffer, buffer.length],
        });
        if (written <= 0) return null;
        const limit = Math.min(written, buffer.length);
        const nul = buffer.indexOf(0);
        const end = nul >= 0 && nul < limit ? nul : limit;
        return buffer.toString("utf8", 0, end);
      }),
    paletteEventFd: () =>
      callOptional("t3_glass_palette_event_fd", -1, () =>
        load({
          library: FFI_LIBRARY_KEY,
          funcName: "t3_glass_palette_event_fd",
          retType: DataType.I32,
          paramsType: [],
          paramsValue: [],
        }),
      ),
    performHaptic: (pattern) => {
      callOptional("t3_glass_perform_haptic", 0, () =>
        load({
          library: FFI_LIBRARY_KEY,
          funcName: "t3_glass_perform_haptic",
          retType: DataType.I32,
          paramsType: [DataType.I32],
          paramsValue: [pattern],
        }),
      );
    },
    detach: (contentViewPtr) =>
      load({
        library: FFI_LIBRARY_KEY,
        funcName: "t3_glass_detach",
        retType: DataType.I32,
        paramsType: [DataType.BigInt],
        paramsValue: [contentViewPtr],
      }),
  };
}

export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;

  let api: NativeLiquidGlassApi | null = null;
  let capabilities: MacosGlassCapabilities = {
    available: false,
    liquidGlass: false,
    interactive: false,
  };

  if (environment.platform === "darwin") {
    const candidatePath = environment.isPackaged
      ? environment.path.join(
          environment.resourcesPath,
          "macos-liquid-glass",
          "libt3_macos_liquid_glass.dylib",
        )
      : environment.path.join(
          environment.rootDir,
          "native",
          "macos-liquid-glass",
          "build",
          environment.processArch,
          "libt3_macos_liquid_glass.dylib",
        );

    const exists = yield* fileSystem.exists(candidatePath).pipe(Effect.orElseSucceed(() => false));
    if (exists) {
      const loaded = yield* Effect.tryPromise({
        try: () => loadNativeApi(candidatePath),
        catch: (cause) => new MacosLiquidGlassLoadError({ path: candidatePath, cause }),
      }).pipe(
        Effect.catch((error) =>
          logWarning("failed to load macOS Liquid Glass native helper", {
            path: error.path,
            cause: error.cause,
          }).pipe(Effect.as(null)),
        ),
      );
      if (loaded !== null) {
        api = loaded;
        const flags = loaded.capabilities();
        capabilities = {
          available: (flags & 1) !== 0,
          liquidGlass: (flags & 2) !== 0,
          interactive: (flags & 4) !== 0,
        };
        yield* logInfo("loaded macOS Liquid Glass native helper", {
          path: candidatePath,
          capabilities,
        });
      }
    }
  }

  const trackedWindows = new WeakMap<Electron.BrowserWindow, TrackedWindowState>();
  const paletteListeners = new Set<(palette: DesktopMacosSystemPalette) => void>();
  let cachedPalette: DesktopMacosSystemPalette | null = null;
  let paletteSocket: NodeNet.Socket | null = null;
  let paletteSocketInitialized = false;

  const readLatestPalette = (): DesktopMacosSystemPalette | null => {
    if (api === null) return cachedPalette;
    const parsed = parseSystemPaletteJson(api.getSystemPaletteJson());
    if (parsed !== null) {
      cachedPalette = parsed;
    }
    return cachedPalette;
  };

  const ensurePaletteEventSocket = () => {
    if (paletteSocketInitialized || api === null) return;
    paletteSocketInitialized = true;
    const fd = api.paletteEventFd();
    if (fd < 0) return;

    let remainder = "";
    try {
      const socket = new NodeNet.Socket({ fd, readable: true, writable: false });
      // Never block Electron app shutdown on an idle native notification pipe.
      socket.unref();
      socket.setEncoding("utf8");
      socket.on("data", (chunk: string) => {
        remainder += chunk;
        let newlineIndex = remainder.indexOf("\n");
        while (newlineIndex >= 0) {
          const line = remainder.slice(0, newlineIndex).trim();
          remainder = remainder.slice(newlineIndex + 1);
          if (line.length > 0) {
            const palette = parseSystemPaletteJson(line);
            if (palette !== null) {
              cachedPalette = palette;
              for (const listener of paletteListeners) {
                try {
                  listener(palette);
                } catch {}
              }
            }
          }
          newlineIndex = remainder.indexOf("\n");
        }
      });
      socket.on("error", () => {
        socket.destroy();
        if (paletteSocket === socket) {
          paletteSocket = null;
        }
      });
      socket.on("close", () => {
        if (paletteSocket === socket) {
          paletteSocket = null;
        }
      });
      paletteSocket = socket;
    } catch {}
  };

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      paletteSocket?.destroy();
      paletteSocket = null;
      paletteListeners.clear();
    }),
  );

  const pushSidebarRect = (
    nativeApi: NativeLiquidGlassApi,
    window: Electron.BrowserWindow,
    state: TrackedWindowState,
    rect: MacosSidebarGlassRect,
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

  return MacosLiquidGlass.of({
    capabilities,
    isAttached: (window) => trackedWindows.has(window),
    attach: Effect.fn("MacosLiquidGlass.attach")(function* (window, options) {
      if (api === null || !capabilities.available || window.isDestroyed()) return false;
      const handle = readNativeContentViewPointer(window);
      if (handle === null || handle === 0n) return false;
      const backdropRgb = options.backdropRgb ?? defaultBackdropRgb(options.isDark);
      const attached = yield* Effect.sync(() =>
        api!.attach(handle, options.isDark ? 1 : 0, backdropRgb),
      );
      if (attached === 0) return false;
      trackedWindows.set(window, {
        handle,
        isDark: options.isDark,
        backdropRgb,
        sidebarStyle: "flush",
        lastCssRect: null,
      });
      window.once("closed", () => {
        trackedWindows.delete(window);
      });
      return true;
    }),
    updateSidebar: Effect.fn("MacosLiquidGlass.updateSidebar")(function* (window, rect) {
      if (api === null || window.isDestroyed()) return;
      const state = trackedWindows.get(window);
      if (!state) return;
      state.lastCssRect = rect;
      yield* Effect.sync(() => {
        pushSidebarRect(api!, window, state, rect);
      });
    }),
    reapplyZoom: Effect.fn("MacosLiquidGlass.reapplyZoom")(function* (window) {
      if (api === null || window.isDestroyed()) return;
      const state = trackedWindows.get(window);
      if (!state) return;
      yield* Effect.sync(() => {
        updateMacosTrafficLights(window, state.sidebarStyle);
        if (state.lastCssRect !== null) {
          pushSidebarRect(api!, window, state, state.lastCssRect);
        }
      });
    }),
    setAppearance: Effect.fn("MacosLiquidGlass.setAppearance")(function* (window, options) {
      if (api === null || window.isDestroyed()) return;
      const state = trackedWindows.get(window);
      if (!state) return;
      state.isDark = options.isDark;
      if (options.backdropRgb !== undefined) {
        state.backdropRgb = options.backdropRgb;
      } else {
        state.backdropRgb = defaultBackdropRgb(options.isDark);
      }
      yield* Effect.sync(() => {
        api!.setAppearance(state.handle, state.isDark ? 1 : 0, state.backdropRgb);
      });
    }),
    setConfig: Effect.fn("MacosLiquidGlass.setConfig")(function* (window, config) {
      if (window.isDestroyed()) return;
      const state = trackedWindows.get(window);
      if (state) {
        state.sidebarStyle = config.sidebarStyle;
      }
      yield* Effect.sync(() => {
        updateMacosTrafficLights(window, config.sidebarStyle);
        if (api === null || !state) return;
        const materialInt = GLASS_MATERIAL_TO_INT[config.material] ?? 0;
        const flushInt = config.sidebarStyle === "flush" ? 1 : 0;
        api.setConfig(
          state.handle,
          materialInt,
          flushInt,
          config.tintStrength,
          config.cornerRadius,
          config.interactive ? 1 : 0,
        );
      });
    }),
    getSystemPalette: () => readLatestPalette(),
    subscribeSystemPalette: (listener) => {
      paletteListeners.add(listener);
      ensurePaletteEventSocket();
      return () => {
        paletteListeners.delete(listener);
      };
    },
    performHaptic: Effect.fn("MacosLiquidGlass.performHaptic")(function* (pattern) {
      if (api === null) return;
      const code = HAPTIC_PATTERN_TO_INT[pattern] ?? 0;
      yield* Effect.sync(() => {
        api!.performHaptic(code);
      });
    }),
    detach: Effect.fn("MacosLiquidGlass.detach")(function* (window) {
      if (api === null) return;
      const state = trackedWindows.get(window);
      if (!state) return;
      trackedWindows.delete(window);
      yield* Effect.sync(() => {
        api!.detach(state.handle);
      });
    }),
  });
});

export const layer = Layer.effect(MacosLiquidGlass, make);

export const noopLayer = Layer.succeed(
  MacosLiquidGlass,
  MacosLiquidGlass.of({
    capabilities: { available: false, liquidGlass: false, interactive: false },
    isAttached: () => false,
    attach: Effect.fn("MacosLiquidGlass.attach")(() => Effect.succeed(false)),
    updateSidebar: Effect.fn("MacosLiquidGlass.updateSidebar")(() => Effect.void),
    reapplyZoom: Effect.fn("MacosLiquidGlass.reapplyZoom")(() => Effect.void),
    setAppearance: Effect.fn("MacosLiquidGlass.setAppearance")(() => Effect.void),
    setConfig: Effect.fn("MacosLiquidGlass.setConfig")(() => Effect.void),
    getSystemPalette: () => null,
    subscribeSystemPalette: () => () => {},
    performHaptic: Effect.fn("MacosLiquidGlass.performHaptic")(() => Effect.void),
    detach: Effect.fn("MacosLiquidGlass.detach")(() => Effect.void),
  }),
);
