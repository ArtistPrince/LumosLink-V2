// Local web server, no packages needed:  node serve.mjs
//   http://localhost:8080   for this computer (the camera works on localhost)
//   https://<address>:8443  for phones on the same network, if openssl is installed
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = /^\/(index\.html|sw\.js|manifest\.webmanifest|lumos_logo\.svg|demo\.(?:mp4|vtt)|demo-poster\.jpg|[a-z0-9-]+\.png|(app|send|receive)(\/.*)?)?$/;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".mp4": "video/mp4", ".vtt": "text/vtt; charset=utf-8", ".webmanifest": "application/manifest+json" };

// Mailbox for the network path. It holds one short encrypted answer per transfer, for two minutes, in memory.
const boxes = new Map();
const KEEP = 120_000;
function mailbox(req, res, id) {
  const end = (code, body) => { res.writeHead(code, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" }); res.end(body); };
  for (const [k, v] of boxes) if (v.at < Date.now() - KEEP) boxes.delete(k);
  if (!id) return end(req.method === "GET" ? 204 : 405);
  if (req.method === "GET") { const v = boxes.get(id); boxes.delete(id); return v ? end(200, v.body) : end(204); }
  const replace = req.method === "PUT"; // a newer try takes the place of an unread one
  if (req.method !== "POST" && !replace) return end(405);
  const parts = [];
  let n = 0;
  req.on("data", (d) => { n += d.length; if (n <= 8192) parts.push(d); });
  req.on("end", () => {
    if (n > 8192) return end(413);
    if (boxes.has(id) && !replace) return end(409);
    if (boxes.size >= 500) return end(503);
    boxes.set(id, { at: Date.now(), body: Buffer.concat(parts) });
    end(201);
  });
}

export function handler(req, res) {
  let p;
  try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { p = "/bad"; }
  const send = (code, type, body) => { res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-cache" }); res.end(req.method === "HEAD" ? undefined : body); };
  const letter = /^\/link\/(?:([\w-]{22})\/?)?$/.exec(p);
  if (letter) return mailbox(req, res, letter[1]);
  if (!PUBLIC.test(p) || p.includes("..")) return send(404, "text/plain", "Not found");
  let file = path.join(root, p);
  try {
    if (fs.statSync(file).isDirectory()) {
      if (!p.endsWith("/")) { res.writeHead(301, { Location: `${p}/` }); return res.end(); }
      file = path.join(file, "index.html");
    }
    send(200, TYPES[path.extname(file)] ?? "application/octet-stream", fs.readFileSync(file));
  } catch { send(404, "text/plain", "Not found"); }
}

function certificate() {
  const dir = path.join(os.tmpdir(), "lumoslink-cert");
  const key = path.join(dir, "key.pem"), cert = path.join(dir, "cert.pem");
  if (!fs.existsSync(cert)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "365", "-subj", "/CN=lumoslink.local"], { stdio: "ignore" });
  }
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  http.createServer(handler).listen(8080, "127.0.0.1", () => console.log("This computer:  http://localhost:8080"));
  try {
    https.createServer(certificate(), handler).listen(8443, () => {
      for (const list of Object.values(os.networkInterfaces())) for (const a of list) if (a.family === "IPv4" && !a.internal) console.log(`Phones:         https://${a.address}:8443  (accept the certificate warning once)`);
    });
  } catch { console.log("Install openssl to open the page on phones over https."); }
}
