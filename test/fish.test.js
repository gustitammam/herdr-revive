// fish: the quoting, the scripts `check` prints for it, the conf.d file and
// its install. Each test runs the real fish, without the person's own config.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fishQuote, fishJoin, resumeLine, resumeScriptFish, notResumingLine, needsCommand, dialectFor, isFish } from "../mods/revive/lib/core.js";
import { fishBlock, withShellBlock } from "../mods/revive/revive.mjs";
import { POSIX_HARNESS } from "./helpers/platform.js";

const ENGINE = resolve("mods/revive/revive.mjs");
const ID = "9e458eb4-72c3-41c2-88bf-2f7f79f3716f";
const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");

let hasFish = false;
try { execFileSync("fish", ["--version"], { stdio: "ignore" }); hasFish = true; } catch { /* not installed */ }
const FISH = hasFish ? POSIX_HARNESS : { skip: "fish is not installed" };

/** Runs a fish script without the person's config; `interactive` for the conf.d file. */
const fish = (script, { env = process.env, interactive = false } = {}) => execFileSync(
  "fish", ["--no-config", ...(interactive ? ["-i"] : []), "-c", script],
  { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] },
);

test("fish is recognized from a terminal's command line", () => {
  assert.equal(isFish(["/usr/bin/fish"]), true);
  assert.equal(isFish(["-fish"]), true);
  assert.equal(isFish(["fish", "-l"]), true);
  assert.equal(isFish(["zsh"]), false);
  assert.equal(dialectFor(["/usr/bin/fish"]), "fish");
  assert.equal(dialectFor(["pwsh", "-NoExit"]), "pwsh");
  assert.equal(dialectFor(["zsh", "-l"]), "posix");
  assert.equal(dialectFor([]), "posix");
});

test("fishQuote keeps every word whole in fish", FISH, () => {
  const words = ["plain", "a b", "it's", "back\\slash", "\\'", "$HOME", "*.js", "~/x", "{a,b}", "(echo hi)", "%self", "a;b", "line\nbreak", "@x", "--model=opus", ""];
  const out = fish(`printf '%s\\0' ${fishJoin(words)}`);
  assert.deepEqual(out.split("\0").slice(0, -1), words);
  assert.equal(fishQuote("--model"), "--model", "a plain flag stays bare");
});

test("the fish resume line and the hint's command run in fish", FISH, () => {
  const dir = mkdtempSync(join(tmpdir(), "revive-"));
  const work = join(dir, "it's here");
  mkdirSync(work);
  writeFileSync(join(dir, "claude"), `#!/bin/sh\npwd -P > "${dir}/where"\nprintf '%s\\n' "$@" > "${dir}/argv"\n`);
  chmodSync(join(dir, "claude"), 0o755);
  const rec = { agent: "claude", session: ID, cwd: work, flags: ["--model", "opus"] };
  fish(resumeLine(rec, { dialect: "fish" }), { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
  assert.equal(readFileSync(join(dir, "where"), "utf8").trim(), execFileSync("sh", ["-c", `cd "${work}" && pwd -P`], { encoding: "utf8" }).trim());
  assert.deepEqual(readFileSync(join(dir, "argv"), "utf8").trim().split("\n"), ["--model", "opus", "--resume", ID]);
  const hint = needsCommand({ ...rec, needs: ["--add-dir"] }, { dialect: "fish" });
  assert.match(hint, /^cd -- '.*it\\'s here' && claude --add-dir <folder> /);
});

test("the fish resume script runs the agent in its folder and reports a quick failure", FISH, () => {
  const dir = mkdtempSync(join(tmpdir(), "revive-"));
  const work = join(dir, "it's here");
  mkdirSync(work);
  writeFileSync(join(dir, "claude"), `#!/bin/sh\npwd -P > "${dir}/where"\nprintf '%s\\n' "$@" > "${dir}/argv"\nprintf '%s' "$REVIVE_RESUME" > "${dir}/context"\nexit 1\n`);
  writeFileSync(join(dir, "node"), `#!/bin/sh\necho "$2" > "${dir}/node"\n`);
  chmodSync(join(dir, "claude"), 0o755);
  chmodSync(join(dir, "node"), 0o755);
  const rec = { agent: "claude", session: ID, cwd: work, flags: ["--dangerously-skip-permissions", "--model", "opus"] };
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, REVIVE_TTY: join(dir, "missing", "tty") };
  const out = fish(resumeScriptFish(rec, "/x/revive.mjs"), { env });
  assert.match(plain(out), /↻ Revive {2}resuming Claude Code session 9e458eb4 · REVIVE_AUTO=0 skips this/);
  assert.match(out, /\x1b\[1;34m↻ Revive\x1b\[0m/, "Revive in bold blue");
  assert.match(plain(out), /without --dangerously-skip-permissions/);
  assert.equal(readFileSync(join(dir, "where"), "utf8").trim(), execFileSync("sh", ["-c", `cd "${work}" && pwd -P`], { encoding: "utf8" }).trim());
  assert.deepEqual(readFileSync(join(dir, "argv"), "utf8").trim().split("\n"), ["--model", "opus", "--resume", ID]);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "context"), "utf8")), { agent: rec.agent, session: ID, flags: rec.flags });
  assert.equal(readFileSync(join(dir, "node"), "utf8").trim(), "failed");
  assert.equal(resumeScriptFish({ agent: "claude", session: "x;y" }, "/x"), "");
});

test("the fish resume script hands the agent the terminal", FISH, () => {
  const dir = mkdtempSync(join(tmpdir(), "revive-"));
  writeFileSync(join(dir, "claude"), "#!/bin/sh\necho \"agent ran\"\nexit 0\n");
  chmodSync(join(dir, "claude"), 0o755);
  const tty = join(dir, "tty");
  writeFileSync(tty, "");
  const script = resumeScriptFish({ agent: "claude", session: ID, cwd: null, flags: [] }, "/x/revive.mjs");
  const out = fish(script, { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, REVIVE_TTY: tty } });
  assert.equal(out, "", "nothing on the held output");
  const seen = readFileSync(tty, "utf8");
  assert.match(plain(seen), /↻ Revive {2}resuming/);
  assert.match(seen, /agent ran/);
});

test("the fish note for a session it won't resume prints in fish", FISH, () => {
  const out = fish(notResumingLine({ agent: "claude", session: ID }, "it's gone", { dialect: "fish" }));
  assert.match(plain(out), /↻ Revive {2}not resuming Claude Code session 9e458eb4: it's gone\./);
});

test("the fish block is valid fish and does nothing outside herdr", FISH, () => {
  fish(`${fishBlock("/a path/with 'quotes'/revive.mjs")}\necho ok`);
  execFileSync("fish", ["--no-config", "-n", "-c", fishBlock("/a path/with 'quotes'/revive.mjs")]);
  const out = fish(`${fishBlock(ENGINE)}\nemit fish_prompt\necho ok`, { env: { ...process.env, HC_TERMINAL_ID: "" }, interactive: true });
  assert.equal(out, "ok\n");
});

/** A fake hc answering `get` with a remembered session (or none), and a node that logs its arguments. */
function fakeTools({ remembered = true } = {}) {
  const bin = mkdtempSync(join(tmpdir(), "revive-bin-"));
  const labels = remembered ? '{"revive.session":"x"}' : "{}";
  writeFileSync(join(bin, "fakehc"), `#!/bin/sh\necho '{"labels":${labels},"pid":1}'\n`);
  writeFileSync(join(bin, "node"), `#!/bin/sh\necho "$@" >> "${bin}/node.log"\n`);
  chmodSync(join(bin, "fakehc"), 0o755);
  chmodSync(join(bin, "node"), 0o755);
  const env = { ...process.env, HC_TERMINAL_ID: "t1", REVIVE_HC: join(bin, "fakehc"), PATH: `${bin}:${process.env.PATH}` };
  delete env.REVIVE_SHELL;
  const log = () => (existsSync(join(bin, "node.log")) ? readFileSync(join(bin, "node.log"), "utf8") : "");
  return { env, log };
}

test("the fish block asks the engine at the first prompt, not before", FISH, () => {
  const tools = fakeTools();
  fish(fishBlock(ENGINE), { env: tools.env, interactive: true });
  assert.equal(tools.log(), "", "nothing before the prompt");
  fish(`${fishBlock(ENGINE)}\nemit fish_prompt\nemit fish_prompt`, { env: tools.env, interactive: true });
  const calls = tools.log().trim().split("\n");
  assert.equal(calls.length, 1, "once, at the first prompt");
  assert.match(calls[0], /check --shell \d+ --dialect fish$/);
});

test("the fish block exports its pid and skips a shell started inside one that ran it", FISH, () => {
  const tools = fakeTools();
  const pid = fish(`${fishBlock(ENGINE)}\nemit fish_prompt\necho $REVIVE_SHELL`, { env: tools.env, interactive: true }).trim();
  assert.match(pid, /^\d+$/);
  // This test process stands for the shell that ran the block: fish's parent.
  const nested = fakeTools();
  const r = execFileSync("fish", ["--no-config", "-i", "-c", `${fishBlock(ENGINE)}\nemit fish_prompt`],
    { env: { ...nested.env, REVIVE_SHELL: String(process.pid), REVIVE_DEBUG: "1" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(r, "");
  assert.equal(nested.log(), "", "no engine for a nested shell");
});

test("REVIVE_DEBUG=1 says why a fish shell didn't resume", FISH, () => {
  const tools = fakeTools({ remembered: false });
  const r = spawnSync("fish", ["--no-config", "-i", "-c", `${fishBlock(ENGINE)}\nemit fish_prompt`], { env: { ...tools.env, REVIVE_DEBUG: "1" }, encoding: "utf8" });
  assert.match(r.stderr, /revive: nothing remembered on t1/);
});

test("withShellBlock writes fish's block into its own file once, and takes it out", () => {
  const once = withShellBlock("", { kind: "fish" });
  assert.equal(withShellBlock(once, { kind: "fish" }), once);
  assert.match(once, /--dialect fish/);
  assert.equal(withShellBlock(once, { remove: true, kind: "fish" }).trim(), "");
});

test("install puts fish's file in conf.d for a fish account, and uninstall removes it", FISH, () => {
  const home = mkdtempSync(join(tmpdir(), "revive-home-"));
  const hc = join(home, "hc");
  writeFileSync(hc, `#!/bin/sh\ncase "$1" in ls) echo '{"terminals":[]}' ;; *) exit 1 ;; esac\n`);
  chmodSync(hc, 0o755);
  const env = { ...process.env, HOME: home, SHELL: "/usr/bin/fish", REVIVE_ACCOUNT_SHELL: "/usr/bin/fish", REVIVE_HC: hc, REVIVE_KEY: join(home, "key"), XDG_CONFIG_HOME: join(home, ".config") };
  delete env.CLAUDE_CONFIG_DIR; delete env.CODEX_HOME; delete env.ZDOTDIR;
  const run = (...args) => execFileSync("node", [ENGINE, ...args], { encoding: "utf8", env });
  run("install", "--no-codex");
  const file = join(home, ".config", "fish", "conf.d", "herdr-revive.fish");
  assert.ok(existsSync(file));
  assert.match(readFileSync(file, "utf8"), /--dialect fish/);
  assert.equal(JSON.parse(run("doctor")).shell.fish, true);
  assert.equal(JSON.parse(run("doctor")).signing, true, "install made the signing key");
  assert.ok(!existsSync(join(home, ".zshrc")), "no zsh file for a fish account");
  run("uninstall");
  assert.ok(!existsSync(file), "the file was Revive's own");
  assert.equal(JSON.parse(run("doctor")).shell.fish, false);
  assert.equal(JSON.parse(run("doctor")).signing, false, "uninstall took the key away");
});

let hasPython = false;
try { execFileSync("python3", ["--version"], { stdio: "ignore" }); hasPython = true; } catch { /* none */ }

test("a resumed agent holds the terminal as a job of its own, so herdr-core sees it in front", hasFish && hasPython ? POSIX_HARNESS : { skip: "needs fish and python3" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "revive-fg-"));
  const conf = join(dir, "config", "fish", "conf.d");
  mkdirSync(conf, { recursive: true });
  writeFileSync(join(conf, "herdr-revive.fish"), fishBlock(ENGINE));
  // The agent reports its own pid, its process group, and the terminal's foreground group.
  writeFileSync(join(dir, "claude"), `#!/bin/sh\necho "$$ $(ps -o pgid= -p $$) $(ps -o tpgid= -p $$)" > "${dir}/seen"\n`);
  writeFileSync(join(dir, "script.fish"), resumeScriptFish({ agent: "claude", session: ID, cwd: null, flags: [] }, "/x/revive.mjs"));
  writeFileSync(join(dir, "node"), `#!/bin/sh\n[ "$2" = check ] && cat "${dir}/script.fish"\nexit 0\n`);
  writeFileSync(join(dir, "hc"), "#!/bin/sh\necho '{\"labels\":{\"revive.session\":\"x\"},\"pid\":1}'\n");
  for (const f of ["claude", "node", "hc"]) chmodSync(join(dir, f), 0o755);
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, XDG_CONFIG_HOME: join(dir, "config"), HC_TERMINAL_ID: "t1", REVIVE_HC: join(dir, "hc") };
  delete env.REVIVE_SHELL; delete env.REVIVE_TTY;
  execFileSync("python3", ["-I", resolve("test/helpers/faketerm.py"), "fish", "-i"], { env, stdio: "ignore", timeout: 20_000 });
  const [pid, pgid, tpgid] = readFileSync(join(dir, "seen"), "utf8").trim().split(/\s+/).map(Number);
  assert.equal(pgid, pid, "a process group of its own, not the shell's");
  assert.equal(tpgid, pid, "and the terminal's foreground");
});
