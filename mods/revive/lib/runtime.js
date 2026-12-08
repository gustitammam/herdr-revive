import { ENGINE_FILES, fingerprint, remoteEngine, remoteWrite, engineMissing } from "./remote.js";

// Herdr 0.1.19 runs exec() inside the selected WSL distro, while appHome()
// still names the Windows folder containing this mod.
const inWsl = (api) => {
  try { return Boolean(api.settings?.()?.wsl); } catch { return false; }
};

export const onWindows = (api) => {
  try { return api.window?.()?.platform === "windows" && !inWsl(api); } catch { return false; }
};

/** An exec's result as the dialog takes it: `{ ok, out }`, or `{ ok: false, error, missing }`. */
function outcome(r) {
  if (r.code === 0) return { ok: true, out: r.stdout };
  const text = (r.stderr || r.stdout || "").trim();
  return { ok: false, error: text || `revive.mjs exited ${r.code}`, missing: engineMissing(text) };
}

/**
 * Runs the engine: this computer's copy (the mod's own folder), or, with
 * `machine`, the copy on that machine (lib/remote.js), through exec({ on }).
 */
export function engineRunner(api) {
  return async (args, { machine = null, timeout } = {}) => {
    if (machine) {
      const { cmd, args: argv } = remoteEngine(args);
      try { return outcome(await api.exec(cmd, argv, { on: machine, ...(timeout ? { timeout } : {}) })); }
      catch (e) { return { ok: false, error: `Couldn't reach ${machine}: ${e}`, missing: false }; }
    }
    let path = `${api.appHome()}/mods/revive/revive.mjs`;
    let r;
    try {
      if (inWsl(api)) {
        const converted = await api.exec("wslpath", ["-u", path]);
        path = converted.stdout.trim();
        if (converted.code !== 0 || !path.startsWith("/")) {
          return { ok: false, error: converted.stderr.trim() || "Couldn't resolve Revive's folder inside WSL." };
        }
      }
      r = timeout ? await api.exec("node", [path, ...args], { timeout }) : await api.exec("node", [path, ...args]);
    } catch (e) { return { ok: false, error: `Couldn't run Revive: ${e}` }; }
    if (r.code !== 0) return { ok: false, error: (r.stderr || r.stdout).trim() || `revive.mjs exited ${r.code}` };
    return { ok: true, out: r.stdout };
  };
}

/**
 * The engine's files as this mod has them, and their fingerprint, read once:
 * what a machine's copy is compared with and replaced by.
 */
export function engineFiles(api) {
  let cached = null;
  return async () => {
    if (cached) return cached;
    const files = [];
    for (const p of ENGINE_FILES) files.push([p, await api.readTextFile(`${api.appHome()}/mods/revive/${p}`)]);
    cached = { files, stamp: fingerprint(files) };
    return cached;
  };
}

/** Copies the engine to `machine`, replacing the copy there. */
export async function copyEngine(api, machine, { files, stamp }) {
  const { cmd, args } = remoteWrite(files, stamp);
  try { return outcome(await api.exec(cmd, args, { on: machine, timeout: 60_000 })); }
  catch (e) { return { ok: false, error: `Couldn't copy Revive to ${machine}: ${e}` }; }
}
