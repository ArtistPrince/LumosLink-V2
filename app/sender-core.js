// Turns a file into an endless series of frames. Runs in a worker; also used directly by the tests.
import { FrameEncoder, RepairMaker } from "./codec.js";
import { packLink } from "./link.js";
import { MAX_K, META, PAYLOAD, chunkFor, makePlan, packMeta } from "./plan.js";

const SMALL = 64 << 20; // files up to this size are kept in memory
const sha = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));

async function deflate(bytes) {
  if (typeof CompressionStream === "undefined") return null;
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export class StreamSender {
  constructor() {
    this.enc = new FrameEncoder();
    this.makers = [];
    this.next = 0;
    this.frameNo = 0;
    this.link = null;
  }

  /** blob: File or Blob. test: number of bytes of generated data, nothing is read. */
  async open({ blob, name, mime, text = false, test = 0 }) {
    this.meta = { name, mime, text, test: !!test };
    this.blob = blob;
    this.bytes = null;
    this.meta.originalSize = this.meta.size = test || blob.size;
    if (test) this.bytes = null;
    else if (blob.size <= SMALL) {
      this.bytes = new Uint8Array(await blob.arrayBuffer());
      const z = this.bytes.length > 200 ? await deflate(this.bytes) : null;
      if (z && z.length < this.bytes.length * 0.97) {
        this.bytes = z;
        this.meta.deflated = true;
        this.meta.size = z.length;
      }
    }
    this.meta.chunk = chunkFor(this.meta.size);
    this.rate = -1;
  }

  configure(cfg) {
    if (cfg.rate !== this.rate) {
      // a new protection level changes the packet size, so it is a new stream
      this.rate = cfg.rate;
      this.T = PAYLOAD[cfg.rate];
      this.sid = 1 + Math.floor(Math.random() * 65534);
      this.next = 0;
      this.plan = makePlan(this.meta.size, this.T, this.meta.chunk);
      this.repair = this.makers[cfg.rate] ??= new RepairMaker(this.T); // WASM memory is never given back, so keep one per level
      this.repair.keys.fill(-1);
      this.chunks = new Map();
      this.meta.root = null;
      this.hashed = false;
      const { sid } = this;
      this.hashing = this.hash(sid).then(() => { if (sid === this.sid) this.hashed = true; });
      this.linkParts = null;
      this.net = null;
    }
    this.cfg = cfg;
    this.enc.configure({ ...cfg, sid: this.sid });
    return { slots: this.enc.slots, bytesPerFrame: this.enc.slots * this.T, plan: { total: this.plan.total, blocks: this.plan.blocks }, meta: this.meta, sid: this.sid };
  }

  async slice(from, to) {
    to = Math.min(to, this.meta.size);
    if (from >= to) return new Uint8Array(0);
    if (this.bytes) return this.bytes.subarray(from, to);
    if (this.meta.test) {
      const b = new Uint32Array(Math.ceil((to - from) / 4));
      let s = (from ^ 0x9e3779b9) >>> 0 || 1;
      for (let i = 0; i < b.length; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; b[i] = s; }
      return new Uint8Array(b.buffer, 0, to - from);
    }
    return new Uint8Array(await this.blob.slice(from, to).arrayBuffer());
  }

  /** Checksum over all blocks, worked out while the first frames are already playing. */
  async hash(sid) {
    if (this.meta.test || !globalThis.crypto?.subtle) return;
    const { plan, T } = this;
    const all = new Uint8Array(32 * plan.blocks);
    for (let b = 0; b < plan.blocks; b++) {
      const from = plan.start(b) * T;
      const d = await sha(await this.slice(from, from + plan.k(b) * T));
      if (sid !== this.sid) return;
      all.set(d, b * 32);
    }
    const root = await sha(all);
    if (sid === this.sid) this.meta.root = root;
  }

  chunk(b, esi) {
    const { plan, T, meta } = this;
    const first = esi - (esi % meta.chunk);
    const key = b * 4096 + first;
    let c = this.chunks.get(key);
    if (!c) {
      if (this.chunks.size > 96) for (const k of [...this.chunks.keys()].slice(0, 48)) this.chunks.delete(k);
      const from = (plan.start(b) + first) * T;
      const n = Math.min(meta.chunk, plan.k(b) - first) * T;
      c = { first, data: null, wait: this.slice(from, from + n).then((d) => { c.data = d; }) };
      this.chunks.set(key, c);
    }
    return c;
  }

  async nextFrame() {
    const { enc, plan, T, repair } = this;
    const { slots } = enc;
    const metaEvery = slots >= 60 ? 1 : 4;
    // always in a green plane: the receiver numbers the other planes of a tile from the green one
    const { planes } = this.cfg;
    const metaSlot = this.frameNo % metaEvery === 0 ? ((Math.floor(this.frameNo / metaEvery) * 37) % (slots / planes)) * planes : -1;
    const list = new Array(slots);
    const waits = new Set();
    const blocks = new Set();
    for (let i = 0; i < slots; i++) {
      if (i === metaSlot) { list[i] = null; continue; }
      const p = this.next++;
      const at = plan.locate(p);
      at.p = p;
      at.k = plan.k(at.b);
      if (at.esi < at.k) {
        if (!this.bytes) { at.c = this.chunk(at.b, at.esi); if (!at.c.data) waits.add(at.c.wait); }
      } else if (!repair.has(at.b)) blocks.add(at.b);
      list[i] = at;
    }
    if (waits.size) await Promise.all(waits);
    const load = async (b) => {
      const from = plan.start(b) * T;
      const d = await this.slice(from, from + plan.k(b) * T);
      return [b, d];
    };
    // blocks are used in runs, so load only as many as fit at once
    const need = [...blocks];
    const ready = new Map();
    if (need.length) for (const [b, d] of await Promise.all(need.map(load))) ready.set(b, d);
    const pk = enc.packets();
    const v = new DataView(pk.buffer, pk.byteOffset, pk.length);
    for (let i = 0; i < slots; i++) {
      const o = i * (T + 4);
      const at = list[i];
      if (!at) {
        v.setUint32(o, (META | (this.frameNo & 0xffffff)) >>> 0, true);
        // with an offer to show, every other description packet carries a part of it
        const turn = Math.floor(this.frameNo / metaEvery);
        if (this.link && turn % 2) {
          this.linkParts ??= packLink(this.link, T);
          pk.set(this.linkParts[(turn >> 1) % this.linkParts.length], o + 4);
        } else pk.set(packMeta(this.meta, T), o + 4);
        continue;
      }
      v.setUint32(o, at.p, true);
      if (at.esi < at.k) {
        let d;
        if (this.bytes) { const f = (plan.start(at.b) + at.esi) * T; d = this.bytes.subarray(f, f + T); }
        else { const f = (at.esi - at.c.first) * T; d = at.c.data.subarray(f, f + T); }
        pk.set(d, o + 4);
        if (d.length < T) pk.fill(0, o + 4 + d.length, o + 4 + T);
      } else {
        if (!repair.has(at.b)) repair.put(at.b, ready.get(at.b));
        repair.make(at.b, at.k, at.esi, enc.pk + o + 4);
      }
    }
    this.frameNo++;
    return enc.render();
  }

  /** An offer for the network path to show in the light, or null. */
  setLink(bytes) { this.link = bytes; this.linkParts = null; }

  /** Starts the network copy. bits marks blocks the receiver already has, if they belong to this stream. */
  startNet({ sid, bits } = {}) {
    this.net = { b: 0, esi: 0, bits: sid === this.sid && bits ? bits : null, first: true };
  }

  /**
   * Next messages for the network: stream id, packet size, then packets exactly as the light carries them.
   * Goes block by block, so files are read in order. [] means the checksum is not ready; null means the end.
   */
  async netBatch(messages = 8) {
    const { net, plan, T } = this;
    if (!net) return null;
    const step = T + 4, per = Math.floor(64000 / step), out = [];
    const message = (n) => { const m = new Uint8Array(8 + n * step), v = new DataView(m.buffer); v.setUint32(0, this.sid, true); v.setUint32(4, T, true); out.push(m.buffer); return { m, v }; };
    const describe = () => { const { m, v } = message(1); v.setUint32(8, META, true); m.set(packMeta(this.meta, T), 12); };
    if (net.first) { net.first = false; describe(); }
    while (out.length < messages && net.b < plan.blocks) {
      const { b } = net, k = plan.k(b);
      if (net.bits && net.bits[b >> 3] & (1 << (b & 7))) { net.b++; continue; }
      if (!net.data) { const from = plan.start(b) * T; net.data = await this.slice(from, from + k * T); }
      const n = Math.min(per, k - net.esi), { m, v } = message(n);
      for (let i = 0; i < n; i++) {
        const esi = net.esi + i, o = 8 + i * step;
        v.setUint32(o, plan.number(b, esi), true);
        m.set(net.data.subarray(esi * T, (esi + 1) * T), o + 4);
      }
      net.esi += n;
      if (net.esi >= k) { net.b++; net.esi = 0; net.data = null; }
    }
    if (out.length) return out;
    if (net.end) return null;
    if (!this.hashed) return [];
    net.end = true;
    describe(); // now with the checksum
    return out;
  }

  /** How many times the data has gone round, for the display. */
  progress() { return this.next / this.plan.total; }
}
export { MAX_K };
