const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  screen,
  ipcMain,
  dialog,
  globalShortcut,
  nativeImage,
  net,
  powerMonitor,
  session,
  shell,
} = require("electron");
const { funding, version } = require("./package.json");
const { join } = require("node:path");
const fs = require("node:fs");
const { execFileSync, spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const mac = process.platform === "darwin";
const watchPower = require("./power.cjs");
const update = require("./update.cjs");
const preview = process.argv.includes("--preview-only");
if (preview)
  app.setPath(
    "userData",
    fs.mkdtempSync(join(app.getPath("temp"), "PetMouse-preview-")),
  );
// Chromium can keep treating the overlay as covered after Windows wakes, and stop
// drawing it.
if (!mac)
  app.commandLine.appendSwitch(
    "disable-features",
    "CalculateNativeWinOcclusion",
  );
const prefsPath = join(app.getPath("userData"), "preferences.json");
const resources = app.isPackaged
  ? process.resourcesPath
  : join(__dirname, "..", ".native", mac ? "mac" : "win");
const helper = join(resources, mac ? "Input" : "Input.exe");
const icon = join(__dirname, "icon.png");
let ui,
  overlay,
  tray,
  child,
  config,
  library,
  catalog,
  ready = false,
  active = false,
  closing = false,
  paused = false,
  suspended = false;
let page = "home",
  drag = false,
  last,
  display,
  saveTimer,
  shortcutOK = true,
  lastCommand = "",
  fallback,
  bridgeError = false,
  bridgeRetries = 0,
  recovery;
let demoActive = false,
  login = false;
const updater = update.createUpdater({
  version,
  platform: process.platform,
  fetch: (url, options) => net.fetch(url, options),
  temp: app.getPath("temp"),
  notify: (value) => send(ui, "command", { type: "update", value }),
  async install(item) {
    save();
    await (mac ? update.installMac : update.installWindows)(item);
    app.quit();
  },
});
const loginArgs = mac ? {} : { args: ["--tray"] };
function load() {
  try {
    return library.settings(JSON.parse(fs.readFileSync(prefsPath, "utf8")));
  } catch {}
  if (!preview)
    try {
      if (mac)
        return library.settings(
          JSON.parse(
            execFileSync(helper, ["--legacy"], {
              encoding: "utf8",
              timeout: 2500,
            }),
          ),
        );
      return library.fromWindows(
        JSON.parse(
          fs.readFileSync(
            join(process.env.LOCALAPPDATA, "PetMouse", "settings.json"),
            "utf8",
          ),
        ),
      );
    } catch {}
  return library.settings();
}
function save() {
  clearTimeout(saveTimer);
  if (preview) return;
  try {
    const tmp = prefsPath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(config), { mode: 0o600 });
    fs.renameSync(tmp, prefsPath);
  } catch (err) {
    console.error("settings", err.message);
  }
}
const state = () => ({
  version,
  config,
  paused,
  shortcutOK,
  bridgeError,
  login,
  preview,
});
function send(w, channel, data) {
  if (w && !w.isDestroyed() && !w.webContents.isDestroyed())
    w.webContents.send(channel, data);
}
function broadcast() {
  const data = state();
  send(ui, "state", data);
  send(overlay, "state", data);
}
function bind() {
  globalShortcut.unregisterAll();
  shortcutOK =
    preview ||
    !config.shortcut ||
    globalShortcut.register(config.shortcut, () => togglePause());
}
function togglePause() {
  paused = !paused;
  if (paused) demoActive = false;
  broadcast();
  route();
  menu();
}
function setConfig(value, fromUI = false) {
  const prev = config;
  config = library.settings(value);
  if (config.shortcut !== prev.shortcut) bind();
  if (config.marker.capture !== prev.marker.capture)
    overlay.setContentProtection(!config.marker.capture);
  if (
    config.pet !== prev.pet ||
    config.sound !== prev.sound ||
    config.desktop !== prev.desktop
  )
    menu();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 300);
  // Don't replace a slider or colour picker while the user is dragging it.
  if (fromUI && config.shortcut === prev.shortcut)
    send(overlay, "state", state());
  else broadcast();
  route();
}
function openUI() {
  ui.show();
  ui.focus();
}
function menu() {
  if (!tray) return;
  const { pets, gallery, families } = catalog;
  const change = (patch) => setConfig({ ...config, ...patch });
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open PetMouse", click: openUI },
      { label: paused ? "Resume" : "Pause", click: togglePause },
      {
        label: "Pet · " + pets[config.pet].name,
        submenu: Object.entries(families).map(([f, label]) => ({
          label,
          submenu: gallery
            .filter((p) => p.family === f)
            .map((p) => ({
              label: p.name,
              type: "radio",
              checked: config.pet === p.id,
              click: () => change({ pet: p.id }),
            })),
        })),
      },
      {
        label: "Sound",
        type: "checkbox",
        checked: config.sound,
        click: () => change({ sound: !config.sound }),
      },
      {
        label: "Follow cursor on desktop",
        type: "checkbox",
        checked: config.desktop,
        click: () => change({ desktop: !config.desktop }),
      },
      { type: "separator" },
      { label: "Quit PetMouse", click: () => app.quit() },
    ]),
  );
}
function configure() {
  const line =
    JSON.stringify({ active: active && !preview, marker: config.marker }) +
    "\n";
  if (child?.stdin.writable && line !== lastCommand) {
    lastCommand = line;
    child.stdin.write(line);
  }
}
function route(event = {}) {
  if (!ready || closing) return;
  const pos = last ?? screen.getCursorScreenPoint();
  const b = ui.getBounds();
  const inside =
    ui.isFocused() &&
    pos.x >= b.x &&
    pos.x < b.x + b.width &&
    pos.y >= b.y &&
    pos.y < b.y + b.height;
  const play = inside && page === "play";
  const next =
    !paused &&
    !suspended &&
    (inside ? play : config.desktop) &&
    (!preview || play);
  if (next !== active) {
    active = next;
    if (!active) {
      overlay.hide();
      send(overlay, "command", { type: "stop" });
      display = null;
      demoActive = false;
    }
  }
  configure();
  if (!active) return;
  const target = screen.getDisplayNearestPoint({
    // Rounding up at an edge would pick the neighbouring display.
    x: Math.floor(pos.x),
    y: Math.floor(pos.y),
  });
  // macOS can report changed metrics many times a second with the same geometry.
  // Resetting each time makes the pet jump back to the pointer.
  const key = JSON.stringify([target.id, target.bounds, target.scaleFactor]);
  if (display !== key) {
    display = key;
    overlay.setBounds(target.bounds);
    send(overlay, "command", { type: "reset" });
  }
  if (!overlay.isVisible()) overlay.showInactive();
  const { x, y } = target.bounds;
  const input = {
    ...pos,
    ...event,
    x: pos.x - x,
    y: pos.y - y,
    drag: play ? drag : !!pos.drag,
    play,
  };
  if (play && demoActive) {
    input.press = 0;
    input.buttons = 0;
    input.drag = false;
  }
  send(overlay, "packet", input);
}
// Windows can move or resize the overlay itself when a display sleeps or returns.
function fitOverlay() {
  display && overlay.setBounds(JSON.parse(display)[1]);
}
function receive(line) {
  let packet;
  try {
    packet = JSON.parse(line);
  } catch {
    return;
  }
  if (!Array.isArray(packet) || packet.length !== 7) return;
  let [x, y, buttons, press, wheel, drag, level] = packet;
  const p = mac ? { x, y } : screen.screenToDipPoint({ x, y });
  last = { ...p, buttons, drag };
  bridgeRetries = 0;
  route({ press, wheel, level });
}
function startBridge() {
  if (preview || closing || child) return;
  clearInterval(fallback);
  if (bridgeError) {
    bridgeError = false;
    broadcast();
  }
  const current = spawn(helper, [], {
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true,
  });
  child = current;
  lastCommand = "";
  current.stdin.on("error", () => {});
  createInterface({ input: current.stdout }).on("line", (line) => {
    if (child === current) receive(line);
  });
  function failed() {
    if (closing || child !== current) return;
    bridgeError = true;
    child = null;
    broadcast();
    fallback = setInterval(() => {
      last = screen.getCursorScreenPoint();
      route();
    }, 1000 / 60);
    if (bridgeRetries++ < 3) recover(3000);
  }
  current.once("error", failed);
  current.once("exit", failed);
  configure();
}
// Start a new helper only once the old one has gone, because it shows the system
// cursor again as it exits.
function restartBridge() {
  const old = child;
  child = null;
  if (!old || old.exitCode !== null || old.signalCode !== null)
    return startBridge();
  const force = setTimeout(() => old.kill(), 1500);
  old.once("exit", () => {
    clearTimeout(force);
    recovery = setTimeout(startBridge, 300);
  });
  old.stdin.end();
}
function recover(delay) {
  clearTimeout(recovery);
  recovery = setTimeout(() => {
    if (closing) return;
    // Waking can leave the overlay behind other windows.
    overlay.setAlwaysOnTop(false);
    overlay.setAlwaysOnTop(true, "screen-saver", 1);
    if (overlay.isVisible()) overlay.moveTop();
    fitOverlay();
    restartBridge();
  }, delay);
}
function ipc() {
  // The renderer cannot supply a URL or protocol to open.
  ipcMain.handle("support", async (event) => {
    if (
      event.sender !== ui.webContents ||
      event.senderFrame !== ui.webContents.mainFrame
    )
      return false;
    if (preview) return funding;
    try {
      await shell.openExternal(funding);
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle("initial", () => state());
  ipcMain.on("settings", (e, v) => {
    if (e.sender === ui.webContents) setConfig(v, true);
  });
  ipcMain.on("command", (e, { type, value }) => {
    if (e.sender === overlay.webContents) {
      if (type === "ready") route();
      if (["action", "sound", "gauge"].includes(type))
        send(ui, "command", { type, value });
      return;
    }
    if (e.sender !== ui.webContents) return;
    switch (type) {
      case "fileMenu":
        Menu.buildFromTemplate(
          ["Open", "Reset position"].map((label, i) => ({
            label,
            click: () =>
              send(ui, "command", {
                type: "file",
                value: i ? "reset" : "open",
              }),
          })),
        ).popup({ window: ui });
        break;
      case "pause":
        togglePause();
        break;
      case "quit":
        app.quit();
        break;
      case "updateReady":
        send(ui, "command", { type: "update", value: updater.state() });
        break;
      case "updateRestart":
        updater.restart();
        break;
      case "updateLater":
        updater.later();
        break;
      case "page":
        page = value;
        drag = false;
        demoActive = false;
        route();
        break;
      case "drag":
        drag = value;
        route();
        break;
      case "login":
        if (!preview) {
          app.setLoginItemSettings({ openAtLogin: !!value, ...loginArgs });
          login = app.getLoginItemSettings(loginArgs).openAtLogin;
        }
        broadcast();
        break;
      case "preview":
      case "demo":
      case "release":
        if (page !== "play") return;
        if (paused) togglePause();
        demoActive = type === "demo" && value.dragging;
        route();
        send(overlay, "command", { type, value });
        break;
    }
  });
  ipcMain.handle("open", async (e) => {
    if (e.sender !== ui.webContents) return;
    const { filePaths } = await dialog.showOpenDialog(ui, {
      filters: [{ name: "PetMouse", extensions: ["petmouse"] }],
      properties: ["openFile"],
    });
    if (!filePaths.length) return;
    return readPreset(filePaths[0]);
  });
  ipcMain.handle("save", async (e, value) => {
    if (e.sender !== ui.webContents) return;
    const p = library.preset(value);
    if (!p) return false;
    const { filePath } = await dialog.showSaveDialog(ui, {
      defaultPath: catalog.pets[p.species].name + ".petmouse",
      filters: [{ name: "PetMouse", extensions: ["petmouse"] }],
    });
    if (!filePath) return;
    if (!filePath.toLowerCase().endsWith(".petmouse")) return false;
    p.name =
      require("node:path").basename(filePath).slice(0, -9).slice(0, 48) ||
      p.name;
    await fs.promises.writeFile(filePath, JSON.stringify(p));
    return true;
  });
}
function readPreset(file) {
  try {
    if (
      !file.toLowerCase().endsWith(".petmouse") ||
      fs.statSync(file).size > 16384
    )
      return false;
    return library.preset(JSON.parse(fs.readFileSync(file, "utf8"))) || false;
  } catch {
    return false;
  }
}
function createWindow(options) {
  const win = new BrowserWindow({
    show: false,
    ...options,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !options.transparent && !preview,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  return win;
}
async function launch() {
  library = await import("./settings.js");
  catalog = await import("./catalog.js");
  config = load();
  const startup = preview ? {} : app.getLoginItemSettings(loginArgs);
  login = !!startup.openAtLogin;
  session.defaultSession.setPermissionRequestHandler((_, __, callback) =>
    callback(false),
  );
  ui = createWindow({
    width: 1100,
    height: 740,
    minWidth: 920,
    minHeight: 550,
    backgroundColor: "#edeceb",
    title: "PetMouse",
    icon,
    autoHideMenuBar: true,
    ...(mac
      ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 20 } }
      : {}),
  });
  const d = screen.getPrimaryDisplay();
  overlay = createWindow({
    ...d.bounds,
    frame: false,
    transparent: true,
    focusable: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    enableLargerThanScreen: true,
    fullscreenable: false,
    roundedCorners: false,
  });
  overlay.setIgnoreMouseEvents(true);
  overlay.setAlwaysOnTop(true, "screen-saver", 1);
  overlay.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  // Otherwise Mission Control lists the overlay as an empty window.
  if (mac) overlay.setHiddenInMissionControl(true);
  overlay.setContentProtection(!config.marker.capture);
  ui.on("close", (e) => {
    if (!closing) {
      e.preventDefault();
      ui.hide();
      route();
    }
  });
  for (const event of ["focus", "blur", "move", "resize", "hide", "show"])
    ui.on(event, () => route());
  if (app.isPackaged && !preview) {
    ui.on("show", () => updater.check());
    try {
      update.tidy(app.getPath("temp"));
    } catch {}
  }
  for (const event of [
    "display-added",
    "display-removed",
    "display-metrics-changed",
  ])
    screen.on(event, () => {
      route();
      fitOverlay();
    });
  watchPower(powerMonitor, {
    check: !mac,
    away() {
      suspended = true;
      route();
    },
    back() {
      suspended = false;
      route();
      if (!mac) recover(1000);
    },
  });
  for (const win of [ui, overlay])
    win.webContents.on("render-process-gone", () => app.quit());
  if (!preview) {
    tray = new Tray(
      // macOS recolours images named "Template" to match the menu bar.
      mac
        ? join(__dirname, "trayTemplate.png")
        : nativeImage.createFromPath(icon).resize({ width: 18, height: 18 }),
    );
    tray.setToolTip("PetMouse");
    tray.on("click", openUI);
    menu();
  }
  Menu.setApplicationMenu(
    mac
      ? Menu.buildFromTemplate([
          { role: "appMenu" },
          { role: "editMenu" },
          { role: "windowMenu" },
        ])
      : null,
  );
  bind();
  ipc();
  await Promise.all([
    ui.loadFile(join(__dirname, "index.html")),
    overlay.loadFile(join(__dirname, "overlay.html")),
  ]);
  ready = true;
  if (!process.argv.includes("--tray") && !preview && !startup.wasOpenedAtLogin)
    openUI();
  startBridge();
  route();
  if (preview) require("./preview.cjs")(ui, overlay, app);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (ready) openUI();
  });
  app.on("activate", () => {
    if (ready) openUI();
  });
  app.on("before-quit", () => {
    closing = true;
    ready = false;
    clearInterval(fallback);
    clearTimeout(recovery);
    child?.stdin.end();
    globalShortcut.unregisterAll();
    tray?.destroy();
    if (config) save();
  });
  app
    .whenReady()
    .then(launch)
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
}
