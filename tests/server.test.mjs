import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import test from "node:test";
import { handler } from "../serve.mjs";
import { advice, fillShare, nextExposure } from "../app/advice.js";

test("the local server hands out the app and nothing else", async () => {
  const s = http.createServer(handler).listen(0);
  await new Promise((r) => s.once("listening", r));
  const at = `http://127.0.0.1:${s.address().port}`;
  const code = async (p) => (await fetch(at + p, { redirect: "manual" })).status;
  for (const p of ["/", "/send/", "/receive/", "/app/turbo.wasm", "/sw.js", "/manifest.webmanifest"]) assert.equal(await code(p), 200, p);
  assert.equal(await code("/send"), 301);
  for (const p of ["/package.json", "/serve.mjs", "/codec/dec.c", "/app/..%2fpackage.json", "/app/%2e%2e/%2e%2e/etc/passwd", "/.git/config"]) assert.notEqual(await code(p), 200, p);
  s.close();
});

test("the offline list names real files and covers every file the app loads", () => {
  const root = new URL("../", import.meta.url);
  const list = JSON.parse(/FILES = (\[[^\]]*\])/.exec(fs.readFileSync(new URL("sw.js", root), "utf8"))[1]);
  for (const f of list) assert.ok(fs.existsSync(new URL(f, root)), f);
  for (const f of fs.readdirSync(new URL("app/", root))) assert.ok(list.includes(`./app/${f}`), `${f} is missing from the offline list`);
});

test("every element the page scripts use exists in the page", () => {
  const root = new URL("../", import.meta.url);
  for (const p of ["send", "receive"]) {
    const html = fs.readFileSync(new URL(`${p}/index.html`, root), "utf8");
    const js = fs.readFileSync(new URL(`app/${p}.js`, root), "utf8");
    for (const [, id] of js.matchAll(/\$\("([\w-]+)"\)/g)) assert.ok(html.includes(`id="${id}"`), `${p}: ${id}`);
  }
});

test("exposure steps settle at a usable brightness and stay inside the camera's limits", () => {
  const caps = { exposureTime: { min: 1, max: 330, step: 1 }, iso: { min: 50, max: 3200 } };
  for (const gain of [0.02, 0.1, 0.6]) {
    let e = nextExposure(null, caps, 20, 0), white = 0;
    for (let i = 0; i < 40; i++) {
      white = Math.min(255, 255 * Math.pow((e.time * e.iso * gain) / 1500, 0.45));
      e = nextExposure(e, caps, 20, white);
      assert.ok(e.time >= 1 && e.time <= 330 && e.iso >= 50 && e.iso <= 3200);
    }
    assert.ok(white > 145 && white <= 245, `gain ${gain}: ${white}`);
  }
});

test("advice", () => {
  assert.match(advice({ found: false, waited: 9 }), /Point the camera/);
  assert.match(advice({ found: true, white: 200, planes: 3, ok: [0.1, 0, 0], fill: 0.4, px: 2 }), /Move closer/);
  assert.equal(fillShare([10, 10, 110, 10, 10, 60, 110, 60], 200, 100), 0.5);
});
