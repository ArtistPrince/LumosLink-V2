// A small QR code maker: byte mode, medium error correction, versions 1 to 10 (up to 213 characters).
// This is an ordinary QR code that any phone camera opens. The coloured code that carries files is in turbo.wasm.
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const words = (v) => { // all codewords of a version
  let n = (16 * v + 128) * v + 64;
  if (v > 1) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v > 6) n -= 36; }
  return n >> 3;
};
const mul = (a, b) => { let r = 0; for (let i = 7; i >= 0; i--) { r = (r << 1) ^ ((r >> 7) * 0x11d); r ^= ((b >> i) & 1) * a; } return r; };

function correction(data, n) {
  const g = new Uint8Array(n);
  g[n - 1] = 1;
  for (let i = 0, root = 1; i < n; i++, root = mul(root, 2)) for (let j = 0; j < n; j++) { g[j] = mul(g[j], root); if (j + 1 < n) g[j] ^= g[j + 1]; }
  const r = new Uint8Array(n);
  for (const d of data) { const f = d ^ r[0]; r.copyWithin(0, 1); r[n - 1] = 0; for (let j = 0; j < n; j++) r[j] ^= mul(g[j], f); }
  return r;
}

/** Returns rows of booleans, true for dark. */
export function qr(text) {
  const bytes = new TextEncoder().encode(text);
  let v = 1;
  for (; v <= 10; v++) if (bytes.length * 8 + (v > 9 ? 20 : 12) <= (words(v) - ECC[v] * BLOCKS[v]) * 8) break;
  if (v > 10) throw new Error("too long for this QR code");
  const room = words(v) - ECC[v] * BLOCKS[v], bits = [];
  const put = (x, n) => { for (let i = n - 1; i >= 0; i--) bits.push((x >> i) & 1); };
  put(4, 4);
  put(bytes.length, v > 9 ? 16 : 8);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let p = 0xec; bits.length < room * 8; p ^= 0xec ^ 0x11) put(p, 8);
  const data = Array.from({ length: room }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((a, b) => a * 2 + b, 0));

  const parts = [], short = BLOCKS[v] - (room % BLOCKS[v]);
  for (let b = 0, at = 0; b < BLOCKS[v]; b++) { const n = Math.floor(room / BLOCKS[v]) + (b >= short ? 1 : 0), d = data.slice(at, at + n); at += n; parts.push([d, correction(d, ECC[v])]); }
  const all = [];
  for (const k of [0, 1]) for (let i = 0; i < Math.max(...parts.map((p) => p[k].length)); i++) for (const p of parts) if (i < p[k].length) all.push(p[k][i]);

  const n = v * 4 + 17, m = Array.from({ length: n }, () => new Array(n).fill(false)), fixed = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < n && y < n) { m[y][x] = !!on; fixed[y][x] = true; } };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  const al = ALIGN[v], last = al.length - 1;
  al.forEach((cx, i) => al.forEach((cy, j) => { if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1); }));
  if (v > 6) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >> 11) * 0x1f25); const w = (v << 12) | r; for (let i = 0; i < 18; i++) { const a = n - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, (w >> i) & 1); set(b, a, (w >> i) & 1); } }
  const format = (mask) => {
    let r = mask; // medium correction is 00
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >> 9) * 0x537);
    const w = ((mask << 10) | r) ^ 0x5412, on = (i) => (w >> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, on(i));
    set(8, 7, on(6)); set(8, 8, on(7)); set(7, 8, on(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, on(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, on(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, on(i));
    set(8, n - 8, true);
  };
  format(0);
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? n - 1 - k : k;
      if (!fixed[y][x] && i < all.length * 8) { m[y][x] = !!((all[i >> 3] >> (7 - (i & 7))) & 1); i++; }
    }
  }
  const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];
  const flip = (k) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && MASKS[k](x, y) === 0) m[y][x] = !m[y][x]; };
  const cost = () => { // long runs, solid squares and an uneven share of dark are hard to read
    let c = 0, dark = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (m[y][x]) dark++;
      if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) c += 3;
    }
    for (const get of [(a, b) => m[a][b], (a, b) => m[b][a]]) for (let a = 0; a < n; a++) for (let b = 0, run = 0; b < n; b++) { run = b && get(a, b) === get(a, b - 1) ? run + 1 : 1; if (run === 5) c += 3; else if (run > 5) c++; }
    return c + Math.floor(Math.abs(dark / (n * n) - 0.5) * 20) * 10;
  };
  let best = 0, least = Infinity;
  for (let k = 0; k < 8; k++) { flip(k); format(k); const c = cost(); if (c < least) { least = c; best = k; } flip(k); }
  flip(best);
  format(best);
  return m;
}
