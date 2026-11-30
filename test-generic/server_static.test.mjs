// server/assets.mjs: the files of public/ through env.ASSETS.fetch. Types, ETag and 304, HEAD, missing files, and every way
// that comes to mind of reaching a file outside the folder.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAssets, segmentsOf } from "../server/assets.mjs";
import { ENV, makeDB, call, req } from "./helpers.mjs";
import { scratch, configFor, start, get, raw } from "./server_helpers.mjs";

const SECRET = "TOP-SECRET-OUTSIDE-THE-FOLDER";

// public/ with a few files, and next to it things that must never be served.
function site(t) {
  const dir = scratch(t);
  const pub = join(dir, "public");
  mkdirSync(join(pub, "sub"), { recursive: true });
  mkdirSync(join(dir, "outside"));
  writeFileSync(join(pub, "style.css"), "body { color: #123456 }\n");
  writeFileSync(join(pub, "app.js"), "export const x = 1;\n");
  writeFileSync(join(pub, "icon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  writeFileSync(join(pub, "pic.webp"), Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 1, 2, 3]));
  writeFileSync(join(pub, "robots.txt"), "User-agent: *\n");
  writeFileSync(join(pub, "data.bin"), Buffer.from([1, 2, 3]));
  writeFileSync(join(pub, "sub", "inner.txt"), "inner\n");
  writeFileSync(join(pub, ".hidden"), "dotfile");
  writeFileSync(join(pub, "a b.txt"), "with a space");
  writeFileSync(join(dir, "secret.txt"), SECRET);
  writeFileSync(join(dir, "outside", "s.txt"), SECRET);
  let links = true;
  try {
    symlinkSync(join(dir, "secret.txt"), join(pub, "link.txt"));          // a file outside
    symlinkSync(join(dir, "outside"), join(pub, "outdir"));                // a folder outside
    symlinkSync("../secret.txt", join(pub, "sub", "rel.txt"));            // a relative link that climbs out
    symlinkSync(join(pub, "style.css"), join(pub, "alias.css"));          // a link that stays inside: allowed
  } catch { links = false; }
  return { dir, pub, assets: createAssets(pub), links };
}
const fetchAs = (assets, path, init) => assets.fetch(new Request(`https://x.example${path}`, init));

test("content types: the files of public/ are served with the type the browser needs", async (t) => {
  const { assets } = site(t);
  const type = async (p) => (await fetchAs(assets, p)).headers.get("content-type");
  assert.equal(await type("/style.css"), "text/css; charset=utf-8");
  assert.equal(await type("/app.js"), "text/javascript; charset=utf-8");
  assert.equal(await type("/icon.svg"), "image/svg+xml");
  assert.equal(await type("/pic.webp"), "image/webp");
  assert.equal(await type("/robots.txt"), "text/plain; charset=utf-8");
  assert.equal(await type("/data.bin"), "application/octet-stream");
  assert.equal(await type("/sub/inner.txt"), "text/plain; charset=utf-8");
  assert.equal(await type("/a%20b.txt"), "text/plain; charset=utf-8", "an encoded space is a space");
  const r = await fetchAs(assets, "/pic.webp");
  assert.deepEqual([...Buffer.from(await r.arrayBuffer())], [0x52, 0x49, 0x46, 0x46, 0, 1, 2, 3], "binary files arrive byte for byte");
  assert.equal(r.headers.get("content-length"), "8");
  assert.match(r.headers.get("cache-control"), /must-revalidate/);
});

test("ETag and conditional requests: 304 with no body when the file has not changed, a new ETag when it has", async (t) => {
  const { assets, pub } = site(t);
  const first = await fetchAs(assets, "/style.css");
  const etag = first.headers.get("etag");
  assert.match(etag, /^"[0-9a-f]{32}"$/);
  assert.equal((await fetchAs(assets, "/style.css")).headers.get("etag"), etag, "stable");
  for (const h of [etag, `W/${etag}`, `"other", ${etag}`, "*"]) {
    const r = await fetchAs(assets, "/style.css", { headers: { "if-none-match": h } });
    assert.equal(r.status, 304, h);
    assert.equal((await r.text()), "");
    assert.equal(r.headers.get("etag"), etag);
  }
  assert.equal((await fetchAs(assets, "/style.css", { headers: { "if-none-match": '"stale"' } })).status, 200);
  writeFileSync(join(pub, "style.css"), "body { color: #654321 }\n");
  const changed = await fetchAs(assets, "/style.css", { headers: { "if-none-match": etag } });
  assert.equal(changed.status, 200, "the file changed: the old ETag no longer matches");
  assert.notEqual(changed.headers.get("etag"), etag);
  assert.match(await changed.text(), /654321/);
});

test("HEAD: the headers of the GET and no body; other methods are refused", async (t) => {
  const { assets } = site(t);
  const g = await fetchAs(assets, "/style.css");
  const h = await fetchAs(assets, "/style.css", { method: "HEAD" });
  assert.equal(h.status, 200);
  assert.equal(await h.text(), "");
  for (const k of ["content-type", "content-length", "etag"]) assert.equal(h.headers.get(k), g.headers.get(k), k);
  assert.equal((await fetchAs(assets, "/nothing.css", { method: "HEAD" })).status, 404);
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    const r = await fetchAs(assets, "/style.css", { method, body: "x" });
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.get("allow"), "GET, HEAD");
  }
});

test("a missing file is a 404 (the application then shows its own page), and a folder is never listed", async (t) => {
  const { assets } = site(t);
  for (const p of ["/nothing.css", "/sub", "/sub/", "/", "/sub/nothing.txt", "/outdir/", "//", "/style.css/", "/.hidden", "/sub/.hidden"]) {
    assert.equal((await fetchAs(assets, p)).status, 404, p);
  }
  assert.throws(() => createAssets("/no/such/folder/at/all"), /ENOENT/, "a missing folder is reported when the server starts, not at the first request");
});

test("traversal: no way of writing a path reaches the file outside the folder", async (t) => {
  const { assets, links } = site(t);
  const paths = [
    "/../secret.txt", "/../../secret.txt", "/sub/../../secret.txt", "/%2e%2e/secret.txt", "/%2E%2E/secret.txt", "/.%2e/secret.txt", "/%2e./secret.txt",
    "/sub/%2e%2e/%2e%2e/secret.txt", "/..%2fsecret.txt", "/..%2Fsecret.txt", "/sub%2f..%2f..%2fsecret.txt", "/..%5csecret.txt", "/..%5Csecret.txt",
    "/..\\secret.txt", "/sub\\..\\..\\secret.txt", "/%252e%252e/secret.txt", "/%2e%2e%2fsecret.txt", "/secret.txt%00.css", "/style.css%00", "/%00/secret.txt",
    "/....//secret.txt", "/sub/..;/secret.txt", "/%c0%ae%c0%ae/secret.txt", "/%ef%bc%8e%ef%bc%8e/secret.txt",
  ];
  for (const p of paths) {
    let r;
    try { r = await fetchAs(assets, p); } catch { continue; } // a path that the URL parser itself refuses is as safe as a 404
    const body = await r.text();
    assert.ok(!body.includes(SECRET), `${p} must not return the file outside the folder`);
    assert.equal(r.status, 404, p);
  }
  // direct calls with a path that bypasses the URL parser's own cleaning
  for (const p of ["/../secret.txt", "/sub/../../secret.txt", "/%2e%2e/secret.txt", "..\\secret.txt", "/a\\..\\b"]) assert.equal(segmentsOf(p), null, p);
  assert.deepEqual(segmentsOf("/sub/inner.txt"), ["sub", "inner.txt"]);
  assert.equal(segmentsOf("/a/./b"), null);
  if (!links) return t.diagnostic("symbolic links are not available here: the symlink part was skipped");
  for (const p of ["/link.txt", "/outdir/s.txt", "/outdir", "/sub/rel.txt"]) {
    const r = await fetchAs(assets, p);
    assert.equal(r.status, 404, `${p}: a symbolic link out of the folder is not followed`);
    assert.ok(!(await r.text()).includes(SECRET));
  }
  assert.equal((await fetchAs(assets, "/alias.css")).status, 200, "a link that stays inside the folder is fine");
});

test("the same rules through the whole server: raw requests that no HTTP client would send", async (t) => {
  const { dir } = site(t);
  const config = configFor(dir, { PUBLIC_HOST: "approdo.example.org" });
  // a real server on a copy of the folder: the server serves public/ of the repository, so give it the scratch one instead
  const { port } = await start(t, config, { assets: createAssets(join(dir, "public")) });
  const host = "approdo.example.org";
  const ok = await get(port, "/style.css", { headers: { host } });
  assert.equal(ok.status, 200);
  assert.match(ok.headers["content-security-policy"], /default-src 'none'/, "the application adds its security headers to the files too");
  const miss = await get(port, "/nothing.css", { headers: { host } });
  assert.equal(miss.status, 404);
  assert.match(miss.body.toString(), /<html/i, "the application's own not-found page");
  for (const p of ["/../secret.txt", "/%2e%2e/secret.txt", "/%2e%2e%2fsecret.txt", "/..%5csecret.txt", "/..\\secret.txt", "/sub/../../secret.txt", "/link.txt", "/outdir/s.txt"]) {
    const r = await raw(port, `GET ${p} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
    assert.ok(!r.text.includes(SECRET), p);
    assert.match(r.text, /^HTTP\/1\.1 (404|400)/, p);
  }
  const head = await get(port, "/style.css", { method: "HEAD", headers: { host } });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  assert.equal(head.headers["content-length"], ok.headers["content-length"]);
  const cond = await get(port, "/style.css", { headers: { host, "if-none-match": ok.headers.etag } });
  assert.equal(cond.status, 304);
  assert.equal(cond.body.length, 0);
});

test("the real public/ of the repository: every file is served through the application, with its ETag", async () => {
  const pub = new URL("../public/", import.meta.url).pathname;
  const env = { ...ENV(makeDB()), ASSETS: createAssets(pub) };
  const names = readdirSync(pub);
  assert.ok(names.length > 3);
  for (const n of names) {
    const r = await call(env, req(`/${n}`));
    assert.equal(r.status, 200, n);
    assert.ok(r.headers.get("etag"), `${n}: the application passes the ETag through`);
  }
});
