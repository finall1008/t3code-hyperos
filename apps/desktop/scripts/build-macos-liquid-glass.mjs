import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

// oxlint-disable-next-line t3code/no-global-process-runtime -- Native build targets the host platform/arch.
const hostArch = process.arch;
// oxlint-disable-next-line t3code/no-global-process-runtime -- AppKit exists only on macOS.
const hostPlatform = process.platform;

const { values } = NodeUtil.parseArgs({
  options: { output: { type: "string" }, arch: { type: "string", default: hostArch } },
});
const required = values.output !== undefined;

if (hostPlatform !== "darwin") {
  const root = NodeURL.fileURLToPath(
    new URL("../../../native/macos-liquid-glass/", import.meta.url),
  );
  const prebuilt = NodePath.resolve(root, "build", values.arch, "libt3_macos_liquid_glass.dylib");
  if (values.output !== undefined && NodeFS.existsSync(prebuilt)) {
    NodeFS.mkdirSync(NodePath.dirname(values.output), { recursive: true });
    NodeFS.copyFileSync(prebuilt, values.output);
    NodeFS.chmodSync(values.output, 0o755);
  } else if (required) {
    throw new Error("The macOS Liquid Glass helper can only be built on macOS.");
  }
} else {
  const targets = { arm64: ["arm64"], x64: ["x86_64"], universal: ["arm64", "x86_64"] }[
    values.arch
  ];
  if (targets === undefined) throw new Error(`Unsupported macOS architecture: ${values.arch}`);
  const root = NodeURL.fileURLToPath(
    new URL("../../../native/macos-liquid-glass/", import.meta.url),
  );
  const source = NodePath.resolve(root, "MacosLiquidGlass.m");
  const output =
    values.output ?? NodePath.resolve(root, "build", values.arch, "libt3_macos_liquid_glass.dylib");

  let current = false;
  try {
    current =
      NodeFS.statSync(output).mtimeMs >=
      Math.max(
        NodeFS.statSync(source).mtimeMs,
        NodeFS.statSync(NodeURL.fileURLToPath(import.meta.url)).mtimeMs,
      );
  } catch {}

  if (!current) {
    NodeFS.mkdirSync(NodePath.dirname(output), { recursive: true });
    const temporary = `${output}.${process.pid}.tmp`;
    const slices = targets.map((target) => `${temporary}.${target}`);
    try {
      targets.forEach((target, index) =>
        NodeChildProcess.execFileSync(
          "xcrun",
          [
            "clang",
            "-O2",
            "-Wall",
            "-Wextra",
            "-fobjc-arc",
            "-shared",
            "-mmacosx-version-min=14.0",
            "-arch",
            target,
            "-framework",
            "AppKit",
            "-framework",
            "QuartzCore",
            "-install_name",
            "@rpath/libt3_macos_liquid_glass.dylib",
            source,
            "-o",
            slices[index],
          ],
          { stdio: "inherit" },
        ),
      );
      if (slices.length === 1) {
        NodeFS.renameSync(slices[0], temporary);
      } else {
        NodeChildProcess.execFileSync(
          "xcrun",
          ["lipo", "-create", ...slices, "-output", temporary],
          {
            stdio: "inherit",
          },
        );
      }
      NodeFS.renameSync(temporary, output);
    } catch (cause) {
      if (required) {
        throw new Error("Building the macOS Liquid Glass helper failed.", { cause });
      }
      console.warn(
        "Skipping the macOS Liquid Glass helper; falling back to standard Electron window appearance.",
      );
    } finally {
      for (const file of [temporary, ...slices]) NodeFS.rmSync(file, { force: true });
    }
  }
}
