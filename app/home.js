import { loadCodec } from "./codec.js";
import { registerOffline } from "./offline.js";
import { formatTime } from "./plan.js";
import { StreamSender } from "./sender-core.js";

const $ = (id) => document.getElementById(id);
registerOffline(() => { $("offline").textContent = "Saved on this device. It now opens without internet."; });

// The wall: flat tiles standing in for the cells of a code. A slow wave crosses it from screen to camera.
const COLOURS = ["lime", "orange", "sky", "lilac", "mint", "butter", "ink"];
const SHAPES = [{}, {}, { round: "50%" }, { round: "0 0 100% 0" }, { round: "50% 50% 0 0" }, { round: "0 100% 0 100%" }, { cut: "polygon(0 0, 100% 0, 0 100%)" }, { cut: "polygon(50% 0, 100% 50%, 50% 100%, 0 50%)" }];
const PLAN = "26350412 7143 6172 05346271 5031 2640 71526304 1475".replaceAll(" ", ""); // a fixed mix, so it always looks composed
function wall(box, rows, logo) {
  const tiles = Array.from({ length: rows * 12 }, (_, i) => {
    const b = document.createElement("b"), n = +PLAN[i % PLAN.length], s = SHAPES[(n + (i % 5)) % 8], c = COLOURS[(n * 3 + i) % 7];
    b.style.cssText = `--c:${i % 12};--r:${Math.floor(i / 12)};--k:var(--${c})${s.round ? `;--round:${s.round}` : ""}${s.cut ? `;--cut:${s.cut}` : ""}`;
    if (i === logo) { b.className = "logo-tile"; b.style.cssText += ";--k:var(--orange);--round:50%;--cut:none"; b.append($("mark").content.cloneNode(true)); }
    box.append(b);
    return { b, c: COLOURS.indexOf(c), turn: 0, fixed: i === logo };
  });
  return tiles;
}
const tiles = wall($("wall"), 3, 16);
wall($("wall2"), 6, -1);
let seen = true;
new IntersectionObserver(([e]) => { seen = e.isIntersecting; }).observe($("wall"));
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  let step = 0;
  // two columns at a time, a quarter turn each, never the whole wall at once: calm to look at
  setInterval(() => {
    if (!seen || document.hidden) return;
    const col = step++ % 16;
    tiles.forEach((t, i) => {
      if (t.fixed || i % 12 !== col) return;
      t.turn += 90;
      t.b.style.setProperty("--turn", `${t.turn}deg`);
      if ((i + step) % 3 === 0) { t.c = (t.c + 1) % 7; t.b.style.setProperty("--k", `var(--${COLOURS[t.c]})`); }
    });
  }, 260);
}

// Speeds, each with where it comes from. more: extra data the way needs, on average.
const SIM = "From a simulation with a 1080p camera. The Send page has a speed test for your own devices.";
const SPEEDS = {
  wifi: [["Both devices on one network", "4.3", "orange", 1, "Measured between two browsers on one computer. A real hotspot or Wi-Fi may be slower, and hasn't been measured yet."]],
  net: [["With a 20 Mbit/s upload", "2.5", "lilac", 1, "An example, not a measurement: 20 Mbit/s is 2.5 MB a second at best. The sender's upload speed usually sets the pace."]],
  light: [["Works with most cameras", "0.63", "lime", 1.05, SIM], ["Close up, held still", "1.29", "lime", 1.05, SIM], ["Sharp 1080p camera, phone propped up", "1.96", "lime", 1.05, SIM]],
};
const chosen = (name) => document.querySelector(`[name=${name}]:checked`).value;
function showSpeed() {
  const by = chosen("by"), [name, speed, colour, more, from] = SPEEDS[by][by === "light" ? chosen("pace") : 0];
  const time = (mb) => { const s = Math.max(1, Math.round((mb * more) / speed)); return s < 60 ? `${s} s` : s < 600 ? formatTime(s) : `${Math.round(s / 60)} min`; };
  $("paces").hidden = by !== "light";
  $("pace-name").textContent = name;
  $("pace-speed").textContent = speed;
  $("pace-card").style.background = `var(--${colour})`;
  $("pace-from").textContent = from;
  for (const [id, mb] of [["a", 5], ["b", 100], ["c", 1000]]) $(`pace-${id}`).textContent = time(mb);
}
for (const r of document.querySelectorAll("[name=by], [name=pace]")) r.addEventListener("change", showSpeed);
showSpeed(); // the browser may have kept an earlier choice

// Says which ways are really open on this copy of the page
fetch(new URL("../link/", import.meta.url), { cache: "no-store" }).then((r) => r.status === 204, () => false).then((ok) => {
  $("here").textContent = ok ? "All three ways are ready right now." : "No connection right now, so files will go by light.";
});

/** Draws one still frame with the real encoder. Never animated here: the moving code flashes. */
async function drawFrame() {
  await loadCodec();
  const sender = new StreamSender();
  await sender.open({ blob: new Blob(["LumosLink: files that travel as light. https://lumoslink-v2.vercel.app"]), name: "", mime: "text/plain", text: true });
  sender.configure({ tx: 6, ty: 4, planes: 3, rate: 1, fps: 20 });
  const px = new Uint8ClampedArray(await sender.nextFrame());
  const code = $("frame");
  code.getContext("2d").putImageData(new ImageData(px, code.width, code.height), 0, 0);
}
drawFrame().catch(() => {}); // decoration only: the page works without it
