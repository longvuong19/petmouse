// Updates a real build: node tests/update.mjs <installed app> <release file> [shots]
// The installed copy is changed to an older version that asks a local server.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createPackage, extractAll } from "@electron/asar";

const mac = process.platform === "darwin";
const [app, file, shots = ""] = process.argv.slice(2).map((p) => resolve(p));
const asar = join(
  app,
  mac ? "Contents/Resources/app.asar" : "resources/app.asar",
);
const exe = join(app, mac ? "Contents/MacOS/PetMouse" : "PetMouse.exe");
const work = fs.mkdtempSync(join(tmpdir(), "petmouse-e2e-"));
const log = join(work, "log");
const data = join(work, "data");
const hash = (path) =>
  createHash("sha256").update(fs.readFileSync(path)).digest("hex");
// The file can be missing or locked while an update is being copied.
const intact = () => {
  try {
    return hash(asar) === original;
  } catch {
    return false;
  }
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const lines = () =>
  fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [];
async function until(what, test, seconds = 60) {
  for (
    const end = Date.now() + seconds * 1000;
    Date.now() < end;
    await wait(200)
  )
    if (await test()) return console.log("ok ", what);
  throw Error(`FAILED: ${what}\n${lines().join("\n")}`);
}
const { version } = JSON.parse(
  fs.readFileSync(new URL("../app/package.json", import.meta.url), "utf8"),
);
const size = fs.statSync(file).size,
  digest = "sha256:" + hash(file);
let origin,
  damaged = false;
const server = createServer((req, res) => {
  if (req.url === "/latest")
    return res.end(
      JSON.stringify({
        tag_name: "v" + version,
        assets: [
          {
            name: basename(file),
            size,
            digest,
            browser_download_url: origin + "/files/" + basename(file),
          },
        ],
      }),
    );
  if (damaged) return res.end(Buffer.alloc(size));
  fs.createReadStream(file).pipe(res);
}).listen(0, "127.0.0.1");
await new Promise((done) => server.once("listening", done));
origin = `http://127.0.0.1:${server.address().port}`;

const original = hash(asar);
const source = join(work, "source");
extractAll(asar, source);
function edit(name, pairs) {
  const path = join(source, name);
  let text = fs.readFileSync(path, "utf8");
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw Error(`Missing in ${name}: ${from}`);
    text = text.replace(from, () => to);
  }
  fs.writeFileSync(path, text);
}
edit("package.json", [[`"version": "${version}"`, '"version": "3.0.0"']]);
edit("update.cjs", [
  [
    "`https://api.github.com/repos/${repo}/releases/latest`",
    `"${origin}/latest"`,
  ],
  ["`https://github.com/${repo}/releases/download/`", `"${origin}/files/"`],
  // Keep the updated app away from a copy that is already running on this Mac.
  ...(mac
    ? [['open "$app"', `open "$app" --args "--user-data-dir=${data}"`]]
    : []),
]);
// Presses the real buttons in the real window.
fs.appendFileSync(
  join(source, "main.cjs"),
  `
const say = (text) => fs.appendFileSync(${JSON.stringify(log)}, text + "\\n");
const js = (code) => ui.webContents.executeJavaScript(code);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function popup(status) {
  for (let i = 0; i < 150; i++, await pause(100)) {
    const text = await js("(() => { const u = document.querySelector('#update'); return u.open && u.dataset.status === '" + status + "' ? u.innerText : '' })()").catch(() => "");
    if (text) return text.replace(/\\s+/g, " ");
  }
  return "";
}
async function shot(name) {
  if (!${JSON.stringify(shots)}) return;
  await pause(400);
  fs.writeFileSync(join(${JSON.stringify(shots)}, name + ".png"), (await ui.webContents.capturePage()).toPNG());
}
const press = (action) => js("document.querySelector('#update [data-action=" + action + "]').click()");
app.whenReady().then(async () => {
  while (!ready) await pause(50);
  const mode = process.env.PETMOUSE_E2E;
  say(mode + " popup: " + (await popup("available")));
  await shot("available");
  if (mode === "later") {
    await press("updateLater");
    await pause(300);
    ui.hide();
    openUI();
    await pause(1500);
    say("later reopened: " + (await js("document.querySelector('#update').open")));
    app.quit();
  } else {
    await press("updateRestart");
    if (mode === "damaged") {
      say("damaged result: " + (await popup("error")));
      await shot("error");
      app.quit();
    } else {
      await popup("downloading");
      await shot("downloading");
    }
  }
});
`,
);
await createPackage(source, asar);
if (mac)
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], {
    stdio: "ignore",
  });
const changed = hash(asar);
function launch(mode) {
  const env = { ...process.env, PETMOUSE_E2E: mode };
  const args = mac ? ["--user-data-dir=" + data] : [];
  // "open" makes macOS judge the app by itself, as it does for a user.
  return mac
    ? spawn("open", [
        "-W",
        "-n",
        "--env",
        "PETMOUSE_E2E=" + mode,
        app,
        "--args",
        ...args,
      ])
    : spawn(exe, args, { env, stdio: "ignore" });
}
const ended = (child) => new Promise((done) => child.once("exit", done));
const saw = (text) => () => lines().some((line) => line.startsWith(text));
function running() {
  try {
    return mac
      ? execFileSync("pgrep", ["-f", "^" + exe], { encoding: "utf8" })
          .trim()
          .split("\n")
          .map(Number)
      : execFileSync(
          "powershell",
          [
            "-NoProfile",
            "-Command",
            `(Get-Process PetMouse -ErrorAction Ignore | Where-Object Path -eq '${exe}').Id`,
          ],
          { encoding: "utf8" },
        )
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map(Number);
  } catch {
    return [];
  }
}
try {
  const later = launch("later");
  await ended(later);
  await until(
    "popup appears with the new version",
    saw(`later popup: PetMouse ${version} is available`),
    5,
  );
  await until(
    "Later keeps it hidden when the window opens again",
    saw("later reopened: false"),
    5,
  );
  damaged = true;
  await ended(launch("damaged"));
  await until(
    "popup returns after quitting and opening",
    saw(`damaged popup: PetMouse ${version}`),
    5,
  );
  await until(
    "a damaged download is refused",
    saw("damaged result: Couldn't update"),
    5,
  );
  if (hash(asar) !== changed) throw Error("FAILED: the app changed");
  damaged = false;
  const before = Date.now();
  launch("restart");
  await until("popup returns again", saw("restart popup: PetMouse"), 30);
  await until("Restart installs the new version", intact, 120);
  await until("PetMouse opens again", () => running().length > 0, 60);
  console.log("    took", Math.round((Date.now() - before) / 1000), "s");
  await wait(3000);
  if (!running().length)
    throw Error("FAILED: the new version did not stay open");
  console.log("ok  the new version stays open");
  if (mac) {
    execFileSync("codesign", ["--verify", "--strict", "--deep", app]);
    const left = fs
      .readdirSync(dirname(app))
      .filter((n) => n.startsWith(".PetMouse-"));
    if (left.length) throw Error("FAILED: left behind " + left);
    console.log("ok  signature is valid and nothing was left behind");
  }
} finally {
  server.close();
  server.closeAllConnections();
  for (const pid of running())
    try {
      process.kill(pid);
    } catch {}
}
