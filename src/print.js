// Paper for recruiting, printed from the dashboard: an A4 poster and a sheet of eight cards to cut, with the QR code of the booking page.
// The words are the ones of the study in the chosen language; nothing here is stored and nothing is asked of another site.
import { esc } from "./util.js";
import { T } from "./i18n.js";
import { C, LANG_REGISTRY, LANGS, normLang, orgFor } from "./config.js";
import { SESSION_MINUTES, addMinutes, prettyDay } from "./slots.js";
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

// A slip for one booking: for a person who gets no e-mail. Its code opens the page of the booking (the link the e-mails carry), where the
// calendar, the cancellation and the questionnaire are. The screen also shows the same words as a message to copy.
export function slipPage(env, b, { title = "", quest = false } = {}, backHref, adminLang = C.adminLanguage) {
  const lang = normLang(b.lang), S = T[lang], t = textsFor(adminLang).print;
  const url = `${baseUrl(env)}/c/${b.token}?lang=${lang}`;
  const when = `${prettyDay(b.date, lang)}, ${b.time}–${addMinutes(b.time, SESSION_MINUTES)}`;
  const local = isLocal(url);
  const msg = `${b.name}, ${S.slipMsg}${title ? ` «${title}»` : ""}: ${when}. ${C.place.long[lang]}.\n${S.slipQr.split(":")[0].replace(/(este código|this code|questo codice)/i, () => url)}.${quest ? ` ${S.slipQuest}` : ""}`;
  return shell(lang, S.slipH, "slip", `<div class="pr-screen" lang="${esc(adminLang)}"><p>${esc(t.slipHint)}</p>${local ? `<p class="pr-warn" role="note">${esc(t.warnLocal)}</p>` : ""}<p><label for="slip-msg">${esc(t.slipCopy)}</label></p><textarea id="slip-msg" readonly rows="4" lang="${lang}">${esc(msg)}</textarea><p><a href="${esc(backHref)}">${esc(t.backDay)}</a></p></div>
<main id="main" class="pr-slip"><div><p class="pr-lab">${esc(orgFor(lang).group)}</p><h1>${esc(S.slipH)}</h1><p class="pr-slip-when">${esc(when)}</p><p>${esc(C.place.long[lang])}</p>${title ? `<p>${esc(title)}</p>` : ""}</div><div class="pr-code">${qrSvg(url, S.slipH)}</div><p class="pr-slip-note">${esc(S.slipQr)}${quest ? ` ${esc(S.slipQuest)}` : ""}</p></main>`);
}

const isLocal = (url) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(url).hostname);
// The page around a printed sheet: its own stylesheet, no script.
const shell = (lang, title, kind, body) => `<!doctype html>
<html lang="${esc(LANG_REGISTRY[lang].htmlLang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/theme.css">
<link rel="stylesheet" href="/print.css">
</head>
<body class="pr-${kind}-page">
${body}
</body>
</html>`;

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
  const local = isLocal(url);
  const warn = [local ? t.warnLocal : "", reg.activeIds.includes(view.id) ? "" : t.warnClosed].filter(Boolean).map((w) => `<p class="pr-warn" role="note">${esc(w)}</p>`).join("");
  return shell(lang, R.title, kind, `<div class="pr-screen" lang="${esc(adminLang)}"><p>${esc(t.hint)}</p><p>${esc(t.leads)}<a href="${esc(url)}">${esc(url)}</a></p>${warn}<p><a href="${esc(backHref)}">${esc(t.back)}</a></p></div>
${kind === "cards" ? cards : poster}`);
}
