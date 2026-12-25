// The QR encoder and the printed paper (poster and cards).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as D from "../src/db.js";
import { qrMatrix, qrSvg } from "../src/qr.js";
import { ADMIN_TEXT_SETS } from "../src/admin_texts.js";
import { BASE, LANGS, NOW, setup, call, req, text, adminSession, adminGet } from "./helpers.mjs";

const sha = (m) => createHash("sha256").update(m.flat().join("")).digest("hex");

test("the encoder gives the matrices of the independent qrcode package (level M, byte mode)", () => {
  // Made with qrcode 1.5.4: text, mask, version, sha256 of the rows of 0 and 1. When this was written every length from 1 to 213 bytes
  // was compared with that package, under each of the eight masks (1704 matrices, versions 1 to 10), with no difference.
  for (const [t, mask, version, hash] of [
    ["https://a.example", 2, 2, "716c4ce53a17aa7ee513ed8124f3da432db4c886bb8ea2081287af28b85c7184"],
    ["https://study.example.org/?lang=en&study=study1", 5, 4, "3961758bbb9a6036892a0d4686586c43c271c5d54e26eb3129628e81c2231fb3"],
    ["https://reservas.example.org/" + "ñ".repeat(60), 7, 8, "2805d768a68adcf2cd2363006d6b6e1332684f109dbc0bd21b60a15020a2b539"],
  ]) {
    const m = qrMatrix(t, mask);
    assert.equal(m.length, 17 + 4 * version);
    assert.equal(sha(m), hash, t);
    assert.ok([0, 1, 2, 3, 4, 5, 6, 7].map((k) => sha(qrMatrix(t, k))).includes(sha(qrMatrix(t))), "the chosen mask is one of the eight");
  }
  assert.equal(qrMatrix("x".repeat(214)), null);
  assert.equal(qrSvg("x".repeat(214), "x"), "");
  assert.ok(qrSvg("a", '"<b>').includes('aria-label="&quot;&lt;b&gt;"'));
});

test("poster and cards: in every language, with the code of the public address, and nothing for whoever is not signed in", async () => {
  const { env } = await setup();
  const s = await adminSession(env);
  const get = (qs, cookie = s.cookie) => call(env, req(`/admin/print?${qs}`, { cookie }));
  const studies = await adminGet(env, s, "?s=studies");
  for (const lang of LANGS) for (const kind of ["poster", "cards"]) {
    const qs = `study=study1&lang=${lang}&kind=${kind}`;
    assert.ok(studies.includes(`/admin/print?${qs.replaceAll("&", "&amp;")}`), "linked from the studies");
    const r = await get(qs), h = await text(r);
    assert.equal(r.status, 200);
    assert.equal((h.match(/<svg class="qr"/g) || []).length, kind === "cards" ? 8 : 1);
    const url = `${BASE}/${LANGS.length > 1 ? `?lang=${lang}` : ""}`;
    assert.ok(h.includes(qrSvg(url, new URL(BASE).host)), "the code leads to the booking page in this language");
    assert.ok(!/<script|style="/.test(h), "no script and no style attribute");
  }
  for (const bad of ["study=study1&lang=xx&kind=poster", "study=nope&lang=" + LANGS[0] + "&kind=poster", `study=study1&lang=${LANGS[0]}&kind=x`, ""]) assert.equal((await get(bad)).status, 404, bad);
  assert.equal((await call(env, req(`/admin/print?study=study1&lang=${LANGS[0]}&kind=poster`), NOW)).status, 303);
});

test("with several open studies the code leads to the right one; a study that takes no bookings is pointed out", async () => {
  const { env } = await setup();
  await D.seedConfigStudies(env.DB);
  await D.insertStudy(env.DB, "sAAAAAAAAAA", { name: "Other", target: null, archived: false, declarations: { epilepsy: false, vestibular: false }, publicState: "hidden", texts: { [LANGS[0]]: { title: "Sleep <& dreams>", lead: "", does: "", reqs: [] } } }, NOW.toISOString());
  const s = await adminSession(env), qs = `/admin/print?study=sAAAAAAAAAA&lang=${LANGS[0]}&kind=poster`;
  const closed = await text(await call(env, req(qs, { cookie: s.cookie })));
  assert.ok(closed.includes('class="pr-warn"') && closed.includes("Sleep &lt;&amp; dreams&gt;"));
  await D.changeActiveStudies(env.DB, (r) => [...r.activeIds, "sAAAAAAAAAA"]);
  const open = await text(await call(env, req(qs, { cookie: s.cookie })));
  assert.ok(!open.includes('class="pr-warn"') && open.includes("study=sAAAAAAAAAA"));
});

test("the print texts exist in the three languages of the panel, with the same keys", () => {
  const k = (l) => Object.keys(ADMIN_TEXT_SETS[l].print).sort();
  assert.deepEqual(k("en"), k("es"));
  assert.deepEqual(k("en"), k("it"));
});
