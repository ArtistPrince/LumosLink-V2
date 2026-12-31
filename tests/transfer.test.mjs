import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { FrameDecoder, loadCodec } from "../app/codec.js";
import { chunkFor, fitGrid, makePlan, packMeta, parseMeta, PAYLOAD } from "../app/plan.js";
import { StreamSender } from "../app/sender-core.js";
import { MemoryDisk, OpfsDisk, StreamStore } from "../app/store-core.js";

await loadCodec(fs.readFileSync(new URL("../app/turbo.wasm", import.meta.url)));

/** Blows a frame up to s pixels per cell with a white border, as a camera with a perfect view would see it. */
function picture(px, gw, gh, s, { mirror = false, border = 6 } = {}) {
  const w = ((gw + 2 * border) * s + 1) & ~1, h = ((gh + 2 * border) * s + 1) & ~1;
  const src = new Uint32Array(px.buffer, px.byteOffset, gw * gh);
  const out = new Uint32Array(w * h).fill(0xffffffff);
  for (let y = 0; y < gh * s; y++) for (let x = 0; x < gw * s; x++) {
    const X = border * s + x;
    out[(border * s + y) * w + (mirror ? w - 1 - X : X)] = src[Math.floor(y / s) * gw + Math.floor(x / s)];
  }
  return { w, h, data: new Uint8Array(out.buffer) };
}
function look(dec, pic, format = "RGBA") {
  dec.buffer(pic.data.length).set(pic.data);
  return dec.decode(format, [{ offset: 0, stride: pic.w * 4 }], pic.w, pic.h);
}

test("packet numbers map to every symbol exactly once", () => {
  for (const [size, T] of [[1, 154], [154 * 5000 + 3, 154], [154 * 4096 * 7 + 99, 154], [10e9, 166]]) {
    const plan = makePlan(size, T, chunkFor(size));
    let sum = 0;
    for (let b = 0; b < Math.min(plan.blocks, 2000); b++) { assert.equal(plan.start(b), sum); sum += plan.k(b); assert.ok(plan.k(b) <= 4096); }
    const seen = new Set();
    for (let p = 0; p < 20000; p++) { const { b, esi } = plan.locate(p); assert.ok(b < plan.blocks); seen.add(b * 1e7 + esi); }
    assert.equal(seen.size, 20000);
  }
});

test("file description survives the round trip at every packet size", () => {
  for (const T of PAYLOAD) {
    const m = { name: "x".repeat(90) + ".tar.gz", mime: "application/x-something-long", size: 12_345_678_901, originalSize: 12_345_678_901, chunk: 256, root: randomBytes(32) };
    const r = parseMeta(packMeta(m, T));
    assert.equal(r.size, m.size);
    assert.ok(r.name.endsWith(".gz"));
    assert.deepEqual([...r.root], [...m.root.subarray(0, 16)]);
  }
});

test("grid fits the screen", () => {
  for (const [w, h] of [[1920, 1080], [3840, 2160], [1170, 2532], [1366, 768], [1080, 2400]]) for (const l of [6, 12, 18, 27]) {
    const g = fitGrid(w, h, l);
    assert.ok((g.tx * 40 + 12) * g.px <= w && (g.ty * 40 + 12) * g.px <= h && g.px >= 2, JSON.stringify([w, h, l, g]));
  }
});

async function transfer({ size, tx, ty, planes = 3, rate = 1, loss = 0, joinLate = 0, change, text }) {
  const file = text ? Buffer.from("lumos ".repeat(size / 6)) : randomBytes(size);
  const snd = new StreamSender();
  await snd.open({ blob: new Blob([file]), name: "a file.bin", mime: "application/octet-stream" });
  snd.configure({ tx, ty, planes, rate, fps: 30 });
  await snd.hashing;
  const dec = new FrameDecoder();
  let result = null;
  const store = new StreamStore({ openDisk: async (n) => new MemoryDisk(n), onEvent: (e) => { if (e.type === "done" || e.type === "error") result = e; } });
  let frames = 0;
  for (; frames < 4000 && !result; frames++) {
    if (change && frames === change.at) { snd.configure({ tx: change.tx, ty: change.ty, planes, rate, fps: 30 }); tx = change.tx; ty = change.ty; }
    const px = await snd.nextFrame();
    if (frames < joinLate || Math.random() < loss) continue;
    const r = look(dec, picture(px, tx * 40 + 4, ty * 40 + 4, 3));
    assert.ok(r.found, "code not found");
    if (r.packets) await store.push(r.stats[5], r.size - 4, r.packets);
  }
  assert.equal(result?.type, "done", result?.message);
  assert.ok(result.verified);
  assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()).equals(file), true);
  return { frames, need: Math.ceil(size / snd.T / (snd.enc.slots - 1)) };
}

test("a file arrives bit for bit", async () => { const r = await transfer({ size: 300_000, tx: 6, ty: 4 }); assert.ok(r.frames <= r.need + 2, JSON.stringify(r)); });
test("one-byte file", () => transfer({ size: 1, tx: 3, ty: 3 }));
test("30% of frames lost costs about 1/(1-loss)", async () => { const r = await transfer({ size: 1_500_000, tx: 8, ty: 5, loss: 0.3 }); assert.ok(r.frames < r.need * 1.9, JSON.stringify(r)); });
test("receiver that joins after the first pass gets the file from repair symbols alone", () => transfer({ size: 400_000, tx: 6, ty: 4, joinLate: 60 }));
test("density can change mid-transfer without losing progress", () => transfer({ size: 500_000, tx: 5, ty: 4, change: { at: 10, tx: 8, ty: 5 } }));
test("the code is found on the first picture, whatever the data looks like", async () => {
  // data cells can imitate a corner pattern, so try many random pictures, each as if the camera had just been switched on
  const snd = new StreamSender(), dec = new FrameDecoder(), blank = { w: 96, h: 96, data: new Uint8Array(96 * 96 * 4).fill(255) };
  await snd.open({ blob: new Blob([randomBytes(300_000)]), name: "a", mime: "b" });
  for (const [tx, ty, s] of [[6, 4, 3], [5, 4, 3], [6, 4, 2], [8, 5, 5]]) {
    snd.configure({ tx, ty, planes: 3, rate: 1, fps: 30 });
    await snd.hashing;
    for (let i = 0; i < 30; i++) {
      const px = await snd.nextFrame();
      for (let k = 0; k < 10; k++) look(dec, blank);
      const r = look(dec, picture(px, tx * 40 + 4, ty * 40 + 4, s));
      assert.ok(r.found && r.count === (tx * ty - 4) * 3, `${tx}x${ty} picture ${i}: ${r.count}`);
    }
  }
});
test("black and white mode and every protection level", async () => { for (const rate of [0, 1, 2, 3]) await transfer({ size: 40_000, tx: 5, ty: 4, planes: rate % 2 ? 1 : 3, rate }); });
test("compressible data is sent compressed", async () => { const r = await transfer({ size: 3_000_000, tx: 5, ty: 4, text: true }); assert.ok(r.frames < 20); });

test("mirrored picture (front camera) and BGRA pixels decode", async () => {
  const snd = new StreamSender();
  await snd.open({ blob: new Blob([randomBytes(50_000)]), name: "m", mime: "" });
  snd.configure({ tx: 6, ty: 4, planes: 3, rate: 1, fps: 30 });
  const pic = picture(await snd.nextFrame(), 244, 164, 3, { mirror: true });
  const r = look(new FrameDecoder(), pic);
  assert.equal(r.count, snd.enc.slots);
  for (let i = 0; i < pic.data.length; i += 4) { const t = pic.data[i]; pic.data[i] = pic.data[i + 2]; pic.data[i + 2] = t; }
  assert.equal(look(new FrameDecoder(), pic, "BGRA").count, snd.enc.slots);
});

test("a few lost frames never leave the file stuck just short of the end", async () => {
  for (let n = 1; n <= 8; n++) {
    const file = randomBytes(3_000_000), snd = new StreamSender(), lost = new Set(Array.from({ length: n }, () => Math.floor(Math.random() * 90)));
    await snd.open({ blob: new Blob([file]), name: "s", mime: "" });
    snd.configure({ tx: 12, ty: 6, planes: 3, rate: 1, fps: 20 });
    await snd.hashing;
    let end = null, f = 0;
    const store = new StreamStore({ openDisk: async (s) => new MemoryDisk(s), onEvent: (e) => { if (e.type === "done" || e.type === "error") end = e; } });
    for (; f < 200 && !end; f++) { await snd.nextFrame(); if (!lost.has(f)) await store.push(snd.sid, snd.T, snd.enc.packets().slice()); }
    assert.equal(end?.type, "done", `${n} frames lost, still not done after ${f}`);
    assert.ok(Buffer.from(await end.blob.arrayBuffer()).equals(file));
  }
});

test("damaged packets are never accepted", async () => {
  const snd = new StreamSender();
  await snd.open({ blob: new Blob([randomBytes(80_000)]), name: "d", mime: "" });
  snd.configure({ tx: 6, ty: 4, planes: 3, rate: 1, fps: 30 });
  const px = await snd.nextFrame();
  const sent = new Map();
  const pk = snd.enc.packets(), step = snd.T + 4;
  for (let o = 0; o < pk.length; o += step) sent.set(new DataView(pk.buffer, pk.byteOffset + o).getUint32(0, true), Buffer.from(pk.subarray(o + 4, o + step)));
  for (const hits of [2000, 6000, 15000]) {
    const pic = picture(px, 244, 164, 3);
    for (let i = 0; i < hits; i++) { const x = 60 + Math.floor(Math.random() * (pic.w - 120)), y = 60 + Math.floor(Math.random() * (pic.h - 120)); for (let j = 0; j < 9; j++) { const o = ((y + ((j / 3) | 0)) * pic.w + x + (j % 3)) * 4; pic.data[o] ^= 255; pic.data[o + 1] ^= 255; } }
    const r = look(new FrameDecoder(), pic);
    for (let o = 0; r.packets && o < r.packets.length; o += r.size) {
      const p = new DataView(r.packets.buffer, o).getUint32(0, true);
      assert.ok(sent.get(p)?.equals(Buffer.from(r.packets.subarray(o + 4, o + r.size))), "a wrong packet got through");
    }
  }
});

test("files kept in browser storage come out identical, and a wrong checksum is refused", async () => {
  // a stand-in for the browser's private file storage, with the same calls
  const files = new Map();
  const handle = (name) => ({
    createSyncAccessHandle: async () => ({
      truncate(n) { const o = files.get(name) ?? Buffer.alloc(0); const b = Buffer.alloc(n); o.copy(b, 0, 0, n); files.set(name, b); },
      write(d, { at }) { let b = files.get(name); if (b.length < at + d.length) { const n = Buffer.alloc(at + d.length); b.copy(n); files.set(name, (b = n)); } b.set(d, at); return d.length; },
      read(o, { at }) { const b = files.get(name).subarray(at, at + o.length); o.set(b); return b.length; },
      flush() {}, close() {},
    }),
    getFile: async () => new Blob([files.get(name)]),
  });
  Object.defineProperty(globalThis.navigator, "storage", { configurable: true, value: { getDirectory: async () => ({ getFileHandle: async (n) => handle(n) }) } });
  for (const spoil of [false, true]) {
    const file = randomBytes(1_700_003);
    const snd = new StreamSender();
    await snd.open({ blob: new Blob([file]), name: "o.bin", mime: "" });
    snd.configure({ tx: 12, ty: 6, planes: 3, rate: 1, fps: 30 });
    await snd.hashing;
    if (spoil) snd.meta.root[3] ^= 1;
    let end = null;
    const store = new StreamStore({ openDisk: async (_, T) => OpfsDisk.open(T), onEvent: (e) => { if (e.type === "done" || e.type === "error") end = e; } });
    const step = snd.T + 4;
    for (let f = 0; f < 200 && !end; f++) {
      await snd.nextFrame();
      const pk = snd.enc.packets(), keep = [];
      for (let o = 0; o < pk.length; o += step) if (Math.random() > 0.25) keep.push(...pk.subarray(o, o + step));
      await store.push(snd.sid, snd.T, new Uint8Array(keep));
    }
    if (spoil) assert.match(end.message, /checksum/);
    else assert.ok(Buffer.from(await end.blob.arrayBuffer()).equals(file));
  }
});
