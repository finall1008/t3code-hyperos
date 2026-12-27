// oxlint-disable effecttsgo/node-builtin-import -- Standalone release metadata generator invoked directly by Node in CI.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import * as DateTime from "effect/DateTime";

interface BlockMapResult {
  readonly size: number;
  readonly sha512: string;
}

type BuildBlockMapFn = (
  inFile: string,
  compressionFormat: "gzip" | "deflate",
  outFile?: string,
) => Promise<BlockMapResult>;

function loadBuildBlockMap(repoRoot: string): BuildBlockMapFn {
  const desktopPkg = NodePath.join(repoRoot, "apps/desktop/package.json");
  const desktopRequire = NodeModule.createRequire(desktopPkg);
  const builderEntry = desktopRequire.resolve("electron-builder");
  const builderRequire = NodeModule.createRequire(builderEntry);
  const libEntry = builderRequire.resolve("app-builder-lib");
  const blockmapPath = NodePath.join(NodePath.dirname(libEntry), "targets/blockmap/blockmap.js");
  const mod = builderRequire(blockmapPath) as { readonly buildBlockMap: BuildBlockMapFn };
  return mod.buildBlockMap;
}

async function sha256File(filePath: string): Promise<string> {
  const hash = NodeCrypto.createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const stream = NodeFS.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve());
    stream.on("error", reject);
  });
  return hash.digest("hex");
}

async function main(): Promise<void> {
  const { values } = NodeUtil.parseArgs({
    options: {
      "input-dir": { type: "string" },
      "output-dir": { type: "string" },
      version: { type: "string" },
      arch: { type: "string", default: "arm64" },
      "app-name": { type: "string", default: "HyperCode" },
    },
  });

  const inputDir = values["input-dir"];
  const outputDir = values["output-dir"];
  const version = values.version;
  const arch = values.arch;
  const appName = values["app-name"];

  if (!inputDir || !outputDir || !version) {
    throw new Error(
      "Usage: node scripts/generate-mac-release-metadata.ts --input-dir <dir> --output-dir <dir> --version <version> [--arch arm64]",
    );
  }

  const repoRoot = NodePath.resolve(import.meta.dirname, "..");
  const resolvedInput = NodePath.resolve(inputDir);
  const resolvedOutput = NodePath.resolve(outputDir);
  await NodeFSP.mkdir(resolvedOutput, { recursive: true });

  const zipName = `${appName}-${version}-${arch}.zip`;
  const dmgName = `${appName}-${version}-${arch}.dmg`;
  const srcZip = NodePath.join(resolvedInput, zipName);
  const srcDmg = NodePath.join(resolvedInput, dmgName);

  for (const requiredFile of [srcZip, srcDmg]) {
    if (!NodeFS.existsSync(requiredFile)) {
      throw new Error(`Expected macOS release artifact not found: ${requiredFile}`);
    }
  }

  const dstZip = NodePath.join(resolvedOutput, zipName);
  const dstDmg = NodePath.join(resolvedOutput, dmgName);
  await NodeFSP.copyFile(srcZip, dstZip);
  await NodeFSP.copyFile(srcDmg, dstDmg);

  const buildBlockMap = loadBuildBlockMap(repoRoot);
  const [zipInfo, dmgInfo, dmgSha256] = await Promise.all([
    buildBlockMap(dstZip, "gzip", `${dstZip}.blockmap`),
    buildBlockMap(dstDmg, "gzip", `${dstDmg}.blockmap`),
    sha256File(dstDmg),
  ]);

  await NodeFSP.writeFile(
    NodePath.join(resolvedOutput, `${dmgName}.sha256`),
    `${dmgSha256}  ${dmgName}\n`,
    "utf8",
  );

  const releaseDate = DateTime.formatIso(DateTime.nowUnsafe());
  const latestMacYml = [
    `version: ${version}`,
    "files:",
    `  - url: ${zipName}`,
    `    sha512: ${zipInfo.sha512}`,
    `    size: ${zipInfo.size}`,
    `  - url: ${dmgName}`,
    `    sha512: ${dmgInfo.sha512}`,
    `    size: ${dmgInfo.size}`,
    `path: ${zipName}`,
    `sha512: ${zipInfo.sha512}`,
    `releaseDate: '${releaseDate}'`,
    "",
  ].join("\n");

  await NodeFSP.writeFile(NodePath.join(resolvedOutput, "latest-mac.yml"), latestMacYml, "utf8");
}

await main();
