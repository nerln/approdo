# Study texts: what to rewrite for your study

*Italiano: [../testi.md](../testi.md)*

The starting public texts (`src/i18n.js`) are generic: they speak of "a research study" (the name is `studyName` in
`site.config.js`), of an individual session in the laboratory, with no requirements. The parts that depend on the lab (names, place,
duration, signature, name of the study) already come from the configuration; **the parts that describe what the person does do
not**, and you must rewrite them in `texts` of `site.config.js`. (A configuration with two studies one after the other, a photo and
the health declarations can be switched back on with the commented block at the bottom of `config/example-lab.config.js`.) How
`texts` works (paths with a dot, nested objects, functions with `{0}`): [configurazione.md](configurazione.md).

Golden rule: **do not invent legal text**. The participation conditions and the privacy notice are written, or at least reviewed, by
your institution's data protection office. When the notice has been reviewed, write `privacyReviewed: true`.

## The keys that describe the study

Unless stated otherwise, the key exists in every language and is rewritten for every language you offer.

| Key | Where it appears | What it describes |
|---|---|---|
| `title`, `desc`, `ogDesc` | title of the browser tab, description for search engines, link preview | what study it is ("Take part in a research study": the name comes from `studyName`) |
| `lead` | sentence under the title | the aim, in one line |
| `study1.lead`, `study1.does`, `study1.reqs` | home page: introduction, "What you will do", "Requirements" | the study (with `twoStudies: false` it is the only one seen) |
| `study2.lead`, `study2.does`, `study2.reqs` | as above, for the second study | only if `twoStudies` is `true` |
| `twoH`, `twoIntro`, `twoS1`, `twoS2`, `twoNow`, `twoLater`, `twoDone`, `twoNotice` | the "Two studies" card | only if `twoStudies` is `true` (with `false` there is no card) |
| `reqEpilepsy`, `reqVestibular` | requirement lines, added by `declarations` | health requirements (switch off with `declarations`) |
| `noepi`, `vest`, `err.noepi`, `err.vest` | declaration boxes of the form and error messages | health declarations (switch off with `declarations`) |
| `rights` | the "Your data and your rights" card (list) | voluntary taking part, payment, photos and video, consent, where the data is |
| `futureL`, `futureNote`, `futureNoteInstant` | optional box "Tell me by email about future studies" | the list for future studies and how long the e-mail is kept |
| `termsVision`, `termsEpilepsy`, `termsVestibularStudy2`, `termsVestibularAlways` | lines of "Who can take part" in the conditions | who can take part |
| `termsMaterials` | a sentence in the conditions, after the session length (empty to start with: it does not appear) | the language of the application and of the questionnaires, or anything about the material |
| `termsTitle`, `termsDesc`, `terms` | "Participation conditions" page | all the text of the conditions |
| `privDecl` | sentence of the privacy notice that names the health declarations | follows `declarations`: if you rewrite `privacy` entirely you do not need it |
| `privacyTitle`, `privacyDesc`, `privacy`, `privacyInstant` | "Privacy policy" page | data processing: purposes, bases, retention, services used |
| `inviteSubject`, `invitePitch` | the invitation you prepare from the dashboard for future studies | how you present the study to someone who does not know it |
| `factLangText` | not shown by any page of the template | leave it empty |

The sentences of the privacy notice that depend on how bookings are confirmed (by e-mail or immediately) are in `privacyInstant`: it
is a list of pairs "sentence for confirmation by e-mail", "sentence for immediate confirmation". If you rewrite `privacy`, rewrite
those too.

### The placeholders inside `terms` and `privacy`

`terms` and `privacy` are HTML written in the key. Inside you can use:

- `{home}` and `{baja}`: the addresses of the home page and of the page to unsubscribe from notices, already right for the language;
- `{reqs}` (only in `terms`): the lines of the "Who can take part" list, built from `termsVision` and the declarations that are on;
- `{materials}` (only in `terms`): the sentence `termsMaterials`, with a space before it, or nothing if it is empty;
- `{decl}` (only in `privacy`): the sentence about the health declarations, or nothing if there are none.

If you write `terms` or `privacy` entirely you can use none of these, and do without `termsVision`, `privDecl` and the like. The
text you write is not modified, so putting the right names in it is your job too (`{home}` is for the links).

## What you do NOT rewrite from `texts`

The e-mails to participants, the calendar event and the dashboard have their texts in `src/mail.js` and `src/admin_texts.js`, not in
`texts`. The dashboard has three complete sets of texts (`es`, `en`, `it`, all with the same structure): the person who runs the
site chooses the one in use in Settings, and the same words are used in the e-mails they receive, in the CSVs and in the consent
sheet. The Spanish text is not changed from `texts`; a new dashboard language needs a complete set in `src/admin_texts.js` and the
language in `ADMIN_LANGS` in `src/config.js`. The e-mails and the dashboard use the names and numbers of the configuration
(signature, place, duration, notice) and the name of the study: the e-mail subjects, the title of the calendar event and the subject
of the messages you prepare from the dashboard say "research study" (in Italian "studio di ricerca", in Spanish "estudio de
investigación") until you write yours in `studyName` (for example `studyName: { it: "studio sulla lettura", en: "reading study" }`).
The other sentences of those messages cannot be changed from `texts`.

## A block to copy

Paste this block in place of `texts` in `site.config.js` (one language for each language in `languages`: remove the one you do not
offer), then replace every sentence in quotes. The block below is for a site in English and Spanish. All the keys here exist: if you
write one that does not exist, the site stops when it starts and names it. The lines `reqEpilepsy`, `reqVestibular`, `noepi`, `vest`
are needed only if the declarations are on; `study2` and the `two*` keys only with `twoStudies: true`.

```js
texts: {
  en: {
    title: "TO REWRITE: title, for example “Take part in a study on reading on screen”",
    desc: "TO REWRITE: two sentences for search engines.",
    ogDesc: "TO REWRITE: one sentence for link previews.",
    lead: "TO REWRITE: the aim of the study in one line.",
    study1: {
      lead: "TO REWRITE: what the person will do and why. This is a research study of the Lab Esempio group.",
      does: "TO REWRITE: the session step by step, and whether previous experience is needed.",
      reqs: ["TO REWRITE: one requirement per line, for example “Have normal vision, with glasses or contact lenses if you wear them.”"],
    },
    reqEpilepsy: "TO REWRITE: health requirement (only with declarations.epilepsy: true).",
    reqVestibular: "TO REWRITE: health requirement (only with a vestibular declaration on).",
    noepi: "TO REWRITE: the declaration the person ticks (only with declarations.epilepsy: true).",
    vest: "TO REWRITE: the declaration the person ticks (only with a vestibular declaration on).",
    rights: [
      "TO REWRITE: voluntary taking part and payment.",
      "TO REWRITE: how the study data is kept and who uses it.",
      "TO REWRITE: photos, videos, consent.",
    ],
    termsVision: "TO REWRITE: for example “With normal or corrected vision.”",
    termsMaterials: "TO REWRITE or leave empty: for example “The application and the questionnaires are in English.”",
    inviteSubject: "TO REWRITE: subject of the invitation to future studies.",
    invitePitch: "TO REWRITE: the text of the invitation, in a few sentences.",
    // terms and privacy: copy them from src/i18n.js ("en" block), rewrite them with the data protection office and paste them here:
    // terms: `<h1>...</h1> ... <ul>{reqs}</ul> ... <p><a href="{home}">Back to the start</a></p>`,
    // privacy: `<h1>...</h1> ... <p><a href="{baja}">unsubscribe page</a></p> ... <p><a href="{home}">Back to the start</a></p>`,
  },
  es: {
    title: "POR REESCRIBIR: título, por ejemplo «Participa en un estudio sobre la lectura en pantalla»",
    desc: "POR REESCRIBIR: dos frases para los buscadores.",
    ogDesc: "POR REESCRIBIR: una frase para la vista previa de los enlaces.",
    lead: "POR REESCRIBIR: el objetivo del estudio en una línea.",
    study1: {
      lead: "POR REESCRIBIR: qué hará la persona y para qué. Es un estudio de investigación del grupo Lab Esempio.",
      does: "POR REESCRIBIR: la sesión paso a paso, y si hace falta experiencia previa.",
      reqs: ["POR REESCRIBIR: un requisito por línea, por ejemplo «Ver con normalidad, con gafas o lentillas si las usas.»"],
    },
    reqEpilepsy: "POR REESCRIBIR: requisito de salud (solo con declarations.epilepsy: true).",
    reqVestibular: "POR REESCRIBIR: requisito de salud (solo con una declaración vestibular activada).",
    noepi: "POR REESCRIBIR: la declaración que marca la persona (solo con declarations.epilepsy: true).",
    vest: "POR REESCRIBIR: la declaración que marca la persona (solo con una declaración vestibular activada).",
    rights: [
      "POR REESCRIBIR: participación voluntaria y pago.",
      "POR REESCRIBIR: cómo se guardan los datos del estudio y quién los usa.",
      "POR REESCRIBIR: fotos, vídeos, consentimiento.",
    ],
    termsVision: "POR REESCRIBIR: por ejemplo «Personas con visión normal o corregida.»",
    termsMaterials: "POR REESCRIBIR o déjalo vacío: por ejemplo «La aplicación y los cuestionarios están en español.»",
    inviteSubject: "POR REESCRIBIR: asunto de la invitación a los próximos estudios.",
    invitePitch: "POR REESCRIBIR: el texto de la invitación, en pocas frases.",
    // terms y privacy: cópialos de src/i18n.js (bloque "es"), reescríbelos con la oficina de protección de datos y pégalos aquí:
    // terms: `<h1>...</h1> ... <ul>{reqs}</ul> ... <p><a href="{home}">Volver al inicio</a></p>`,
    // privacy: `<h1>...</h1> ... <p><a href="{baja}">página para darse de baja</a></p> ... <p><a href="{home}">Volver al inicio</a></p>`,
  },
},
```

The tests load the Italian and English block of the Italian guide (`test-generic/docs.test.mjs`): if one day a key changes name, the
test reports it. After filling it in: `node scripts/preview.mjs`, and read every page in every language as a participant would;
then `node scripts/test.mjs site.config.js --suite test-generic`.
