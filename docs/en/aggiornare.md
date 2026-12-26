# Updating the site

*Italiano: [../aggiornare.md](../aggiornare.md)*

Updating means: get the new code and publish again. The database updates itself, at the first visit after you publish (section 3:
there is no migration to run). Your passwords (on Cloudflare) and your `site.config.js` do not change.

If the site runs on your own server (folder `server/`), you update it in another way: make a backup, put the new code in place of
the old one and restart the service. The database updates itself, at the first visit. The steps are in [server.md](../server.md).

If you have an AI assistant, you can write to it: "Read AGENTS.md, section Updating, and update the site". Below are the same
steps, by hand.

## What changes from one version to the next

- **0.7.2.** Coming from 0.7.1 there is no database step. On Cloudflare `wrangler.jsonc` has a new line, `triggers`: if you use your own file, copy it, because every night it
  deletes expired data. A slot that has started can no longer be cancelled: mark it Attended or No-show. On your own server, `BACKUP_KEEP_DAYS=30` removes old copies.
- **0.7.1.** Coming from 0.7.0 there is no database step. The built-in privacy text changes by itself: with the e-mails off it no longer speaks of sent e-mails, and if a study has an online
  questionnaire it names the site it is on. If you wrote your own text, check it yourself.
- **0.7.0.** The database moves by itself to version 4 of the schema, at the first visit: three more columns in the bookings and a table for the questionnaire
  codes. There is no command to run; before you update a site with real bookings, make a copy of the database all the same with
  `npx wrangler d1 export <database-name> --remote --output copy.sql` (the file holds names and e-mails: delete it when you no longer need it). What changes by itself:
  - *Built-in privacy text.* It no longer says for how many years the study data are kept, nor that they may be published: it refers to the consent sheet. On
    your own server it no longer names Cloudflare and Google. If you wrote your own text in `texts`, yours stays.
  - *Dashboard.* With the e-mails off there is no box for a message when you cancel: there is a link with the message already written.
  - The rest (booking for someone, moving, questionnaire, poster) appears in the dashboard and changes nothing until you use it.
- **0.6.0.** Coming from 0.5.0 there is no database step: the schema does not change and there is no migration. Two things change
  by themselves on the public page, without you touching a setting. *Calendar.* The booking form has a month calendar to choose the
  day: days with free slots are buttons, the others do nothing; tapping a day shows its times. If there are open days in more than
  one month, two arrows move from one month to the other. Without JavaScript the calendar does not appear and the days are listed
  as before. The new texts (`calLabel`, `calPrev`, `calNext`, `calDay`, `calChosen`, `calShown`) are in `src/i18n.js` in the three
  languages and can be changed in `texts` like the others.
  *Scrolling.* `public/booking.js` is rewritten: at each time you choose, the page goes to the first step that is not complete; when
  you tick the last box it brings the button into view; and it does not move while you use the arrow keys or type. There is nothing
  to configure for this.
- **0.5.0.** Coming from 0.4.0 there is no database step: the schema does not change and there is no migration. Two things change by
  themselves, without you touching a setting: the booking form scrolls to the next step, and the Agenda has the new overview. The
  rest behaves as before until you change a setting. What changes on screen:
  - *Agenda.* At the top there is a new overview: four figures, "Needs attention", today and tomorrow, the progress. Each day of the
    calendar has a tick box: you tick several days and open or close them with one button (up to 60). The key of the calendar has
    changed.
  - *Studies.* In place of "Activate this study" there is a switch "Accepts bookings: Yes / No" for each study. The study that was
    active stays the only open one, and the public page is the same as before. With more than one open study the form starts with
    "Which study?". An open study cannot be archived.
  - *Admin language.* In Settings there is the choice between Spanish, English and Italian. Until you choose, `adminLanguage` of
    `site.config.js` applies, and it can now also be `"en"`. The choice is in the `settings` table (key `admin_lang`).
  - *Public page.* The form scrolls by itself to the next step (`public/booking.js`; without the script the form works as before).
  - *Your own server.* There is the `server/` folder, with instructions in [server.md](../server.md). If you use Cloudflare you do
    not have to do anything.
- **0.4.0: the daily break.** In the dashboard, in Settings, there is a section "Break (for example lunch)": you write "from" and
  "until" and save. In that interval the site offers no slot, on any day: neither on days already open nor in "Available today",
  which resumes as soon as the break ends. Bookings already made inside the break stay as they were. There is nothing to configure
  for this: it starts switched off, and you remove it from the same panel.
- **0.4.0, license: the citation.** The license has one more condition than the standard text: a publication, thesis or report on a
  study that used Approdo cites it, as shown in `CITATION.cff`.
- **0.3.0: the license asks for credit.** From this version the code is under the Attribution Assurance License (`LICENSE`, short
  name AAL, approved by the Open Source Initiative): the BSD terms plus one condition, a visible credit to the author. On the site
  it is the line "Made with Approdo by nerln" at the bottom of the public pages, with a link to the product site: it stays visible.
  You can change its style. `texts.<language>.madeWith` and `madeBy` in `site.config.js` can no longer be changed. The line now
  also names the author. New in the dashboard: each study has a number "Participants who took part outside the site", which you set
  by hand and which is added to the progress. There is nothing to configure for this.
- **0.2.0: the anonymous usage count.** After the update the site, once a day, sends the author of Approdo a report with a random
  identifier, the version and the number of sessions with attendance (nothing else). It is on by default, even if your
  `site.config.js` does not have the key `usageCount`. If you do not want it, write `usageCount: false` before you publish. Details:
  [privacy.md](privacy.md). The credit line at the bottom of the pages now leads to the product site. `wrangler.jsonc` has one more
  line, `"compatibility_flags": ["global_fetch_strictly_public"]`: without it, Cloudflare refuses the report with error 1042. If
  your `wrangler.jsonc` is modified (name, `database_id`), keep your changes and add that line.

## 1. Get the new code

If you cloned the template from GitHub:

```
git status                      # must be clean, or with only site.config.js and wrangler.jsonc modified
git pull
```

If you copied the repository and keep it in a repository of your own, add the original once as `upstream` and pull from there
(`git remote add upstream <indirizzo-del-modello>`, where the placeholder is the address of the template, then
`git pull upstream main`). If Git reports a conflict, it is almost always in `site.config.js` (you changed a value that the template
rewrote or commented in another way): keep your values and the new keys of the template. A new key always has a default value, so
your file keeps working; the comments of the new `site.config.js` say what it does.

## 2. Check your configuration

```
node scripts/test.mjs site.config.js --suite test-generic
```

It must end with `OK: test-generic against site.config.js`. If it stops with a message that starts with `site.config.js:`, the new
version checks something more: fix the value it names ([configurazione.md](configurazione.md)). If a test fails, **do not**
publish: read which one and ask.

## 3. The database updates itself

The site creates and updates its tables by itself: at the first request after each start, `src/migrate.js` (the function
`ensureSchema`) reads the row `schema_version` from the `settings` table. If the database is empty (Wrangler's automatic creation
happens only while you publish, which is why migrations "before publishing" could not work on a fresh clone) it runs the whole
schema in one go; if the version is lower than the version of the code, it runs the missing upgrades; then it asks no more
questions for as long as that instance lives. All the statements can be repeated (`CREATE ... IF NOT EXISTS`, `INSERT OR IGNORE`,
`ADD COLUMN` that ignores "the column is already there"), so two first requests together, or two instances that cross, do no
damage. You do not have to run anything, neither before nor after `wrangler deploy`.

**A database created before this version.** Databases made with the old migrations (`0001`...`0005`, with Wrangler's
`d1_migrations` table) do not have the `schema_version` row: at the first visit the site adds it, creates the missing tables
(`mail_log`, `contacts`), adds the columns `lang` and `verified_at` of `bookings` if they are not there (and marks as verified the
bookings confirmed before the column existed, as the old `0005` did) and touches nothing else. The `d1_migrations` table stays
there, unused: you can ignore it.

### For those who change the schema (developers and assistants)

A change to the schema is made in four moves, all in the same commit:

1. Edit `schema.sql` so that it describes the **new** database (for example the new column inside the `CREATE TABLE`) and move the
   final line `INSERT OR IGNORE INTO settings ... ('schema_version', 'N')` to the new number.
2. `npm run build:schema` generates `src/schema.js` again from `schema.sql` (a test fails if the two files do not match).
3. In `src/migrate.js` add to the `UPGRADES` list a step `{ version: N, run: async (db) => { ... } }` that brings a database of the
   previous version to the new one. It must be **idempotent**: for a new column use `await addColumn(db, "bookings",
   "colonna", "TEXT")`, which runs `ALTER TABLE ... ADD COLUMN` and ignores the error "duplicate column name"; for a new table its
   `CREATE TABLE IF NOT EXISTS` is enough. Never remove columns or tables: the previous code must be able to run on a database that
   is already upgraded (this is what makes rollback possible).
4. Write the test: create a database of the previous version (see `test-generic/release.test.mjs`, "an old database ... is
   upgraded"), run `ensureSchema` and check that the final shape equals that of `schema.sql`.

The version of a database is the `schema_version` row of the `settings` table; the version of the code is the last number in
`UPGRADES`.

## 4. Publish

If you used the "Deploy to Cloudflare" button: a `git push` is enough (or saving the file on the GitHub website): Cloudflare builds
and publishes by itself. Otherwise, from the terminal:

```
npm run deploy        # it is only: wrangler deploy
```

If you use the optional GitHub workflow (`.github/workflows/deploy.yml`), you start it from Actions, Deploy, Run workflow.

## 5. Check

- Open the site and the `/admin` dashboard.
- In Settings, the "Setup" list must say "Done" everywhere. The lines of the optional parts (mail relay, reminders, Turnstile) stay
  "To do" if you have not switched them on, and the privacy line stays "To do" until you have had the text reviewed and written
  `privacyReviewed: true`.
- Make a test booking with your own address and cancel it.

## If something went wrong

Cloudflare keeps the previous publications: in its dashboard, Workers & Pages, your Worker, Deployments (or Versions), you can put
a previous version back into production (Rollback). The database, however, does not go back by itself: that is why the updates of
the template are designed to add columns and tables without removing anything, and the previous code keeps working with a database
that has something more.

### Putting the data back

Cloudflare D1 keeps the history of the database by itself: 7 days on the free plan, 30 on the paid one. Write down the time before you
update. To go back to that moment (the time is UTC, with the final Z):

    npx wrangler d1 time-travel info <database-name> --timestamp=2026-12-25T09:00:00Z
    npx wrangler d1 time-travel restore <database-name> --timestamp=2026-12-25T09:00:00Z

Restoring overwrites everything: the bookings that arrived after that time disappear. The command prints a bookmark: keep it, it undoes
the restore. After more days than that, there is the copy made with `d1 export`: create a new empty database, load the file into it
with `npx wrangler d1 execute <new-database> --remote --file copy.sql` and connect that one to the Worker.

Going back from 0.7.0 to 0.6.0 works, with three things to know: 0.6.0 does not know bookings without an e-mail address and counts their reminders as
failed; its privacy page says that bookings are never linked to participant codes, also while there are bookings with a code; and if you save a study with
it, the address of the questionnaire is lost and you have to write it again after updating.
