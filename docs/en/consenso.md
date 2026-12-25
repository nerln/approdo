# The informed consent sheet of a study

*Italiano: [../consenso.md](../consenso.md)*

From the **Studies** section of the dashboard, for each study, you can write the content of the **informed consent sheet** that the
participant signs **on paper** before the session, and print it. The content is stored with the study, for each language of the
site, and the site produces the page to print. The site **does not collect** consent: there is no signature, no tick box and no
participant data on the site. The signature stays on paper.

## A starting point, to be reviewed

The default text is a **generic and cautious** consent sheet for a laboratory study. **It is a starting point, not a legal text**:
before you use it with real people it must be reviewed by your institution's **ethics committee** or **data protection office**
(DPO), which may ask you to change, add or remove parts. The same applies to the texts you write yourself. The dashboard reminds you
of this at the top of the editor.

The default text takes from the configuration (`site.config.js`) the name of the group and of the university, the place, the length
of the session (`sessionMinutes`), the days bookings are kept (`bookingRetentionDays`), the months of the contact list
(`contactMonths`), the responsible person and the contact address. The parts that **only your lab can know** are written **in square
brackets**, for example *[describe the tasks the participant will do…]*. The site does not fill them in: **replace all of them**
before you print. A sheet printed with square brackets still in it is not ready; the strip on the screen counts the **square
brackets that are left**.

Two fields fill themselves from your study when there is something of your own: **"What the person will do"** takes the study's
"what you will do" (if you wrote it in the study form, or `site.config.js` did; the general default text does not count) in place of
the sentence in brackets, and **"Who cannot take part"** takes the study's requirements and the sentences of the declarations
(epilepsy, vestibular disorders) when there are any. With nothing of your own, the sentence in square brackets stays.

The default text also says, in the part about retention, that **copies of the booking notices stay in the researcher's mailbox until
the end of the study and that counts per week without names are kept**. The Italian text uses no articles before the name of the
university ("dal gruppo X (Università di Y)"), so it works with any name; the English one says "The session is individual and takes
place at: <place>".

## How to fill it in

1. Open **Studies**, choose the study and press **Informed consent form**. It is a separate view, with a link back to the study.
2. For **each language of the site** you find a group of fields, all **plain text** (tags and links are not interpreted; a line
   break becomes a new paragraph):
   - sheet title (160 characters), welcome sentence, what the study is about and its aim, what the person will do, duration (200),
     risks and discomfort, who cannot take part, rights of the person taking part, data collected, how the data is stored (for
     example, with a participant code), who uses the data, publication of the results, how long the data is kept, data controller
     and those responsible with a contact, people responsible for the study, how to see, correct or delete the data or withdraw
     consent: 1500 characters each, except where stated;
   - the **optional permissions**: one per line, at most 6 lines of 300 characters (for example permission to take photos or
     videos);
   - three switches: the **lines for the researcher's name, date and signature**, **put the researcher's lines first** (off by
     default: some approved sheets put them first, and this is how you restore that order) and the **declaration of being an adult**
     in the acceptance sentence.
3. **Each field shows the text that would be printed** (yours, otherwise the default one). If you leave it as it is, no copy is
   saved: a field equal to the default text (ignoring line breaks and surrounding spaces) is saved empty and follows future changes
   of the study. A text that is too long is not cut: the save is refused and **the page comes back with the same form filled with
   what you had written**, the error next to the field (which says which field and which language) and a warning at the top;
   nothing is written. The limits apply to what is saved. If the form has changed in the meantime, the save writes nothing and puts
   what you had written back in front of you.
4. **Save the consent form**. Only then does the sheet show the changes.

The first save, as for the other fields of the study, copies the studies of the configuration into the `studies` table. Until you
save something, the site (public pages, e-mails, exports) does not change: looking at the editor or at the sheet writes nothing.

## Printing

In the editor, "Open the sheet to print" is there for each language. The address is
`/admin/consent?study=<identificativo>&lang=<lingua>` (the study identifier and the language code): it needs the dashboard session,
and a study or a language that does not exist gives "not found". The page is made for paper:

- **A4, black on white** (even if your computer is in dark mode), with the name of the lab as a small header;
- the sections in the order of a real sheet: title, welcome, what the study is about, what you will do, how long it lasts, risks,
  who cannot take part, rights, data collected, storage and use of the data, publication, data controller and data rights,
  supervisors;
- at the bottom the consent block, in this order: the sentence *"I, ______, have read this document, have been able to ask
  questions, am of legal age, and agree to take part in this study."*, the optional permissions as **empty boxes** to tick, the
  block of the person taking part (**name in capital letters**, date, signature) and then the researcher's block (name, date,
  signature; if switched on). With the switch **put the researcher's lines first** the order is: researcher, sentence,
  permissions, person;
- **at the bottom of each sheet a line** with the name of the study and "version of <date of the last change>" (the date of the last
  change of the study, in the configured time zone; for a study of the configuration that nobody has ever changed, the day you
  print);
- on screen, a strip reminds you in words to **use the Print command of the browser** (menu, or Ctrl+P or Cmd+P), **says how many
  sentences in square brackets are left to replace** (in the dashboard language) and has a link back to the editor. **There is no
  script.** That strip, the navigation and the backgrounds are not printed; each section avoids being split between two pages and
  the signature block stays together.

## Making it agree with the public page

The sheet and the booking page must not contradict each other. At the top of each language the editor shows, **read only**, what the
public page says for this study: the session length (from `sessionMinutes`), the declarations the form asks for (epilepsy,
vestibular disorders), the listed requirements and **everything the public text promises about consent**, sentence by sentence
(rights, conditions, privacy: for example that photos and videos are taken only if the person accepts them in the consent: the
default rights text does not promise it, but a configuration that writes it, or the default conditions, do). The sheet **promises**
the same only if you write it. If the booking form asks for the **epilepsy** declaration and the "Who cannot take part" part of the
sheet (default or edited) **does not mention epilepsy** in that language, a clearly visible **warning** appears. The default text
mentions it by itself when the declaration is on.

## Privacy

- The sheet **is blank**: it contains no personal data, and no participant code. Normally the site does not link a booking to the study
  data, and the default sentence about how data are kept says so. If the questionnaire address of the study contains `{code}` (see [studi.md](studi.md#the-online-questionnaire)),
  the default sentence says instead that the booking carries the same code as the answers; if you wrote your own text and it names no code, the editor warns you.
- **Signed** sheets are personal data: keep them as your institution requires.
- Everything you write on the sheet is plain text, and is protected everywhere (pages, printable sheet); it does not appear on the
  public pages, in the e-mails or in the exports.
