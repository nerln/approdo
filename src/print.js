// Paper for recruiting, printed from the dashboard: an A4 poster and a sheet of eight cards to cut, with the QR code of the booking page.
// The words are the ones of the study in the chosen language; nothing here is stored and nothing is asked of another site.
import { esc } from "./util.js";
import { T } from "./i18n.js";
import { C, LANG_REGISTRY, LANGS, orgFor } from "./config.js";
import { SESSION_MINUTES } from "./slots.js";
import { resolveTexts } from "./studies.js";
import { baseUrl } from "./mail.js";
import { textsFor } from "./admin_texts.js";
import { qrSvg } from "./qr.js";

export const PRINT_KINDS = ["poster", "cards"];
export const CARDS = 8;

// The address in the code: the page in the language of the paper and, when several studies take bookings, on this study.
export function printUrl(env, lang, view, reg) {
  const q = [LANGS.length > 1 ? `lang=${lang}` : "", reg.activeIds.length > 1 && reg.activeIds.includes(view.id) ? `study=${view.id}` : ""].filter(Boolean).join("&");
  return `${baseUrl(env)}/${q ? `?${q}` : ""}`;
}

export function printPage(env, lang, view, reg, kind, backHref, adminLang = C.adminLanguage) {
  const S = T[lang], R = resolveTexts(lang, view), org = orgFor(lang), t = textsFor(adminLang).print;
  const url = printUrl(env, lang, view, reg);
  const host = new URL(url).host;
  const qr = qrSvg(url, host);
  const lab = [org.group, org.university, org.unit].filter(Boolean).join(" · ");
  const facts = `<p class="pr-facts"><strong>${esc(S.printMinutes(SESSION_MINUTES))}</strong> <span>${esc(C.place.short[lang])}</span></p>`;
  // Long texts get smaller letters, so that a poster stays on one page.
  const size = (s, steps) => `len-${steps.filter((n) => s.length > n).length}`;
  const poster = `<main id="main" class="pr-poster"><header class="pr-band"><p class="pr-lab">${esc(lab)}</p><h1 class="${size(R.title, [40, 80])}">${esc(R.title)}</h1></header><div class="pr-body"><p class="pr-lead ${size(R.lead, [220, 450, 800])}">${esc(R.lead)}</p>${facts}
<div class="pr-code">${qr}<p>${esc(S.printScan)} <strong>${esc(host)}</strong></p></div></div></main>`;
  const card = `<li class="pr-card"><div><p class="pr-card-title ${size(R.title, [40, 80])}">${esc(R.title)}</p>${facts}<p class="pr-lab">${esc(org.group)}</p></div><div class="pr-code">${qr}<p><strong>${esc(host)}</strong></p></div></li>`;
  const cards = `<main id="main"><ul class="pr-cards">${card.repeat(CARDS)}</ul></main>`;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(url).hostname);
  const warn = [local ? t.warnLocal : "", reg.activeIds.includes(view.id) ? "" : t.warnClosed].filter(Boolean).map((w) => `<p class="pr-warn" role="note">${esc(w)}</p>`).join("");
  return `<!doctype html>
<html lang="${esc(LANG_REGISTRY[lang].htmlLang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="robots" content="noindex, nofollow">
<title>${esc(R.title)}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/theme.css">
<link rel="stylesheet" href="/print.css">
</head>
<body class="pr-${kind}-page">
<div class="pr-screen" lang="${esc(adminLang)}"><p>${esc(t.hint)}</p><p>${esc(t.leads)}<a href="${esc(url)}">${esc(url)}</a></p>${warn}<p><a href="${esc(backHref)}">${esc(t.back)}</a></p></div>
${kind === "cards" ? cards : poster}
</body>
</html>`;
}
