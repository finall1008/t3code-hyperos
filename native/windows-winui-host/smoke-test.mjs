import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const __dirname = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const exe = NodePath.join(__dirname, "build", "x64", "HyperCode.WinUI.exe");

function spawnHost() {
  const child = NodeChildProcess.spawn(exe, [], { stdio: ["pipe", "pipe", "pipe"] });
  const lines = [];
  const waiters = [];
  let stderr = "";
  let buf = "";

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      const parsed = JSON.parse(line);
      if (waiters.length > 0) waiters.shift()(parsed);
      else lines.push(parsed);
    }
  });
  child.stderr.on("data", (d) => {
    stderr += d.toString();
  });

  const exitPromise = new Promise((res) => child.on("exit", (code, sig) => res({ code, sig })));
  const nextLine = () =>
    lines.length > 0 ? Promise.resolve(lines.shift()) : new Promise((res) => waiters.push(res));
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");

  return { child, nextLine, send, exitPromise, getStderr: () => stderr };
}

async function runWithTimeout(name, fn, timeoutMs = 10000) {
  const host = spawnHost();
  const timer = setTimeout(() => {
    host.child.kill();
    throw new Error(`${name} timed out; stderr=${host.getStderr()}`);
  }, timeoutMs);

  try {
    await fn(host);
    const ex = await host.exitPromise;
    clearTimeout(timer);
    console.log(`[${name}] EXIT:`, JSON.stringify(ex), `stderrLen=${host.getStderr().length}`);
    if (ex.code !== 0) {
      throw new Error(`${name} exited with code ${ex.code}, stderr=${host.getStderr()}`);
    }
  } catch (err) {
    clearTimeout(timer);
    host.child.kill();
    throw err;
  }
}

await runWithTimeout("full", async ({ nextLine, send }) => {
  const t0 = Date.now();
  const ready = await nextLine();
  const readyMs = Date.now() - t0;
  if (
    ready.type !== "ready" ||
    !Array.isArray(ready.components) ||
    ready.components.length !== 21
  ) {
    throw new Error(`Bad ready: ${JSON.stringify(ready)}`);
  }
  console.log(
    `[full] READY in ${readyMs}ms (winuiVersion=${ready.winuiVersion}, components=${ready.components.length})`,
  );

  send({ id: "1", method: "ping" });
  const ping = await nextLine();
  if (ping.id !== "1" || ping.ok !== true || ping.result?.alive !== true) {
    throw new Error(`Bad ping: ${JSON.stringify(ping)}`);
  }
  console.log("[full] PING:", JSON.stringify(ping));

  send({ id: "2", method: "setTheme", params: { isDark: true } });
  const theme1 = await nextLine();
  if (!theme1.ok || theme1.result?.isDark !== true)
    throw new Error(`Bad setTheme: ${JSON.stringify(theme1)}`);
  console.log("[full] SET_THEME_DARK:", JSON.stringify(theme1));

  send({
    id: "3",
    method: "showInfoBar",
    params: {
      title: "HyperCode Smoke",
      message: "Native WinUI 3 InfoBar active",
      severity: "success",
      durationMs: 700,
      isDark: true,
    },
  });
  const info = await nextLine();
  if (!info.ok || !info.result?.shown) throw new Error(`Bad showInfoBar: ${JSON.stringify(info)}`);
  console.log("[full] SHOW_INFOBAR:", JSON.stringify(info));

  send({
    id: "4",
    method: "openControlCenter",
    params: {
      isDark: true,
      material: "mica-alt",
      compactDensity: false,
      accentHex: "#0078d4",
      capabilities: { mica: true, acrylic: true },
    },
  });
  const cc = await nextLine();
  if (!cc.ok || !cc.result?.opened) throw new Error(`Bad openControlCenter: ${JSON.stringify(cc)}`);
  console.log("[full] OPEN_CONTROL_CENTER:", JSON.stringify(cc));

  send({ id: "5", method: "setTheme", params: { isDark: false } });
  const theme2 = await nextLine();
  if (!theme2.ok || theme2.result?.isDark !== false)
    throw new Error(`Bad setTheme: ${JSON.stringify(theme2)}`);
  console.log("[full] SET_THEME_LIGHT_LIVE:", JSON.stringify(theme2));

  send({ id: "6", method: "showContextMenu", params: { x: 200, y: 200, isDark: true, items: [] } });
  const emptyMenu = await nextLine();
  if (!emptyMenu.ok || emptyMenu.result?.selectedId !== null) {
    throw new Error(`Bad empty showContextMenu: ${JSON.stringify(emptyMenu)}`);
  }
  console.log("[full] EMPTY_CONTEXT_MENU:", JSON.stringify(emptyMenu));

  send({ id: "7", method: "unknownMethod" });
  const unknown = await nextLine();
  if (unknown.ok !== false)
    throw new Error(`Expected error for unknownMethod: ${JSON.stringify(unknown)}`);
  console.log("[full] UNKNOWN_METHOD:", JSON.stringify(unknown));

  send({ id: "8", method: "shutdown" });
  const sd = await nextLine();
  console.log("[full] SHUTDOWN:", JSON.stringify(sd));
});

await runWithTimeout("dialog-render-shutdown", async ({ nextLine, send }) => {
  const ready = await nextLine();
  if (ready.type !== "ready") throw new Error("Bad ready");
  send({
    id: "dlg1",
    method: "confirmDialog",
    params: {
      title: "Delete Workspace?",
      message: "This action cannot be undone.",
      detail: "Native WinUI 3 ContentDialog verification.",
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      destructive: true,
      defaultConfirm: false,
      isDark: true,
    },
  });
  await new Promise((r) => setTimeout(r, 350));
  send({ id: "sd", method: "shutdown" });
});

await runWithTimeout("flyout-render-shutdown", async ({ nextLine, send }) => {
  const ready = await nextLine();
  if (ready.type !== "ready") throw new Error("Bad ready");
  send({
    id: "cm1",
    method: "showContextMenu",
    params: {
      x: 320,
      y: 240,
      isDark: true,
      items: [
        { id: "new", label: "New Session", glyph: "\uE710" },
        { id: "pin", label: "Pin Thread", checked: true },
        {
          id: "more",
          label: "More Actions",
          glyph: "\uE712",
          children: [{ id: "export", label: "Export JSON", glyph: "\uE74E" }],
        },
        {
          id: "delete",
          label: "Delete",
          separatorBefore: true,
          destructive: true,
          glyph: "\uE74D",
        },
      ],
    },
  });
  await new Promise((r) => setTimeout(r, 350));
  send({ id: "sd", method: "shutdown" });
});

await runWithTimeout("stdin-eof", async ({ child, nextLine, send }) => {
  const ready = await nextLine();
  if (ready.type !== "ready") throw new Error("Bad ready");
  send({ id: "1", method: "ping" });
  const ping = await nextLine();
  if (!ping.ok || !ping.result?.alive) throw new Error("Bad ping");
  child.stdin.end();
});

console.log("ALL_SMOKE_TESTS_PASSED");
