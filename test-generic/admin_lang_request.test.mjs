// The admin language is chosen per request: a panel built for one language must not take anything from the configured one
// (the page language, the texts) and two requests in two languages, running at the same time, must not mix.
import test from "node:test";
import assert from "node:assert/strict";
import { makeAdmin } from "../src/admin.js";
import { nowLocal } from "../src/slots.js";
import { C, NOW, DAY, RELAY, setup, call, req, adminSession } from "./helpers.mjs";

const OTHER = C.adminLanguage === "es" ? "it" : "es";
const ctx = (env) => { const loc = nowLocal(NOW); return { db: env.DB, now: NOW, nowMs: NOW.getTime(), today: loc.date, nowTime: loc.time, fetchFn: async () => { throw new Error("no network"); }, waitUntil: null, unconfigured: false, ipKey: async () => "k" }; };
const get = async (lang, env, s, qs) => (await makeAdmin(lang).handleAdmin(req(`/admin${qs}`, { cookie: s.cookie }), env, ctx(env))).text();
const htmlLang = (h) => /<html lang="([a-z]{2})"/.exec(h)?.[1];

test("a panel built for the other admin language has that language's page language and texts, not the configured one", async () => {
  const { env } = await setup(RELAY);
  const s = await adminSession(env);
  const own = await get(C.adminLanguage, env, s, "?s=all");
  const other = await get(OTHER, env, s, "?s=all");
  assert.equal(htmlLang(own), C.adminLanguage);
  assert.equal(htmlLang(other), OTHER, "the <html lang> of the panel follows the panel's own language");
  assert.notEqual(own, other);
});

test("requests in two admin languages in flight at the same time do not mix", async () => {
  const { env } = await setup(RELAY);
  const s = await adminSession(env);
  const alone = { [C.adminLanguage]: await get(C.adminLanguage, env, s, `?day=${DAY}&s=all`), [OTHER]: await get(OTHER, env, s, `?day=${DAY}&s=all`) };
  const strip = (h) => h.replace(/(name="csrf" value=")[^"]*/g, "$1X").replace(/\d{3} \d{3}/g, "D");
  const langs = [C.adminLanguage, OTHER, OTHER, C.adminLanguage, OTHER, C.adminLanguage];
  const got = await Promise.all(langs.map((l) => get(l, env, s, `?day=${DAY}&s=all`)));
  got.forEach((h, i) => assert.equal(strip(h), strip(alone[langs[i]]), `request ${i} (${langs[i]}) equals the same request made alone`));
});

test("the admin panel of the configured language is what /admin serves", async () => {
  const { env } = await setup(RELAY);
  const s = await adminSession(env);
  const viaApp = await (await call(env, req("/admin?s=all", { cookie: s.cookie }))).text();
  assert.equal(htmlLang(viaApp), C.adminLanguage);
});
