import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

// oxlint-disable-next-line t3code/no-global-process-runtime -- Native build targets the host platform/arch.
const hostArch = process.arch;
// oxlint-disable-next-line t3code/no-global-process-runtime -- DWM/WinRT Fluent helpers exist only on Windows.
const hostPlatform = process.platform;

const { values } = NodeUtil.parseArgs({
  options: {
    output: { type: "string" },
    arch: { type: "string", default: hostArch },
    "host-output": { type: "string" },
    "require-host": { type: "boolean", default: false },
  },
});

const required = values.output !== undefined;
const requireHost = values["require-host"] === true;
const hostOutput = values["host-output"];

const archConfig = {
  x64: { peMachine: 0x8664, rid: "win-x64" },
  arm64: { peMachine: 0xaa64, rid: "win-arm64" },
}[values.arch];

if (archConfig === undefined) {
  throw new Error(`Unsupported Windows architecture: ${values.arch}`);
}

const fluentRoot = NodeURL.fileURLToPath(
  new URL("../../../native/windows-winui-fluent/", import.meta.url),
);
const hostRoot = NodeURL.fileURLToPath(
  new URL("../../../native/windows-winui-host/", import.meta.url),
);
const scriptPath = NodeURL.fileURLToPath(import.meta.url);

function matchesPeMachine(filePath, expectedMachine) {
  try {
    const buffer = NodeFS.readFileSync(filePath);
    if (buffer.length < 0x40 || buffer.readUInt16LE(0) !== 0x5a4d) return false;
    const peOffset = buffer.readUInt32LE(0x3c);
    if (peOffset + 6 > buffer.length) return false;
    if (buffer.readUInt32LE(peOffset) !== 0x00004550) return false;
    return buffer.readUInt16LE(peOffset + 4) === expectedMachine;
  } catch {
    return false;
  }
}

function findVsInstallationPath() {
  const candidates = [
    NodePath.join(
      // oxlint-disable-next-line t3code/no-global-process-runtime -- Reading standard Visual Studio installer env vars.
      process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
      "Microsoft Visual Studio",
      "Installer",
      "vswhere.exe",
    ),
    NodePath.join(
      // oxlint-disable-next-line t3code/no-global-process-runtime -- Reading standard Visual Studio installer env vars.
      process.env.ProgramFiles ?? "C:\\Program Files",
      "Microsoft Visual Studio",
      "Installer",
      "vswhere.exe",
    ),
  ];

  const vswhere = candidates.find((candidate) => NodeFS.existsSync(candidate));
  if (vswhere === undefined) {
    throw new Error("Could not locate vswhere.exe. Install Visual Studio Build Tools with C++.");
  }

  const installPath = NodeChildProcess.execFileSync(
    vswhere,
    [
      "-latest",
      "-products",
      "*",
      "-requires",
      "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
      "-property",
      "installationPath",
    ],
    { encoding: "utf8" },
  ).trim();

  if (installPath.length === 0) {
    throw new Error(
      "Could not locate a Visual Studio installation with Microsoft.VisualStudio.Component.VC.Tools.x86.x64.",
    );
  }

  return installPath;
}

function resolveVcVarsCommand(vsInstallPath, targetArch) {
  const buildDir = NodePath.join(vsInstallPath, "VC", "Auxiliary", "Build");
  if (targetArch === "x64") {
    const vcvars64 = NodePath.join(buildDir, "vcvars64.bat");
    if (NodeFS.existsSync(vcvars64)) {
      return `"${vcvars64}"`;
    }
    const vcvarsAll = NodePath.join(buildDir, "vcvarsall.bat");
    if (NodeFS.existsSync(vcvarsAll)) {
      return `"${vcvarsAll}" amd64`;
    }
  } else if (targetArch === "arm64") {
    const vcvarsAll = NodePath.join(buildDir, "vcvarsall.bat");
    if (NodeFS.existsSync(vcvarsAll)) {
      const arg = hostArch === "arm64" ? "arm64" : "amd64_arm64";
      return `"${vcvarsAll}" ${arg}`;
    }
  }
  throw new Error(`Could not locate MSVC vcvars script for ${targetArch} in ${buildDir}.`);
}

function resolveDotnetExecutable() {
  try {
    NodeChildProcess.execFileSync("dotnet", ["--version"], { stdio: "ignore" });
    return "dotnet";
  } catch {}
  const fallback = NodePath.join(
    // oxlint-disable-next-line t3code/no-global-process-runtime -- Checking default Windows dotnet install path.
    process.env.ProgramFiles ?? "C:\\Program Files",
    "dotnet",
    "dotnet.exe",
  );
  if (NodeFS.existsSync(fallback)) {
    return fallback;
  }
  return undefined;
}

function newestMtimeInDir(dirPath) {
  let newest = 0;
  for (const entry of NodeFS.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === "bin" || entry.name === "obj" || entry.name === "build") continue;
    const fullPath = NodePath.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      newest = Math.max(newest, newestMtimeInDir(fullPath));
    } else if (entry.isFile()) {
      newest = Math.max(newest, NodeFS.statSync(fullPath).mtimeMs);
    }
  }
  return newest;
}

function copyDirectoryContents(srcDir, dstDir) {
  NodeFS.mkdirSync(dstDir, { recursive: true });
  for (const entry of NodeFS.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = NodePath.join(srcDir, entry.name);
    const dstPath = NodePath.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryContents(srcPath, dstPath);
    } else if (entry.isFile()) {
      NodeFS.copyFileSync(srcPath, dstPath);
    }
  }
}

function buildOptionalWinUiHost() {
  const csproj = NodePath.resolve(hostRoot, "HyperCode.WinUI.csproj");
  if (!NodeFS.existsSync(csproj)) {
    return;
  }

  const hostBuildDir = NodePath.resolve(hostRoot, "build", values.arch);
  const hostExe = NodePath.join(hostBuildDir, "HyperCode.WinUI.exe");

  if (hostPlatform !== "win32") {
    if (hostOutput !== undefined && NodeFS.existsSync(hostExe)) {
      copyDirectoryContents(hostBuildDir, hostOutput);
    }
    return;
  }

  const dotnet = resolveDotnetExecutable();
  if (dotnet === undefined) {
    if (requireHost) {
      throw new Error("Building HyperCode.WinUI host failed: dotnet SDK not found.");
    }
    console.warn("Skipping HyperCode.WinUI host build; dotnet SDK not found.");
    return;
  }

  let hostCurrent = false;
  try {
    const newestSource = Math.max(newestMtimeInDir(hostRoot), NodeFS.statSync(scriptPath).mtimeMs);
    hostCurrent = NodeFS.statSync(hostExe).mtimeMs >= newestSource;
  } catch {}

  if (!hostCurrent) {
    try {
      NodeFS.mkdirSync(hostBuildDir, { recursive: true });
      NodeChildProcess.execFileSync(
        dotnet,
        ["build", csproj, "-c", "Release", `-p:Platform=${values.arch}`, "--nologo"],
        { cwd: hostRoot, stdio: "inherit" },
      );
      if (!NodeFS.existsSync(hostExe)) {
        throw new Error(`Expected WinUI host binary was not produced at ${hostExe}.`);
      }
    } catch (cause) {
      if (requireHost) {
        throw new Error("Building HyperCode.WinUI host failed.", { cause });
      }
      console.warn(
        `Skipping HyperCode.WinUI host build (${cause instanceof Error ? cause.message : String(cause)}).`,
      );
      return;
    }
  }

  if (hostOutput !== undefined && NodeFS.existsSync(hostBuildDir)) {
    copyDirectoryContents(hostBuildDir, hostOutput);
  }
}

if (hostPlatform !== "win32") {
  const prebuilt = NodePath.resolve(fluentRoot, "build", values.arch, "t3_windows_fluent.dll");
  if (values.output !== undefined && NodeFS.existsSync(prebuilt)) {
    NodeFS.mkdirSync(NodePath.dirname(values.output), { recursive: true });
    NodeFS.copyFileSync(prebuilt, values.output);
  } else if (required) {
    throw new Error("The Windows Fluent helper can only be built on Windows.");
  }
  buildOptionalWinUiHost();
} else {
  const sourceCpp = NodePath.resolve(fluentRoot, "WindowsFluent.cpp");
  const sourceHeader = NodePath.resolve(fluentRoot, "WindowsFluent.h");
  const output =
    values.output ?? NodePath.resolve(fluentRoot, "build", values.arch, "t3_windows_fluent.dll");

  let current = false;
  try {
    current =
      NodeFS.statSync(output).mtimeMs >=
        Math.max(
          NodeFS.statSync(sourceCpp).mtimeMs,
          NodeFS.statSync(sourceHeader).mtimeMs,
          NodeFS.statSync(scriptPath).mtimeMs,
        ) && matchesPeMachine(output, archConfig.peMachine);
  } catch {}

  if (!current) {
    NodeFS.mkdirSync(NodePath.dirname(output), { recursive: true });
    const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-windows-fluent-"));
    const tempDll = NodePath.join(tempDir, "t3_windows_fluent.dll");
    const tempLib = NodePath.join(tempDir, "t3_windows_fluent.lib");
    // oxlint-disable-next-line t3code/no-global-process-runtime -- Unique staging suffix for atomic replace.
    const stagingOutput = `${output}.${process.pid}.tmp`;

    try {
      const vsInstallPath = findVsInstallationPath();
      const vcvarsCmd = resolveVcVarsCommand(vsInstallPath, values.arch);

      const clCommand = [
        `call ${vcvarsCmd} >nul`,
        [
          "cl.exe",
          "/nologo",
          "/O2",
          "/W4",
          "/EHsc",
          "/std:c++20",
          "/LD",
          "/DUNICODE",
          "/D_UNICODE",
          "/DWIN32_LEAN_AND_MEAN",
          "/DT3_WINUI_FLUENT_EXPORTS",
          `/Fo"${tempDir}\\\\"`,
          `/Fe"${tempDll}"`,
          `"${sourceCpp}"`,
          "/link",
          "/DLL",
          `/IMPLIB:"${tempLib}"`,
          `/OUT:"${tempDll}"`,
          "dwmapi.lib",
          "comctl32.lib",
          "uxtheme.lib",
          "user32.lib",
          "gdi32.lib",
          "windowsapp.lib",
          "ole32.lib",
        ].join(" "),
      ].join(" && ");

      NodeChildProcess.execFileSync("cmd.exe", ["/d", "/s", "/c", `"${clCommand}"`], {
        stdio: "inherit",
        windowsVerbatimArguments: true,
      });

      if (!matchesPeMachine(tempDll, archConfig.peMachine)) {
        throw new Error(`MSVC did not produce a Windows ${values.arch} DLL.`);
      }

      // Copy into destination directory before rename for atomic replacement across volumes.
      NodeFS.copyFileSync(tempDll, stagingOutput);
      NodeFS.renameSync(stagingOutput, output);
    } catch (cause) {
      if (required) {
        throw new Error("Building the Windows Fluent helper failed.", { cause });
      }
      console.warn(
        "Skipping the Windows Fluent helper; falling back to standard Electron window appearance.",
      );
    } finally {
      NodeFS.rmSync(stagingOutput, { force: true });
      NodeFS.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  buildOptionalWinUiHost();
}
