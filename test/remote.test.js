// Revive on another machine: copying the engine there and running it, as the
// dialog does through the app's exec({ on }). Here "there" is a temp home.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ENGINE_FILES, REMOTE_DIR, SYNC_FILE, splitAddress, qualify, qualifyEntries, fingerprint, remoteEngine, remoteWrite, engineMissing } from "../mods/revive/lib/remote.js";
import { POSIX_HARNESS } from "./helpers/platform.js";

const MOD = resolve("mods/revive");
const files = () => ENGINE_FILES.map((p) => [p, readFileSync(join(MOD, p), "utf8")]);
/** Runs `{ cmd, args }` as the app's exec would, with `home` as that machine's home. */
const exec = ({ cmd, args }, home, env = {}) => spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, HOME: home, ...env } });

test("addresses split and qualify by machine", () => {
  assert.deepEqual(splitAddress("box/t3"), { machine: "box", id: "t3" });
  assert.deepEqual(splitAddress("t3"), { machine: null, id: "t3" });
  assert.equal(qualify("box", "t3"), "box/t3");
  assert.equal(qualify(null, "t3"), "t3");
  assert.deepEqual(qualifyEntries("box", [{ address: "t3", state: "running" }]), [{ address: "box/t3", state: "running", machine: "box" }]);
  assert.deepEqual(qualifyEntries(null, [{ address: "t3" }]), [{ address: "t3" }]);
});

test("the fingerprint follows every file's path and text", () => {
  const a = fingerprint([["a.js", "1"], ["b.js", "2"]]);
  assert.match(a, /^[0-9a-f]{8}$/);
  assert.equal(fingerprint([["a.js", "1"], ["b.js", "2"]]), a);
  assert.notEqual(fingerprint([["a.js", "1"], ["b.js", "3"]]), a);
  assert.notEqual(fingerprint([["a.js", "12"], ["b.js", ""]]), fingerprint([["a.js", "1"], ["b.js", "2"]]), "a boundary moved");
});

test("every engine file exists and fits one argument", () => {
  for (const [path, text] of files()) assert.ok(Buffer.byteLength(text) < 128 * 1024, `${path} is too big for one argument`);
  // The engine imports nothing outside these files.
  const imports = [...readFileSync(join(MOD, "revive.mjs"), "utf8").matchAll(/from "\.\/([^"]+)"/g)].map((m) => m[1]);
  for (const i of imports) assert.ok(ENGINE_FILES.includes(i), `revive.mjs imports ${i}, which isn't copied`);
});

test("the engine is copied to another machine and runs there", POSIX_HARNESS, () => {
  const home = mkdtempSync(join(tmpdir(), "revive-remote-"));
  const missing = exec(remoteEngine(["doctor"]), home);
  assert.notEqual(missing.status, 0);
  assert.ok(engineMissing(missing.stderr), `not set up there yet: ${missing.stderr}`);

  const stamp = fingerprint(files());
  const w = exec(remoteWrite(files(), stamp), home);
  assert.equal(w.status, 0, w.stderr);
  assert.equal(w.stdout, "ok\n");
  for (const [path, text] of files()) assert.equal(readFileSync(join(home, REMOTE_DIR, path), "utf8"), text);
  assert.equal(readFileSync(join(home, REMOTE_DIR, SYNC_FILE), "utf8").trim(), stamp);

  const doctor = exec(remoteEngine(["doctor"]), home, { REVIVE_HC: "/nonexistent" });
  assert.equal(doctor.status, 0, doctor.stderr);
  assert.equal(JSON.parse(doctor.stdout).engine, join(home, REMOTE_DIR, "revive.mjs"));

  // list reports the copy it runs, and only this machine's terminals.
  const hc = join(home, "hc");
  writeFileSync(hc, `#!/bin/sh
case "$1" in
  ls) echo '{"terminals":[{"address":"t1"},{"address":"box/t9"}]}' ;;
  get) echo "{\\"address\\":\\"$2\\",\\"state\\":\\"live\\",\\"pid\\":1,\\"labels\\":{\\"revive.agent\\":\\"claude\\",\\"revive.session\\":\\"0c8b28eb-1111-4222-8333-444455556666\\"}}" ;;
esac
`);
  chmodSync(hc, 0o755);
  const list = exec(remoteEngine(["list"]), home, { REVIVE_HC: hc });
  assert.equal(list.status, 0, list.stderr);
  const out = JSON.parse(list.stdout);
  assert.equal(out.sync, stamp);
  assert.deepEqual(out.entries.map((e) => e.address), ["t1"]);
});

test("the copy refuses a path outside the engine's folder", POSIX_HARNESS, () => {
  const home = mkdtempSync(join(tmpdir(), "revive-remote-"));
  const w = exec(remoteWrite([["../../evil.js", "x"]], "s"), home);
  assert.notEqual(w.status, 0);
  assert.equal(existsSync(join(home, "evil.js")), false);
});

test("execFileSync stands in for the app's exec here", POSIX_HARNESS, () => {
  // remoteEngine's shell line passes arguments through untouched, spaces and quotes too.
  const { args } = remoteEngine(["resume", "t1 'x'"]);
  const out = execFileSync("sh", ["-c", 'printf "%s|" "$@"', ...args.slice(2)], { encoding: "utf8" });
  assert.equal(out, "resume|t1 'x'|");
});
