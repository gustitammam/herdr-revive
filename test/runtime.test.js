import "./helpers/platform.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { engineRunner, onWindows, engineFiles, copyEngine } from "../mods/revive/lib/runtime.js";
import { ENGINE_FILES, REMOTE_DIR } from "../mods/revive/lib/remote.js";

// Tests never install into the account shell or the real config folder: only the shell a test names.
process.env.REVIVE_ACCOUNT_SHELL = "";
delete process.env.XDG_CONFIG_HOME;

test("the engine runs with a host path outside WSL", async () => {
  const calls = [];
  const exec = async (...args) => { calls.push(args); return { code: 0, stdout: "{}", stderr: "" }; };
  const run = engineRunner({ exec, appHome: () => "/home/me/.config/herdr-app" });
  assert.deepEqual(await run(["list"]), { ok: true, out: "{}" });
  assert.deepEqual(calls, [["node", ["/home/me/.config/herdr-app/mods/revive/revive.mjs", "list"]]]);
});

test("WSL converts the app's Windows path before running the Linux engine", async () => {
  const calls = [];
  const exec = async (...args) => {
    calls.push(args);
    return args[0] === "wslpath"
      ? { code: 0, stdout: "/windows/Users/A Name/.config/herdr-app/mods/revive/revive.mjs\n", stderr: "" }
      : { code: 0, stdout: "{}", stderr: "" };
  };
  const api = { exec, appHome: () => "C:\\Users\\A Name\\.config\\herdr-app", settings: () => ({ wsl: "Ubuntu" }), window: () => ({ platform: "windows" }) };
  assert.equal(onWindows(api), false, "commands to copy use POSIX syntax in WSL");
  assert.deepEqual(await engineRunner(api)(["list"]), { ok: true, out: "{}" });
  assert.deepEqual(calls, [
    ["wslpath", ["-u", "C:\\Users\\A Name\\.config\\herdr-app/mods/revive/revive.mjs"]],
    ["node", ["/windows/Users/A Name/.config/herdr-app/mods/revive/revive.mjs", "list"]],
  ]);
});

test("a failed WSL path conversion never starts node with a host path", async () => {
  for (const result of [{ code: 1, stdout: "", stderr: "no mount" }, { code: 0, stdout: "", stderr: "" }]) {
    const calls = [];
    const run = engineRunner({ appHome: () => "C:/Herdr", settings: () => ({ wsl: "Ubuntu" }), exec: async (...args) => { calls.push(args); return result; } });
    assert.equal((await run(["install"])).ok, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "wslpath");
  }
});

test("native Windows and older apps keep their platform behavior", () => {
  assert.equal(onWindows({ window: () => ({ platform: "windows" }) }), true);
  assert.equal(onWindows({ window: () => ({ platform: "macos" }) }), false);
  assert.equal(onWindows({}), false);
});

test("a terminal on another machine runs that machine's engine", async () => {
  const calls = [];
  const exec = async (...args) => { calls.push(args); return { code: 0, stdout: "{}", stderr: "" }; };
  const run = engineRunner({ exec, appHome: () => "/home/me/.config/herdr-app" });
  assert.deepEqual(await run(["resume", "t3"], { machine: "box" }), { ok: true, out: "{}" });
  assert.equal(calls.length, 1);
  const [cmd, argv, opts] = calls[0];
  assert.equal(cmd, "sh");
  assert.match(argv[1], new RegExp(`node "\\$HOME/${REMOTE_DIR.replace(/[./]/g, "\\$&")}/revive\\.mjs"`));
  assert.deepEqual(argv.slice(3), ["resume", "t3"]);
  assert.deepEqual(opts, { on: "box" });
});

test("an engine missing on another machine is told apart from other failures", async () => {
  const missing = engineRunner({ exec: async () => ({ code: 1, stdout: "", stderr: "Error: Cannot find module '/home/x/.local/share/herdr-revive/revive.mjs'" }) });
  assert.equal((await missing(["list"], { machine: "box" })).missing, true);
  const broken = engineRunner({ exec: async () => ({ code: 1, stdout: "", stderr: "boom" }) });
  assert.deepEqual(await broken(["list"], { machine: "box" }), { ok: false, error: "boom", missing: false });
  const away = engineRunner({ exec: async () => { throw new Error("unreachable"); } });
  assert.match((await away(["list"], { machine: "box" })).error, /Couldn't reach box/);
});

test("the engine's files are read from the mod and copied in one exec", async () => {
  const reads = [];
  const api = {
    appHome: () => "/app",
    readTextFile: async (p) => { reads.push(p); return `text of ${p}`; },
    exec: async (...args) => { api.calls.push(args); return { code: 0, stdout: "ok\n", stderr: "" }; },
    calls: [],
  };
  const files = await engineFiles(api)();
  assert.deepEqual(reads, ENGINE_FILES.map((p) => `/app/mods/revive/${p}`));
  assert.match(files.stamp, /^[0-9a-f]{8}$/);
  assert.deepEqual(await copyEngine(api, "box", files), { ok: true, out: "ok\n" });
  const [cmd, argv, opts] = api.calls[0];
  assert.equal(cmd, "node");
  assert.equal(argv[2], files.stamp);
  assert.deepEqual(opts, { on: "box", timeout: 60_000 });
});
