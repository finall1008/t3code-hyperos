// oxlint-disable effecttsgo/node-builtin-import -- Exercises real macOS ditto extraction and atomic .app bundle swap in a temp directory.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  isMacAppDeveloperIdSigned,
  readMacBundleIdentifier,
  resolveMacAppBundlePath,
  spawnMacSwapAndRelaunch,
  stageMacZipUpdate,
} from "./macosAdhocUpdater.ts";

function execFileSync(file: string, args: ReadonlyArray<string>): void {
  NodeChildProcess.execFileSync(file, [...args], { stdio: "pipe" });
}

async function createMinimalAppBundle(options: {
  readonly appPath: string;
  readonly bundleId: string;
  readonly version: string;
}): Promise<void> {
  const macosDir = NodePath.join(options.appPath, "Contents", "MacOS");
  await NodeFSP.mkdir(macosDir, { recursive: true });
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>${options.bundleId}</string>
  <key>CFBundleShortVersionString</key>
  <string>${options.version}</string>
  <key>CFBundleExecutable</key>
  <string>HyperCode</string>
</dict>
</plist>
`;
  await NodeFSP.writeFile(NodePath.join(options.appPath, "Contents", "Info.plist"), plist, "utf8");
  const binPath = NodePath.join(macosDir, "HyperCode");
  await NodeFSP.writeFile(binPath, `#!/bin/sh\necho ${options.version}\n`, { mode: 0o755 });
  await NodeFSP.writeFile(
    NodePath.join(options.appPath, "Contents", "version.txt"),
    options.version,
  );
}

describe("macosAdhocUpdater", () => {
  it("resolves .app bundle paths from macOS executable paths", () => {
    expect(resolveMacAppBundlePath("/Applications/HyperCode.app/Contents/MacOS/HyperCode")).toBe(
      "/Applications/HyperCode.app",
    );
    expect(
      resolveMacAppBundlePath("/Users/test/My Apps/HyperCode.app/Contents/MacOS/HyperCode"),
    ).toBe("/Users/test/My Apps/HyperCode.app");
    expect(resolveMacAppBundlePath("/usr/local/bin/electron")).toBeNull();
  });

  it.skipIf(!NodeFS.existsSync("/usr/bin/ditto"))(
    "stages a ditto zip, rejects mismatched bundle IDs, and atomically swaps after parent exits",
    async () => {
      const workDir = await NodeFSP.mkdtemp(
        NodePath.join(NodeOS.tmpdir(), "hypercode-adhoc-test-"),
      );
      try {
        const targetApp = NodePath.join(workDir, "HyperCode.app");
        await createMinimalAppBundle({
          appPath: targetApp,
          bundleId: "com.t3tools.t3code",
          version: "0.1.18",
        });

        expect(await isMacAppDeveloperIdSigned(targetApp)).toBe(false);
        expect(await readMacBundleIdentifier(targetApp)).toBe("com.t3tools.t3code");

        // Build a valid v0.1.19 zip archive with ditto
        const srcV2Dir = NodePath.join(workDir, "src-v2");
        const srcV2App = NodePath.join(srcV2Dir, "HyperCode.app");
        await createMinimalAppBundle({
          appPath: srcV2App,
          bundleId: "com.t3tools.t3code",
          version: "0.1.19",
        });
        const v2Zip = NodePath.join(workDir, "HyperCode-0.1.19-arm64.zip");
        execFileSync("/usr/bin/ditto", ["-c", "-k", "--keepParent", srcV2App, v2Zip]);

        // Build a mismatched bundle ID zip and verify stageMacZipUpdate rejects it
        const badDir = NodePath.join(workDir, "src-bad");
        const badApp = NodePath.join(badDir, "HyperCode.app");
        await createMinimalAppBundle({
          appPath: badApp,
          bundleId: "com.example.other",
          version: "0.1.19",
        });
        const badZip = NodePath.join(workDir, "Bad-0.1.19-arm64.zip");
        execFileSync("/usr/bin/ditto", ["-c", "-k", "--keepParent", badApp, badZip]);
        await expect(
          stageMacZipUpdate({ zipPath: badZip, targetAppPath: targetApp, stageRootDir: workDir }),
        ).rejects.toThrow("bundle identifier mismatch");

        // Stage valid update
        const staged = await stageMacZipUpdate({
          zipPath: v2Zip,
          targetAppPath: targetApp,
          stageRootDir: workDir,
        });
        expect(staged.targetAppPath).toBe(targetApp);
        expect(await readMacBundleIdentifier(staged.stagedAppPath)).toBe("com.t3tools.t3code");

        // Spawn a short-lived dummy parent process, trigger swap without GUI relaunch, wait for helper exit
        const dummyParent = NodeChildProcess.spawn("/bin/sleep", ["0.3"]);
        const parentPid = dummyParent.pid!;
        const swapChild = spawnMacSwapAndRelaunch({
          parentPid,
          targetAppPath: staged.targetAppPath,
          stagedAppPath: staged.stagedAppPath,
          stageDir: staged.stageDir,
          relaunch: false,
        });

        await new Promise<void>((resolve, reject) => {
          swapChild.once("error", reject);
          swapChild.once("exit", (code) => {
            if (code === 0) resolve();
            else reject(new Error(`macOS swap helper exited with code ${String(code)}`));
          });
        });

        const updatedVersion = await NodeFSP.readFile(
          NodePath.join(targetApp, "Contents", "version.txt"),
          "utf8",
        );
        expect(updatedVersion).toBe("0.1.19");
        // Verify stage directory was cleaned up
        await expect(NodeFSP.access(staged.stageDir)).rejects.toThrow();
      } finally {
        await NodeFSP.rm(workDir, { recursive: true, force: true });
      }
    },
  );
});
