// How a file is cut into symbols, blocks and packets. Pure functions, shared by sender and receiver.

export const MAX_K = 4096; // symbols per block
export const META = 0x80000000; // packet numbers with the top bit set carry the file description
/** Payload bytes per packet for each protection level (must match the codec). */
export const PAYLOAD = [166, 154, 136, 118];

export function makePlan(size, T, chunk) {
  const total = Math.max(1, Math.ceil(size / T));
  const blocks = Math.ceil(total / MAX_K);
  const base = Math.floor(total / blocks);
  const extra = total % blocks;
  const cycle = blocks * chunk;
  return {
    size, T, chunk, total, blocks,
    /** symbols in block b */
    k: (b) => base + (b < extra ? 1 : 0),
    /** first symbol of block b within the file */
    start: (b) => b * base + Math.min(b, extra),
    /** block and symbol -> packet number, the reverse of locate */
    number: (b, esi) => Math.floor(esi / chunk) * cycle + b * chunk + (esi % chunk),
    /** packet number -> block and symbol. Symbols k(b) and up are repair symbols. */
    locate(p) {
      const round = Math.floor(p / cycle);
      const q = p - round * cycle;
      const b = Math.floor(q / chunk);
      return { b, esi: round * chunk + (q - b * chunk) };
    },
  };
}

/** Small chunks spread losses evenly; big files use bigger chunks so the sender reads less per frame. */
export const chunkFor = (size) => (size <= 64 << 20 ? 32 : 256);

const enc = new TextEncoder();
const dec = new TextDecoder();
function clip(text, max) {
  let b = enc.encode(text || "");
  while (b.length > max) {
    text = text.slice(0, -1);
    b = enc.encode(text);
  }
  return b;
}

/** File description packet: flags 1 = deflated, 2 = text, 4 = checksum present, 8 = speed test. */
export function packMeta(m, T) {
  const out = new Uint8Array(T);
  const v = new DataView(out.buffer);
  out[0] = 1;
  out[1] = (m.deflated ? 1 : 0) | (m.text ? 2 : 0) | (m.root ? 4 : 0) | (m.test ? 8 : 0);
  const u48 = (o, n) => { v.setUint32(o, n >>> 0, true); v.setUint16(o + 4, Math.floor(n / 2 ** 32), true); };
  u48(2, m.size);
  u48(8, m.originalSize);
  v.setUint16(14, m.chunk, true);
  if (m.root) out.set(m.root.subarray(0, 16), 16);
  let name = m.name || "";
  const dot = name.lastIndexOf(".");
  if (enc.encode(name).length > 56 && dot > 0 && name.length - dot < 12) {
    const ext = name.slice(dot);
    name = dec.decode(clip(name.slice(0, dot), 56 - enc.encode(ext).length)) + ext;
  }
  const n = clip(name, 56);
  const t = clip(m.mime, T - 34 - n.length);
  out[32] = n.length;
  out.set(n, 33);
  out[33 + n.length] = t.length;
  out.set(t, 34 + n.length);
  return out;
}

export function parseMeta(p) {
  if (p[0] !== 1) return null;
  const v = new DataView(p.buffer, p.byteOffset, p.length);
  const u48 = (o) => v.getUint32(o, true) + v.getUint16(o + 4, true) * 2 ** 32;
  const nl = p[32];
  const tl = p[33 + nl];
  return {
    deflated: !!(p[1] & 1), text: !!(p[1] & 2), test: !!(p[1] & 8),
    root: p[1] & 4 ? p.slice(16, 32) : null,
    size: u48(2), originalSize: u48(8), chunk: v.getUint16(14, true),
    name: dec.decode(p.subarray(33, 33 + nl)), mime: dec.decode(p.subarray(34 + nl, 34 + nl + tl)),
  };
}

/**
 * Grid for a screen: `long` tiles along the long side, a whole number of device pixels per cell, and no
 * taller than a 16:9 camera picture, because extra height would only force the camera further away.
 */
export function fitGrid(widthPx, heightPx, long, quiet = 4) {
  const L = Math.max(widthPx, heightPx), S = Math.min(widthPx, heightPx);
  const cells = (t) => t * 40 + 4 + 2 * quiet;
  for (let n = Math.max(2, Math.min(64, long)); n >= 2; n--) {
    const px = Math.floor(L / cells(n));
    if (px < 2) continue;
    const wide = Math.floor((cells(n) * 9 / 16 - 4 - 2 * quiet) / 40 + 0.35);
    const m = Math.min(Math.max(2, wide), Math.floor((S / px - 4 - 2 * quiet) / 40));
    if (m < 2) continue;
    return widthPx >= heightPx ? { tx: n, ty: m, px } : { tx: m, ty: n, px };
  }
  return { tx: 2, ty: 2, px: 1 };
}

export function formatBytes(n) {
  if (n < 1000) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let i = -1;
  do { n /= 1000; i++; } while (n >= 999.5 && i < 3);
  return `${n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)} ${u[i]}`;
}
export function formatTime(s) {
  if (!isFinite(s)) return "—";
  if (s < 9.95) return `${s.toFixed(1)} s`;
  s = Math.round(s);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}
