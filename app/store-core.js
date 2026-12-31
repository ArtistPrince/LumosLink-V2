// Collects packets and rebuilds the file. Runs in a worker; also used directly by the tests.
import { BlockSolver } from "./codec.js";
import { LINK } from "./link.js";
import { META, makePlan, parseMeta } from "./plan.js";

const sha = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));

/** Everything in memory: small files, and browsers without private file storage. */
export class MemoryDisk {
  constructor(size) { this.b = new Uint8Array(size); this.reps = []; }
  write(at, d) { this.b.set(at + d.length > this.b.length ? d.subarray(0, Math.max(0, this.b.length - at)) : d, at); }
  read(at, n) { const o = new Uint8Array(n); o.set(this.b.subarray(at, at + n)); return o; }
  addRepair(d) { this.reps.push(d.slice()); return this.reps.length - 1; }
  getRepair(i) { return this.reps[i]; }
  dropRepair(i) { this.reps[i] = null; }
  async finish(size) { return new Blob([this.b.subarray(0, size)]); }
  close() { this.b = null; this.reps = []; }
}

/** Origin-private file storage: files far larger than memory. */
export class OpfsDisk {
  static async open(T) {
    const d = new OpfsDisk();
    d.T = T;
    d.root = await navigator.storage.getDirectory();
    d.fh = await d.root.getFileHandle("incoming.bin", { create: true });
    d.rh = await d.root.getFileHandle("repair.bin", { create: true });
    d.f = await d.fh.createSyncAccessHandle();
    d.r = await d.rh.createSyncAccessHandle();
    d.f.truncate(0);
    d.r.truncate(0);
    d.n = 0;
    return d;
  }
  write(at, d) { this.f.write(d, { at }); }
  read(at, n) { const o = new Uint8Array(n); this.f.read(o, { at }); return o; }
  addRepair(d) { this.r.write(d, { at: this.n * this.T }); return this.n++; }
  getRepair(i) { const o = new Uint8Array(this.T); this.r.read(o, { at: i * this.T }); return o; }
  dropRepair() {}
  async finish(size) {
    this.f.truncate(size);
    this.f.flush();
    this.f.close();
    this.r.truncate(0);
    this.r.close();
    this.done = true;
    return this.fh.getFile();
  }
  close() { if (!this.done) { try { this.f.close(); this.r.close(); } catch { /* already closed */ } } }
}

export class StreamStore {
  /** openDisk(size, T) -> disk; onEvent({type, ...}) */
  constructor({ openDisk, onEvent }) {
    this.openDisk = openDisk;
    this.emit = onEvent;
    this.reset();
  }

  reset() {
    this.disk?.close();
    this.sid = -1;
    this.meta = null;
    this.disk = null;
    this.pending = [];
    this.state = "idle";
    this.useful = 0;
    this.unique = 0;
    this.doneBlocks = 0;
  }

  /** packets: n x (4-byte number + T bytes), all from stream sid. Calls must not overlap. */
  async push(sid, T, packets) {
    if (sid !== this.sid) {
      if (this.state === "done") return;
      this.reset();
      this.sid = sid;
      this.T = T;
      this.state = "waiting";
    }
    if (this.state === "done" || this.state === "failed") return;
    const step = T + 4;
    const v = new DataView(packets.buffer, packets.byteOffset, packets.length);
    const list = [];
    for (let o = 0; o + step <= packets.length; o += step) {
      const p = v.getUint32(o, true);
      const body = packets.subarray(o + 4, o + step);
      if (p >= META && body[0] === LINK) this.emit({ type: "link", packet: body.slice() });
      else if (p >= META) await this.gotMeta(parseMeta(body));
      else list.push({ p, body });
    }
    if (!this.plan) {
      if (this.pending.length < 200000) this.pending.push(...list.map((x) => ({ p: x.p, body: x.body.slice() })));
      return;
    }
    if (this.pending.length) { list.push(...this.pending); this.pending = []; }
    if (list.length) await this.add(list);
    await this.maybeFinish();
  }

  async gotMeta(m) {
    if (!m || this.state === "failed") return;
    if (this.meta) { if (m.root && !this.meta.root) this.meta.root = m.root; return; }
    this.meta = m;
    this.plan = null;
    const plan = makePlan(m.size, this.T, m.chunk);
    if (!m.test) {
      try { this.disk = await this.openDisk(m.size, this.T); }
      catch (e) { this.state = "failed"; this.emit({ type: "error", message: e?.message || String(e) }); return; }
      this.solver = (this.solvers ??= new Map()).get(this.T) ?? new BlockSolver(this.T);
      this.solvers.set(this.T, this.solver);
    }
    this.plan = plan;
    this.blocks = Array.from({ length: plan.blocks }, () => null);
    this.digests = new Uint8Array(32 * plan.blocks);
    this.state = "receiving";
    this.emit({ type: "meta", meta: { name: m.name, mime: m.mime, size: m.size, originalSize: m.originalSize, deflated: m.deflated, text: m.text, test: m.test }, total: plan.total, T: this.T });
  }

  block(b) {
    return (this.blocks[b] ??= { k: this.plan.k(b), have: new Uint8Array(this.plan.k(b)), n: 0, reps: new Map(), done: false, tryAt: 0 });
  }

  async add(list) {
    const { plan, T, disk } = this;
    list.sort((a, b) => a.p - b.p);
    const touched = new Set();
    let run = null;
    const flush = () => {
      if (!run) return;
      const buf = new Uint8Array(run.parts.length * T);
      run.parts.forEach((d, i) => buf.set(d, i * T));
      disk.write(run.at, buf);
      run = null;
    };
    for (const { p, body } of list) {
      const { b, esi } = plan.locate(p);
      const s = this.block(b);
      if (s.done) continue;
      if (esi < s.k) {
        if (s.have[esi]) continue;
        s.have[esi] = 1;
        s.n++;
        if (disk) {
          const at = (plan.start(b) + esi) * T;
          if (run && run.at + run.parts.length * T === at) run.parts.push(body);
          else { flush(); run = { at, parts: [body] }; }
        }
      } else {
        if (s.reps.has(esi)) continue;
        s.reps.set(esi, disk ? disk.addRepair(body) : 0);
      }
      this.unique++;
      if (s.n + s.reps.size <= s.k) this.useful++;
      touched.add(b);
    }
    flush();
    for (const b of touched) {
      const s = this.blocks[b];
      const miss = s.k - s.n;
      if (miss && (s.reps.size < miss || s.reps.size < s.tryAt)) continue;
      await this.finishBlock(b, s);
    }
  }

  async finishBlock(b, s) {
    const { plan, T, disk, meta } = this;
    if (disk) {
      const at = plan.start(b) * T;
      let data = disk.read(at, s.k * T);
      if (s.n < s.k) {
        const reps = [];
        // Most repair symbols cover only 64 of the block's symbols, so a small gap can need far more of them than its
        // own size. Use all there are (the newest, if there are more than the solver holds), never the same few again.
        for (const [esi, i] of [...s.reps].slice(-this.solver.maxRep)) reps.push({ esi, bytes: disk.getRepair(i) });
        data = this.solver.solve(b, s.k, data, s.have, reps);
        if (!data) { s.tryAt = s.reps.size + Math.max(1, s.reps.size >> 5); return; }
        disk.write(at, data);
        for (const i of s.reps.values()) disk.dropRepair(i);
      }
      if (globalThis.crypto?.subtle) {
        const real = Math.min(data.length, meta.size - at);
        this.digests.set(await sha(data.subarray(0, real)), b * 32);
      }
    } else if (s.n + s.reps.size < s.k + 2 && s.n < s.k) return;
    s.done = true;
    s.reps = new Map();
    this.doneBlocks++;
  }

  async maybeFinish() {
    if (this.state !== "receiving" || this.doneBlocks < this.plan.blocks) return;
    const m = this.meta;
    if (m.test) { this.state = "done"; this.emit({ type: "done", test: true }); return; }
    if (globalThis.crypto?.subtle) {
      if (!m.root) { if (!this.told) { this.told = true; this.emit({ type: "checking" }); } return; } // the sender is still working out the checksum
      const root = await sha(this.digests);
      if (root.subarray(0, 16).some((x, i) => x !== m.root[i])) {
        this.state = "failed";
        this.emit({ type: "error", message: "The checksum does not match, so the file was not kept. Start the transfer again." });
        this.disk.close();
        return;
      }
    }
    this.state = "done";
    let blob = await this.disk.finish(m.size);
    if (m.deflated) blob = await new Response(blob.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
    this.emit({ type: "done", blob, verified: !!m.root && !!globalThis.crypto?.subtle, meta: m });
  }

  /** One bit per finished block, so a network copy can skip them. */
  finished() {
    if (!this.plan || this.state !== "receiving") return { sid: -1, bits: null };
    const bits = new Uint8Array(Math.ceil(this.plan.blocks / 8));
    this.blocks.forEach((s, b) => { if (s?.done) bits[b >> 3] |= 1 << (b & 7); });
    return { sid: this.sid, bits };
  }

  progress() {
    return { state: this.state, sid: this.sid, useful: this.useful, unique: this.unique, total: this.plan?.total ?? 0, blocks: this.plan?.blocks ?? 0, doneBlocks: this.doneBlocks, T: this.T };
  }
}
