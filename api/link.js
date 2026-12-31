// The online mailbox: passes two short encrypted notes between devices so they can connect. Same job as in serve.mjs.
// Notes live in Vercel's runtime cache for two minutes at most. No file ever comes through here.
import { getCache } from "@vercel/functions";

const KEEP = 120; // seconds
const LIMIT = 8192;

export default async function handler(req, res) {
  const id = String(req.query.id ?? "");
  res.setHeader("Cache-Control", "no-store");
  const end = (code) => { res.statusCode = code; res.end(); };
  if (!id) return end(req.method === "GET" ? 204 : 405);
  if (!/^[\w-]{22}$/.test(id)) return end(404);
  const cache = getCache({ namespace: "mailbox" });
  if (req.method === "GET") {
    const note = await cache.get(id);
    if (!note) return end(204);
    await cache.delete(id);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/octet-stream");
    return res.end(Buffer.from(note, "base64"));
  }
  if (req.method !== "POST" && req.method !== "PUT") return end(405);
  if (Number(req.headers["content-length"] ?? 0) > LIMIT) return end(413);
  const parts = [];
  let n = 0;
  for await (const d of req) { n += d.length; if (n > LIMIT) return end(413); parts.push(d); }
  if (!n) return end(400);
  if (req.method === "POST" && (await cache.get(id))) return end(409); // PUT replaces an unread note with a newer try
  await cache.set(id, Buffer.concat(parts).toString("base64"), { ttl: KEEP });
  end(201);
}
