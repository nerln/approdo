// Idioma del panel elegido por la persona responsable (ajuste "admin_lang"). Sin el ajuste, el panel sigue exactamente como antes.
import test from "node:test";
import assert from "node:assert/strict";
import { RELAY, call, req, adminDo } from "./helpers.mjs";
import { admin, get } from "./spec_helpers.mjs";
import * as D from "../src/db.js";

const lang = (h) => /<html lang="(\w+)"/.exec(h)[1];

test("sin ajuste el panel está en español; con el ajuste cambia en la petición siguiente y se puede volver", async () => {
  const { DB, env, s } = await admin({ ...RELAY });
  const before = await get(env, s, "?s=settings");
  assert.equal(lang(before), "es");
  assert.match(before, /<summary>Ajustes<\/summary>/);
  assert.match(before, /value="admin-lang:es" class="on" aria-pressed="true"/);
  const r = await adminDo(env, s, "admin-lang:en", { s: "settings" });
  assert.match(r.headers.get("location"), /m=admin-lang/);
  assert.equal(await D.getSetting(DB, "admin_lang"), "en");
  const en = await get(env, s, "?s=settings");
  assert.equal(lang(en), "en");
  assert.match(en, /<summary>Settings<\/summary>/);
  assert.doesNotMatch(en, /Ajustes/);
  await adminDo(env, s, "admin-lang:es", { s: "settings" });
  assert.equal(lang(await get(env, s, "?s=settings")), "es");
  // un valor desconocido no cambia nada
  assert.match((await adminDo(env, s, "admin-lang:fr", { s: "settings" })).headers.get("location"), /m=denied/);
  await D.setSetting(DB, "admin_lang", "fr");
  assert.equal(lang(await get(env, s, "?s=settings")), "es");
});

test("la página de entrada y las peticiones sin sesión no leen el ajuste", async () => {
  const { DB, env } = await admin({ ...RELAY });
  await D.setAdminLang(DB, "en");
  assert.equal(lang(await (await call(env, req("/admin"))).text()), "es");
});
