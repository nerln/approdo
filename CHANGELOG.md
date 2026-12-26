# Changelog

How to update, and what each version asks of you: [docs/en/aggiornare.md](docs/en/aggiornare.md).

## 0.7.2

Defects found by eight readers of the code, each with a test. Update soon if your site takes bookings.

Data:

- Booking with an address that already has a slot, or that already took part, gives one answer for both. The pages after booking and cancelling no longer show that an address is on the list for future studies. With the e-mails off, typing the booking code no longer counts as proof of the address.
- Expired data is deleted every night, on Cloudflare and on your own server, also when nobody opens the site. `BACKUP_KEEP_DAYS` makes the backup command delete its own old copies.
- A web address written as a name cannot be tapped in the notice to the researcher.
- `.gitignore` leaves out the copies of the database.

Bookings:

- A slot that has started can no longer be cancelled, neither by the person nor from the dashboard. A booking cancelled by mistake can still be marked as attended or no-show once its time has started.
- A booking that was confirmed is not deleted when the mail service seems to fail, and closing a day while somebody books leaves no booking in a closed slot.
- A second tap on the button does not replace the booking with an error.
- Thirty people behind one network can book within ten minutes (24 with the e-mails on), and what was typed stays in the form when a limit is reached. The site still sends at most 30 confirmations an hour.
- One network cannot lock the owner of an address out of "Manage my booking".
- Changing the language keeps the study.

Dashboard:

- Cancelling or moving a booking can close its slot too. "Move" starts with no slot chosen.
- "Attended" asks first when it sends the questionnaire at once. The code of a no-show says to throw it away.
- Reminders that failed are no longer shown as done. The confirmation of a booking can be sent again when the first one failed.

Own server: the backup command says which database it copied and how many bookings it holds, replies to e-mails sent with SMTP go to `contactEmail` (or `SMTP_REPLY_TO`), and the guides say how to put the data back.

Known limit: with two open studies, somebody who types another person's address can still tell whether that person took part in one of them.

Nothing changes in the database.

## 0.7.1

From a second newcomer, who came from the website and recruits people in a corridor:

- "Slip to hand over", beside the booking of a person who gets no e-mail: the slot, the place and a QR code that opens the booking (calendar, cancellation, questionnaire), and the same words to copy into a message.
- With the e-mails off, the built-in privacy text no longer says that a confirmation and a reminder are sent, nor that sent e-mails are kept.
- With an online questionnaire, the built-in privacy text names the site it is on, and the consent sheet has a line for the participant code when there is one.
- Moving a booking or booking for someone without an e-mail is no longer shown as an error. The list of free slots names the day of the week. The dashboard says "Booking code", to tell it from the questionnaire code.
- The five-minute path in the README also works for people who do not use git, and starts without a warning about an experimental module. When the port is taken, the preview says so in one line.

Nothing changes in the database.

## 0.7.0

- **Book a slot for someone.** A person asks you face to face or by phone: open the day, press "Book for someone" on a free slot and type the name. The e-mail address is optional.
- **Move a booking.** Press "Move" beside a booking and choose another free slot. The person gets an e-mail with the old slot and the new one.
- **An online questionnaire for each study.** Write its address once; people who book get it when the booking is confirmed, or after the session. `{code}` in the address becomes a random participant code and `{lang}` the language. It works with [any tool that reads an address](docs/en/studi.md#the-online-questionnaire).
- **A poster and cards to print,** with the texts of the study and the QR code of the booking page.
- **Try it with invented bookings:** `node scripts/preview.mjs --demo`.
- **The guides are in English too** ([docs/en/](docs/en/studi.md)).

Corrections in 0.7.0, most of them found by a newcomer who followed only the README:

- Cancelling with the e-mails off no longer offers a message that nobody would send: the cancelled booking has a link that opens the message already written in your mail program.
- "Manage my booking" tells a person with the right code that the booking was cancelled, instead of calling the code wrong.
- With the e-mails off, typing the code no longer counts as a confirmed e-mail address.
- On a self-hosted server the built-in privacy text no longer says that Cloudflare hosts the site and Google sends the e-mails (Cloudflare is named only if you switch its bot check on). On every site it no longer decides for the lab how long study data are kept or whether they are published.
- A booking that is moved or cancelled while the reminders are going out no longer gets a reminder of the old slot.
- The dashboard says who cancelled a booking, you or the person.
- The bar for several days at once covers the calendar only while days are ticked, and on a phone a tap on a day goes to its panel.
- `scripts/preview.mjs --now` starts the clock and lets it run; with a clock that stood still no booking could be made.
- `node scripts/test.mjs site.config.js --suite test-generic` no longer fails on a site with an English dashboard.
- A server started from another folder says where it looked for `.env.server`.

The database goes to schema version 4 (three columns in the bookings and a table for the participant codes), by itself on the first visit.

## 0.6.0

- **A month calendar for choosing the day.** The booking form shows one month at a time, with the days that have free slots marked and the number of free slots read aloud. Tapping a day shows its slots; a slot chosen on another day stays chosen, and its day carries a mark. Without JavaScript the form lists the days as before.
- **A form that scrolls where it should.** The page now moves to the first step that is not complete every time a slot is chosen (also after an error), brings the button into view when the last box is ticked, never moves while someone types or moves through the slots with the arrow keys, and checks that it arrived. It works without the script too, only without the scrolling.

Updating from 0.5.0 needs no step on the database. See [docs/en/aggiornare.md](docs/en/aggiornare.md).

## 0.5.0

- **Open several days at once.** In the calendar, tick the days (or pick a day of the week) and open or close them with one button.
- **A new overview.** The top of the Agenda shows four figures, what needs attention, today and tomorrow, and the progress of each open study.
- **Several studies at the same time.** Each study has a yes / no "Accepts bookings" switch. With more than one open, the booking form starts with "Which study?".
- **The language of the dashboard.** Settings has a box with Spanish, English and Italian. The choice applies to the dashboard, to the e-mails you receive and to the CSV files.
- **A form that scrolls by itself.** On the public page the form moves to the next step when the person has completed the one before. It works without the script too, only without the scrolling.
- **Self-hosting.** The site can run on your own server, with the data in one SQLite file and e-mail through an SMTP server ([docs/server.md](docs/server.md)).

Updating from 0.4.0 needs no step on the database. See [docs/en/aggiornare.md](docs/en/aggiornare.md).
