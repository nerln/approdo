# Studies in the dashboard: creating and editing a study

*Italiano: [../studi.md](../studi.md)*

From the **Studies** section of the dashboard (`/admin?s=studies`) you manage the studies without touching `site.config.js` and
without publishing the site again: the texts of the booking page, the health declarations of the form, a participant target.
Everything you write is **plain text**: tags, links and special line breaks are not interpreted, on any page.

## Where the studies come from, and what the first save does

- **Before any save** the `studies` table is empty and the studies of the site are those of `site.config.js` (Study 1, and Study 2
  if `twoStudies` is `true`), with the texts and declarations of the configuration, and the active study is the one chosen in the
  dashboard. The Studies section already shows them as editable, and **looking at it changes nothing**.
- The **first save** of a study (even just "Archive this study", "Restore this study" or "New study") writes into the table **all**
  the studies of the configuration, with the identifiers `study1` and `study2` (so the bookings already made keep matching), the
  declarations of the configuration, no target and **no text**: the texts remain those of the configuration and of the site, which
  the page keeps showing as they are, without cutting them or changing their characters; then it applies the change. **A row keeps
  only what differs from the default text.** Saving a study, or its consent form, without changing anything changes nothing: neither
  the booking page in any language, nor the conditions and privacy pages, nor the e-mails, the calendar file, the bookings CSV or
  the sheet to print (a test checks this on every configuration of the repository). A refused save (text too long, invalid target)
  writes nothing, not even the copy of the studies.
- **From then on the table is the source**: the booking page of the active study shows the texts of the study, its declarations
  decide which tick boxes appear and which checks the server makes, and the "Several studies" card of the home page lists the public
  studies with their title and the words "Slots open now." / "Later on." / "Already finished." (only if there are at least two: see
  [Public list of studies](#public-list-of-studies-publicstate)). The studies of the configuration are no longer read: changing
  `twoStudies`, `declarations` or `texts` in `site.config.js` no longer changes studies already saved.
- A row of the table with invalid JSON is ignored (the study is treated as absent).

## Creating and editing a study

1. **New study** creates a draft that shows the general default texts (those of the first study, which do not speak of a "second"
   study; the draft keeps no copy of them) and has an identifier made of `s` plus 10 random characters. It is called "Untitled study
   1", "Untitled study 2"... (the first free number). The draft is not active and **does not appear in the public list**: nobody sees
   it until you make it active or put it in the list.
2. In the edit form:
   - **Internal name** (at most 60 characters): only you see it, in the list, in the agenda, in the CSVs and in the booking notice
     you receive. **It cannot be the same as the name of another study that is not archived** (upper and lower case do not count):
     the save, or the restore of an archived study, is refused.
   - **Participant target**: a whole number from 1 to 9999, or empty (no target).
   - **Participants who took part outside the site**: a whole number from 0 to 9999, empty means 0. It is added to the completed
     ones in the progress.
   - **Declarations**: "epilepsy" and "vestibular disorders". Those that are on become required tick boxes on the booking form,
     lines in the list of requirements, and are checked by the server too, not only by the browser.
   - **How it appears in the public list of studies** (see below): "Not listed", "Coming later" or "Finished".
   - For **each language of the site**: public title (160 characters), short description and aim (1200), "what you will do" (2000)
     and the requirements, one per line (at most 20 lines of 300 characters). **Each field shows the text the public sees** (that of
     the study, otherwise that of the configuration or the default). If you leave it as it is, **no copy is saved**: the text is
     compared ignoring line breaks and surrounding spaces; if you change it, yours is saved; if you empty it or put the original
     back, it goes back to the default text. **The limits apply only to what is saved**: a default or configuration text longer
     than the limit gives no error (it is not saved) and the form field does not cut it. Under each field with a limit there is a
     line with the limit.
3. **Save study.** A text that is too long is not cut: the save is refused, **the page comes back with the same form filled with
   what you had written**, a warning at the top and the error next to the field (which says which field and which language). On a
   study that does not yet accept bookings there is also **Save and accept bookings**: it saves and adds it to the open studies in
   one go (the others stay open). After a save you return to the form (still `#studies-edit`) and the preview language stays the one
   chosen; the preview language links stay on the preview. **If the study has changed in the meantime** (in another tab, or by
   another request at the same time) the save writes nothing: every write compares the saved JSON with the one it read
   (`UPDATE ... WHERE id = ? AND data = ?`) and, if it differs, answers with the same form, with what you wrote still in it, and the
   message that the study changed while you were editing it. The same applies to Archive, Restore and the save of the consent form
   (Archive and Restore answer with a warning and change nothing).
4. Beside it there is the **preview** ("Preview of the booking page"): how the study part will appear on the booking page, with the
   last save, one language at a time (the links change the preview language). On the public page "What you will do" and the
   requirements come **after** the booking form, in the tabs beside it; in the preview they are shown together (a note says so).
5. **Accepts bookings: Yes / No.** At the top of the section, for each study that is not archived, there is a switch "Accepts
   bookings: Yes / No". The studies with "Yes" are the **open** ones: the public can book them and new bookings refer to them. There
   can be more than one at the same time (see below). **At least one study stays open**: the "No" of the last open study is
   disabled and the server refuses it.

## Several studies open together (a single calendar)

The settings say which studies are open in the setting `active_studies` (a JSON list of identifiers, in the `settings` table: no
schema change). **If it is missing**, the only open study is the one given by the setting `active_study`, as before: an updated site
behaves exactly as before until you touch a switch. Unknown or archived identifiers are ignored; if nothing valid is left it goes
back to the single study. The default study is the first, by position, among the open ones.

- **With one open study the public page is the usual one, character for character**: no extra step, no `study` field (a test compares
  the page with the one produced by the previous code).
- **With several open studies** the booking form starts with a first step **"Which study?"** (choice buttons, required; the steps
  become 1-4) and the page shows title, description, "What you will do", requirements and declarations of the chosen study. It works
  **without JavaScript**: next to each choice there is the link "Show this study" (`/?study=<id>`) and the server builds the page of
  that study (an unknown or closed `?study=` gives the default study). **With JavaScript** the choice changes texts and tick boxes
  without reloading the page (`public/booking.js`, which also knows the new first step for the automatic scrolling).
- **The booking**: the study comes from the form and is checked by the server against the set of open ones; a study that is not
  open, does not exist or is missing is refused with a clear message and the form comes back with what you had written. The study
  decides the required declarations (checked by the server). There is **only one** calendar: a slot takes one session, of any study,
  and a person has one live booking at a time. The rule "whoever has already come cannot book the same study again" applies **per
  study**.
- **E-mails and the notice to the researcher** name the study when there is more than one (as they already did).
- **Agenda overview**: the figure "Participants completed" and the progress block with its bar appear **once for each open study**
  (one row each), and the timeline of today and tomorrow shows the study of each session when more than one study is open.
- The consent sheet and the "Participation conditions" and "Privacy policy" pages do not change with the study chosen on the form
  (the declarations do).

## Public list of studies (`publicState`)

The "Several studies" card of the home page does not depend on position: each study has a `publicState` field, chosen in the form
("How it appears in the public list of studies") with a line of explanation:

- **Not listed** (`hidden`): the study does not appear. It is the state of every **new draft**.
- **Coming later** (`later`) and **Finished** (`done`): the study appears in the card with the words "Later on." or
  "Already finished."
- An **open** study (one that accepts bookings) always appears as "Slots open now.", whatever its state.

The card appears **only if there are at least two public studies** (the active one plus at least one put in the list); archived
studies never appear. The studies of the configuration (`study1`, `study2`) that nobody has touched reproduce the usual card: with
study 1 active, study 2 is "later"; with study 2 active, study 1 is "done"; and they keep doing so when you switch the active study
between the two, until you change a state by hand (a value equal to the one shown does not count as a change). With two studies of
the configuration without a title of their own, the text of the card stays the original one (`twoH`, `twoIntro`, `twoS1`, `twoS2`,
`twoNotice`); as soon as one has its own title, or there is another public study, the card is the "Several studies" one.

## The title of the study

If the active study has a **public title of its own** in a language, that title is also the title of the browser tab and of the link
preview (`og:title`, `twitter:title`), appears with "Study:" on the booking, confirmation and cancellation pages, and in the notice
you receive. The calendar event keeps the `studyName` of the configuration. A study without a title of its own produces the usual
pages. The bookings CSV and the notice also keep calling the studies as before ("1", "2", "Study 1") as long as they are those of
the configuration with their names: if you rename one or add another, they use the names.

Only the listed fields are saved: every other key of the form is discarded, and nothing you write becomes a key name, an address or
a header.

## Target and progress

With a target, at the top of the **Agenda** each open study shows "N of M participants", a bar, "Still booked for the coming days"
and how many participants are short of the target. In the list of studies you see the same numbers for each one.

**"Completed"** = bookings with status "Attended" plus the "Participants who took part outside the site" (you set them in the study
form or in the small form under the progress, which also has "+1"), **including those the site has already deleted**: the automatic
cleanup (at each request, at most once a minute) deletes bookings older than `bookingRetentionDays` days, but first the site adds
their counts to the `tallies` table, per study, **ISO week** (the date of the Monday) and status, in the same `db.batch` as the
deletion. The counts contain no names or e-mails and are never deleted; two cleanups at the same time do not count twice. Per week
and not per day, because a count per day kept for ever could identify a person (schema version 3: the daily counts of an existing
database are summed into the Monday of their week, only once and in a single `db.batch`).

## Archiving

A study is **never deleted**, because bookings and counts name it. It is **archived**: it disappears from the choices (it cannot be
made active and does not appear in the card of the home page) but its row, its bookings and its counts stay, and "Restore this
study" brings it back. **A study that accepts bookings cannot be archived**: if it is the only open one, open another study first;
if there are several, first stop the bookings of the one you want to archive (the message says so).

## Data and downloads

The **Data** section has three blocks, each saying in words whether it contains personal data: the summary per study and per week
(no names or e-mails), the bookings with names and e-mails (personal data, for your use: the site deletes them after
`bookingRetentionDays` days and you delete them from your computer at the end of the study), and the contacts who accepted
notifications. In the CSVs a name that starts with `=`, `+`, `-` or `@` is preceded by an apostrophe, so that a spreadsheet does not
run it as a formula.

The **summary** (page and CSV `summary`) has **one row per study and per week** with: booked (confirmed, or pending, with the session
not yet held), attended, no-show, cancelled and **unmarked** (confirmed slots already started that nobody marked "Attended" or
"No-show": they no longer count as booked), plus a **Total** row per study with the target. The CSV also has the study identifier
next to the name. The current bookings and the counts are read **with a single statement**, so that a cleanup passing between two
reads cannot count the same bookings twice. The summary has no names or e-mails, but **someone who knows who came in a given week
could still link a count to a person**: treat it with caution, especially for small studies. The files with names and e-mails say so
in their name: `bookings-with-personal-data-<date>.csv` and `contacts-with-personal-data-<date>.csv`. The file names follow the
dashboard language (in Italian `prenotazioni-con-dati-personali-<data>.csv` and `contatti-con-dati-personali-<data>.csv`; with
`adminLanguage: "es"` `reservas-con-datos-personales-<fecha>.csv` and `contactos-con-datos-personales-<fecha>.csv`; with
`legacyPaths: true` the Spanish dashboard keeps the original names `reservas` and `contactos`).

In the dashboard, "Export CSV with the names and e-mails of the bookings" in Settings says what it contains.

## The online questionnaire

Approdo does not make questionnaires. Each study can have **the address** of one made with another tool (Sestante, LimeSurvey, Qualtrics,
Google Forms...), and the site gives it to people who book at the right moment. It is in the form of the study, "Online questionnaire":

- **Address.** It starts with `https://`. It can contain two placeholders, both optional, after the name of the site: `{code}` becomes a
  participant code and `{lang}` the language of the booking (`es`, `en`, `it`). Examples: `https://example.org/survey?code={code}&lang={lang}`
  or, for a page made with Sestante, `https://example.org/page.html#code={code}&lang={lang}` (what comes after `#` does not reach the logs
  of whoever hosts the page).
- **When.** *When the booking is confirmed*: the link is on the booking page, in the confirmation e-mail and in the reminder. *After the
  session*: an e-mail goes out the first time you mark "Attended", once only, and the link appears on the booking page.
- **Shape of the code.** One letter and three digits (`K482`) or two letters and four digits (`QT4821`), better for people who answer from
  home. Codes are random and are never repeated in the same study, not even after the bookings are deleted.
- **An address of this computer** (`http://127.0.0.1:...` or `http://localhost:...`) stays in the panel of the day, to be opened in the lab:
  it never appears on a public page and is never sent by e-mail.
- **Addresses that get no links** (`noLinkDomains`) are told, at the confirmation, that the questionnaire is under "Manage my booking";
  after the session the link is not sent, and the dashboard says so.

In the panel of the day, under the booking, you find the link and the code: use the same code for the other data of the session. The form of
the study lists the codes already given, one per line and without names, to copy into your questionnaire tool so that it accepts only those.

**What changes for privacy.** Without `{code}` everybody gets the same address and nothing links a booking to the answers. With `{code}` the code is
in the booking, and you can tell whose answers they are: they are **pseudonymous, not anonymous**. The code is deleted with the booking,
`bookingRetentionDays` days after the slot, and only the list of used codes is left. **The e-mails stay, though**: the confirmation, the reminder and the
e-mail of after the session carry the personal link to the address of the person, and a copy is in the sent mail of the study's account until you delete it.
The built-in privacy text says both things by itself, and names the site of the questionnaire among the services used; if you wrote your own, the paragraph is added at the end. The built-in consent sheet says so too; if you
wrote the part about how the data are kept and it does not say that the answers are pseudonymous, the editor of the sheet warns you. If you take `{code}` out
of the address, these texts stay while there are bookings with a code. The CSV of the bookings does not contain the code, because that file stays on your
computer after the deletion.

## The informed consent sheet

Each study also has an editor of the **informed consent sheet**, to print and sign on paper, per language: see
[consenso.md](consenso.md).

## Things to know

- A booking keeps the identifier of the study (`study1`, `study2` or `s…`): "only one participation per study" applies per
  identifier.
- The "Participation conditions" and "Privacy policy" pages stay those of `site.config.js`: they do not depend on the study. If you
  change the declarations of a study, check that the conditions still say the right thing (see [testi.md](testi.md)).
- The default privacy notice contains a sentence about the counts per week; if your institution has its own text, add it (see
  [privacy.md](privacy.md)).
- The weeks of the dashboard (agenda): the button "Open Monday to Friday of this week" shows the dates; on Saturday and Sunday "this
  week" is the one that starts on Monday. The menu "Weeks to open (1, 2, 4 or 8)" says that these are weeks.
- With `node scripts/preview.mjs --now <ISO instant>` (an ISO date and time with its offset, for example
  `--now 2026-11-16T10:00:00+01:00`) the clock of the preview starts at that moment, and with `--demo` there are invented bookings: you can try attendance, cleanup and summary without
  waiting.
