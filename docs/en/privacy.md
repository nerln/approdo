# Privacy: what the site keeps, for how long, and how to delete it

*Italiano: [../privacy.md](../privacy.md)*

This page describes what the **code** does. It is not legal advice and does not replace your institution's privacy notice: **the
privacy notice and the participation conditions that the site shows are a starting point**, written in general terms. Every
institution must have them checked by its data protection officer (DPO) and adapt them to its own studies before announcing the
site. You change them from `texts` in `site.config.js` (keys `terms`, `privacy`, `privacyInstant`, see
[configurazione.md](configurazione.md)). The figures in the notice (retention days, months of the contact list) follow
`bookingRetentionDays` and `contactMonths`. Until you have written `privacyReviewed: true` in `site.config.js`, the dashboard
(Settings, "Setup") reminds you with a "To do" line that the notice must be reviewed, and `node scripts/setup.mjs` prints a warning.
Which texts to rewrite for another study: [testi.md](testi.md).

**If your institution replaces the text of the privacy notice** (`texts.<language>.privacy` in `site.config.js`), add a sentence
like this to the part about retention (the default text has it in Spanish, English and Italian): *after the booking data are
deleted, the site keeps only counts per week (how many sessions were booked, attended, missed or cancelled), with no names or
e-mail addresses. Someone who knows who came in a given week could still connect a count to a person.* The site really does keep it:
see the `tallies` table below and [studi.md](studi.md). Do not say "no personal data": a count per week has no names, but in a small
study, for someone who knows who came, it can still point to a person.

## What is kept

| Data | Where | How long |
|---|---|---|
| For each booking: name or alias, e-mail, day and time, status (pending, confirmed, cancelled, attended, no-show), language, creation date, date on which the person confirmed receiving the e-mail, whether the reminder was sent | table `bookings` | until `bookingRetentionDays` days after the day of the slot (30 by default), even if cancelled; if it is not confirmed, 2 hours |
| Log of the e-mails sent for each booking: type, outcome, error, time. **Not** the text or the address | `mail_log` | 60 days |
| List for future studies (only if the person ticked the optional box): e-mail, language, date of consent | `contacts` | `contactMonths` months from the confirmation, or until the person leaves the list; if the booking is not confirmed, 3 hours; with immediate confirmation, the address waits until the person confirms the e-mail or comes to the slot, and is deleted otherwise |
| A fingerprint of the network address (a code derived from the IP with a salt that changes every day, from which the person cannot be traced) to limit requests, and the sign-in attempts on the dashboard | `rate_limit`, `login_attempts` | 1 hour |
| When bookings are deleted, the site keeps their **counts**: how many bookings, per study, **ISO week** (the date of the Monday) and status (booked, attended, no-show, cancelled, confirmed and never marked). No name, e-mail or code. Per week and not per day, because a count per day kept for ever could identify a person | `tallies` | no expiry: no names or e-mails, but see above: someone who knows who came that week could connect a count to a person |
| Open days and times, dashboard settings, the result of the last reminder call, the random identifier of the usage count (`install_id`) and the time of the last attempt to send (`usage_ping_at`) | `days`, `day_slots`, `settings` | past days and times: like the bookings; settings: as long as they are needed |

**A participant code** exists only if the questionnaire address of a study contains `{code}` (see [studi.md](studi.md#the-online-questionnaire)): it is in the
booking (column `qcode`) and is deleted with it; the e-mails with the personal link stay in the sent mail until you delete them. While they are there, the answers to the questionnaire are pseudonymous, not anonymous. The codes already used
stay in the table `quest_codes`, with no name, e-mail or booking beside them, so that none is given twice. Without `{code}` there is no code, and booking
data is not linked to the study data.

Not kept: IP addresses, answers to questionnaires, the
declarations ticked on the form (they are only needed to be able to send the form), cookies for people who book. The admin dashboard
uses a signed session cookie, only for you.

Automatic deletion has no clock: it happens "at each request" to the site (at most once a minute), so it works even with little
traffic, but a site that nobody opens for days does not delete until someone opens it.

## The anonymous usage count

Approdo is free and, in return, it counts how many labs use it. The count is **on by default**, it is described here and in the
README, and you switch it off with one line: `usageCount: false` in `site.config.js`. When it is off, the installation sends nothing
and nothing else changes.

- **What is sent.** A single message, `POST https://approdo-stats.nerln.workers.dev/ping`, with this body and nothing else:
  `{"id":"<32 caratteri esadecimali>","v":"<versione, per esempio 0.2.0>","sessions":<numero intero>}` (32 hexadecimal characters;
  the version, for example 0.2.0; a whole number). `id` is a random identifier (16 random bytes) that the installation creates the
  first time it sends and keeps in the `settings` table under the key `install_id`: it is not derived from the HMAC key, the address
  of the site or the name of the lab. `v` is the version of Approdo. `sessions` is the number of bookings marked as attended since
  the beginning, including those whose personal data has already been deleted and that survive only in the counts per week
  (`tallies`). **Not sent**: address of the site, name of the lab, names of the studies, participant data, language, other counts.
- **When.** At most once every 20 hours, and only when the researcher opens the main page of the dashboard (`/admin`, already signed
  in) or the signed reminder call of the relay arrives. Never for a participant's request. The time of the last attempt is in
  `settings` (`usage_ping_at`) and is written before sending, so two requests together do not send twice; if sending fails it is not
  retried before 20 hours have passed. The message is sent in the background, with a limit of 4 seconds, without following redirects
  and without credentials: the dashboard page does not wait, and a collector that is off or slow changes nothing of what you see. An
  installation that still has the example values never sends.
- **To whom.** To a small Worker run by `nerln`, the author of Approdo. Its code is in
  [`stats-collector/`](../../stats-collector/) in this repository. It publishes the totals at
  `https://approdo-stats.nerln.workers.dev/stats.json`: installations active in the last 30 days, installations seen in all (an
  installation is counted from the second day it sends), and the sum of the sessions. **The sum of the sessions is published only
  when at least three installations that have been sending for at least a week are active** (otherwise the value is `null`), so the
  number of a single lab never appears on its own. The product site, <https://nerln.github.io/approdo/>, shows these totals
  ("N labs use Approdo").
- **A fact that must be said.** Cloudflare adds a `CF-Worker` header to every request made by a Worker, and the header names the
  zone of the sender (for example the `workers.dev` subdomain of your installation). That name therefore reaches the collector
  together with the message. The collector does not read it, log it or keep it, and the same goes for the IP address and the user
  agent: you can check this in its code.
- **How to switch it off.** `usageCount: false` in `site.config.js`, then publish again. The dashboard (Settings) always says
  whether it is on or off and when the last attempt to send was made. If your institution forbids it, switch it off before you
  publish the site.

The count does not concern participants: none of their data is touched. If you leave it on, tell the DPO about it with the rest
(see "What to tell the DPO").

## Who processes the data

- **Cloudflare**: hosts the pages and the database (D1). Where the data is depends on how you created the database: with
  `node scripts/setup.mjs` (or the route with an assistant) it is created with EU jurisdiction (`--jurisdiction eu`) and the data
  stays in the European Union; with the "Deploy to Cloudflare" button the database is created **without** that option (Cloudflare
  places it close to who uses it, usually in Europe if the visitors are European, but without the guarantee). The default text of the
  privacy notice does not promise where the data is: if you have the EU jurisdiction, write it yourself in `texts` (see
  [testi.md](testi.md)). The jurisdiction is chosen only at creation: to have it later, create a new database with
  `--jurisdiction eu` and move the data there.
- **Google**: sends the e-mails from the Gmail account of the study, only if the relay is on. The e-mails contain name, day, time
  and place of the slot.
- **Cloudflare Turnstile**, if you switch it on: the anti-bot check talks to Cloudflare's servers from the browser of the person
  booking.

These are three third-party services that the privacy notice names and that the DPO must assess (contracts, transfers, appointment
as data processor where needed).

## Data of people who ask to be deleted (or to see their data)

The person can **cancel** the booking from the link in the e-mail, but cancelling does not delete the data before the deadline. To
delete it immediately on request, the person who runs the site does it, with these commands in the terminal of the project folder
(`nome-del-database` is the name of the database, written in `wrangler.jsonc` on the `database_name` line). You need the person's
address in normalised form: all lower case, without the part after a `+` (`nome+prova@example.org` becomes `nome@example.org`), and,
for Gmail addresses, without the dots in the part before the @ (`n.ome@gmail.com` and `nome@gmail.com` are the same address;
`googlemail.com` counts as `gmail.com`).

First check how many rows there are (count only):

```
npx --yes wrangler@4 d1 execute nome-del-database --remote --yes --command "SELECT count(*) AS prenotazioni FROM bookings WHERE email_key = 'nome@example.org'"
npx --yes wrangler@4 d1 execute nome-del-database --remote --yes --command "SELECT count(*) AS contatti FROM contacts WHERE email_key = 'nome@example.org'"
```

Then delete (this cannot be undone):

```
npx --yes wrangler@4 d1 execute nome-del-database --remote --yes --command "DELETE FROM bookings WHERE email_key = 'nome@example.org'"
npx --yes wrangler@4 d1 execute nome-del-database --remote --yes --command "DELETE FROM contacts WHERE email_key = 'nome@example.org'"
npx --yes wrangler@4 d1 execute nome-del-database --remote --yes --command "DELETE FROM mail_log WHERE booking_id NOT IN (SELECT id FROM bookings)"
```

The `tallies` table (counts per study, week and status) contains no names or e-mails: there is nothing to delete. A `bookings` row
deleted this way, by hand, does not go into the counts: if it was a completed participation and you want it to count towards the
target, the site can no longer recover it.

The third command also removes the rows of the e-mail log left without a booking. For the **contacts for future studies** the person
can also leave the list on their own from the "Unsubscribe from notices" page (the link is at the bottom of every page of the site;
its text changes with the language) by typing their e-mail.

A person who asks for a **copy of their data** receives what the tables above contain for their address: you extract it with a
`SELECT` on their `email_key`, or from the CSV of the dashboard by filtering the row. E-mails already sent stay in the mailboxes of
those who received them and in the Gmail account of the study: if that is a problem, delete them there too.

**If you use an AI assistant to run the site, you must not let it read this data.** The instructions in `AGENTS.md` tell the
assistant not to read the tables about people; to delete someone's data, run the commands above yourself.

## The CSV and the invitation for future studies

The CSV of the bookings from the dashboard contains alias, e-mail, status and times: they are personal data, and the file name says
so (`bookings-with-personal-data-<date>.csv`, `contacts-with-personal-data-<date>.csv`). The file names follow the dashboard
language: in Italian `prenotazioni-con-dati-personali-<data>.csv` and `contatti-con-dati-personali-<data>.csv`, in Spanish
`reservas-con-datos-personales-...`. The summary (`summary-<date>.csv`, in Italian `riepilogo-<data>.csv`) has only counts per week.
Download it only when you need it, keep it in a protected place of your institution and delete it when you have finished. The site
does not send the messages for future studies: it prepares the text and the links that open in your mail program, with the addresses
in blind copy and, at the end, how to leave the list. Sending them, and their content, are your responsibility.

## What to tell the DPO

A list to take to the meeting: data controller and responsible person named (`org`, `responsible`); purposes (manage the booking,
send confirmation and reminder, optionally tell people about future studies); legal basis (consent, which can be withdrawn by
cancelling the booking); data and retention times (table above); providers (Cloudflare, Google, Turnstile if on) and where the data
is; no cookies for participants; the anonymous usage count (what is sent, to whom, how to switch it off: section above); the
fingerprint of the network address for one hour; how rights are exercised (reply to the confirmation e-mail or ask at the lab) and
who deletes. The privacy notice of the site is written short and simple on purpose: the DPO may ask to make it longer or to name the
laws, and you rewrite it from `texts`.
