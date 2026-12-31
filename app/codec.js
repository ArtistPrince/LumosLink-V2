// Thin wrapper around turbo.wasm (C source in /codec). One instance per worker.
let X = null;
const heap = () => new Uint8Array(X.memory.buffer);

export async function loadCodec(source) {
  if (X) return;
  let bytes = source;
  if (!(bytes instanceof ArrayBuffer) && !ArrayBuffer.isView(bytes)) {
    const res = await fetch(source ?? new URL("./turbo.wasm", import.meta.url));
    if (!res.ok) throw new Error(`could not load the codec (${res.status})`);
    bytes = await res.arrayBuffer();
  }
  X = (await WebAssembly.instantiate(bytes, {})).instance.exports;
}

function alloc(n) {
  const p = X.ll_malloc(n);
  if (!p) throw new Error("out of memory");
  return p;
}

export class FrameEncoder {
  configure({ tx, ty, planes, rate, sid, fps }) {
    const cells = (tx * 40 + 4) * (ty * 40 + 4);
    this.T = X.ll_payload(rate);
    this.slots = X.ll_capacity(tx, ty, planes);
    const need = cells * 5 + this.slots * (this.T + 4) + 64;
    if (need > (this.cap || 0)) {
      this.cap = Math.ceil(need * 1.1);
      this.base = alloc(this.cap);
    }
    this.px = this.base; // 4-byte pixels first, to stay aligned
    this.cells = this.base + cells * 4;
    this.pk = this.cells + cells;
    this.n = cells;
    this.c = { tx, ty, planes, rate, sid, fps };
    X.ll_encode_static(tx, ty, planes, rate, sid, fps, this.cells);
  }
  /** Buffer for this frame's packets: slots x (4-byte number + payload). Valid until the next call that allocates. */
  packets() {
    return heap().subarray(this.pk, this.pk + this.slots * (this.T + 4));
  }
  /** Returns RGBA pixels, one per cell. */
  render() {
    const { tx, ty, planes, rate, sid } = this.c;
    X.ll_encode_frame(tx, ty, planes, rate, sid, this.pk, this.cells);
    X.ll_paint(this.cells, this.px, this.n);
    return heap().slice(this.px, this.px + this.n * 4);
  }
}

/** Keeps recently used blocks in WASM memory for making repair symbols. */
export class RepairMaker {
  constructor(T, slots = 24) {
    this.T = T;
    this.size = T * 4096;
    this.ptr = alloc(this.size * slots + T);
    this.out = this.ptr + this.size * slots;
    this.keys = new Array(slots).fill(-1);
    this.used = new Array(slots).fill(0);
    this.tick = 0;
  }
  has(b) { return this.keys.includes(b); }
  put(b, data) {
    let s = this.keys.indexOf(b);
    if (s < 0) s = this.used.indexOf(Math.min(...this.used));
    this.keys[s] = b;
    this.used[s] = ++this.tick;
    const at = this.ptr + s * this.size;
    const h = heap();
    h.set(data, at);
    h.fill(0, at + data.length, at + this.size);
  }
  /** Writes repair symbol esi of block b into the heap at dst. */
  make(b, k, esi, dst) {
    const s = this.keys.indexOf(b);
    if (s < 0) throw new Error("block not loaded");
    this.used[s] = ++this.tick;
    X.ll_repair(this.ptr + s * this.size, k, this.T, b, esi, dst);
  }
}

/** Rebuilds a block from any k(+2) of its symbols. */
export class BlockSolver {
  constructor(T) {
    this.T = T;
    this.data = alloc(4096 * T);
    this.have = alloc(4096);
    this.maxRep = 4096 + 40;
    this.rep = alloc(this.maxRep * T);
    this.esi = alloc(this.maxRep * 4);
    this.work = alloc(this.maxRep * (128 * 4 + 4) + 4 * 4096);
  }
  /** data: k*T bytes with gaps; have: k flags; reps: [{esi, bytes}]. Returns the block, or null when more symbols are needed. */
  solve(b, k, data, have, reps) {
    const h = heap(), T = this.T;
    h.set(data, this.data);
    h.set(have, this.have);
    let miss = 0;
    for (let i = 0; i < k; i++) if (!have[i]) miss++;
    const n = Math.min(reps.length, this.maxRep, miss + 40);
    if (n < miss) return null;
    const e = new Uint32Array(X.memory.buffer, this.esi, n);
    for (let i = 0; i < n; i++) {
      e[i] = reps[i].esi;
      h.set(reps[i].bytes, this.rep + i * T);
    }
    return X.ll_solve(this.data, this.have, k, T, b, this.rep, this.esi, n, this.work) === 0
      ? heap().slice(this.data, this.data + k * T) : null;
  }
}

export class FrameDecoder {
  constructor() {
    this.ctx = X.ll_new();
    this.cap = 0;
  }
  /** WASM buffer to copy a camera picture into. */
  buffer(n) {
    if (n > this.cap) {
      this.cap = n;
      this.ptr = alloc(n);
    }
    return heap().subarray(this.ptr, this.ptr + n);
  }
  /** layout: [{offset, stride}] as VideoFrame.copyTo returns it. */
  decode(format, layout, w, h) {
    const p = this.ptr;
    let r;
    if (format === "NV12") r = X.ll_decode(this.ctx, p + layout[0].offset, layout[0].stride, p + layout[1].offset, p + layout[1].offset + 1, layout[1].stride, 2, w, h, 1);
    else if (format === "I420" || format === "I420A") r = X.ll_decode(this.ctx, p + layout[0].offset, layout[0].stride, p + layout[1].offset, p + layout[2].offset, layout[1].stride, 1, w, h, 1);
    else {
      const n = w * h + 2 * ((w + 1) >> 1) * ((h + 1) >> 1);
      if (n > (this.ycap || 0)) {
        this.ycap = n;
        this.yuv = alloc(n);
      }
      X.ll_rgb2yuv(p + layout[0].offset, layout[0].stride, w, h, format.startsWith("BGR") ? 1 : 0, this.yuv);
      const cw = (w + 1) >> 1, u = this.yuv + w * h;
      r = X.ll_decode(this.ctx, this.yuv, w, u, u + cw * ((h + 1) >> 1), cw, 1, w, h, 1);
    }
    const s = new Float32Array(X.memory.buffer, X.ll_stats(this.ctx), 32).slice();
    const found = r >= 0;
    const size = s[7];
    return {
      found, stats: s, count: Math.max(0, r), size,
      packets: r > 0 ? heap().slice(X.ll_out(this.ctx), X.ll_out(this.ctx) + r * size) : null,
      tiles: found ? heap().slice(X.ll_tiles(this.ctx), X.ll_tiles(this.ctx) + s[1] * s[2]) : null,
    };
  }
}
