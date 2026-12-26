// oxlint-disable effecttsgo/node-builtin-import -- Replaces ad-hoc signed macOS app bundles via ditto and a detached shell swap helper.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export interface StagedMacUpdate {
  readonly targetAppPath: string;
  readonly stagedAppPath: string;
  readonly stageDir: string;
}

const MAC_SWAP_SCRIPT = [
  "set -eu",
  'PARENT_PID="$1"',
  'TARGET_APP="$2"',
  'STAGED_APP="$3"',
  'STAGE_DIR="$4"',
  'RELAUNCH="$5"',
  'BACKUP_APP="${TARGET_APP}.hypercode-backup.$$"',
  "i=0",
  'while kill -0 "$PARENT_PID" 2>/dev/null; do',
  "  i=$((i + 1))",
  '  if [ "$i" -ge 150 ]; then',
  "    exit 1",
  "  fi",
  "  sleep 0.2",
  "done",
  'rm -rf "$BACKUP_APP"',
  'mv "$TARGET_APP" "$BACKUP_APP"',
  'if ! mv "$STAGED_APP" "$TARGET_APP"; then',
  '  mv "$BACKUP_APP" "$TARGET_APP" 2>/dev/null || true',
  '  rm -rf "$STAGE_DIR" 2>/dev/null || true',
  "  exit 1",
  "fi",
  'rm -rf "$BACKUP_APP" "$STAGE_DIR" 2>/dev/null || true',
  '/usr/bin/xattr -cr "$TARGET_APP" 2>/dev/null || true',
  'if [ "$RELAUNCH" = "1" ]; then',
  "  unset ELECTRON_RUN_AS_NODE",
  "  sleep 1",
  '  /usr/bin/open "$TARGET_APP" || /usr/bin/open -n "$TARGET_APP"',
  "fi",
].join("\n");

function execFileAsync(
  file: string,
  args: ReadonlyArray<string>,
  options: { readonly timeout?: number } = {},
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      file,
      [...args],
      { encoding: "utf8", timeout: options.timeout ?? 30_000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new Error(`${file} ${args.join(" ")} failed: ${stderr.trim() || error.message}`, {
              cause: error,
            }),
          );
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

export function resolveMacAppBundlePath(execPath: string): string | null {
  const normalized = NodePath.resolve(execPath);
  const marker = `.app${NodePath.sep}Contents${NodePath.sep}MacOS${NodePath.sep}`;
  const index = normalized.lastIndexOf(marker);
  if (index <= 0) return null;
  return normalized.slice(0, index + 4);
}

export async function isMacAppDeveloperIdSigned(appBundlePath: string): Promise<boolean> {
  try {
    const { stderr } = await execFileAsync("/usr/bin/codesign", ["-dvv", appBundlePath]);
    return /^Authority=Developer ID Application:/m.test(stderr);
  } catch {
    return false;
  }
}

export async function readMacBundleIdentifier(appBundlePath: string): Promise<string | null> {
  const plistPath = NodePath.join(appBundlePath, "Contents", "Info.plist");
  try {
    const { stdout } = await execFileAsync("/usr/libexec/PlistBuddy", [
      "-c",
      "Print :CFBundleIdentifier",
      plistPath,
    ]);
    const id = stdout.trim();
    return id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

async function findExtractedAppBundle(
  stageDir: string,
  preferredName: string,
): Promise<string | null> {
  const entries = await NodeFSP.readdir(stageDir, { withFileTypes: true });
  const appDirs = entries
    .filter((entry) => entry.isDirectory() && entry.name.endsWith(".app"))
    .map((entry) => entry.name);
  const matched = appDirs.find((name) => name === preferredName) ?? appDirs[0];
  return matched ? NodePath.join(stageDir, matched) : null;
}

export async function cleanupStagedMacUpdate(staged: StagedMacUpdate | null): Promise<void> {
  if (!staged) return;
  await NodeFSP.rm(staged.stageDir, { recursive: true, force: true }).catch(() => {});
}

export async function stageMacZipUpdate(options: {
  readonly zipPath: string;
  readonly targetAppPath: string;
  readonly stageRootDir?: string;
}): Promise<StagedMacUpdate> {
  const { zipPath, targetAppPath, stageRootDir } = options;
  if (!targetAppPath.endsWith(".app")) {
    throw new Error(`Target path is not a macOS application bundle: ${targetAppPath}`);
  }
  const parentDir = NodePath.dirname(targetAppPath);
  try {
    await NodeFSP.access(parentDir, NodeFS.constants.W_OK);
  } catch (cause) {
    throw new Error(
      `Cannot replace ${targetAppPath}: ${parentDir} is not writable. Move the app to /Applications and try again.`,
      { cause },
    );
  }

  const expectedBundleId = await readMacBundleIdentifier(targetAppPath);
  const stageDir = await NodeFSP.mkdtemp(
    NodePath.join(stageRootDir ?? NodeOS.tmpdir(), "hypercode-update-"),
  );

  try {
    await execFileAsync("/usr/bin/ditto", ["-x", "-k", zipPath, stageDir], { timeout: 120_000 });
    const stagedAppPath = await findExtractedAppBundle(stageDir, NodePath.basename(targetAppPath));
    if (!stagedAppPath) {
      throw new Error(`Update archive did not contain a .app bundle: ${zipPath}`);
    }

    const macosDirStat = await NodeFSP.stat(NodePath.join(stagedAppPath, "Contents", "MacOS"));
    if (!macosDirStat.isDirectory()) {
      throw new Error(`Extracted app bundle is missing Contents/MacOS: ${stagedAppPath}`);
    }

    if (expectedBundleId !== null) {
      const stagedBundleId = await readMacBundleIdentifier(stagedAppPath);
      if (stagedBundleId !== expectedBundleId) {
        throw new Error(
          `Update bundle identifier mismatch: expected ${expectedBundleId}, got ${stagedBundleId ?? "none"}`,
        );
      }
    }

    await execFileAsync("/usr/bin/xattr", ["-cr", stagedAppPath]).catch(() => {});
    return { targetAppPath, stagedAppPath, stageDir };
  } catch (error) {
    await NodeFSP.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export function spawnMacSwapAndRelaunch(options: {
  readonly parentPid: number;
  readonly targetAppPath: string;
  readonly stagedAppPath: string;
  readonly stageDir: string;
  readonly relaunch: boolean;
}): NodeChildProcess.ChildProcess {
  const child = NodeChildProcess.spawn(
    "/bin/sh",
    [
      "-c",
      MAC_SWAP_SCRIPT,
      "hypercode-swap",
      String(options.parentPid),
      options.targetAppPath,
      options.stagedAppPath,
      options.stageDir,
      options.relaunch ? "1" : "0",
    ],
    {
      detached: true,
      stdio: "ignore",
    },
  );
  child.unref();
  return child;
}
