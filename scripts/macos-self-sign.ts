// oxlint-disable effecttsgo/node-builtin-import -- Runs codesign inside-out with a fixed self-signed .p12 in an isolated temporary keychain.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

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
  try {
    NodeChildProcess.execFileSync(file, [...args], { stdio: "pipe" });
  } catch (error) {
    const err = error as { readonly stderr?: Buffer | string; readonly message?: string };
    const stderr =
      typeof err.stderr === "string"
        ? err.stderr.trim()
        : err.stderr instanceof Buffer
          ? err.stderr.toString("utf8").trim()
          : "";
    throw new Error(`${file} ${args.join(" ")} failed${stderr ? `:\n${stderr}` : ""}`, {
      cause: error,
    });
  }
}

export async function selfSignMacApp(appPath: string, productFilename?: string): Promise<void> {
  const p12PathEnv = process.env["T3CODE_MACOS_SELF_SIGN_P12"]?.trim();
  const p12Base64Env = process.env["T3CODE_MACOS_SELF_SIGN_P12_BASE64"]?.trim();
  const password = process.env["T3CODE_MACOS_SELF_SIGN_PASSWORD"];
  if (!p12PathEnv && !p12Base64Env) return;
  if (!password) {
    throw new Error("T3CODE_MACOS_SELF_SIGN_PASSWORD is required when self-signing macOS builds.");
  }

  const resolvedAppPath = NodePath.resolve(appPath);
  const appStem = productFilename ?? NodePath.basename(resolvedAppPath, ".app");
  const mainExecutable = NodePath.join(resolvedAppPath, "Contents", "MacOS", appStem);
  const { leafBinaries, nestedBundles } = collectSignTargets(resolvedAppPath);
  const tempDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "hypercode-self-sign-"));

  try {
    let p12File = p12PathEnv ?? "";
    if (!p12File && p12Base64Env) {
      p12File = NodePath.join(tempDir, "cert.p12");
      await NodeFSP.writeFile(p12File, Buffer.from(p12Base64Env, "base64"), { mode: 0o600 });
    }

    // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone signer has no Effect runtime and switches between macOS codesign and Linux rcodesign.
    if (process.platform === "darwin") {
      const identity =
        process.env["T3CODE_MACOS_SELF_SIGN_IDENTITY"]?.trim() || "HyperCode Release Signing";
      const keychainPath = NodePath.join(tempDir, "signing.keychain-db");
      const keychainPassword = NodeCrypto.randomBytes(16).toString("hex");

      try {
        execFileSync("/usr/bin/security", [
          "create-keychain",
          "-p",
          keychainPassword,
          keychainPath,
        ]);
        execFileSync("/usr/bin/security", [
          "unlock-keychain",
          "-p",
          keychainPassword,
          keychainPath,
        ]);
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
        signOne(resolvedAppPath);

        execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", resolvedAppPath]);
      } finally {
        try {
          execFileSync("/usr/bin/security", ["delete-keychain", keychainPath]);
        } catch {}
      }
      return;
    }

    // Non-macOS host (e.g. Linux CI): sign inside-out using rcodesign without hardened runtime,
    // matching macOS codesign --timestamp=none so Electron helpers & native addons run cleanly.
    const rcodesign = process.env["RCODESIGN_PATH"]?.trim() || "rcodesign";
    const passwordFile = NodePath.join(tempDir, "p12.pass");
    await NodeFSP.writeFile(passwordFile, password, { mode: 0o600 });

    const signOne = (target: string) => {
      execFileSync(rcodesign, [
        "sign",
        "--p12-file",
        p12File,
        "--p12-password-file",
        passwordFile,
        target,
      ]);
    };

    for (const binary of leafBinaries) {
      if (binary === mainExecutable) continue;
      // Nested bundle main executables are signed when their enclosing bundle is signed.
      const parentBundle = nestedBundles.find((bundle) =>
        binary.startsWith(`${bundle}${NodePath.sep}`),
      );
      if (parentBundle) {
        if (NodePath.dirname(binary) === NodePath.join(parentBundle, "Contents", "MacOS")) continue;
        if (
          parentBundle.endsWith(".framework") &&
          NodePath.basename(binary) === NodePath.basename(parentBundle, ".framework")
        ) {
          continue;
        }
      }
      signOne(binary);
    }
    for (const bundle of nestedBundles) {
      signOne(bundle);
    }
    signOne(resolvedAppPath);
  } finally {
    await NodeFSP.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

export default async function afterSign(context: AfterSignContext): Promise<void> {
  const appPath = NodePath.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
  );
  await selfSignMacApp(appPath, context.packager.appInfo.productFilename);
}

if (import.meta.main) {
  const { values } = NodeUtil.parseArgs({
    options: {
      app: { type: "string" },
    },
  });
  if (!values.app) {
    throw new Error("Usage: node scripts/macos-self-sign.ts --app <path/to/App.app>");
  }
  await selfSignMacApp(values.app);
}
