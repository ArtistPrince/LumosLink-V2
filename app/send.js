import { fitGrid, formatBytes, formatTime, PAYLOAD } from "./plan.js";
import { LinkSender, toBytes } from "./link.js";
import { keepAwake, registerOffline } from "./offline.js";

const $ = (id) => document.getElementById(id);
const QUIET = 4; // white cells around the code
const AHEAD = 4; // frames prepared in advance
const LADDER = [[6, 20], [9, 20], [12, 20], [12, 30], [16, 20], [16, 30], [18, 30], [18, 60], [24, 20], [24, 30], [28, 20], [28, 30]];
const STEP_MS = 8000;

let worker = null;
let epoch = 0; // one per thing being sent
let gen = 0; // one per grid setting: older frames are dropped
let source = null;
let grid = null;
let info = null;
let queue = [];
let asked = 0;
let playing = false;
let shown = 0;
let startedAt = 0;
let refreshHz = 60;
let ladder = null;
let loopId = 0;

// The network path: used by itself when both devices can reach each other. The light plays on underneath.
let net = null; // {bytes, at, speed} while the network carries data
let netN = 0;
const netWaits = new Map();
const link = new LinkSender({
  show: (bytes) => worker.postMessage({ type: "link", epoch, bytes }),
  begin: (need) => worker.postMessage({ type: "net-start", epoch, need: { sid: need.sid, bits: need.bits && toBytes(need.bits) } }),
  batch: () => new Promise((r) => { netWaits.set(++netN, r); worker.postMessage({ type: "net", epoch, n: netN }); }),
  state: (s, bytes) => {
    if (s === "on") net = { bytes: 0, at: performance.now(), speed: 0 };
    else if (s === "lost") net = null;
    else if (s === "moving" && net) net.speed = bytes / ((performance.now() - net.at) / 1000);
    else if (s === "done") { stop(); epoch++; status("Done. The other device has everything.");}
  },
});
function useNetwork() {
  if (source && !source.test && $("network").value === "auto") link.start();
  else link.stop();
}

const status = (text, bad = false) => { $("status").textContent = text; $("status").classList.toggle("bad", bad); };
const slots = (g, planes) => (g.tx * g.ty - 4) * planes;

function settings() {
  const base = { long: +$("density").value, fps: +$("fps").value, planes: +$("planes").value, rate: +$("rate").value };
  return ladder ? { ...base, long: ladder.steps[ladder.i][0], fps: ladder.steps[ladder.i][1] } : base;
}

function screenSize() {
  const dpr = window.devicePixelRatio || 1;
  return { dpr, w: Math.floor(window.innerWidth * dpr), h: Math.floor((window.innerHeight - 52) * dpr) };
}

function estimate() {
  const s = settings();
  const { w, h } = screenSize();
  const g = fitGrid(w, h, s.long, QUIET);
  const bytes = slots(g, s.planes) * PAYLOAD[s.rate];
  const speed = bytes * s.fps;
  $("estimate").textContent = `Up to ${formatBytes(speed)}/s from this screen (1 GB in ${formatTime(1e9 / speed)}). The camera decides how much arrives.`;
  const now = `${s.long},${s.fps}`;
  for (const r of document.querySelectorAll("[name=preset]")) r.checked = r.value === now;
}

function start(what) {
  stop();
  source = what;
  epoch++;
  if (!worker) {
    worker = new Worker(new URL("./send-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => onWorker(data);
    worker.onerror = (e) => fail(e.message || "The sender could not start.");
  }
  status("Preparing…");
  worker.postMessage({ type: "open", epoch, source: what });
  configure();
}

function configure() {
  const s = settings();
  const { w, h, dpr } = screenSize();
  grid = { ...fitGrid(w, h, s.long, QUIET), dpr, w, h, ...s };
  gen++;
  queue = [];
  asked = 0;
  // in a speed test every setting gets a stream of its own, so the receiver can tell them apart
  if (ladder) worker.postMessage({ type: "open", epoch, source });
  worker.postMessage({ type: "configure", epoch, cfg: { tx: grid.tx, ty: grid.ty, planes: s.planes, rate: s.rate, fps: s.fps } });
}

function onWorker(m) {
  if (m.epoch !== epoch) return;
  if (m.type === "error") return fail(m.message);
  if (m.type === "info") {
    // a new stream id means new packets, so the network copy has to begin again too
    const fresh = info?.sid !== m.sid;
    info = m;
    if (fresh) { net = null; useNetwork(); }
    ask();
    if (!playing) play();
  } else if (m.type === "net") {
    netWaits.get(m.n)?.(m.list);
    netWaits.delete(m.n);
  } else if (m.type === "frame" && m.gen === gen) {
    asked--;
    queue.push(m);
    ask();
  }
}

function ask() {
  while (queue.length + asked < AHEAD) { asked++; worker.postMessage({ type: "frame", epoch, gen }); }
}

/** Every cell is a whole number of device pixels, or the camera sees uneven cells. */
function place() {
  const { px, dpr, w, h } = grid;
  const cw = grid.tx * 40 + 4, ch = grid.ty * 40 + 4;
  const c = $("code");
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
  c.style.width = `${(cw * px) / dpr}px`;
  c.style.height = `${(ch * px) / dpr}px`;
  const paper = $("paper");
  paper.style.padding = `${(QUIET * px) / dpr}px`;
  paper.style.left = `${Math.floor((w - (cw + 2 * QUIET) * px) / 2) / dpr}px`;
  paper.style.top = `${Math.floor((h - (ch + 2 * QUIET) * px) / 2) / dpr}px`;
}

function play() {
  playing = true;
  shown = 0;
  startedAt = performance.now();
  document.body.classList.add("sending");
  $("player").hidden = false;
  window.scrollTo(0, 0);
  keepAwake(true);
  const run = ++loopId;
  let last = 0, wait = 0, passes = 0, placed = 0, late = 0;
  const gaps = [];
  const tick = (now) => {
    if (!playing || run !== loopId) return;
    requestAnimationFrame(tick);
    if (last) {
      const d = now - last;
      if (d > 2 && d < 60) { gaps.push(d); if (gaps.length > 40) gaps.shift(); }
      if (gaps.length > 10) refreshHz = 1000 / [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
      wait -= Math.max(1, Math.round((d * refreshHz) / 1000));
    }
    last = now;
    if (wait > 0) return;
    const f = queue.shift();
    if (!f) { late++; wait = 1; return; }
    ask();
    if (placed !== gen) { place(); placed = gen; }
    $("code").getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(f.px), grid.tx * 40 + 4, grid.ty * 40 + 4), 0, 0);
    passes = f.passes;
    wait = Math.max(1, Math.round(refreshHz / grid.fps)); // hold for whole screen refreshes
    shown++;
    if (shown % 8 === 1) {
      const fps = refreshHz / wait;
      const rate = formatBytes(info.bytesPerFrame * fps) + "/s";
      $("now").textContent = ladder
        ? `Test ${ladder.i + 1} of ${ladder.steps.length} · ${grid.tx * 40 + 4} × ${grid.ty * 40 + 4} · ${Math.round(fps)} fps · up to ${rate}`
        : net ? `${info.meta.name || "Text"} · ${formatBytes(info.meta.originalSize)} · by network${net.speed ? `, ${formatBytes(net.speed)}/s` : ""} · light is ready if it drops`
        : `${info.meta.name || "Text"} · ${formatBytes(info.meta.originalSize)} · ${Math.round(fps)} fps · up to ${rate} · ${passes < 1 ? `${Math.floor(passes * 100)}% shown once` : "all shown once, keep going until the receiver is done"}${late > 20 ? " · this device is falling behind" : ""}`;
    }
  };
  requestAnimationFrame(tick);
}

function stop() {
  playing = false;
  link.stop();
  for (const r of netWaits.values()) r(null);
  netWaits.clear();
  net = null;
  info = null;
  if (ladder) clearTimeout(ladder.timer);
  ladder = null;
  document.body.classList.remove("sending");
  $("player").hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  keepAwake(false);
}

function fail(message) {
  stop();
  epoch++;
  status(message, true);
}

function runLadder() {
  const { w, h } = screenSize();
  const seen = new Set();
  const steps = LADDER.filter(([long, fps]) => {
    const g = fitGrid(w, h, long, QUIET);
    const key = `${g.tx}x${g.ty}@${fps}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const what = { test: 4e9, name: "Speed test" };
  start(what);
  ladder = { steps, i: 0 };
  configure();
  const next = () => {
    if (!ladder) return;
    if (++ladder.i >= ladder.steps.length) { stop(); epoch++; status("Speed test finished. The receiver shows the results. Pick the fastest setting here."); return; }
    configure();
    ladder.timer = setTimeout(next, STEP_MS);
  };
  ladder.timer = setTimeout(next, STEP_MS);
}

function pickFile(file) {
  if (!file) return;
  if (!file.size) return status(`${file.name} is empty, so there is nothing to send.`, true);
  start({ blob: file, name: file.name, mime: file.type });
}

for (const b of document.querySelectorAll("[data-tab]")) b.addEventListener("click", () => {
  for (const o of document.querySelectorAll("[data-tab]")) {
    o.setAttribute("aria-selected", String(o === b));
    $(`pane-${o.dataset.tab}`).hidden = o !== b;
  }
  status("");
});
$("file").addEventListener("change", (e) => { pickFile(e.target.files[0]); e.target.value = ""; });
$("drop").addEventListener("dragover", (e) => { e.preventDefault(); $("drop").classList.add("over"); });
$("drop").addEventListener("dragleave", () => $("drop").classList.remove("over"));
$("drop").addEventListener("drop", (e) => { e.preventDefault(); $("drop").classList.remove("over"); pickFile(e.dataTransfer.files[0]); });
$("send-text").addEventListener("click", () => {
  const text = $("text").value;
  if (!text) return status("Type or paste some text first.", true);
  start({ blob: new Blob([text]), name: "", mime: "text/plain", text: true });
});
$("run-test").addEventListener("click", runLadder);
$("stop").addEventListener("click", () => { stop(); epoch++; status("Stopped."); });
$("full").addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
});
// Settings can change while sending: the receiver keeps what it has, unless Protection changes.
$("tune").addEventListener("click", () => { $("advanced").open = true; document.body.classList.remove("sending"); $("player").hidden = true; status("Still ready to send. Change a setting, then press Continue."); showContinue(); });
let cont = null;
function showContinue() {
  playing = false;
  cont ??= Object.assign(document.createElement("button"), { type: "button", className: "go", textContent: "Continue sending" });
  cont.onclick = () => { cont.remove(); status(""); configure(); };
  $("status").after(cont);
}
$("presets").addEventListener("change", (e) => {
  [$("density").value, $("fps").value] = e.target.value.split(",");
  estimate();
});
for (const id of ["density", "fps", "planes", "rate"]) $(id).addEventListener("change", estimate);
let timer = 0;
window.addEventListener("resize", () => {
  clearTimeout(timer);
  timer = setTimeout(() => { estimate(); if (playing) { const { w, h } = screenSize(); if (w !== grid.w || h !== grid.h) configure(); } }, 250);
});
estimate();
registerOffline();
