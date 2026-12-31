// Added to the real Send and Receive pages by pages.mjs. Stands in for the screen, the camera and the person.
const q = new URLSearchParams(location.search), post = (k, b) => fetch(`/box/${k}`, { method: "POST", body: b });
const note = (o) => post("log", JSON.stringify({ role: q.get("role"), at: Date.now(), ...o }));
addEventListener("error", (e) => note({ error: e.message }));
addEventListener("unhandledrejection", (e) => note({ error: String(e.reason) }));
const hex = async (b) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
const cut = +q.get("cut") * 1e6, mode = q.get("mode"), all = [];
let sent = 0;
const Real = RTCPeerConnection;
globalThis.RTCPeerConnection = class extends Real { constructor(c) { super({ ...c, iceServers: [] }); all.push(this); } }; // stay inside this computer
const send = RTCDataChannel.prototype.send;
RTCDataChannel.prototype.send = function (d) {
  if (typeof d !== "string") { sent += d.byteLength; if (mode === "stall" && sent > cut) return; // the line goes quiet without closing
    if (cut && sent > cut && !globalThis.gone) { globalThis.gone = true; note({ cut: true }); fetch("/box/offline", { method: "POST", body: "1" }); for (const p of all) p.close(); } }
  return send.call(this, d);
};
const start = () => {
  if (q.get("role") === "send") {
    const b = new Uint8Array(+q.get("mb") * 1e6);
    for (let i = 0; i < b.length; i += 65536) crypto.getRandomValues(b.subarray(i, i + 65536));
    hex(b).then((sum) => {
      note({ sum });
      if (mode === "wifi") document.querySelector("[name=way][value=wifi]").checked = true;
      const d = new DataTransfer();
      d.items.add(new File([b], "random.bin"));
      document.getElementById("file").files = d.files;
      document.getElementById("file").dispatchEvent(new Event("change"));
      const ready = setInterval(() => {
        if (!document.body.classList.contains("pairing")) return;
        clearInterval(ready);
        if (["link", "linkdrop", "stall", "wifi"].includes(mode)) post("url", document.getElementById("pair-link").value);
        else document.getElementById("use-light").click();
      }, 50);
      const c = document.getElementById("code");
      let busy = false;
      setInterval(async () => {
        if (busy || c.width < 100) return;
        busy = true;
        const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height), o = new Uint8Array(8 + data.length);
        new DataView(o.buffer).setUint32(0, c.width); new DataView(o.buffer).setUint32(4, c.height);
        o.set(data, 8);
        await post("screen", o).catch(() => {});
        busy = false;
      }, 45);
    });
  } else if (location.hash.length < 2) document.getElementById("start").click();
};
if (q.get("role") === "recv") {
  const c = Object.assign(document.createElement("canvas"), { width: 1280, height: 720 }), g = c.getContext("2d", { alpha: false }), s = document.createElement("canvas");
  navigator.mediaDevices.getUserMedia = async () => {
    g.fillStyle = "#fff"; g.fillRect(0, 0, 1280, 720);
    (async () => { for (;;) {
      const b = await fetch("/box/screen").then((r) => (r.status === 200 ? r.arrayBuffer() : null)).catch(() => null);
      if (b) {
        const v = new DataView(b), w = v.getUint32(0), h = v.getUint32(4), k = Math.floor(Math.min(1280 / (w + 8), 720 / (h + 8)));
        s.width = w; s.height = h;
        s.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(b, 8), w, h), 0, 0);
        g.imageSmoothingEnabled = false;
        g.fillRect(0, 0, 1280, 720);
        g.drawImage(s, (1280 - w * k) >> 1, (720 - h * k) >> 1, w * k, h * k);
      }
      await new Promise((r) => setTimeout(r, 30));
    } })();
    return c.captureStream(30);
  };
  const seen = { network: 0, light: 0, connecting: 0 };
  setInterval(() => { if (!document.getElementById("live").hidden) seen[document.getElementById("path").textContent.replace("by ", "")]++; }, 100);
  new MutationObserver(async () => {
    const a = document.querySelector("#result a");
    if (a && !globalThis.told) { globalThis.told = true; const sum = await hex(await (await fetch(a.href)).arrayBuffer()); note({ got: sum, status: document.getElementById("status").textContent, seen }); }
  }).observe(document.getElementById("result"), { childList: true });
}
const words = () => ["status", "now", "amount", "hint", "rate"].map((i) => document.getElementById(i)?.textContent).filter(Boolean).join(" | ");
if (q.get("role")) setInterval(() => note({ says: words(), stats: document.getElementById("stats")?.innerText?.replace(/\n/g, " ") }), 5000);
setTimeout(start, 300);
if (q.get("role") === "send") setInterval(() => { const t = document.getElementById("status").textContent; if (t.startsWith("Done") && !globalThis.told) { globalThis.told = true; note({ senderSays: t }); } }, 100);
