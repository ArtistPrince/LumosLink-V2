import { FrameDecoder, loadCodec } from "./codec.js";

const ready = loadCodec();
let dec = null;
let store = null;
let canvas = null;
const PLANES = ["I420", "I420A", "NV12", "RGBA", "RGBX", "BGRA", "BGRX"];

function drawn(img, w, h) {
  canvas ??= new OffscreenCanvas(w, h);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

self.onmessage = async ({ data: m }) => {
  if (m.type === "init") { store = m.store; return; }
  const t0 = performance.now();
  let out;
  let w = m.w, h = m.h, via = "pixels";
  try {
    await ready;
    dec ??= new FrameDecoder();
    let format = "RGBA", layout = null;
    if (m.frame) {
      w = m.frame.codedWidth; h = m.frame.codedHeight;
      if (PLANES.includes(m.frame.format)) {
        try {
          const rect = { x: 0, y: 0, width: w, height: h };
          const n = m.frame.allocationSize({ rect });
          layout = await m.frame.copyTo(dec.buffer(n), { rect });
          format = m.frame.format;
          via = format;
        } catch { layout = null; }
      }
      if (!layout) {
        w = m.frame.displayWidth; h = m.frame.displayHeight;
        m.data = drawn(m.frame, w, h);
        via = "canvas";
        format = "RGBA";
      }
    } else if (m.bitmap) {
      m.data = drawn(m.bitmap, w, h);
      m.bitmap.close();
      via = "canvas";
    }
    if (!layout) {
      dec.buffer(m.data.length).set(m.data);
      layout = [{ offset: 0, stride: w * 4 }];
    }
    out = dec.decode(format, layout, w, h);
    if (out.packets) store.postMessage({ sid: out.stats[5], T: out.size - 4, packets: out.packets }, [out.packets.buffer]);
  } catch (e) {
    self.postMessage({ type: "error", message: e?.message || String(e) });
    return;
  } finally {
    m.frame?.close();
  }
  self.postMessage({ type: "result", found: out.found, stats: out.stats, count: out.count, tiles: out.tiles, ms: performance.now() - t0, w, h, via });
};
