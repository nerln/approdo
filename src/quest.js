// The bridge to a questionnaire tool. Approdo knows nothing about questionnaires and the tool knows nothing about bookings: between the
// two there is only an address, written by the researcher for each study, with two optional placeholders:
//   {code}  a random participant code made here, the same one every time for the same booking and never given twice in a study
//   {lang}  the language of the booking: es, en or it
// Without {code} everybody gets the same address and nothing links a booking to the answers. With {code} the answers are pseudonymous
// (not anonymous) while the booking exists: the privacy page says so by itself (see privacyPage in src/pages.js).
export const QUEST_WHEN = ["booked", "attended"]; // on the booking page and in the confirmation, or after the researcher marks "attended"
export const QUEST_SHAPES = { A123: [1, 3], AB1234: [2, 4] }; // letters, digits
export const QUEST_MAX = 500;
const LOCAL = new Set(["127.0.0.1", "localhost", "[::1]"]);

export const questHasCode = (q) => !!q && q.url.includes("{code}");
// Is there, or can there be, a booking of this study with a code? Also after the address was changed or removed, while such a booking
// exists (view.coded: see getRegistry in src/db.js). The privacy page and the consent sheet depend on it.
export const hasCodes = (view) => !!view && (questHasCode(view.quest) || view.coded === true);
export const fillQuest = (url, code, lang) => url.replaceAll("{code}", encodeURIComponent(code)).replaceAll("{lang}", encodeURIComponent(lang));

// The address as typed when it can be used, or null: https anywhere, http only for the lab's own computer, no user name or password in
// it, no other placeholder, and the placeholders only after the host.
export function questUrl(raw) {
  // An address copied from a browser has the braces written as %7B and %7D.
  const url = String(raw ?? "").trim().replace(/%7b(code|lang)%7d/gi, (_, k) => `{${k.toLowerCase()}}`);
  if (!url || url.length > QUEST_MAX || /[\s"'<>\\`\p{Cc}\p{Cf}]/u.test(url)) return null;
  if (/[{}]/.test(url.replaceAll("{code}", "").replaceAll("{lang}", ""))) return null;
  if (!/^https?:\/\/[^/?#{}]+(?:[/?#]|$)/i.test(url)) return null;
  let u;
  try { u = new URL(fillQuest(url, "A123", "en")); } catch { return null; }
  if (u.username || u.password) return null;
  if (u.protocol === "http:" && !LOCAL.has(u.hostname)) return null;
  return url;
}
// An address of the lab's own computer opens only there: it stays in the dashboard and is never shown or sent to a participant.
export const questIsLocal = (q) => LOCAL.has(new URL(fillQuest(q.url, "A123", "en")).hostname);

// The hosts of the questionnaires people are sent to, each once: the privacy page names them. Not the lab's own computer, nor an archived study.
export const questHosts = (reg) => [...new Set(reg.studies.filter((x) => x.quest && !x.archived && !questIsLocal(x.quest)).map((x) => new URL(fillQuest(x.quest.url, "A123", "en")).host))];

// What is stored with the study, from any source; undefined when there is no usable address.
export function parseQuest(o) {
  if (!o || typeof o !== "object") return undefined;
  const url = questUrl(o.url);
  if (!url) return undefined;
  return { url, when: QUEST_WHEN.includes(o.when) ? o.when : "booked", shape: Object.hasOwn(QUEST_SHAPES, o.shape) ? o.shape : "A123" };
}

// A random code of the given shape, every one equally likely.
export function randomCode(shape) {
  const below = (n) => { const a = new Uint32Array(1), top = 2 ** 32 - (2 ** 32 % n); do crypto.getRandomValues(a); while (a[0] >= top); return a[0] % n; };
  const [letters, digits] = QUEST_SHAPES[shape] || QUEST_SHAPES.A123;
  let s = "";
  for (let i = 0; i < letters; i++) s += String.fromCharCode(65 + below(26));
  for (let i = 0; i < digits; i++) s += below(10);
  return s;
}
