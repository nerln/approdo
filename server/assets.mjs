// The files of public/, served through an object with a fetch(request) method: the same contract as Cloudflare's ASSETS binding
// as src/app.js uses it. app.js calls it for GET and HEAD of paths that are not pages, and treats a 404 answer as "no such file"
// (it then shows its own not-found page). Everything else, the security headers included, is added by app.js.
//
// The one thing this file has to get right is that no request can read a file outside the folder. Four layers, each enough alone
// against the usual tricks: the raw path is refused when it carries an encoded dot, slash, backslash or NUL; the decoded path is
// refused when any segment is empty, starts with a dot, or holds a backslash; the joined path must stay under the folder; and
// the real path of the file (symbolic links resolved) must stay under the real path of the folder.
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

const TEXT = "; charset=utf-8";
export const TYPES = {
  ".html": "text/html" + TEXT, ".css": "text/css" + TEXT, ".js": "text/javascript" + TEXT, ".mjs": "text/javascript" + TEXT,
  ".json": "application/json" + TEXT, ".webmanifest": "application/manifest+json" + TEXT, ".txt": "text/plain" + TEXT,
  ".xml": "application/xml" + TEXT, ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
  ".pdf": "application/pdf", ".ics": "text/calendar" + TEXT,
};
// What Cloudflare's assets send for a file that may change at the next deployment: the browser asks again every time, and the
// ETag makes the answer a 304 with no body.
const CACHE_CONTROL = "public, max-age=0, must-revalidate";

const notFound = () => new Response("not found", { status: 404, headers: { "content-type": "text/plain" + TEXT, "cache-control": "no-store" } });

// Which segments of a request path name a file under the folder; null when the path is not acceptable.
export function segmentsOf(pathname) {
  if (typeof pathname !== "string" || !pathname.startsWith("/")) return null;
  if (/%(?:2e|2f|5c|00)/i.test(pathname)) return null;
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (/[\u0000-\u001f\u007f\\]/.test(decoded)) return null;
  const parts = decoded.split("/").slice(1);
  if (parts.length === 0 || parts.some((p) => p === "" || p.startsWith("."))) return null;
  return parts;
}

// Does the If-None-Match header name this ETag? "*" matches anything that exists, and the weak prefix is ignored.
function etagMatches(header, etag) {
  if (!header) return false;
  if (header.trim() === "*") return true;
  return header.split(",").some((t) => t.trim().replace(/^W\//, "") === etag);
}

export function createAssets(dir) {
  const root = realpathSync(resolve(dir)); // fails at start-up, not at the first request, when the folder is missing
  const etags = new Map(); // real path -> { sig, etag }: the hash is computed again only when the file changes

  async function locate(pathname) {
    const parts = segmentsOf(pathname);
    if (!parts) return null;
    const joined = resolve(root, ...parts);
    if (!joined.startsWith(root + sep)) return null;
    let real, info;
    try {
      real = await realpath(joined);
      if (!real.startsWith(root + sep)) return null; // a symbolic link that leads out of the folder
      info = await stat(real);
    } catch {
      return null;
    }
    return info.isFile() ? { real, info } : null; // a folder is never listed
  }

  return {
    async fetch(request) {
      const method = request.method;
      if (method !== "GET" && method !== "HEAD") return new Response("method not allowed", { status: 405, headers: { allow: "GET, HEAD", "content-type": "text/plain" + TEXT } });
      const found = await locate(new URL(request.url).pathname);
      if (!found) return notFound();
      let body;
      try { body = await readFile(found.real); } catch { return notFound(); }
      const sig = `${found.info.mtimeMs}:${found.info.size}:${found.info.ino}`;
      let entry = etags.get(found.real);
      if (!entry || entry.sig !== sig || entry.size !== body.length) {
        entry = { sig, size: body.length, etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"` };
        etags.set(found.real, entry);
      }
      const headers = {
        "content-type": TYPES[extname(found.real).toLowerCase()] || "application/octet-stream",
        etag: entry.etag,
        "cache-control": CACHE_CONTROL,
      };
      if (etagMatches(request.headers.get("if-none-match"), entry.etag)) return new Response(null, { status: 304, headers: { etag: entry.etag, "cache-control": CACHE_CONTROL } });
      headers["content-length"] = String(body.length);
      return new Response(method === "HEAD" ? null : body, { status: 200, headers });
    },
  };
}
