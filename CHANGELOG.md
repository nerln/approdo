# Changelog

How to update, and what each version asks of you: [docs/en/aggiornare.md](docs/en/aggiornare.md).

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
