// The real Send and Receive pages in two separate headless browsers, with a perfect picture in place of screen and camera.
//   node bench/direct/pages.mjs [link|wifi|linkdrop|stall|network|light|drop]
//     wifi:     as link, with Wi-Fi or hotspot chosen
//     link:     the receiver opens the sender's link           network:  the light introduces the two devices
//     linkdrop: as link, then the network dies part way        drop:     as network, then the network dies part way
//     stall:    as link, then the line goes quiet part way     light:    no mailbox, so light only
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { handler } from "../../serve.mjs";

const mode = process.argv[2] ?? "link";
const { mb, cut } = { link: { mb: 40, cut: 0 }, wifi: { mb: 20, cut: 0 }, linkdrop: { mb: 6, cut: 4 }, stall: { mb: 6, cut: 4 }, network: { mb: 40, cut: 0 }, light: { mb: 3, cut: 0 }, drop: { mb: 8, cut: 5 } }[mode];
const BROWSER = process.env.BROWSER ?? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(fs.existsSync);
const boxes = new Map(), log = [];
let offline = mode === "light";
const server = http.createServer(async (req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  if (p.startsWith("/box/")) {
    if (req.method === "POST") { const b = []; for await (const d of req) b.push(d); const all = Buffer.concat(b); if (p === "/box/log") log.push(JSON.parse(all)); else if (p === "/box/offline") offline = true; else boxes.set(p, all); return res.end(); }
    res.statusCode = boxes.has(p) ? 200 : 204;
    return res.end(boxes.get(p));
  }
  if (p.startsWith("/link/") && offline) { res.statusCode = 404; return res.end(); }
  if (p === "/hooks.js") { res.setHeader("Content-Type", "text/javascript"); return res.end(fs.readFileSync(new URL("hooks.js", import.meta.url))); }
  if (p === "/send/" || p === "/receive/") { res.setHeader("Content-Type", "text/html"); return res.end(fs.readFileSync(new URL(`../..${p}index.html`, import.meta.url), "utf8").replace('<script type="module"', '<script type="module" src="/hooks.js"></script><script type="module"')); }
  handler(req, res);
});
await new Promise((f) => server.listen(0, "127.0.0.1", f));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lumos-pages-"));
const open = (role, page, hash = "") => spawn(BROWSER, ["--headless=new", "--no-first-run", "--disable-gpu", "--window-size=1600,1000", "--autoplay-policy=no-user-gesture-required", `--user-data-dir=${path.join(temp, role)}`, `http://127.0.0.1:${server.address().port}/${page}/?role=${role}&mb=${mb}&cut=${cut}&mode=${mode}${hash}`], { stdio: "ignore" });
const kids = [open("send", "send")];
if (["link", "linkdrop", "stall", "wifi"].includes(mode)) {
  for (let i = 0; i < 300 && !boxes.has("/box/url"); i++) await new Promise((f) => setTimeout(f, 50));
  kids.push(open("recv", "receive", new URL(String(boxes.get("/box/url"))).hash));
} else kids.push(open("recv", "receive"));
const end = Date.now() + 50_000, find = (k) => log.find((x) => x[k]);
while (Date.now() < end && !(find("got") && (!["link", "network", "wifi"].includes(mode) || find("senderSays")))) await new Promise((f) => setTimeout(f, 50));
await Promise.all(kids.map((k) => new Promise((f) => { if (k.exitCode !== null) return f(); k.once("exit", f); k.kill(); })));
server.close();
try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
const got = find("got"), seen = got?.seen;
const pass = !!got && got.got === find("sum")?.sum && { link: seen?.network > 0 && seen?.light === 0 && !!find("senderSays"), linkdrop: !!find("cut") && seen?.network > 0 && seen?.light > 0, stall: seen?.network > 0 && seen?.light > 0, network: seen?.network > 0 && !!find("senderSays"), light: seen?.network === 0, drop: !!find("cut") && seen?.network > 0 && seen?.light > 0 }[mode === "wifi" ? "link" : mode];
console.log(JSON.stringify({ mode, pass, mb, identical: got?.got === find("sum")?.sum, status: got?.status, seen, errors: log.filter((x) => x.error).map((x) => `${x.role}: ${x.error}`) }));
if (!pass) console.log(JSON.stringify(log));
process.exit(pass ? 0 : 1);
