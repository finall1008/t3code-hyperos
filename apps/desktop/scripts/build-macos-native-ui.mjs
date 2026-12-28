import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

// oxlint-disable-next-line t3code/no-global-process-runtime -- Native build targets the host platform/arch.
const hostArch = process.arch;
// oxlint-disable-next-line t3code/no-global-process-runtime -- AppKit & SwiftUI exist only on macOS.
const hostPlatform = process.platform;

const { values } = NodeUtil.parseArgs({
  options: { output: { type: "string" }, arch: { type: "string", default: hostArch } },
});
const required = values.output !== undefined;

if (hostPlatform !== "darwin") {
  const root = NodeURL.fileURLToPath(new URL("../../../native/macos-native-ui/", import.meta.url));
  const prebuilt = NodePath.resolve(root, "build", values.arch, "libt3_macos_native_ui.dylib");
  if (values.output !== undefined && NodeFS.existsSync(prebuilt)) {
    NodeFS.mkdirSync(NodePath.dirname(values.output), { recursive: true });
    NodeFS.copyFileSync(prebuilt, values.output);
    NodeFS.chmodSync(values.output, 0o755);
  } else if (required) {
    throw new Error("The macOS Native UI library can only be built on macOS.");
  }
} else {
  const targets = { arm64: ["arm64"], x64: ["x86_64"], universal: ["arm64", "x86_64"] }[
    values.arch
  ];
  if (targets === undefined) throw new Error(`Unsupported macOS architecture: ${values.arch}`);
  const root = NodeURL.fileURLToPath(new URL("../../../native/macos-native-ui/", import.meta.url));
  const sources = NodeFS.readdirSync(root)
    .filter((file) => file.endsWith(".swift"))
    .sort()
    .map((file) => NodePath.resolve(root, file));
  const output =
    values.output ?? NodePath.resolve(root, "build", values.arch, "libt3_macos_native_ui.dylib");

  let current = false;
  try {
    current =
      NodeFS.statSync(output).mtimeMs >=
      Math.max(
        ...sources.map((source) => NodeFS.statSync(source).mtimeMs),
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
            "swiftc",
            "-O",
            "-swift-version",
            "5",
            "-emit-library",
            "-parse-as-library",
            "-target",
            `${target}-apple-macos14.0`,
            "-Xlinker",
            "-install_name",
            "-Xlinker",
            "@rpath/libt3_macos_native_ui.dylib",
            "-framework",
            "AppKit",
            "-framework",
            "SwiftUI",
            "-framework",
            "QuartzCore",
            "-framework",
            "QuickLookUI",
            "-framework",
            "UniformTypeIdentifiers",
            ...sources,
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
        throw new Error("Building the macOS Native UI library failed.", { cause });
      }
      console.warn("Skipping the macOS Native UI library; falling back to standard Electron UI.");
    } finally {
      for (const file of [temporary, ...slices]) NodeFS.rmSync(file, { force: true });
    }
  }
}
