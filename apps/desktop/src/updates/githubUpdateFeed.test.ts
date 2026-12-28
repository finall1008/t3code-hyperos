import * as NodeModule from "node:module";

import { GitHubProvider } from "electron-updater/out/providers/GitHubProvider.js";
import { describe, expect, it } from "vite-plus/test";

type ProviderArgs = ConstructorParameters<typeof GitHubProvider>;

// electron-updater's own dependencies, which apps/desktop does not declare.
const updaterRequire = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("electron-updater"),
);
const semver = updaterRequire("semver") as {
  parse: (version: string) => ProviderArgs[1]["currentVersion"];
};
const { HttpError } = updaterRequire("builder-util-runtime") as {
  HttpError: new (statusCode: number, message?: string) => Error;
};

const REPO = "/pingdotgg/t3code";
const nightly = (build: number) => `v0.1.10-nightly.20261112.${build}`;

const atomFeed = (tags: ReadonlyArray<string>) =>
  `<feed xmlns="http://www.w3.org/2005/Atom">${tags
    .map(
      (tag) =>
        `<entry><link rel="alternate" type="text/html" href="https://github.com${REPO}/releases/tag/${tag}"/><title>${tag}</title><content type="html">${tag} feed notes</content></entry>`,
    )
    .join("")}</feed>`;

/**
 * The release a nightly install on 4580 is offered when GitHub serves this feed, this `update-feed`
 * pointer, and this newest nightly from the REST API scan.
 */
const offeredRelease = async (
  feedTags: ReadonlyArray<string>,
  pointerTag: string | undefined,
  listedTag?: string | Error,
  manifestError?: Error,
) => {
  let apiScans = 0;
  const request = async ({ path = "" }: { readonly path?: string | null }) => {
    if (path === `${REPO}/releases.atom`) return atomFeed(feedTags);
    if (path === `${REPO}/releases/download/update-feed/nightly.json`) {
      if (pointerTag === undefined) throw new Error("404");
      return JSON.stringify({ tag_name: pointerTag, name: pointerTag, body: "pointer notes" });
    }
    const manifest = /\/releases\/download\/v([^/]+)\/nightly\.yml$/.exec(path ?? "");
    if (manifest && manifestError) throw manifestError;
    if (manifest) return `version: ${manifest[1]}\npath: T3-Code.exe\nsha512: abc\n`;
    apiScans += 1;
    if (listedTag instanceof Error) throw listedTag;
    return JSON.stringify(listedTag ? [{ tag_name: listedTag, body: "API notes" }] : []);
  };
  const provider = new GitHubProvider(
    { provider: "github", owner: "pingdotgg", repo: "t3code" },
    // Only the four fields the provider reads; a real AppUpdater needs Electron.
    {
      allowPrerelease: true,
      channel: "nightly",
      currentVersion: semver.parse("0.1.10-nightly.20261112.4580"),
      fullChangelog: true,
    } as ProviderArgs[1],
    {
      isUseMultipleRangeRequest: false,
      platform: "win32",
      executor: { request },
    } as ProviderArgs[2],
  );
  const { tag, releaseNotes } = await provider.getLatestVersion();
  return { tag, releaseNotes, apiScans };
};

// What filled releases.atom on 2026-11-12: ten tags, none of them a nightly.
const crowdedFeed = Array.from({ length: 10 }, (_, i) => `v0.1.10-preview.20261112.${4550 + i}`);

describe("GitHubProvider nightly lookup", () => {
  it.each([
    ["other tags fill the feed", crowdedFeed],
    ["the feed's first nightly is an older one", [nightly(4603)]],
  ])("finds the newest nightly at the fixed pointer when %s", async (_case, feedTags) => {
    expect(await offeredRelease(feedTags, nightly(4606))).toEqual({
      tag: nightly(4606),
      releaseNotes: "pointer notes",
      apiScans: 0,
    });
  });

  it("still scans the API when the feed has no nightly and the pointer offers nothing new", async () => {
    expect(await offeredRelease(crowdedFeed, nightly(4580), nightly(4606))).toEqual({
      tag: nightly(4606),
      releaseNotes: "API notes",
      apiScans: 1,
    });
  });

  it.each([
    ["the feed is newer than the pointer", nightly(4603)],
    ["there is no pointer", undefined],
  ])("keeps the feed's nightly when %s", async (_case, pointerTag) => {
    expect(await offeredRelease([nightly(4606)], pointerTag)).toEqual({
      tag: nightly(4606),
      releaseNotes: [{ version: nightly(4606).slice(1), note: `${nightly(4606)} feed notes` }],
      apiScans: 0,
    });
  });

  it("reports why the nightly manifest failed instead of a missing latest manifest", async () => {
    const timeout = new Error("net::ERR_TIMED_OUT");
    await expect(offeredRelease([nightly(4606)], undefined, undefined, timeout)).rejects.toBe(
      timeout,
    );
  });
});

interface StableFeedScenario {
  readonly platform: "win32" | "darwin";
  readonly currentVersion?: string;
  readonly latestTag?: string;
  readonly pointer?: {
    readonly tag_name: string;
    readonly name?: string;
    readonly body?: string;
  };
  readonly manifests: Readonly<Record<string, string | Error>>;
  readonly apiReleases?: ReadonlyArray<{
    readonly tag_name: string;
    readonly name?: string;
    readonly body?: string;
    readonly draft?: boolean;
    readonly prerelease?: boolean;
    readonly assets: ReadonlyArray<{ readonly name: string }>;
  }>;
}

const offeredStableRelease = async (scenario: StableFeedScenario) => {
  const pointerFile = scenario.platform === "darwin" ? "macos-latest.json" : "windows-latest.json";
  const channelFile = scenario.platform === "darwin" ? "latest-mac.yml" : "latest.yml";
  const feedTags = Object.keys(scenario.manifests);
  if (scenario.latestTag && !feedTags.includes(scenario.latestTag)) {
    feedTags.unshift(scenario.latestTag);
  }
  let apiScans = 0;

  const request = async ({ path = "" }: { readonly path?: string | null }) => {
    if (path === `${REPO}/releases.atom`) {
      return atomFeed(feedTags.length > 0 ? feedTags : ["v0.1.0"]);
    }
    if (path === `${REPO}/releases/latest`) {
      if (!scenario.latestTag) throw new HttpError(404, "Not Found");
      return JSON.stringify({ tag_name: scenario.latestTag });
    }
    if (path === `${REPO}/releases/download/update-feed/${pointerFile}`) {
      if (!scenario.pointer) throw new HttpError(404, "Not Found");
      return JSON.stringify(scenario.pointer);
    }
    const manifestMatch = new RegExp(
      `^${REPO}/releases/download/([^/]+)/${channelFile.replace(".", "\\.")}$`,
    ).exec(path ?? "");
    if (manifestMatch) {
      const tag = manifestMatch[1]!;
      const manifest = scenario.manifests[tag];
      if (manifest instanceof Error) throw manifest;
      if (manifest === undefined) throw new HttpError(404, "Not Found");
      return manifest;
    }
    if ((path ?? "").includes("/repos/pingdotgg/t3code/releases")) {
      apiScans += 1;
      return JSON.stringify(scenario.apiReleases ?? []);
    }
    throw new HttpError(404, `Unexpected path: ${path}`);
  };

  const provider = new GitHubProvider(
    { provider: "github", owner: "pingdotgg", repo: "t3code" },
    {
      allowPrerelease: false,
      channel: "latest",
      currentVersion: semver.parse(scenario.currentVersion ?? "0.1.19"),
      fullChangelog: false,
    } as ProviderArgs[1],
    {
      isUseMultipleRangeRequest: false,
      platform: scenario.platform,
      executor: { request },
    } as ProviderArgs[2],
  );
  const info = await provider.getLatestVersion();
  return {
    tag: info.tag,
    version: info.version,
    releaseName: info.releaseName,
    releaseNotes: info.releaseNotes,
    apiScans,
  };
};

describe("GitHubProvider stable platform-aware lookup", () => {
  it("resolves Windows updates from update-feed/windows-latest.json when Latest is macOS-only", async () => {
    const result = await offeredStableRelease({
      platform: "win32",
      latestTag: "v2.6.3-hyperos.3",
      pointer: {
        tag_name: "windows-v0.1.20",
        name: "HyperCode Windows 0.1.20",
        body: "- Native WinUI updates",
      },
      manifests: {
        "windows-v0.1.20": "version: 0.1.20\npath: HyperCode-0.1.20-x64.exe\nsha512: abc\n",
      },
    });
    expect(result).toEqual({
      tag: "windows-v0.1.20",
      version: "0.1.20",
      releaseName: "HyperCode Windows 0.1.20",
      releaseNotes: "- Native WinUI updates",
      apiScans: 0,
    });
  });

  it("prefers a newer combined Latest release over an older platform pointer", async () => {
    const result = await offeredStableRelease({
      platform: "win32",
      latestTag: "v0.1.22",
      pointer: {
        tag_name: "windows-v0.1.20",
        name: "HyperCode Windows 0.1.20",
        body: "older pointer",
      },
      manifests: {
        "windows-v0.1.20": "version: 0.1.20\npath: HyperCode-0.1.20-x64.exe\nsha512: abc\n",
        "v0.1.22": "version: 0.1.22\npath: HyperCode-0.1.22-x64.exe\nsha512: def\n",
      },
    });
    expect(result.tag).toBe("v0.1.22");
    expect(result.version).toBe("0.1.22");
    expect(result.apiScans).toBe(0);
  });

  it("prefers a newer standalone Windows pointer over an older combined Latest release", async () => {
    const result = await offeredStableRelease({
      platform: "win32",
      latestTag: "v0.1.20",
      pointer: {
        tag_name: "windows-v0.1.21",
        name: "HyperCode Windows 0.1.21",
        body: "newer standalone",
      },
      manifests: {
        "v0.1.20": "version: 0.1.20\npath: HyperCode-0.1.20-x64.exe\nsha512: abc\n",
        "windows-v0.1.21": "version: 0.1.21\npath: HyperCode-0.1.21-x64.exe\nsha512: def\n",
      },
    });
    expect(result.tag).toBe("windows-v0.1.21");
    expect(result.version).toBe("0.1.21");
    expect(result.apiScans).toBe(0);
  });

  it("falls back to scanning GitHub releases when no pointer exists and Latest lacks latest.yml", async () => {
    const result = await offeredStableRelease({
      platform: "win32",
      latestTag: "v2.6.3-hyperos.3",
      manifests: {
        "windows-v0.1.20": "version: 0.1.20\npath: HyperCode-0.1.20-x64.exe\nsha512: abc\n",
      },
      apiReleases: [
        {
          tag_name: "update-feed",
          prerelease: true,
          assets: [{ name: "windows-latest.json" }],
        },
        {
          tag_name: "v2.6.3-hyperos.3",
          name: "HyperCode 2.6.3-hyperos.3",
          assets: [{ name: "latest-mac.yml" }],
        },
        {
          tag_name: "windows-v0.1.20",
          name: "HyperCode Windows 0.1.20",
          body: "API fallback notes",
          assets: [{ name: "latest.yml" }, { name: "HyperCode-0.1.20-x64.exe" }],
        },
      ],
    });
    expect(result).toEqual({
      tag: "windows-v0.1.20",
      version: "0.1.20",
      releaseName: "HyperCode Windows 0.1.20",
      releaseNotes: "API fallback notes",
      apiScans: 1,
    });
  });

  it("resolves macOS updates independently from update-feed/macos-latest.json", async () => {
    const result = await offeredStableRelease({
      platform: "darwin",
      latestTag: "windows-v0.1.20",
      pointer: {
        tag_name: "macos-v0.1.21",
        name: "HyperCode macOS 0.1.21",
        body: "macOS notes",
      },
      manifests: {
        "macos-v0.1.21": "version: 0.1.21\npath: HyperCode-0.1.21-arm64.zip\nsha512: mac\n",
      },
    });
    expect(result).toEqual({
      tag: "macos-v0.1.21",
      version: "0.1.21",
      releaseName: "HyperCode macOS 0.1.21",
      releaseNotes: "macOS notes",
      apiScans: 0,
    });
  });

  it("keeps standard Latest resolution with zero API scans when Latest already has the manifest", async () => {
    const result = await offeredStableRelease({
      platform: "win32",
      latestTag: "v0.1.20",
      manifests: {
        "v0.1.20": "version: 0.1.20\npath: HyperCode-0.1.20-x64.exe\nsha512: abc\n",
      },
    });
    expect(result.tag).toBe("v0.1.20");
    expect(result.version).toBe("0.1.20");
    expect(result.apiScans).toBe(0);
  });

  it("preserves non-404 manifest errors instead of masking them with fallback", async () => {
    const timeout = new Error("net::ERR_TIMED_OUT");
    await expect(
      offeredStableRelease({
        platform: "win32",
        latestTag: "v0.1.20",
        manifests: {
          "v0.1.20": timeout,
        },
      }),
    ).rejects.toBe(timeout);
  });
});
