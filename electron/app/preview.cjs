// Development smoke check. No global input, no persisted preferences.
const fs = require("node:fs"),
  path = require("node:path");
module.exports = async (ui, overlay, app) => {
  const out = app.isPackaged
    ? path.join(app.getPath("userData"), "Preview")
    : path.resolve("../dist/Electron/Preview");
  const errors = [];
  fs.mkdirSync(out, { recursive: true });
  setTimeout(() => {
    console.error("Preview timeout");
    app.exit(1);
  }, 25000);
  for (const win of [ui, overlay])
    win.webContents.on("console-message", (info) => {
      if (info.level === "error") errors.push(info.message);
    });
  const evaluate = (code) => ui.webContents.executeJavaScript(code);
  async function snapshot(name) {
    console.log(name);
    await new Promise((resolve) => setTimeout(resolve, 110));
    const image = await ui.webContents.capturePage();
    fs.writeFileSync(
      path.join(out, name + ".png"),
      image.resize({ width: 1100 }).toPNG(),
    );
  }
  async function click(action) {
    await evaluate(
      "document.querySelector('[data-action=\"" + action + "\"]').click()",
    );
  }
  try {
    await snapshot("Home");
    if (
      !(await evaluate(
        'document.documentElement.lang === "en" && document.querySelector("h1").textContent === "Black Cat"',
      ))
    )
      throw Error("Expected the English home screen");
    await click("look");
    await snapshot("Appearance");
    await click("options");
    await snapshot("Cursor");
    if (
      !(await evaluate(
        'document.querySelector(".types").innerText.includes("Paw")',
      ))
    )
      throw Error("Expected English cursor labels");
    await click("section:1");
    await snapshot("Actions");
    await click("section:2");
    await snapshot("General");
    if (
      (await evaluate("window.petmouse.support()")) !==
      "https://ko-fi.com/tobiccino"
    )
      throw Error("Unexpected support URL");
    await click("support");
    await click("pets");
    // Fit all five rows in the README screenshot without changing the user's layout.
    const compact = await ui.webContents.insertCSS(
      "main .gallery .tile canvas { height: 68px } main .gallery .tile { padding: 5px 2px 8px; font-size: 12px }",
    );
    await evaluate("window.dispatchEvent(new Event('resize'))");
    await snapshot("Pets");
    await ui.webContents.removeInsertedCSS(compact);
    const count = await evaluate(
      'document.querySelectorAll(".gallery .tile").length',
    );
    if (count !== 34) throw Error("Expected 34 pets, got " + count);
    await click("filter:cats");
    await click("choose:33");
    await click("close");
    if (
      (await evaluate('document.querySelector("h1").textContent')) !==
      "Silver Tabby"
    )
      throw Error("Could not select Silver Tabby");
    await snapshot("SilverTabby");
    await click("frames");
    await snapshot("Frames");
    await click("frame:4");
    await snapshot("Actual");
    await click("play");
    await snapshot("Play");
    overlay.webContents.send("packet", {
      x: 200,
      y: 200,
      buttons: 0,
      play: true,
    });
    overlay.webContents.send("command", { type: "preview", value: 14 });
    await new Promise((resolve) => setTimeout(resolve, 250));
    const bounds = await overlay.webContents.executeJavaScript(
      'document.querySelector("canvas").getBoundingClientRect().toJSON()',
    );
    if (!bounds.width) throw Error("Empty overlay");
    const image = await overlay.webContents.capturePage({
      x: 75,
      y: 55,
      width: 250,
      height: 260,
    });
    fs.writeFileSync(path.join(out, "Overlay.png"), image.toPNG());
    console.log("Preview complete:", out, errors);
    app.exit(errors.length ? 1 : 0);
  } catch (err) {
    console.error(err);
    app.exit(1);
  }
};
