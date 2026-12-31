import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import test from "node:test";
import { loadCodec } from "../app/codec.js";
import { isSecret, LinkParts, localOnly, newSecret, packLink, seal, toBytes, toText, unseal, wifiOnly } from "../app/link.js";
import { qr } from "../app/qr.js";
import { chunkFor, makePlan, parseMeta, PAYLOAD } from "../app/plan.js";
import { StreamSender } from "../app/sender-core.js";
import { MemoryDisk, StreamStore } from "../app/store-core.js";
import { handler } from "../serve.mjs";

await loadCodec(fs.readFileSync(new URL("../app/turbo.wasm", import.meta.url)));

test("an offer survives being cut into packets, in any order, and is not taken for a file description", () => {
  for (const T of PAYLOAD) for (const n of [1, 111, 560, 1500]) {
    const bytes = new Uint8Array(randomBytes(n)), parts = packLink(bytes, T), c = new LinkParts();
    let out = null;
    for (const p of parts.reverse()) { assert.equal(parseMeta(p), null); out = c.add(p) ?? out; }
    assert.deepEqual(out, bytes);
  }
});

test("packet numbers reverse exactly", () => {
  for (const size of [1, 154 * 5000 + 3, 154 * 4096 * 7 + 99, 90e6]) {
    const plan = makePlan(size, 154, chunkFor(size));
    for (let p = 0; p < 30000; p += 7) { const { b, esi } = plan.locate(p); assert.equal(plan.number(b, esi), p); }
  }
});

test("an answer changed on the way is refused", async () => {
  const key = new Uint8Array(randomBytes(32)), b = await seal(key, "hello");
  assert.equal(await unseal(key, b), "hello");
  b[20] ^= 1;
  await assert.rejects(unseal(key, b));
  const k = new Uint8Array(randomBytes(33));
  assert.deepEqual(toBytes(toText(k)), k);
});

async function mixed({ size, light, resume }) {
  const file = randomBytes(size), snd = new StreamSender();
  await snd.open({ blob: new Blob([file]), name: "n.bin", mime: "" });
  snd.configure({ tx: 8, ty: 5, planes: 3, rate: 1, fps: 30 });
  let end = null;
  const store = new StreamStore({ openDisk: async (n) => new MemoryDisk(n), onEvent: (e) => { if (e.type === "done" || e.type === "error") end = e; } });
  const step = snd.T + 4;
  for (let i = 0; i < light; i++) { await snd.nextFrame(); await store.push(snd.sid, snd.T, snd.enc.packets().slice()); }
  const deliver = async (stop = Infinity) => {
    let n = 0;
    snd.startNet(store.finished());
    for (let list; n < stop && (list = await snd.netBatch());) {
      if (!list.length) await snd.hashing;
      for (const m of list) { const v = new DataView(m); assert.equal((m.byteLength - 8) % step, 0); assert.ok(m.byteLength <= 65536); await store.push(v.getUint32(0, true), v.getUint32(4, true), new Uint8Array(m, 8)); n++; }
    }
    return n;
  };
  let before = 0;
  if (resume) before = await deliver(resume);
  const n = await deliver();
  assert.equal(end?.type, "done", end?.message);
  assert.ok(end.verified && Buffer.from(await end.blob.arrayBuffer()).equals(file));
  return { before, n };
}
test("a file arrives over the network path alone", () => mixed({ size: 3_000_000, light: 0 }));
test("light and network add up", () => mixed({ size: 3_000_000, light: 40 }));
test("a second connection skips the blocks that already arrived", async () => { const r = await mixed({ size: 6_000_000, light: 3, resume: 48 }); assert.ok(r.n < 80, JSON.stringify(r)); });

test("the mailbox gives a letter out once and refuses large or repeated ones", async () => {
  const s = http.createServer(handler).listen(0);
  await new Promise((r) => s.once("listening", r));
  const at = `http://127.0.0.1:${s.address().port}/link/`, id = "a".repeat(22), post = (i, body) => fetch(at + i, { method: "POST", body }).then((r) => r.status);
  assert.equal((await fetch(at)).status, 204);
  assert.equal((await fetch(at + id)).status, 204);
  assert.equal(await post(id, "x"), 201);
  assert.equal(await post(id, "y"), 409);
  assert.equal(await (await fetch(at + id)).text(), "x");
  assert.equal((await fetch(at + id)).status, 204);
  const put = (i, body) => fetch(`${at}${i}/`, { method: "PUT", body }).then((r) => r.status);
  assert.equal(await put(id, "old"), 201);
  assert.equal(await put(id, "new"), 201);
  assert.equal(await (await fetch(`${at}${id}/`)).text(), "new");
  assert.equal(await post("b".repeat(22), "z".repeat(9000)), 413);
  assert.equal(await post("short", "x"), 404);
  s.close();
});

test("a QR code has the right size and patterns, and refuses text that does not fit", () => {
  const m = qr("https://lumoslink-v2.vercel.app/receive/#abcdefghijklmnopqrstuv");
  assert.equal(m.length, 37);
  assert.ok(m.every((r) => r.length === 37));
  for (const [x, y] of [[0, 0], [30, 0], [0, 30]]) assert.ok(m[y][x] && m[y + 3][x + 3] && !m[y + 1][x + 1]);
  assert.throws(() => qr("x".repeat(214)));
});

test("link secrets", () => { const s = newSecret(); assert.ok(isSecret(s)); assert.ok(!isSecret(`${s}xy`) && !isSecret("")); assert.notEqual(s, newSecret()); });

test("the Wi-Fi choice leaves only local addresses in the introduction", () => {
  const c = (a, typ = "host") => `a=candidate:1 1 udp 2122260223 ${a} 50000 typ ${typ}`;
  const keep = ["10.0.0.4", "192.168.43.1", "172.20.10.2", "169.254.1.1", "fe80::1", "fd12:3456::1", "1b2c3d4e-0000-4000-8000-123456789abc.local"], lose = ["8.8.8.8", "172.32.0.1", "100.70.1.2", "2401:4900::1"];
  const out = localOnly(["v=0", "a=mid:0", ...keep.map((a) => c(a)), ...lose.map((a) => c(a)), c("10.0.0.4", "srflx"), c("192.168.1.1", "relay"), ""].join("\r\n"));
  assert.deepEqual(out.split("\r\n"), ["v=0", "a=mid:0", ...keep.map((a) => c(a)), ""]);
  assert.ok(isSecret(`${newSecret()}w`) && wifiOnly(`${newSecret()}w`) && !wifiOnly(newSecret()));
});
