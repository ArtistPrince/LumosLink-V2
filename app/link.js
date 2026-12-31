// The network path: WebRTC carries the same packets the light carries, so either can finish what the other began.
//
// Introduced by a link or an ordinary QR code (the main way). Both hold one secret; the mailbox sees only its hash:
//   receiver --mailbox--> offer      sender --mailbox--> answer, both encrypted with a key made from the secret
//
// Introduced by the light itself, when the other camera is already watching the coloured code:
//   sender screen --light--> offer, one-time id and key
//   receiver --/link/<id>--> answer, encrypted with that key, so the mailbox cannot read or change it
//   sender <==WebRTC==> receiver

// WebRTC tries every route and prefers the shortest: same Wi-Fi or hotspot first, then across the internet.
// The STUN server only tells a device its own public address. It never sees the file.
const RTC = { iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] };
const HIGH = 2 << 20; // bytes waiting in one connection
const WINDOW = 16 << 20; // bytes sent but not yet stored by the receiver
const OPEN_MS = 12000;
const STALL_MS = 12000; // nothing stored for this long means the connection is not working
export const LINK = 2; // first byte of a link packet; file descriptions use 1
const HEAD = 7;

const te = new TextEncoder();
const td = new TextDecoder();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const toText = (b) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""); };
export const toBytes = (s) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const squeeze = async (b, S) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new S("deflate-raw"))).arrayBuffer());

/** Cuts an offer into packets of T bytes: type, part, parts, length (2), tag (2), data. */
export function packLink(bytes, T) {
  const room = T - HEAD, parts = Math.ceil(bytes.length / room);
  const tag = bytes.reduce((a, x) => (a * 31 + x) & 0xffff, 7);
  return Array.from({ length: parts }, (_, i) => {
    const o = new Uint8Array(T);
    o.set([LINK, i, parts, bytes.length & 255, bytes.length >> 8, tag & 255, tag >> 8]);
    o.set(bytes.subarray(i * room, (i + 1) * room), HEAD);
    return o;
  });
}

/** Collects those packets in any order. add() returns the whole offer once it is complete. */
export class LinkParts {
  add(p) {
    const n = p[2], size = p[3] | (p[4] << 8), key = `${n},${size},${p[5]},${p[6]},${p.length}`, room = p.length - HEAD;
    if (p[0] !== LINK || !n || p[1] >= n || size > n * room) return null;
    if (key !== this.key) { this.key = key; this.got = new Map(); }
    this.got.set(p[1], p.slice(HEAD));
    if (this.got.size < n) return null;
    const out = new Uint8Array(n * room);
    for (const [i, d] of this.got) out.set(d, i * room);
    return out.subarray(0, size);
  }
}

const cipherKey = (raw, use) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, [use]);
export async function seal(raw, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const d = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cipherKey(raw, "encrypt"), te.encode(text)));
  const out = new Uint8Array(12 + d.length);
  out.set(iv);
  out.set(d, 12);
  return out;
}
export const unseal = async (raw, b) => td.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.subarray(0, 12) }, await cipherKey(raw, "decrypt"), b.subarray(12)));

const box = (id) => new URL(id ? `../link/${id}/` : "../link/", import.meta.url);
const hash = async (word, secret) => new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(`lumoslink ${word} ${secret}`)));
/** One secret gives two mailbox names and a key. The names say nothing about the key. */
async function room(secret) {
  const [a, b, key] = await Promise.all(["offer", "answer", "key"].map((w) => hash(w, secret)));
  return { offers: toText(a.subarray(0, 16)), answers: toText(b.subarray(0, 16)), key };
}
export const newSecret = () => toText(crypto.getRandomValues(new Uint8Array(16)));
/** What follows # in a link: the secret, and a w when the sender allows the local network only. */
export const isSecret = (s) => /^[\w-]{22}w?$/.test(s);
export const wifiOnly = (s) => s.length === 23;

/** Leaves only addresses inside a home, office or hotspot network, so a connection cannot go over the internet. */
export function localOnly(sdp) {
  const local = (a) => /\.local$/i.test(a) || /^(10|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\./.test(a) || /^(fe80|f[cd][0-9a-f]{2}):/i.test(a);
  return sdp.split("\r\n").filter((l) => { const m = /^a=candidate:\S+ \d+ \S+ \d+ (\S+) \d+ typ (\S+)/.exec(l); return !m || (m[2] === "host" && local(m[1])); }).join("\r\n");
}
const letter = (id) => fetch(box(id), { cache: "no-store" }).then(async (r) => (r.status === 200 ? new Uint8Array(await r.arrayBuffer()) : null), () => null);
/** Is there a mailbox right now? False when offline and on a plain static host. */
export async function reachable() {
  if (!usable() || navigator.onLine === false) return false;
  try { return (await fetch(box(""), { cache: "no-store", signal: AbortSignal.timeout(4000) })).status === 204; } catch { return false; }
}
const usable = () => typeof RTCPeerConnection !== "undefined" && !!globalThis.crypto?.subtle && typeof CompressionStream !== "undefined";

function gathered(pc) {
  if (pc.iceGatheringState === "complete") return;
  return Promise.race([sleep(2000), new Promise((r) => pc.addEventListener("icegatheringstatechange", () => pc.iceGatheringState === "complete" && r()))]);
}
async function offerOf(pc) { await pc.setLocalDescription(await pc.createOffer()); await gathered(pc); return pc.localDescription.sdp; }
async function answerOf(pc, sdp) { await pc.setRemoteDescription({ type: "offer", sdp }); await pc.setLocalDescription(await pc.createAnswer()); await gathered(pc); return pc.localDescription.sdp; }
const opened = (ch) => new Promise((r, no) => { if (ch.readyState === "open") return r(); ch.onopen = r; setTimeout(() => no(new Error("no direct connection")), OPEN_MS + 16000); });
const watch = (pc, lost) => pc.addEventListener("connectionstatechange", () => { if (["failed", "closed", "disconnected"].includes(pc.connectionState)) lost(); });

/**
 * Sender side. Calls: show(bytes | null) puts an offer into the light or takes it out; begin(need) picks what to send;
 * batch() gives [ArrayBuffer...], [] for "not ready yet" or null at the end; state(name, bytes) reports.
 */
export class LinkSender {
  constructor(calls) { this.calls = calls; this.on = false; this.pcs = []; this.rtc = RTC; }

  async start() {
    this.stop();
    if (!usable()) return;
    const mine = (this.run = {});
    let fails = 0;
    // no mailbox (offline, or a plain static host): light only, but look again now and then
    while (this.run === mine && fails < 3) {
      let worked = false;
      try { worked = await this.once(mine); } catch { /* the light is still playing */ }
      if (this.run !== mine) return;
      this.drop();
      if (worked) fails = 0;
      else if (worked === false) fails++;
      this.calls.show(null);
      await sleep(1000);
    }
  }

  /** Waits for whoever opens the link with this secret, and again after a lost connection. */
  async host(secret) {
    this.stop();
    const wifi = wifiOnly(secret), tidy = wifi ? localOnly : (s) => s, rtc = (this.rtc = wifi ? { iceServers: [] } : RTC);
    if (!usable()) return;
    const mine = (this.run = {}), { offers, answers, key } = await room(secret);
    for (let i = 0; this.run === mine; i++) {
      const b = await letter(offers);
      if (this.run !== mine) return;
      if (!b) { await sleep(i < 200 ? 1000 : 3000); continue; }
      try {
        const [attempt, sdp] = JSON.parse(await unseal(key, b));
        this.calls.state("joining");
        const pc = new RTCPeerConnection(rtc);
        this.pcs = [pc];
        const channel = new Promise((r, no) => { pc.ondatachannel = (e) => r(e.channel); setTimeout(() => no(new Error("no direct connection")), OPEN_MS); });
        channel.catch(() => {});
        await fetch(box(answers), { method: "PUT", body: await seal(key, JSON.stringify([attempt, tidy(await answerOf(pc, tidy(sdp)))])) });
        const ch = await channel;
        await opened(ch);
        if (this.run !== mine) return;
        await this.carry(pc, ch, mine);
      } catch { if (this.run === mine) this.calls.state("failed"); }
      if (this.run !== mine) return;
      this.drop();
      i = 0;
    }
  }

  stop() { this.run = null; this.drop(); }
  drop() { this.on = false; for (const p of this.pcs) p.close(); this.pcs = []; this.wake?.(); }

  /** One introduction and one connection. true: it connected; false: it was answered but did not; null: nobody answered. */
  async once(mine) {
    const ok = await fetch(box(""), { cache: "no-store" }).then((r) => r.status === 204, () => false);
    if (!ok) { await sleep(10000); return null; }
    const pc = new RTCPeerConnection(RTC), ch = pc.createDataChannel("a");
    this.pcs = [pc];
    const id = toText(crypto.getRandomValues(new Uint8Array(16))), key = crypto.getRandomValues(new Uint8Array(32));
    const offer = await squeeze(te.encode(JSON.stringify([id, toText(key), await offerOf(pc)])), CompressionStream);
    if (this.run !== mine) return null;
    this.calls.show(offer);
    let answer = null;
    for (let i = 0; !answer; i++) {
      await sleep(i < 200 ? 300 : 2000);
      if (this.run !== mine) return null;
      const r = await fetch(box(id), { cache: "no-store" }).catch(() => null);
      if (r?.status === 200) answer = await unseal(key, new Uint8Array(await r.arrayBuffer())).catch(() => null);
      if (r?.status === 200 && !answer) return false; // not made by the device that read this screen
    }
    this.calls.show(null); // this offer is used up
    const open = opened(ch);
    await pc.setRemoteDescription({ type: "answer", sdp: answer });
    await open;
    if (this.run !== mine) return null;
    await this.carry(pc, ch, mine);
    return true;
  }

  carry(pc, first, mine) {
    this.on = true;
    let sent = 0, stored = 0, second = null, needed = false, ended = false;
    return new Promise((over) => {
      let moved = performance.now();
      const stall = setInterval(() => { if (sent === stored) moved = performance.now(); if (ended) clearInterval(stall); else if (performance.now() - moved > STALL_MS) lost(); }, 1000);
      const lost = () => { if (ended) return; ended = true; this.on = false; this.wake?.(); if (this.run === mine) this.calls.state("lost"); over(); };
      this.wake = null;
      watch(pc, lost);
      first.onclose = lost;
      const waiters = new Set();
      this.wake = () => { for (const w of waiters) w(); waiters.clear(); };
      const pump = async (c) => {
        c.bufferedAmountLowThreshold = HIGH >> 2;
        c.onbufferedamountlow = () => this.wake?.();
        while (!ended) {
          const list = await this.calls.batch();
          if (!list || ended) return;
          if (!list.length) { await sleep(200); continue; }
          for (const m of list) {
            while (!ended && (c.bufferedAmount > HIGH || sent - stored > WINDOW)) await new Promise((r) => waiters.add(r));
            if (ended) return;
            c.send(m);
            sent += m.byteLength;
          }
        }
      };
      const go = (c) => pump(c).catch(lost);
      first.onmessage = async ({ data }) => {
        const m = JSON.parse(data);
        if (m.need) { await this.calls.begin(m.need); needed = true; this.calls.state("on"); go(first); if (second) go(second); }
        else if (m.stored) { stored = m.stored; moved = performance.now(); this.calls.state("moving", stored); this.wake?.(); }
        else if (m.answer) this.extra?.setRemoteDescription({ type: "answer", sdp: this.rtc === RTC ? m.answer : localOnly(m.answer) }).catch(() => {});
        else if (m.done) { ended = true; this.calls.state("done"); over(); }
      };
      // a second connection roughly doubled the speed in tests; the transfer works without it
      (async () => {
        const p = (this.extra = new RTCPeerConnection(this.rtc)), c = p.createDataChannel("b");
        this.pcs.push(p);
        const open = opened(c);
        open.catch(() => {});
        const sdp = await offerOf(p);
        first.send(JSON.stringify({ offer: this.rtc === RTC ? sdp : localOnly(sdp) }));
        await open;
        c.onclose = lost; // pieces it carried may be missing, so begin again with what the receiver still needs
        watch(p, lost);
        second = c;
        if (needed) go(c);
      })().catch(() => {});
    });
  }
}

/** Receiver side. Calls: need() -> {sid, bits}; packets(ArrayBuffer); state(name). */
export class LinkReceiver {
  constructor(calls) { this.calls = calls; this.parts = new LinkParts(); this.tried = new Map(); this.pcs = []; }

  async read(packet) {
    const whole = this.parts.add(packet);
    if (!whole || this.busy || this.ended || !usable()) return;
    if ((this.tried.get(this.parts.key) ?? 0) > performance.now()) return;
    this.tried.set(this.parts.key, performance.now() + 5000);
    this.busy = true;
    try {
      const [id, key, sdp] = JSON.parse(td.decode(await squeeze(whole, DecompressionStream)));
      const pc = new RTCPeerConnection(RTC);
      this.pcs = [pc];
      const channel = new Promise((r, no) => { pc.ondatachannel = (e) => r(e.channel); setTimeout(() => no(new Error("no direct connection")), OPEN_MS); });
      channel.catch(() => {});
      const body = await seal(toBytes(key), await answerOf(pc, sdp));
      const r = await fetch(box(id), { method: "POST", body });
      if (!r.ok) throw new Error("no mailbox");
      this.tried.set(this.parts.key, Infinity); // an offer works once
      await this.carry(pc, await channel);
    } catch { /* stay with the light */ }
    for (const p of this.pcs) p.close();
    this.pcs = [];
    this.first = null;
    this.busy = false;
  }

  /** Opens the connection a link promises, and keeps trying until everything is here. */
  async join(secret) {
    if (!usable()) { this.calls.state("failed"); return; }
    const { offers, answers, key } = await room(secret), rtc = (this.rtc = wifiOnly(secret) ? { iceServers: [] } : RTC);
    while (!this.ended) {
      try {
        const pc = new RTCPeerConnection(rtc), ch = pc.createDataChannel("a"), attempt = newSecret();
        this.pcs = [pc];
        const open = opened(ch);
        open.catch(() => {});
        const r = await fetch(box(offers), { method: "PUT", body: await seal(key, JSON.stringify([attempt, await offerOf(pc)])) });
        if (!r.ok) throw new Error("no mailbox");
        let sdp = null;
        for (let i = 0; !sdp && i < 30 && !this.ended; i++) {
          await sleep(500);
          const b = await letter(answers), a = b && JSON.parse(await unseal(key, b).catch(() => "[]"));
          if (a?.[0] === attempt) sdp = a[1];
        }
        if (!sdp) throw new Error("no answer");
        await pc.setRemoteDescription({ type: "answer", sdp });
        await Promise.race([open, sleep(OPEN_MS).then(() => { throw new Error("no direct connection"); })]);
        await this.carry(pc, ch);
      } catch { if (!this.ended) this.calls.state("failed"); }
      if (this.ended) return;
      for (const p of this.pcs) p.close();
      this.pcs = [];
      await sleep(2000);
    }
  }

  carry(pc, first) {
    this.first = first;
    this.took = 0;
    this.told = 0;
    return new Promise((over) => {
      const lost = () => { if (this.first !== first) return; this.first = null; this.calls.state("lost"); over(); };
      const data = (m) => { this.calls.packets(m); };
      watch(pc, lost);
      first.binaryType = "arraybuffer";
      first.onclose = lost;
      first.onmessage = async (e) => {
        if (typeof e.data !== "string") return data(e.data);
        const { offer } = JSON.parse(e.data);
        if (!offer) return;
        const p = new RTCPeerConnection(this.rtc ?? RTC);
        this.pcs.push(p);
        p.ondatachannel = ({ channel }) => { channel.binaryType = "arraybuffer"; channel.onmessage = (x) => data(x.data); };
        try { first.send(JSON.stringify({ answer: await answerOf(p, offer) })); } catch { /* one connection is enough */ }
      };
      const hello = async () => { const need = await this.calls.need(); if (this.first === first && first.readyState === "open") { first.send(JSON.stringify({ need })); this.calls.state("on"); } };
      if (first.readyState === "open") hello(); else first.onopen = hello;
    });
  }

  /** The store has dealt with n bytes: lets the sender continue. */
  stored(n) {
    this.took += n;
    if (this.took - this.told < 1 << 18 || this.first?.readyState !== "open") return;
    this.told = this.took;
    this.first.send(JSON.stringify({ stored: this.took }));
  }

  done() {
    this.ended = true;
    const c = this.first;
    if (c?.readyState === "open") { c.send(JSON.stringify({ done: true })); this.first = null; setTimeout(() => { for (const p of this.pcs) p.close(); }, 1000); }
  }
}
