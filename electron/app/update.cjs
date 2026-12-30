const { createHash } = require("node:crypto");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { dirname, join } = require("node:path");
const fs = require("node:fs");
const { updates: repo } = require("./package.json");
const run = promisify(execFile);
const latest = `https://api.github.com/repos/${repo}/releases/latest`;
const downloads = `https://github.com/${repo}/releases/download/`;
const files = {
  darwin: "PetMouse-macOS-arm64.zip",
  win32: "PetMouse-Windows-x64-Setup.exe",
};
const parts = (v) =>
  /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number) ?? null;
function newer(a, b) {
  const x = parts(a),
    y = parts(b);
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}
// Only a file from this repository with a published checksum can be installed.
function pick(release, version, platform) {
  if (!newer(release?.tag_name, version)) return null;
  const file = release.assets?.find((a) => a.name === files[platform]);
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(file?.digest)?.[1];
  if (!sha256 || !file.browser_download_url?.startsWith(downloads)) return null;
  return {
    version: release.tag_name.replace(/^v/, ""),
    name: file.name,
    url: file.browser_download_url,
    size: file.size,
    sha256,
  };
}
async function download(item, folder, { fetch, signal, progress }) {
  const res = await fetch(item.url, { signal });
  if (!res.ok || !res.body) throw Error("HTTP " + res.status);
  const path = join(folder, item.name);
  const out = await fs.promises.open(path, "w");
  const hash = createHash("sha256");
  let size = 0;
  try {
    for await (const chunk of res.body) {
      signal.throwIfAborted();
      size += chunk.length;
      if (size > item.size) throw Error("Unexpected size");
      hash.update(chunk);
      await out.writeFile(chunk);
      progress(size / item.size);
    }
  } finally {
    await out.close();
  }
  if (size !== item.size || hash.digest("hex") !== item.sha256)
    throw Error("Checksum does not match");
  return path;
}
function createUpdater({ version, platform, fetch, temp, notify, install }) {
  let found,
    state = null,
    postponed = false,
    checking = false,
    checked = -Infinity,
    abort;
  const show = (status, extra) =>
    notify(
      (state = { version: found.version, current: version, status, ...extra }),
    );
  // Runs when the main window opens. Being offline is not worth a message.
  async function check() {
    if (postponed || found || checking || Date.now() - checked < 600000) return;
    checking = true;
    try {
      const res = await fetch(latest, {
        headers: { Accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return;
      found = pick(await res.json(), version, platform);
      checked = Date.now();
      if (found) show("available");
    } catch {
    } finally {
      checking = false;
    }
  }
  // Hidden until PetMouse is quit and opened again.
  function later() {
    if (state?.status === "installing") return;
    postponed = true;
    abort?.abort();
    notify((state = null));
  }
  async function restart() {
    if (!["available", "error"].includes(state?.status)) return;
    const { signal } = (abort = new AbortController());
    let folder,
      percent = 0;
    show("downloading", { percent });
    try {
      folder = await fs.promises.mkdtemp(join(temp, "PetMouse-update-"));
      const path = await download(found, folder, {
        fetch,
        signal,
        progress(value) {
          const next = Math.floor(value * 100);
          if (next !== percent && !signal.aborted)
            show("downloading", { percent: (percent = next) });
        },
      });
      signal.throwIfAborted();
      show("installing");
      await install({ path, folder, version: found.version });
    } catch (err) {
      if (folder) fs.rmSync(folder, { recursive: true, force: true });
      if (signal.aborted) return;
      console.error("update", err.message);
      show("error", { message: err.help });
    }
  }
  return { check, later, restart, state: () => state };
}
// Runs after PetMouse has quit. The earlier app is only removed once the new one
// is in place.
const swap = `
app=$1 next=$2 old=$3 pid=$4 i=0
while kill -0 "$pid" 2>/dev/null; do
  i=$((i + 1))
  if [ $i -gt 100 ]; then rm -rf "$next"; exit 1; fi
  sleep 0.2
done
rm -rf "$old"
if mv "$app" "$old"; then
  if mv "$next" "$app"; then rm -rf "$old"; else mv "$old" "$app"; fi
fi
rm -rf "$next" "$5"
sleep 0.5
open "$app"
`;
async function installMac({ path, folder, version }) {
  const app = join(dirname(process.execPath), "../..");
  const parent = dirname(app);
  const next = join(parent, ".PetMouse-update.app");
  const fresh = join(folder, "PetMouse.app");
  await run("/usr/bin/ditto", ["-x", "-k", path, folder]);
  await run("/usr/bin/codesign", ["--verify", "--strict", "--deep", fresh]);
  const info = async (key) =>
    (
      await run("/usr/bin/plutil", [
        "-extract",
        key,
        "raw",
        join(fresh, "Contents/Info.plist"),
      ])
    ).stdout.trim();
  if (
    (await info("CFBundleIdentifier")) !== "local.petmouse.electron" ||
    (await info("CFBundleShortVersionString")) !== version
  )
    throw Error("Unexpected app in the download");
  try {
    // macOS runs a downloaded app from a read-only copy until it is moved.
    if (!app.endsWith(".app") || app.includes("/AppTranslocation/"))
      throw Error("Not in a permanent folder");
    await fs.promises.rm(next, { recursive: true, force: true });
    await run("/usr/bin/ditto", [fresh, next]);
  } catch (err) {
    err.help =
      "PetMouse can't be replaced in this folder. Quit it, move it to Applications, then try again.";
    throw err;
  }
  const old = join(parent, ".PetMouse-old.app");
  await start("/bin/sh", [
    "-c",
    swap,
    "sh",
    app,
    next,
    old,
    String(process.pid),
    folder,
  ]);
}
// The installer replaces the app, then opens it again.
const installWindows = ({ path }) =>
  start(path, ["/S"], { PETMOUSE_RELAUNCH: process.execPath });
const start = (file, args, env) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      detached: true,
      stdio: "ignore",
      cwd: require("node:os").tmpdir(),
      env: { ...process.env, ...env },
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
// Windows can't delete the installer while it runs, so clear it next time.
function tidy(temp) {
  for (const name of fs.readdirSync(temp))
    if (/^PetMouse-update-\w{6}$/.test(name))
      fs.rm(join(temp, name), { recursive: true, force: true }, () => {});
}
module.exports = {
  newer,
  pick,
  createUpdater,
  installMac,
  installWindows,
  tidy,
};
