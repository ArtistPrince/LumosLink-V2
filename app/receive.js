import { advice, fillShare, nextExposure } from "./advice.js";
import { LinkReceiver, isSecret, toText, wifiOnly } from "./link.js";
import { keepAwake, registerOffline } from "./offline.js";
import { formatBytes, formatTime } from "./plan.js";

const $ = (id) => document.getElementById(id);
const apple = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.userAgent.includes("Mac") && navigator.maxTouchPoints > 1);
const WORKERS = Math.min(6, Math.max(2, (navigator.hardwareConcurrency || 4) - 2));

let stream = null;
let track = null;
let workers = [];
let store = null;
let cycle = 0; // stops old frame loops after a camera change
let finished = false;
let meta = null;
let prog = null;
let recent = []; // decode results of the last second
let rates = []; // [time, useful symbols]
let captured = [];
let dropped = 0;
let lastFound = 0;
let startedAt = 0;
let firstData = 0;
let exposure = null;
let exposureAt = 0;
let via = "";
let ui = 0;
let netAt = 0; // when the network last brought something
let looked = 0;
let asking = null;
const tests = new Map(); // stream id -> speed test row

// The network path. While it delivers, the camera only glances at the screen; if it stops, the camera takes over again.
const NET_QUIET = 1200;
const onNetwork = () => netAt > 0 && performance.now() - netAt < NET_QUIET;
const calls = (name) => ({
  need: () => new Promise((r) => { asking = r; store.postMessage({ type: "finished" }); }),
  packets: (data) => { netAt = performance.now(); firstData ||= netAt; store.postMessage({ type: "net", data }, [data]); },
  state: (s) => {
    if (s === "on") { trying = false; if (!stream) $("stage").hidden = true; status("Connected. Receiving."); return; }
    netAt = 0;
    if (name !== "far" || finished) return;
    trying = false;
    if (stream || opening) return;
    if (s === "failed" && wifiOnly(given)) { // the sender chose the local network: joining it is what helps
      $("stage").hidden = false;
      status("This device isn't on the sender's Wi-Fi or hotspot yet. Join it and this page connects by itself.");
      return;
    }
    // light takes over: open the camera, while the network keeps trying
    status("No connection right now, still trying. If the sending screen is in front of you, point this camera at it.");
    opening = true;
    start(true).finally(() => { opening = false; });
  },
});
const given = location.hash.slice(1);
let trying = false;
let opening = false;
const near = new LinkReceiver(calls("near")); // introduced by the light
const far = new LinkReceiver(calls("far")); // introduced by a link or QR code
function openLink(secret) {
  makeWorkers();
  trying = true;
  status("Connecting to the other device…");
  $("stage").hidden = true;
  $("live").hidden = false;
  $("view").hidden = true;
  $("steps").hidden = true;
  $("path").textContent = "connecting";
  startedAt = performance.now();
  keepAwake(true);
  ui = setInterval(refresh, 250);
  far.join(secret);
}

const status = (text, cls = "") => { $("status").textContent = text; $("status").className = `status ${cls}`; };

function makeWorkers() {
  if (store) return;
  store = new Worker(new URL("./store-worker.js", import.meta.url), { type: "module" });
  store.onmessage = ({ data }) => onStore(data);
  store.onerror = (e) => status(e.message || "The receiver could not start.", "bad");
  for (let i = 0; i < WORKERS; i++) {
    const w = new Worker(new URL("./decode-worker.js", import.meta.url), { type: "module" });
    const ch = new MessageChannel();
    store.postMessage({ type: "port", port: ch.port1 }, [ch.port1]);
    w.postMessage({ type: "init", store: ch.port2 }, [ch.port2]);
    const slot = { w, busy: false };
    w.onmessage = ({ data }) => { slot.busy = false; onDecoded(data); };
    w.onerror = (e) => status(e.message || "The decoder could not start.", "bad");
    workers.push(slot);
  }
}

async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    status("This page can only use the camera over https. Open the https address, or use this page on the same computer through localhost.", "bad");
    return false;
  }
  const [w, h] = $("quality").value.split("x").map(Number);
  // iPhones offer 60 fps only in a small, softened mode, so 30 is the better default there
  const fps = +$("capfps").value || (apple || w > 1920 ? 30 : 60);
  const id = $("camera").value;
  const video = { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: fps }, ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: "environment" } }) };
  closeCamera();
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video }); }
  catch (e) {
    status(e?.name === "NotAllowedError" ? "The camera is blocked for this page. Allow it in the browser, then press Start camera again." : `The camera did not open: ${e?.message || e}`, "bad");
    return false;
  }
  track = stream.getVideoTracks()[0];
  exposure = null;
  const caps = track.getCapabilities?.() ?? {};
  if (caps.focusMode?.includes?.("continuous")) track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
  $("video").srcObject = stream;
  await $("video").play().catch(() => {});
  return true;
}

function closeCamera() {
  cycle++;
  stream?.getTracks().forEach((t) => t.stop());
  stream = track = null;
}

/** Chrome on Android may hand out the ultra-wide lens; the lowest-numbered back camera is the main one. */
async function listCameras() {
  const all = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === "videoinput" && d.deviceId);
  const sel = $("camera");
  const keep = sel.value;
  sel.replaceChildren(new Option("Main back camera", ""), ...all.map((d, i) => new Option(d.label || `Camera ${i + 1}`, d.deviceId)));
  sel.value = keep;
  const back = all.map((d) => ({ d, n: /camera2? (\d+), facing back/i.exec(d.label)?.[1] })).filter((x) => x.n).sort((a, b) => a.n - b.n)[0];
  return !keep && back && track && back.d.deviceId !== track.getSettings().deviceId ? back.d.deviceId : null;
}

async function start(quiet) {
  $("start").disabled = true;
  if (quiet !== true) status("Starting the camera…");
  makeWorkers();
  let ok = await openCamera();
  if (ok) {
    const better = await listCameras();
    if (better) { $("camera").value = better; closeCamera(); await new Promise((r) => setTimeout(r, 600)); ok = await openCamera(); if (!ok) { $("camera").value = ""; ok = await openCamera(); } }
  }
  $("start").disabled = false;
  if (finished) { closeCamera(); return; }
  if (!ok) { if (quiet === true) $("stage").hidden = false; return; }
  $("steps").hidden = $("view").hidden = false;
  $("start").hidden = $("stage").hidden = true;
  $("live").hidden = false;
  startedAt = performance.now();
  keepAwake(true);
  loop(++cycle);
  clearInterval(ui);
  ui = setInterval(refresh, 250);
}

function loop(mine) {
  const v = $("video");
  let lastTime = -1;
  const onFrame = () => {
    if (mine !== cycle || finished) return;
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(onFrame);
    else { requestAnimationFrame(onFrame); if (v.currentTime === lastTime) return; lastTime = v.currentTime; }
    captured.push(performance.now());
    if (onNetwork() && performance.now() - looked < 500) return;
    looked = performance.now();
    const slot = workers.find((s) => !s.busy);
    if (!slot) { dropped++; return; }
    grab(v, slot);
  };
  onFrame();
}

async function grab(v, slot) {
  if (!v.videoWidth) return;
  slot.busy = true;
  try {
    if (typeof VideoFrame !== "undefined") {
      const frame = new VideoFrame(v, { timestamp: Math.round(performance.now() * 1000) });
      slot.w.postMessage({ frame }, [frame]);
    } else if (typeof OffscreenCanvas !== "undefined") {
      const bitmap = await createImageBitmap(v);
      slot.w.postMessage({ bitmap, w: bitmap.width, h: bitmap.height }, [bitmap]);
    } else {
      const c = (grab.c ??= document.createElement("canvas"));
      c.width = v.videoWidth; c.height = v.videoHeight;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(v, 0, 0);
      const { data } = g.getImageData(0, 0, c.width, c.height);
      slot.w.postMessage({ data, w: c.width, h: c.height }, [data.buffer]);
    }
  } catch { slot.busy = false; }
}

function onDecoded(m) {
  if (m.type === "error") { status(m.message, "bad"); return; }
  const now = performance.now();
  via = m.via;
  recent.push({ t: now, ...m });
  while (recent.length && recent[0].t < now - 1000) recent.shift();
  if (!m.found) return;
  lastFound = now;
  firstData ||= now;
  const s = m.stats;
  if (s[1] && m.tiles) drawMap(m.tiles, s[1], s[2], s[3]);
  const row = tests.get(s[5]);
  if (row) { row.frames++; row.ok += s[21] ? s[22] / s[21] : 0; row.s = s; }
  else if (tests.size < 200) tests.set(s[5], { frames: 1, ok: s[21] ? s[22] / s[21] : 0, s, t0: 0, t1: 0, bytes: 0 });
}

/** Which tiles were read in the last picture: green all layers, amber some, red none. */
function drawMap(tiles, tx, ty, planes) {
  const c = $("map");
  if (c.width !== tx || c.height !== ty) { c.width = tx; c.height = ty; c.style.height = `${(96 * ty) / tx}px`; }
  const img = new ImageData(tx, ty);
  for (let i = 0; i < tx * ty; i++) {
    const n = tiles[i] & 3;
    const x = i % tx, y = (i / tx) | 0;
    const corner = (x === 0 || x === tx - 1) && (y === 0 || y === ty - 1);
    img.data.set(corner ? [70, 80, 95, 255] : n >= planes ? [95, 211, 141, 255] : n ? [240, 190, 80, 255] : [200, 70, 62, 255], i * 4);
  }
  c.getContext("2d").putImageData(img, 0, 0);
}

function onStore(e) {
  if (e.type === "link") { if (!far.first) near.read(e.packet); return; }
  if (e.type === "stored") { (far.first ? far : near).stored(e.n); return; }
  if (e.type === "finished") { asking?.({ sid: e.sid, bits: e.bits && toText(e.bits) }); asking = null; return; }
  if (e.type === "progress") {
    const now = performance.now();
    if (prog?.sid !== e.sid) { rates = []; if (prog) firstData = now; }
    prog = e;
    rates.push([now, e.unique]);
    while (rates.length > 2 && rates[0][0] < now - 3000) rates.shift();
    const row = tests.get(e.sid);
    if (row) { if (!row.t0) { row.t0 = now; row.u0 = e.unique; } row.t1 = now; row.bytes = (e.unique - row.u0) * e.T; }
  } else if (e.type === "meta") {
    meta = e.meta;
    status(meta.test ? "Speed test running." : meta.text ? "Receiving text." : `Receiving ${meta.name}, ${formatBytes(meta.originalSize)}.`);
  } else if (e.type === "checking") status("All data is here. Waiting for the sender's checksum: keep pointing at the screen.");
  else if (e.type === "error") status(e.message, "bad");
  else if (e.type === "done" && !e.test) finish(e);
  else if (e.type === "cleared") status("Cleared.");
}

function finish(e) {
  finished = true;
  far.done();
  near.done();
  clearInterval(ui);
  closeCamera();
  keepAwake(false);
  const secs = (performance.now() - firstData) / 1000;
  $("live").hidden = $("steps").hidden = true;
  status(`Done${e.verified ? ", and the checksum matches" : ""}. ${formatBytes(meta.originalSize)} ${secs < 1 ? "in under a second" : `in ${formatTime(secs)}: ${formatBytes(meta.originalSize / secs)} a second`}.`, "good");
  const box = $("result");
  box.replaceChildren();
  const add = (tag, props) => { const n = Object.assign(document.createElement(tag), props); box.append(n); return n; };
  if (e.meta.text) {
    e.blob.text().then((t) => {
      add("pre", { textContent: t });
      const b = add("button", { type: "button", className: "go", textContent: "Copy text" });
      b.onclick = () => navigator.clipboard.writeText(t).then(() => { b.textContent = "Copied"; }, () => { b.textContent = "Select the text and copy it"; });
      again();
    });
    return;
  }
  const url = URL.createObjectURL(e.blob);
  const mime = e.meta.mime || "";
  if (/^image\/(png|jpeg|gif|webp|avif)$/.test(mime)) add("img", { src: url, alt: e.meta.name });
  else if (mime.startsWith("video/")) add("video", { src: url, controls: true, playsInline: true });
  add("a", { className: "go", href: url, download: e.meta.name || "file", textContent: `Save ${e.meta.name || "file"}` });
  again();
  function again() { const b = add("button", { type: "button", textContent: "Receive another" }); b.onclick = () => location.replace(location.pathname); }
}

function refresh() {
  const now = performance.now();
  const hits = recent.filter((r) => r.found);
  const avg = (f) => (hits.length ? hits.reduce((a, r) => a + f(r), 0) / hits.length : 0);
  const last = hits[hits.length - 1];
  const planes = last?.stats[3] ?? 3;
  const ok = [0, 1, 2].map((p) => avg((r) => (r.stats[21] ? r.stats[22 + p] / r.stats[21] : 0)));
  const view = {
    found: now - lastFound < 1000 && hits.length > 0, waited: (now - Math.max(startedAt, lastFound)) / 1000, planes, ok, px: avg((r) => r.stats[0]), white: avg((r) => r.stats[11]),
    fill: last ? fillShare(last.stats.slice(12, 20), last.w, last.h) : 0, blend: hits.some((r) => r.stats[22] > r.stats[21] * 0.8) && hits.some((r) => r.stats[22] < r.stats[21] * 0.2),
  };
  $("hint").textContent = onNetwork() ? "Using the network, which is faster. Light takes over by itself if it drops." : !stream ? (trying ? "Keep the sending page open." : "Looking for the other device.") : advice(view);
  $("path").textContent = onNetwork() ? "by network" : stream ? "by light" : "connecting";
  let speed = 0;
  if (rates.length > 1) { const [a, b] = [rates[0], rates[rates.length - 1]]; if (now - b[0] < 1500 && b[0] - a[0] > 600) speed = ((b[1] - a[1]) * prog.T) / ((b[0] - a[0]) / 1000); }
  $("rate").textContent = speed || !rates.length || now - rates[0][0] > 1500 ? `${formatBytes(speed)}/s` : "Measuring…";
  if (prog?.total && meta && !meta.test) {
    const share = Math.min(1, prog.useful / prog.total);
    $("fill").style.width = `${share * 100}%`;
    $("progress").setAttribute("aria-valuenow", String(Math.round(share * 100)));
    $("amount").textContent = `${formatBytes(prog.useful * prog.T)} of ${formatBytes(meta.size)} · ${(share * 100).toFixed(share > 0.99 ? 2 : 1)}%`;
    $("eta").textContent = speed ? `${formatTime(((prog.total - prog.useful) * prog.T) / speed)} left` : "";
  }
  captured = captured.filter((t) => t > now - 1000);
  const cam = track?.getSettings?.() ?? {};
  const rows = {
    "Camera": `${last?.w ?? cam.width ?? "?"} × ${last?.h ?? cam.height ?? "?"}`, "Pictures a second": captured.length, "Read a second": recent.length, "Skipped": dropped,
    "Time per picture": `${Math.round(avg((r) => r.ms))} ms × ${WORKERS}`, "Pixels per cell": view.px.toFixed(2), "Grid": last ? `${last.stats[1] * 40 + 4} × ${last.stats[2] * 40 + 4}` : "none",
    "Tiles read, green": `${Math.round(ok[0] * 100)}%`, "Tiles read, red": `${Math.round(ok[1] * 100)}%`, "Tiles read, blue": `${Math.round(ok[2] * 100)}%`,
    "Path": onNetwork() ? "network" : "light", "White level": Math.round(view.white), "Exposure": exposure ? `${(exposure.time / 10).toFixed(1)} ms, ISO ${exposure.iso || "?"}` : "automatic", "Pixels from": via || "none",
  };
  $("stats").replaceChildren(...Object.entries(rows).map(([k, v]) => { const d = document.createElement("div"); d.append(Object.assign(document.createElement("dt"), { textContent: k }), Object.assign(document.createElement("dd"), { textContent: String(v) })); return d; }));
  if (view.found) tuneExposure(view.white, last.stats[6] || 20, now);
  else if (exposure && now - lastFound > 3000) { exposure = null; track?.applyConstraints({ advanced: [{ exposureMode: "continuous" }] }).catch(() => {}); }
  if (meta?.test) showTests();
}

function tuneExposure(white, fps, now) {
  if ($("exposure").value === "off" || now - exposureAt < 400) return;
  const caps = track?.getCapabilities?.() ?? {};
  if (!caps.exposureTime?.max || !caps.exposureMode?.includes?.("manual")) return;
  const next = nextExposure(exposure, caps, fps, white);
  if (exposure && next.time === exposure.time && next.iso === exposure.iso) return;
  exposure = next;
  exposureAt = now;
  track.applyConstraints({ advanced: [{ exposureMode: "manual", exposureTime: next.time, ...(caps.iso ? { iso: next.iso } : {}) }] }).catch(() => {});
}

function showTests() {
  const rows = [...tests.values()].filter((r) => r.t1 - r.t0 > 1500);
  if (!rows.length) return;
  $("table").hidden = false;
  const speed = (r) => r.bytes / ((r.t1 - r.t0) / 1000);
  const best = rows.reduce((a, b) => (speed(b) > speed(a) ? b : a));
  $("table").tBodies[0].replaceChildren(...rows.map((r) => {
    const tr = document.createElement("tr");
    if (r === best) tr.className = "best";
    const s = r.s;
    for (const t of [`${s[1] * 40 + 4} × ${s[2] * 40 + 4} cells, ${s[6]} fps`, `${formatBytes(speed(r))}/s`, `${Math.round((r.ok / r.frames) * 100)}% of tiles`]) tr.append(Object.assign(document.createElement("td"), { textContent: t }));
    return tr;
  }));
}

$("start").addEventListener("click", start);
if (isSecret(given)) openLink(given);
window.addEventListener("hashchange", () => { if (isSecret(location.hash.slice(1))) location.reload(); });
for (const id of ["camera", "quality", "capfps"]) $(id).addEventListener("change", async () => { if (stream && (await openCamera())) loop(++cycle); });
$("exposure").addEventListener("change", () => { if ($("exposure").value === "off" && track) { exposure = null; track.applyConstraints({ advanced: [{ exposureMode: "continuous" }] }).catch(() => {}); } });
$("clear").addEventListener("click", () => { makeWorkers(); store.postMessage({ type: "clear" }); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && stream && track?.readyState === "ended") openCamera().then((ok) => ok && loop(++cycle)); });
registerOffline();
