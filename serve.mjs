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
const PUBLIC = /^\/(index\.html|sw\.js|manifest\.webmanifest|lumos_logo\.svg|[a-z0-9-]+\.png|(app|send|receive)(\/.*)?)?$/;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };

export function handler(req, res) {
  let p;
  try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { p = "/bad"; }
  const send = (code, type, body) => { res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-cache" }); res.end(req.method === "HEAD" ? undefined : body); };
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
