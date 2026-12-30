import { test } from "node:test";
import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import { pets, moves, gestures, gallery, Move as M } from "../app/catalog.js";
import { artist } from "../app/art.js";
import { samples } from "../app/voice.js";
import { Motion } from "../app/motion.js";
import { settings, fromWindows, preset } from "../app/settings.js";
import watchPower from "../app/power.cjs";
import update from "../app/update.cjs";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("English labels keep existing pet IDs, pointer preferences and preset names", () => {
  assert.equal(pets[2].name, "Black Cat");
  assert.equal(pets[29].name, "Red Panda");
  for (const kind of ["Chấm tròn", "Dấu chân", "macOS"]) {
    const cfg = settings({
      marker: { kind },
      presets: [{ name: "Mèo của tôi", species: 2, size: 80, style: {} }],
    });
    assert.equal(cfg.marker.kind, kind);
    assert.equal(cfg.presets[0].name, "Mèo của tôi");
  }
});

test("hand and capture cursors default on for older settings and stay off once disabled", () => {
  const old = settings({ marker: { kind: "Dấu chân", overText: true } }).marker;
  assert.equal(old.overText, true);
  assert.equal(old.useHandCursor, true);
  assert.equal(old.useCaptureCursor, true);
  const off = settings({
    marker: { useHandCursor: false, useCaptureCursor: false },
  });
  assert.equal(off.marker.useHandCursor, false);
  assert.equal(off.marker.useCaptureCursor, false);
  assert.deepEqual(settings(off), off);
});

test("uneven pointer packets do not make a running pet stutter", () => {
  const motion = new Motion(200, 500);
  const xs = [];
  // 600 px/s at 120 Hz, but packets arrive as none, then two at once.
  for (let i = 1; i <= 180; i++) {
    const x = 200 + 5 * (i - (i % 2));
    motion.step(1 / 120, { x, y: 500 }, pets[2], settings(), 1700, 1000);
    if (i > 60) xs.push(motion.x);
  }
  const steps = xs.slice(1).map((x, i) => x - xs[i]);
  assert.equal(motion.move, M.run);
  assert.ok(Math.max(...steps) - Math.min(...steps) < 1.5);
});

test("the pet comes back after sleep whatever order the events arrive in", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const watch = (check) => {
    const monitor = new EventEmitter();
    monitor.state = "active";
    monitor.getSystemIdleState = () => monitor.state;
    const seen = { away: false, woke: 0 };
    watchPower(monitor, {
      check,
      away: () => (seen.away = true),
      back: () => {
        seen.away = false;
        seen.woke++;
      },
    });
    return [monitor, seen];
  };
  const [win, seen] = watch(true);
  // Locked after waking, and no unlock event.
  for (const e of ["suspend", "resume", "lock-screen"]) win.emit(e);
  assert.equal(seen.away, true);
  win.state = "locked";
  t.mock.timers.tick(5000);
  assert.equal(seen.away, true);
  win.state = "active";
  t.mock.timers.tick(1000);
  assert.equal(seen.away, false);
  // Waking to the lock screen must not bring the pet back early.
  win.state = "locked";
  for (const e of ["suspend", "resume"]) win.emit(e);
  assert.equal(seen.away, true);
  win.state = "active";
  win.emit("unlock-screen");
  assert.equal(seen.away, false);
  const woke = seen.woke;
  t.mock.timers.tick(5000);
  assert.equal(seen.woke, woke);
  const [mac, other] = watch(false);
  mac.emit("lock-screen");
  t.mock.timers.tick(5000);
  assert.equal(other.away, true);
  mac.emit("unlock-screen");
  assert.equal(other.away, false);
});

const release = (body, tag = "v9.0.0") => ({
  tag_name: tag,
  assets: ["PetMouse-macOS-arm64.zip", "PetMouse-Windows-x64-Setup.exe"].map(
    (name) => ({
      name,
      size: body.length,
      digest: "sha256:" + createHash("sha256").update(body).digest("hex"),
      browser_download_url: `https://github.com/longvuong19/petmouse/releases/download/${tag}/${name}`,
    }),
  ),
});
test("only a newer release from this repository with a checksum is offered", () => {
  assert.ok(update.newer("v3.10.0", "3.9.9"));
  for (const v of ["v3.2.0", "v3.1.9", "v4.0.0-beta", "", undefined])
    assert.equal(update.newer(v, "3.2.0"), false);
  const good = release(Buffer.from("app"));
  assert.match(update.pick(good, "3.2.0", "win32").name, /Setup\.exe$/);
  assert.match(update.pick(good, "3.2.0", "darwin").name, /macOS/);
  for (const change of [
    { digest: null },
    { digest: "sha256:12" },
    { browser_download_url: "https://example.com/PetMouse.zip" },
  ]) {
    const bad = release(Buffer.from("app"));
    for (const file of bad.assets) Object.assign(file, change);
    assert.equal(update.pick(bad, "3.2.0", "darwin"), null);
  }
});
test("Later hides an update until the next launch and Restart installs only an intact file", async () => {
  const body = Buffer.from("a new app".repeat(5000));
  const temp = mkdtempSync(join(tmpdir(), "petmouse-test-"));
  const launch = (served = body, offline = false) => {
    const seen = [],
      installed = [],
      calls = [];
    const updater = update.createUpdater({
      version: "3.2.0",
      platform: "darwin",
      temp,
      fetch: async (url) => {
        calls.push(url);
        if (offline) throw Error("offline");
        return new Response(
          url.includes("api.github.com")
            ? JSON.stringify(release(body))
            : served,
        );
      },
      notify: (s) => seen.push(s && s.status),
      install: async (item) => installed.push(readFileSync(item.path)),
    });
    return { updater, seen, installed, calls };
  };
  const first = launch();
  await first.updater.check();
  assert.deepEqual(first.seen, ["available"]);
  first.updater.later();
  await first.updater.check();
  await first.updater.restart();
  assert.deepEqual(first.seen, ["available", null]);
  assert.equal(first.calls.length, 1);
  const next = launch();
  await next.updater.check();
  assert.equal(next.updater.state().version, "9.0.0");
  await next.updater.restart();
  assert.equal(next.seen.at(-1), "installing");
  assert.deepEqual(next.installed, [body]);
  const before = readdirSync(temp).length;
  for (const served of [Buffer.alloc(body.length), body.subarray(1)]) {
    const damaged = launch(served);
    await damaged.updater.check();
    await damaged.updater.restart();
    assert.equal(damaged.seen.at(-1), "error");
    assert.equal(damaged.installed.length, 0);
  }
  assert.equal(readdirSync(temp).length, before);
  const cancelled = launch();
  await cancelled.updater.check();
  const running = cancelled.updater.restart();
  cancelled.updater.later();
  await running;
  assert.equal(cancelled.seen.at(-1), null);
  assert.equal(cancelled.installed.length, 0);
  const offline = launch(body, true);
  await offline.updater.check();
  assert.deepEqual(offline.seen, []);
});

test("Silver Tabby has a stable ID and uses the cat voice and gait", () => {
  const tabby = pets[33];
  assert.equal(pets[32].key, "bunny");
  assert.equal(tabby.key, "silverTabby");
  assert.equal(tabby.family, "cats");
  assert.equal(tabby.slender, true);
  assert.deepEqual(samples(tabby), samples(pets[2]));
  const look = preset({
    species: 33,
    name: "Silver",
    size: 100,
    style: { eye: 0x889977 },
  });
  assert.equal(look.species, 33);
  assert.deepEqual(settings({ pet: 33, presets: [look] }).presets, [look]);
});

test("catalogue has 34 distinct pets, 16 states, 11 gestures", () => {
  assert.deepEqual(
    gallery.map((p) => p.id).sort((a, b) => a - b),
    Array.from({ length: 34 }, (_, i) => i),
  );
  assert.equal(new Set(pets.map((p) => p.key)).size, 34);
  assert.equal(moves.length, 16);
  assert.equal(gestures.length, 11);
  assert.equal(pets[settings().pet].key, "cat");
});
test("finite canvas geometry at four phases of every pose for every pet", (t) => {
  let calls = 0,
    depth = 0;
  const fn = (...args) => {
    calls++;
    if (args.some((a) => typeof a === "number" && !Number.isFinite(a)))
      throw Error("invalid geometry " + args);
  };
  t.after(() => {
    delete globalThis.Path2D;
  });
  globalThis.Path2D = class {
    constructor() {
      return new Proxy({}, { get: () => fn });
    }
  };
  const c = new Proxy(
    {
      save: () => depth++,
      restore: () => depth--,
      createLinearGradient: () => ({ addColorStop: fn }),
    },
    { get: (t, k) => t[k] ?? fn },
  );
  for (const p of pets)
    for (const style of [
      undefined,
      { fur: 0xf3a185, outlined: false, shaded: false, eye: 0 },
    ]) {
      const draw = artist(c, p, style);
      for (const m of moves)
        for (const phase of [0, 0.25, 0.5, 0.9]) {
          calls = 0;
          draw(0, 0, 100, m, phase);
          assert.ok(calls > 5, p.key + " " + m.key);
          assert.equal(depth, 0);
        }
    }
});
test("each pet has non-silent, bounded PCM", () => {
  for (const p of pets) {
    const data = samples(p);
    assert.ok(data.some((n) => Math.abs(n) > 0.01));
    assert.ok(data.every((n) => Math.abs(n) <= 1));
  }
});
const tick = (m, input = {}, cfg = settings()) =>
  m.step(1 / 60, { x: m.tx, y: m.ty, ...input }, pets[cfg.pet], cfg, 1600, 900);
test("slow, fast, rest, sleep, wake", () => {
  for (const p of pets) {
    const cfg = settings({ pet: p.id });
    const m = new Motion(500, 500);
    for (let i = 0; i < 30; i++) tick(m, { x: m.tx + 1 }, cfg);
    assert.equal(m.move, M.walk);
    const stride = m.stride;
    for (let i = 0; i < 5; i++) tick(m, {}, cfg);
    assert.equal(m.move, M.walk);
    assert.notEqual(m.stride, stride);
    tick(m, { x: 800 }, cfg);
    assert.equal(m.move, M.run);
    for (let i = 0; i < 90; i++) tick(m, {}, cfg);
    assert.equal(m.move, M.sit);
    for (let i = 0; i < 140; i++) tick(m, {}, cfg);
    assert.equal(m.move, M.sleep);
    tick(m, { x: 801 }, cfg);
    assert.equal(m.move, M.wake);
  }
});
test("run preview stops after three cycles without moving the pointer", () => {
  const m = new Motion(500, 500);
  m.play(M.run, true);
  for (let i = 0; i < 42; i++) tick(m);
  assert.equal(m.move, M.run);
  for (let i = 0; i < 5; i++) tick(m);
  assert.notEqual(m.move, M.run);
});
test("button, drag, scroll and per-gesture opt out", () => {
  for (const [input, move] of [
    [{ press: 1 }, M.left],
    [{ press: 2 }, M.right],
    [{ press: 4 }, M.both],
    [{ buttons: 1, drag: true }, M.drag],
    [{ wheel: 3 }, M.roll],
    [{ wheel: -3 }, M.roll],
  ]) {
    const m = new Motion(400, 400);
    tick(m, input);
    assert.equal(m.move, move);
    if (input.wheel) assert.equal(m.reverse, input.wheel > 0);
    tick(m, input, settings({ disabled: [move.gesture] }));
    assert.notEqual(m.move, move);
  }
});
test("presets migrate from Windows and invalid presets are rejected", () => {
  const p = {
    species: 29,
    name: "Panda",
    size: 90,
    style: { eye: 0, fur: 1234 },
  };
  const cfg = fromWindows({
    Pet: 29,
    Pointer: 1,
    Presets: [p],
    Styles: { redPanda: p.style },
    Disabled: [15],
  });
  assert.deepEqual(cfg.presets, [preset(p)]);
  assert.equal(cfg.styles[29].eye, 0);
  assert.deepEqual(cfg.disabled, [15]);
  assert.equal(cfg.marker.kind, "Dấu chân");
  assert.deepEqual(settings(cfg), cfg);
  for (const invalid of [
    { size: 200 },
    { species: pets.length },
    { name: " " },
    { style: { eye: -1 } },
  ])
    assert.equal(preset({ ...p, ...invalid }), null);
});
