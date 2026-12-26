// oxlint-disable effecttsgo/node-builtin-import -- Runs codesign inside-out with a fixed self-signed .p12 in an isolated temporary keychain.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

interface AfterSignContext {
  readonly appOutDir: string;
  readonly packager: { readonly appInfo: { readonly productFilename: string } };
}

const MACH_O_MAGICS = new Set([
  0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca,
]);

function isMachO(filePath: string): boolean {
  try {
    const fd = NodeFS.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(4);
      return NodeFS.readSync(fd, buf, 0, 4, 0) === 4 && MACH_O_MAGICS.has(buf.readUInt32BE(0));
    } finally {
      NodeFS.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function collectSignTargets(appPath: string): {
  readonly leafBinaries: ReadonlyArray<string>;
  readonly nestedBundles: ReadonlyArray<string>;
} {
  const leafBinaries: Array<{ readonly path: string; readonly depth: number }> = [];
  const nestedBundles: Array<{ readonly path: string; readonly depth: number }> = [];

  const walk = (dir: string, depth: number) => {
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
        if (
          entry.name.endsWith(".framework") ||
          entry.name.endsWith(".app") ||
          entry.name.endsWith(".xpc")
        ) {
          nestedBundles.push({ path: full, depth });
        }
      } else if (entry.isFile()) {
        if (
          entry.name.endsWith(".dylib") ||
          entry.name.endsWith(".node") ||
          entry.name.endsWith(".so") ||
          (NodeFS.statSync(full).mode & 0o111) !== 0
        ) {
          if (isMachO(full)) {
            leafBinaries.push({ path: full, depth });
          }
        }
      }
    }
  };

  walk(NodePath.join(appPath, "Contents"), 1);
  leafBinaries.sort((a, b) => b.depth - a.depth);
  nestedBundles.sort((a, b) => b.depth - a.depth);
  return {
    leafBinaries: leafBinaries.map((entry) => entry.path),
    nestedBundles: nestedBundles.map((entry) => entry.path),
  };
}

function execFileSync(file: string, args: ReadonlyArray<string>): void {
  NodeChildProcess.execFileSync(file, [...args], { stdio: "pipe" });
}

export default async function afterSign(context: AfterSignContext): Promise<void> {
  const p12PathEnv = process.env["T3CODE_MACOS_SELF_SIGN_P12"]?.trim();
  const p12Base64Env = process.env["T3CODE_MACOS_SELF_SIGN_P12_BASE64"]?.trim();
  const password = process.env["T3CODE_MACOS_SELF_SIGN_PASSWORD"];
  if (!p12PathEnv && !p12Base64Env) return;
  if (!password) {
    throw new Error("T3CODE_MACOS_SELF_SIGN_PASSWORD is required when self-signing macOS builds.");
  }

  const identity =
    process.env["T3CODE_MACOS_SELF_SIGN_IDENTITY"]?.trim() || "HyperCode Release Signing";
  const appPath = NodePath.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
  );
  const tempDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "hypercode-self-sign-"));
  const keychainPath = NodePath.join(tempDir, "signing.keychain-db");
  const keychainPassword = NodeCrypto.randomBytes(16).toString("hex");

  try {
    let p12File = p12PathEnv ?? "";
    if (!p12File && p12Base64Env) {
      p12File = NodePath.join(tempDir, "cert.p12");
      await NodeFSP.writeFile(p12File, Buffer.from(p12Base64Env, "base64"), { mode: 0o600 });
    }

    execFileSync("/usr/bin/security", ["create-keychain", "-p", keychainPassword, keychainPath]);
    execFileSync("/usr/bin/security", ["unlock-keychain", "-p", keychainPassword, keychainPath]);
    execFileSync("/usr/bin/security", [
      "import",
      p12File,
      "-k",
      keychainPath,
      "-P",
      password,
      "-T",
      "/usr/bin/codesign",
    ]);
    execFileSync("/usr/bin/security", [
      "set-key-partition-list",
      "-S",
      "apple-tool:,apple:,codesign:",
      "-s",
      "-k",
      keychainPassword,
      keychainPath,
    ]);

    const mainExecutable = NodePath.join(
      appPath,
      "Contents",
      "MacOS",
      context.packager.appInfo.productFilename,
    );
    const { leafBinaries, nestedBundles } = collectSignTargets(appPath);
    const signOne = (target: string) => {
      execFileSync("/usr/bin/codesign", [
        "--force",
        "--sign",
        identity,
        "--keychain",
        keychainPath,
        "--timestamp=none",
        target,
      ]);
    };

    for (const binary of leafBinaries) {
      if (binary !== mainExecutable) signOne(binary);
    }
    for (const bundle of nestedBundles) {
      signOne(bundle);
    }
    signOne(appPath);

    execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", appPath]);
  } finally {
    try {
      execFileSync("/usr/bin/security", ["delete-keychain", keychainPath]);
    } catch {}
    await NodeFSP.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
