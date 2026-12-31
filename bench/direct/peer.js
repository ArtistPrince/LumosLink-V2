// One end of the test. The connection details travel as a LumosLink colour picture, both ways.
// The data then goes over WebRTC. No STUN, TURN or signalling server: iceServers stays empty.
import { FrameDecoder, loadCodec } from "/app/codec.js";
import { StreamSender } from "/app/sender-core.js";
import { MemoryDisk, StreamStore } from "/app/store-core.js";

const q = new URLSearchParams(location.search);
const role = q.get("role"), run = q.get("run"), size = +q.get("mb") * 1e6, chunk = +q.get("chunk") * 1024 - 4, links = +q.get("links") || 1;
const HIGH = 4 << 20, LOW = 1 << 18, TX = 6, TY = 4, GW = TX * 40 + 4, GH = TY * 40 + 4;
const box = (k) => `/box/${run}/${k}`;
const post = (k, body) => fetch(box(k), { method: "POST", body });
const take = async (k) => { for (;;) { const r = await fetch(box(k)); if (r.status === 200) return r.arrayBuffer(); await new Promise((f) => setTimeout(f, 20)); } };
const hex = async (b) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");

async function show(text) { // text -> one colour picture
  const s = new StreamSender();
  await s.open({ blob: new Blob([text]), name: "link", mime: "text/plain", text: true });
  s.configure({ tx: TX, ty: TY, planes: 3, rate: 1, fps: 20 });
  await s.hashing;
  return { px: await s.nextFrame(), sent: s.meta.size };
}
async function read(buf) { // colour picture, 3 pixels per cell with a white border -> text
  const s = 3, m = 6, w = (GW + 2 * m) * s, h = (GH + 2 * m) * s, src = new Uint32Array(buf), out = new Uint32Array(w * h).fill(0xffffffff);
  for (let y = 0; y < GH * s; y++) for (let x = 0; x < GW * s; x++) out[(m * s + y) * w + m * s + x] = src[((y / s) | 0) * GW + ((x / s) | 0)];
  const d = new FrameDecoder(), bytes = new Uint8Array(out.buffer);
  d.buffer(bytes.length).set(bytes);
  const r = d.decode("RGBA", [{ offset: 0, stride: w * 4 }], w, h);
  let end;
  const store = new StreamStore({ openDisk: async (n) => new MemoryDisk(n), onEvent: (e) => { if (e.type === "done" || e.type === "error") end = e; } });
  await store.push(r.stats[5], r.size - 4, r.packets);
  if (end?.type !== "done") throw new Error("the picture could not be read in one look");
  return end.blob.text();
}
// Extra connections are introduced over the first one, so the picture stays the same size.
const extra = () => new RTCPeerConnection({ iceServers: [] });
const gathered = (pc) => new Promise((f) => { const t = () => pc.iceGatheringState === "complete" && f(); pc.addEventListener("icegatheringstatechange", t); t(); });

try {
  await loadCodec();
  const pc = new RTCPeerConnection({ iceServers: [] });
  if (role === "send") {
    const file = new Uint8Array(size);
    for (let i = 0; i < size; i += 65536) crypto.getRandomValues(file.subarray(i, Math.min(size, i + 65536)));
    const sum = await hex(file);
    const t0 = performance.now(), ch = pc.createDataChannel("file");
    ch.bufferedAmountLowThreshold = LOW;
    const open = new Promise((f) => { ch.onopen = f; });
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    const offer = await show(pc.localDescription.sdp);
    await post("offer", offer.px);
    await pc.setRemoteDescription({ type: "answer", sdp: await read(await take("answer")) });
    await open;
    const linkMs = performance.now() - t0, max = pc.sctp.maxMessageSize, chans = [ch], waiting = new Map();
    let finish;
    const back = new Promise((f) => { finish = f; });
    ch.onmessage = (e) => { const m = JSON.parse(e.data); if (m.answer) waiting.get(m.id)(m.answer); else finish(m); };
    await Promise.all(Array.from({ length: links - 1 }, async (_, id) => {
      const p = extra(), c = p.createDataChannel("file");
      c.bufferedAmountLowThreshold = LOW;
      const ready = new Promise((f) => { c.onopen = f; }), answer = new Promise((f) => waiting.set(id, f));
      await p.setLocalDescription(await p.createOffer());
      await gathered(p);
      ch.send(JSON.stringify({ id, offer: p.localDescription.sdp }));
      await p.setRemoteDescription({ type: "answer", sdp: await answer });
      await ready;
      chans.push(c);
    }));
    ch.send(JSON.stringify({ size }));
    await new Promise((f) => setTimeout(f, 100)); // the size must arrive before pieces on other connections
    const t1 = performance.now(), count = Math.ceil(size / chunk);
    let next = 0;
    await Promise.all(chans.map(async (c) => { // each connection takes the next piece when it has room
      while (next < count) {
        if (c.bufferedAmount > HIGH / links) { await new Promise((f) => c.addEventListener("bufferedamountlow", f, { once: true })); continue; }
        const i = next++, d = file.subarray(i * chunk, (i + 1) * chunk), m = new Uint8Array(4 + d.length);
        new DataView(m.buffer).setUint32(0, i);
        m.set(d, 4);
        c.send(m);
      }
    }));
    const got = await back;
    const secs = (got.at - (performance.timeOrigin + t1)) / 1000;
    const path = [...(await pc.getStats()).values()].filter((s) => s.type === "local-candidate").map((s) => s.candidateType);
    await post("result", JSON.stringify({ MBps: +(size / 1e6 / secs).toFixed(1), secs: +secs.toFixed(2), linkMs: Math.round(linkMs), pictureBytes: offer.sent, identical: got.sum === sum, maxMessage: max, candidates: [...new Set(path)] }));
  } else {
    let file, at = 0, first;
    const keep = [];
    const listen = (channel) => {
      first ??= channel;
      channel.binaryType = "arraybuffer";
      channel.onmessage = async ({ data }) => {
        if (typeof data === "string") {
          const m = JSON.parse(data);
          if (m.size) { file = new Uint8Array(m.size); return; }
          const p = extra();
          keep.push(p);
          p.ondatachannel = (e) => listen(e.channel);
          await p.setRemoteDescription({ type: "offer", sdp: m.offer });
          await p.setLocalDescription(await p.createAnswer());
          await gathered(p);
          first.send(JSON.stringify({ id: m.id, answer: p.localDescription.sdp }));
          return;
        }
        file.set(new Uint8Array(data, 4), new DataView(data).getUint32(0) * chunk);
        at += data.byteLength - 4;
        if (at === file.length) { const t = performance.timeOrigin + performance.now(); first.send(JSON.stringify({ at: t, sum: await hex(file) })); }
      };
    };
    pc.ondatachannel = (e) => listen(e.channel);
    await pc.setRemoteDescription({ type: "offer", sdp: await read(await take("offer")) });
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    await post("answer", (await show(pc.localDescription.sdp)).px);
  }
} catch (e) { await post("result", JSON.stringify({ role, error: String(e?.stack ?? e) })); }
