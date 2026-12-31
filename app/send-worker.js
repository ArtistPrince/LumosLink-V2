import { loadCodec } from "./codec.js";
import { StreamSender } from "./sender-core.js";

const ready = loadCodec();
let sender = null;
let chain = Promise.resolve();
let epoch = 0;

self.onmessage = ({ data: m }) => {
  if (m.type === "open") epoch = m.epoch;
  chain = chain.then(() => handle(m)).catch((e) => self.postMessage({ type: "error", epoch: m.epoch, message: e?.message || String(e) }));
};

async function handle(m) {
  if (m.epoch !== epoch) return;
  await ready;
  if (m.type === "open") {
    sender ??= new StreamSender();
    await sender.open(m.source);
    self.postMessage({ type: "opened", epoch: m.epoch });
  } else if (m.type === "configure") {
    self.postMessage({ type: "info", epoch: m.epoch, cfg: m.cfg, ...sender.configure(m.cfg) });
  } else if (m.type === "frame") {
    const px = await sender.nextFrame();
    self.postMessage({ type: "frame", epoch: m.epoch, gen: m.gen, px: px.buffer, passes: sender.progress() }, [px.buffer]);
  } else if (m.type === "link") sender.setLink(m.bytes);
  else if (m.type === "net-start") sender.startNet(m.need);
  else if (m.type === "net") {
    const list = await sender.netBatch();
    self.postMessage({ type: "net", epoch: m.epoch, n: m.n, list }, list ?? []);
  }
}
