# Configuration: `site.config.js` key by key

*Italiano: [../configurazione.md](../configurazione.md)*

The file `site.config.js`, in the main folder, is the only one you edit. It exports an object (`export default { ... }`) and imports
nothing. The site reads it when it starts, fills in the default values and checks everything: if something is wrong it stops with a
message that starts with `site.config.js:` and names the key. `node scripts/setup.mjs` and the tests
(`node scripts/test.mjs site.config.js --suite test-generic`) make the same check, so the error shows up before you publish.

The short table of all the keys is in the [README](../../README.md#configure-everything-in-siteconfigjs). Here are the details that
do not fit in the README.

## Identity and contacts

- **`brand`**: appears in the header of the pages, in the title of the browser tab and as the sender name of the e-mails. One or two
  words ("Lab Esempio").
- **`org`**: `group` (the research group) and `university` go into the public texts and the privacy notice; `unit` (the department)
  is added to the university, and is `""` if you do not want to show it; `signature` is the last line of every e-mail ("Lab
  Esempio, Università di Esempio"). Each of the four is a text (used for all languages) or an object with one text for each public
  language: `university: { it: "Università di Esempio", en: "Example University" }`. A language that is not public (for example the
  dashboard language) uses the text of the first language.
- **`responsible`**: the person that the privacy notice names as responsible for the data. Write a real first and last name only
  when the person knows and has agreed: the example has `Nome Cognome`.
- **`contactEmail`**: the "someone booked / cancelled" notices arrive at this address, and replies to the e-mails end up there (if
  you set the `REPLY_TO` property of the relay, see [posta.md](posta.md)). It does not appear on any public page. If you set the
  `ADMIN_EMAIL` variable on Cloudflare, the notices go to that address.
- **`baseUrl`** (optional, normally leave it out): the public address, with `https://` and without a final `/`. Without it, every
  link the site writes (e-mails, calendar file, Google Calendar link, preview tags, reminders) and the site name that the Turnstile
  check expects come from the address the request arrived with: the site works on the `workers.dev` address and on a domain of your
  own without being told. If you have your own domain and want the links to always be that one, write it here (or set the
  `BASE_URL` variable, which takes precedence): it is also safer, because a request with another address cannot make the site write
  links to that address ([SECURITY.md](../../SECURITY.md)).
- **`timeZone`**: the time zone of the lab, in IANA format (`Europe/Rome`, `Europe/Madrid`, `Europe/London`...). Days, times, notice
  period and reminders are local time of this zone; daylight saving time is handled automatically.

## Languages

- **`languages`**: the list of public languages, for example `["it", "en"]`. The first is the default (used when the browser says
  nothing; a browser that asks only for languages you do not offer gets English, if it is there, otherwise the first). Each listed
  language has: the language switch, the `hreflang` tags, the short address (`/it`, `/en`: handy for the QR code on the poster) and
  the e-mails in that language. The known languages are `es`, `en`, `it`. For each one you must write the texts of `place` and, if
  you use credits, of `hero.creditHtml`.
- **`adminLanguage`**: `"es"`, `"en"` or `"it"`. It changes only the `/admin` dashboard and the notices you receive, and applies
  until you choose another language in Settings > Admin language (that choice is saved in the database, setting `admin_lang`, and
  takes precedence). The dashboard language does not need to be one of the public `languages`.

## Sessions and times

- **`sessionMinutes`** is the duration the participant reads (pages, e-mails, length of the calendar event).
- **`slotMinutes`** is the calendar space that a booking takes: the session plus the pause before the next one. It cannot be smaller
  than `sessionMinutes` or larger than 720 (12 hours). A rule applied everywhere: two starts on the same day are at least
  `slotMinutes` apart; a time is not offered if another live booking starts less than `slotMinutes` from it.
- **`defaultTimes`**: the start times of a day you have just opened. Format `HH:MM` with any minutes (`09:00`, `13:45`, `10:20`), at
  most 12, without repetitions. They are sorted. Checks: two times closer than `slotMinutes` are an error (they would overlap); the
  last slot cannot end after midnight. The researcher can change the list from the dashboard (Settings): the one in the file is the
  starting point of a new site.
- **`minNoticeHours`** (12): the minimum hours of notice.
- **`shortNoticeMinutes`** (20): the notice when, from the dashboard, you grant the exception for a day. It is also the minimum
  notice of the "Available today" mode (who books today must do it at least that many minutes ahead): one number controls both.
- **`daysAhead`** (56): how many days ahead you can open days in the dashboard.
- **`flexDefaultUntil`** (`"17:00"`): the closing time that the "Available today" mode proposes.

Full examples are in the [README](../../README.md#example-1-50-minute-sessions-one-start-every-60-minutes).

## Place

`place` has three parts, each with one text for each configured language:

```js
place: {
  long:  { it: "Laboratorio ..., Dipartimento di ..., Università ..., Via ... 1, CAP Città", en: "Laboratory ..., ..., City, Italy" },
  short: { it: "Laboratorio ... · Città",  en: "Laboratory ... · City" },
  room:  { it: "laboratorio ...",          en: "laboratory ..." },
},
```

`long` is the full address (e-mail, calendar event, booking card); `short` is the label on the home page; `room` is what the long
sentences call the place ("Reply to the e-mail or ask us in person in the *Example laboratory*").

## Mail and data

- **`noLinkDomains`**: a list of domains, for example `["example.edu"]`, whose spam filters remove messages with links. To a person
  with an address in those domains (or in a subdomain of them: `example.edu` also covers `studenti.example.edu`) the site sends an
  e-mail with a six-digit code and no link. The `NOLINK_DOMAINS` variable on Cloudflare (domains separated by commas) replaces this
  key entirely.
- **`bookingRetentionDays`** (30) and **`contactMonths`** (24): see [privacy.md](privacy.md). If you change them, the sentences of
  the privacy notice that name them change too.

- **`usageCount`** (`true`): the anonymous usage count. `true`: once a day the installation sends the author of Approdo a report
  with a random identifier, the version and the number of sessions with attendance (no site address, lab name, participant data or
  language). `false`: nothing is ever sent. A value other than `true` or `false` stops the loading with a clear error. What is sent
  and why: [privacy.md](privacy.md), section "The anonymous usage count". The dashboard (Settings) says whether it is on and when
  the last attempt to send was made.

## Photo of the home page

```js
hero: {
  image: null,              // no photo (default); or a file inside public/, for example "/foto.webp"
  width: 1040, height: 551, // its size in pixels (they matter only with a photo)
  ogImage: null,            // 1200x630 for link previews (file in public/), or null
  creditHtml: { it: 'Foto: <a href="https://...">Autore</a>, CC BY-SA 4.0', en: '...' }, // or null
},
```

Without a photo (`image: null`) the home page shows the line drawing chosen by `hero.art` (`"contour"`, default) next to the title,
the summary and the booking button. To use your own photo, copy it into `public/` (better as `.webp`, a few tens of kilobytes), then
write the path and the size. `image` and `ogImage` are local paths that start with a single `/` and have only letters, digits, `.`,
`-`, `_` and `/` (no spaces, no `..`, no web addresses): a different value stops the site when it starts. If the photo has a license
that requires a credit, write it in `creditHtml`: it is your HTML and is not rewritten. The photo included in the template (a
headset) requires the credit that you find already written in the example.

## Look: colour and drawing

- `accent`: a colour written `#rrggbb` (default `"#246b5c"`, a petrol green). It colours rules, bars and selected states of the
  public pages and of the dashboard. The site serves it as the stylesheet `/theme.css` (no inline styles), with a readable variant
  for the light theme and one for the dark theme, and a text colour calculated for contrast. A value other than `#rrggbb` stops the
  loading with a clear error. `node scripts/check-contrast.mjs "#rrggbb"` checks the contrasts with your colour.
- `palette`: `"paper"` (default) or `"theatre"`. `"paper"` is warm paper with blue-green ink. `"theatre"` is for a lab whose study
  and posters have a dark red, stage identity: cream paper, warm black ink for texts and headings (no green tint), your `accent` for
  the active items. On the home page a full-width band in the `accent` colour, with a soft light in the middle like a curtain under
  a spotlight, holds title, introduction, facts and button in cream text, with the photo beside them (below, on a phone) placed
  directly on the band: the photo must be a transparent cut-out. The band is the same in the light and in the dark theme; the text
  becomes dark if `accent` is a light colour. The dashboard uses the same inks and the same paper. Everything goes through
  `/theme.css` and a class on the `body` element. `node scripts/check-contrast.mjs "#rrggbb"` also checks this palette.
- `hero.art`: the drawing on the home page. `"contour"` (default) shows a line drawing, or your photo (`hero.image`) with its
  credit; `"hologram"` draws over the photo the decorative holographic menu with its one-time animation (it uses its own red
  palette).

## One study or two, declarations, privacy review

These optional keys adapt the site to the study. They all have a default value.

- **`twoStudies`** (`true`): `true` presents two studies run one after the other with the same application ("Two studies" card on
  the home page; switch of the active study in the dashboard, in Settings; "Study 1/2" next to each booking and in the notices you
  receive). `false`: a single study. The card and the switch are gone, the texts are always those of `study1` (even if "study 2" is
  left in the database) and no study is named in the dashboard or in the e-mails.
- **`declarations.epilepsy`** (`true`): the tick box "I do not have epilepsy and have never had it". `false`: no box, the server does
  not check it, the line disappears from the requirements, the conditions and the privacy notice.
- **`declarations.vestibular`** (`"study2"`): the declaration about vestibular disorders. `"study2"` asks it only of people who book
  the second study (if `twoStudies` is `false` it is never asked); `"always"` asks everyone; `"never"` does not ask it and does not
  mention it anywhere.
- **`privacyReviewed`** (`false`): see "Privacy" below.
- **`legacyPaths`** (`false`): the addresses of the pages. The Spanish pages use `/condiciones`, `/privacidad`, `/reservar`,
  `/gestionar`, `/baja`; the other languages `/terms`, `/privacy`, `/book`, `/manage`, `/unsubscribe` (links, form actions, address
  to unsubscribe in the invitation, name of the calendar file `booking.ics`). Both sets always work: an old link does not break.
  With `true` the Spanish addresses are used in every language.
- **`studyName`**: what the study is called in the site sentences that are not in `texts`: the e-mail subjects ("Confirm your slot:
  *research study*"), the title of the calendar event, the invitation and the subjects of the messages you prepare from the
  dashboard. One text for all languages or one per language (`{ it: "studio sulla lettura", en: "reading study", es: "estudio sobre
  la lectura" }`; a missing language uses the generic name). It must fit after "un / uno" in Italian, "un" in Spanish, "a / an" in
  English: the site chooses the article. Default: "studio di ricerca", "research study", "estudio de investigación".
- **`minAdminPasswordLength`** (`16`): the minimum length of `ADMIN_PASSWORD`. A shorter password counts as not set: `/admin` stays
  closed and the page says how many characters are needed. Do not lower it on a real site.

The tick boxes and the requirement lines depend on the declarations that are on: if you switch them off, also check the sentences
that name them in the texts you have rewritten (`study1.reqs`, `terms`, `privacy`).

## Privacy: `privacyReviewed`

The included privacy notice and conditions are a starting text, written in general terms. As long as `privacyReviewed` is `false`
(the default): the "Setup" list of the dashboard has a "To do" line that says to have the notice reviewed by your institution's data
protection office, and `node scripts/setup.mjs` prints a warning. When the notice has been reviewed (and the study texts have been
rewritten, [testi.md](testi.md)), write `privacyReviewed: true`: the line disappears. It changes no text of the site: it is a
reminder.

## Rewriting the public texts: `texts`

The site has a collection of texts for each language in `src/i18n.js`. To change a sentence you do not touch `src/`: you write in
`texts`, first the language, then the key of the text. Two forms are valid, also mixed:

```js
texts: {
  it: {
    "study1.lead": "Durante la sessione proverai ...",          // path with a dot
    study1: { does: "Resterai seduto e svolgerai alcuni compiti." }, // nested object
    help: "Per dubbi scrivi a Nome Cognome.",
  },
},
```

Rules that the check applies:

- A key that **does not exist** stops the site when it starts with `unknown text "..."`, so a typo does not go unnoticed. You find
  the right name by searching for the sentence in the block of the language (`it`) in `src/i18n.js`.
- A simple text is replaced with a text. A list (for example `study1.reqs`, the requirements, or `rights`) is replaced with a list
  of texts.
- Some keys are really functions that build a sentence with some values (for example `pendingP1`, which receives the e-mail
  address). For those you write a text with `{0}`, `{1}`... in place of the values:
  `pendingP1: "Abbiamo scritto a <strong>{0}</strong>."`.
- The "Participation conditions" and "Privacy policy" pages (`terms`, `privacy`) are HTML written by hand in the key: you can replace
  them entirely. The sentences that change when bookings are confirmed immediately are in `privacyInstant` (a list of pairs:
  sentence for confirmation by e-mail, sentence for immediate confirmation): if you rewrite `privacy`, check that one too.
- The e-mails and the dashboard have their sentences in the files `src/mail.js` and `src/admin_texts.js` and are **not** rewritten
  from `texts`: they use the names and numbers of the configuration (signature, place, duration, notice) and the name of the study
  (`studyName`).

### What to always rewrite

The starting texts are generic: they speak of "a research study" (or whatever you call it in `studyName`), of an individual session
in the laboratory, with no requirements. They describe your study correctly only if you rewrite them. The exact list of the keys
that describe the study, with a block to copy and fill in, is in [testi.md](testi.md). Then open the site with
`node scripts/preview.mjs`, in every language, and read every page again as a participant would.

## Frequent errors

| Message (after `site.config.js:`) | What to do |
|---|---|
| `slotMinutes (40) must be at least sessionMinutes (50)` | `slotMinutes` must be raised to at least `sessionMinutes` |
| `defaultTimes: 10:00 and 10:30 are closer than slotMinutes` | Space the times at least `slotMinutes` minutes apart |
| `defaultTimes: "9:00" is not a time in HH:MM format` | Write `"09:00"`, with two digits |
| `unknown language "fr" in languages` | The possible languages are `es`, `en`, `it` |
| `place.long.en must be a non-empty text` | The text of that language is missing in `place` (or in `hero.creditHtml`) |
| `unknown key "..."` | A typo in the name of a top-level key |
| `unknown text "study1.lede"` | A typo in `texts`: find the right key in `src/i18n.js` |
| `the text key "..." contains "__proto__", which is not allowed` | A key of `texts` contains `__proto__`, `constructor` or `prototype`: they are not texts, choose the real key |
| `texts.es: "es" is not in languages` | You wrote texts for a language the site does not offer: add it to `languages` or delete that block |
| `hero.image must be null (no photo) or a local path inside public/ ...` | The path must be like `/foto.webp`, without spaces, `..` or web addresses |
| `slotMinutes must be a whole number between 1 and 720` | A slot cannot last more than 12 hours |
| `declarations.vestibular must be "study2", "always" or "never"` | Write one of the three values, in quotes |
| `timeZone "Roma" is not an IANA time zone` | Use `Europe/Rome` |
