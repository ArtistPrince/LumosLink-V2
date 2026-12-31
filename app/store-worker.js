import { loadCodec } from "./codec.js";
import { MemoryDisk, OpfsDisk, StreamStore } from "./store-core.js";

const ready = loadCodec();
const IN_MEMORY = 128 << 20;

async function openDisk(size, T) {
  if (size <= IN_MEMORY) return new MemoryDisk(size);
  if (navigator.storage?.getDirectory) {
    const { quota = Infinity, usage = 0 } = (await navigator.storage.estimate?.()) ?? {};
    if (quota - usage < size * 1.25) throw new Error(`This browser offers ${((quota - usage) / 1e9).toFixed(1)} GB of storage and the file needs ${((size * 1.25) / 1e9).toFixed(1)} GB. Free some space on this device and try again.`);
    try { return await OpfsDisk.open(T); } catch (e) { if (size > 1 << 30) throw e; }
  }
  if (size > 1 << 30) throw new Error("This browser cannot store a file this large. Use a current Chrome, Edge or Safari.");
  return new MemoryDisk(size);
}

const store = new StreamStore({ openDisk, onEvent: (e) => self.postMessage(e) });
let chain = Promise.resolve();

function push(m) {
  chain = chain.then(async () => {
    await ready;
    await store.push(m.sid, m.T, m.packets);
    self.postMessage({ type: "progress", ...store.progress() });
    if (m.net) self.postMessage({ type: "stored", n: m.net });
  }).catch((e) => self.postMessage({ type: "error", message: e?.message || String(e) }));
}

self.onmessage = ({ data: m }) => {
  if (m.type === "port") m.port.onmessage = (e) => push(e.data);
  else if (m.type === "net") {
    const v = new DataView(m.data);
    push({ sid: v.getUint32(0, true), T: v.getUint32(4, true), packets: new Uint8Array(m.data, 8), net: m.data.byteLength });
  } else if (m.type === "finished") chain = chain.then(() => self.postMessage({ type: "finished", ...store.finished() }));
  else if (m.type === "clear") chain = chain.then(async () => {
    store.reset();
    if (navigator.storage?.getDirectory) {
      const root = await navigator.storage.getDirectory();
      for (const n of ["incoming.bin", "repair.bin"]) await root.removeEntry(n).catch(() => {});
    }
    self.postMessage({ type: "cleared" });
  });
};
