import { loadCodec } from "./codec.js";
import { registerOffline } from "./offline.js";
import { StreamSender } from "./sender-core.js";

registerOffline(() => { document.getElementById("offline").textContent = "Saved on this device: it now opens without internet"; });

/** Draws one still frame with the real encoder. Never animated here: the moving code flashes. */
async function drawFrame() {
  await loadCodec();
  const sender = new StreamSender();
  await sender.open({ blob: new Blob(["LumosLink: files that travel as light. https://lumoslink.vercel.app"]), name: "", mime: "text/plain", text: true });
  sender.configure({ tx: 6, ty: 4, planes: 3, rate: 1, fps: 20 });
  const px = new Uint8ClampedArray(await sender.nextFrame());
  const code = document.getElementById("frame");
  code.getContext("2d").putImageData(new ImageData(px, code.width, code.height), 0, 0);
  document.getElementById("lens").getContext("2d").drawImage(code, 0, 0);
  document.body.classList.add("drawn");
}
drawFrame().catch(() => {}); // decoration only: the page works without it
