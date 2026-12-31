// Two separate headless browsers on this computer send each other a file over WebRTC.
//   node bench/direct/run.mjs [MB] [piece KB,...] [connections,...] [repeats]
// The test server only passes the two colour pictures along, in place of the cameras.
// Everything stays inside one computer, so this measures the browser's own limit, not Wi-Fi.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const [mb = "200", chunks = "64", links = "1", repeats = "1"] = process.argv.slice(2);
const BROWSER = process.env.BROWSER ?? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(fs.existsSync);
if (!BROWSER) throw new Error("set BROWSER to a Chrome or Edge program");
const RECEIVER = process.env.RECEIVER ?? BROWSER;
const boxes = new Map(), TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" };
const server = http.createServer(async (req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  if (p.startsWith("/box/")) {
    if (req.method === "POST") { const b = []; for await (const d of req) b.push(d); boxes.set(p, Buffer.concat(b)); return res.end(); }
    res.statusCode = boxes.has(p) ? 200 : 204;
    return res.end(boxes.get(p));
  }
  const f = path.join(root, p);
  if (!/^\/(app|bench\/direct)\/[\w.-]+$/.test(p) || !fs.existsSync(f)) { res.statusCode = 404; return res.end(); }
  res.setHeader("Content-Type", TYPES[path.extname(f)] ?? "application/octet-stream");
  res.end(fs.readFileSync(f));
});
await new Promise((f) => server.listen(0, "127.0.0.1", f));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lumos-direct-"));
let n = 0;
const once = async (chunk, link) => {
  const run = String(++n), kids = ["recv", "send"].map((role) => spawn(role === "send" ? BROWSER : RECEIVER, ["--headless=new", "--no-first-run", "--disable-gpu", `--user-data-dir=${path.join(temp, run + role)}`, `http://127.0.0.1:${server.address().port}/bench/direct/peer.html?role=${role}&run=${run}&mb=${mb}&chunk=${chunk}&links=${link}`], { stdio: "ignore" }));
  const end = Date.now() + 40_000, key = `/box/${run}/result`;
  while (!boxes.has(key) && Date.now() < end) await new Promise((f) => setTimeout(f, 50));
  await Promise.all(kids.map((k) => new Promise((f) => { if (k.exitCode !== null) return f(); k.once("exit", f); k.kill(); })));
  return boxes.has(key) ? JSON.parse(boxes.get(key)) : { error: "timed out", reached: [...boxes.keys()].filter((k) => k.startsWith(`/box/${run}/`)) };
};
// one after another: runs at the same time would slow each other down
for (const c of chunks.split(",")) for (const l of links.split(",")) for (let i = 0; i < +repeats; i++) console.log(`${mb} MB, ${c} KB pieces, ${l} connection(s):`, JSON.stringify(await once(c, l)));
server.close();
try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
process.exit(0);
