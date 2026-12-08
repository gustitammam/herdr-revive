// Revive on other machines. The dialog runs on the app's computer; a terminal
// on another machine (`box/t3`) has its agents, hooks, shell and labels there,
// so its engine runs there too: a copy of this mod's engine files in
// REMOTE_DIR, started through the app's exec({ on }). The dialog keeps that
// copy the same as its own (a fingerprint of the files), and installs it once
// with the person's consent.
//
// Plain functions, shared by the dialog (main.js) and the tests: nothing here
// may touch herdr, node or the file system.

/** Where the engine lives on another machine, from that machine's home. */
export const REMOTE_DIR = ".local/share/herdr-revive";

/** The files the engine needs, from the mod's folder: what is copied to another machine. */
export const ENGINE_FILES = [
  "revive.mjs",
  "package.json",
  "lib/core.js",
  "lib/sessions.js",
  "lib/extension.js",
  "lib/update.js",
  "lib/runtime.js",
  "lib/remote.js",
  "pi/revive.ts",
  "omp/revive.ts",
];

/** The stamp file next to the remote engine: the fingerprint of the files it was copied from. */
export const SYNC_FILE = ".revive-sync";

/** `box/t3` → `{ machine: "box", id: "t3" }`; `t3` → `{ machine: null, id: "t3" }`. */
export function splitAddress(address) {
  const s = String(address ?? "");
  const i = s.lastIndexOf("/");
  return i < 0 ? { machine: null, id: s } : { machine: s.slice(0, i), id: s.slice(i + 1) };
}

/** A machine's local id as the app shows it: `box/t3`, or `t3` on this computer. */
export const qualify = (machine, id) => (machine ? `${machine}/${id}` : String(id));

/**
 * A fingerprint of the engine's files, `[path, text]` pairs in ENGINE_FILES
 * order: FNV-1a over each path and text, as 8 hex digits. Not a security
 * check, only "is that copy the same as mine".
 */
export function fingerprint(files) {
  let h = 0x811c9dc5;
  const feed = (s) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    h ^= 0; h = Math.imul(h, 0x01000193) >>> 0;
  };
  for (const [path, text] of files) { feed(String(path)); feed(String(text)); }
  return h.toString(16).padStart(8, "0");
}

/**
 * The program that runs the engine there: sh finds the home folder and node on
 * that machine's PATH. The app's exec runs a program as given, with no shell.
 */
export function remoteEngine(args) {
  return { cmd: "sh", args: ["-c", `exec node "$HOME/${REMOTE_DIR}/revive.mjs" "$@"`, "revive", ...args] };
}

/**
 * The program that writes the engine's files there, in one exec with no stdin:
 * node with a short script, then the stamp, then each path and its text as
 * their own arguments (a file each, so no single argument passes Linux's
 * 128 KiB limit). Each file is written beside its place and renamed over it,
 * so a running hook never reads half a file. Paths are checked to stay inside
 * REMOTE_DIR.
 */
export function remoteWrite(files, stamp) {
  const script = [
    'const fs = require("fs"), path = require("path"), os = require("os");',
    `const root = path.join(os.homedir(), ${JSON.stringify(REMOTE_DIR)});`,
    "const [stamp, ...rest] = process.argv.slice(1);",
    "for (let i = 0; i < rest.length; i += 2) {",
    "  const file = path.resolve(root, rest[i]);",
    '  if (!file.startsWith(root + path.sep)) throw new Error("outside the engine folder: " + rest[i]);',
    "  fs.mkdirSync(path.dirname(file), { recursive: true });",
    '  const tmp = file + ".revive-" + process.pid + ".tmp";',
    "  fs.writeFileSync(tmp, rest[i + 1]);",
    "  fs.renameSync(tmp, file);",
    "}",
    `fs.writeFileSync(path.join(root, ${JSON.stringify(SYNC_FILE)}), stamp + "\\n");`,
    'process.stdout.write("ok\\n");',
  ].join("\n");
  return { cmd: "node", args: ["-e", script, stamp, ...files.flatMap(([p, text]) => [p, text])] };
}

/**
 * One machine's list, as the dialog keeps it: every address qualified with the
 * machine's name, so focus, rows and actions name the terminal the app knows.
 */
export function qualifyEntries(machine, entries = []) {
  if (!machine) return entries;
  return entries.map((e) => ({ ...e, address: qualify(machine, e.address), machine }));
}

/**
 * Whether an exec of the remote engine failed because it isn't there (never
 * set up on that machine): node's "Cannot find module" for the engine's path.
 */
export const engineMissing = (text) => /Cannot find module .*herdr-revive[\\/]revive\.mjs|ERR_MODULE_NOT_FOUND.*herdr-revive/.test(String(text ?? ""));
