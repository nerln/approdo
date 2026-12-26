# Approdo on your own server

Approdo can run on a machine you control, instead of Cloudflare. The site is the same. The data lives in one SQLite file on
that machine. Nothing is sent to a third party, unless you set up mail through a service that is not yours.

Use this guide if your institution wants the data on its own machine. If you are happy with Cloudflare, you do not need it.

## What you need

- A machine that stays on: a small Linux server or a virtual machine is plenty.
- **Node 22.13 or newer.** Check with `node --version`. There is nothing to install with `npm`: the server uses only what Node brings.
- A **reverse proxy** in front of it that gives the site a name and HTTPS (see below). Browsers need HTTPS for the booking pages to be safe.
- A name for the site, for example `study.lab.example.org`, that points to the machine.
- The repository, with your `site.config.js` already edited as for any Approdo site (see [configurazione.md](configurazione.md)).

## First start

1. Copy the repository to the machine, for example to `/opt/approdo`.
2. Copy the settings file and protect it:

   ```
   cp server/env.example .env.server
   chmod 600 .env.server
   ```

3. Edit `.env.server`. Four settings matter at first:
   - `ADMIN_PASSWORD`: 16 characters or more. Until you set it, the admin panel stays closed.
   - `PUBLIC_HOST`: the name of the site, as visitors type it. A request for any other name is refused with code 421.
   - `BASE_URL`: the public address, with `https://` and no slash at the end. Every link in the e-mails is built on it.
   - `TRUST_PROXY=1` when the reverse proxy runs on the same machine (see below).
4. Start it:

   ```
   node server/server.mjs
   ```

   The server prints one line per request: method, path, status and time. It never prints names, e-mail addresses, query strings or
   the secret part of a booking link. It prints a short note for each setting that is missing.
5. Check it from the same machine: `curl http://127.0.0.1:8080/healthz` must print `ok`.

The server listens on `127.0.0.1:8080` by default, so only the reverse proxy can reach it. Do not open that port to the network.
Press Ctrl+C to stop it. It finishes the requests in progress first.

The database file is `./data/approdo.sqlite` by default. The server creates it, and creates and upgrades its tables by itself.
Keep it on a local disk, not on a network share. Every setting is listed, with its default, in `server/env.example`.

### Keep it running

For a real server, let the system start it and restart it. There are two ready-made ways.

**systemd** (most Linux servers). Copy `server/approdo.service` to `/etc/systemd/system/`, change the four paths marked `CHANGE`,
put your settings in `/etc/approdo/env` (mode 600, owned by the service account), then:

```
systemctl daemon-reload
systemctl enable --now approdo
journalctl -u approdo -f
```

The unit lets the service write only to its own data folder, `/var/lib/approdo`.

**Docker.** From the root of the repository:

```
cp server/env.example .env.server
docker compose -f server/docker-compose.yml up -d --build
```

The data is in a Docker volume. `site.config.js` is read from the host, so you edit it there and restart the container, with no
rebuild. The container is published to `127.0.0.1:8080` only.

## Reverse proxy and HTTPS

The proxy answers on port 443, holds the certificate, and passes every request to `127.0.0.1:8080`. It must pass the original
`Host` and set `X-Forwarded-For` and `X-Forwarded-Proto`. With Caddy, which gets and renews the certificate by itself, this is all:

```
study.lab.example.org {
    reverse_proxy 127.0.0.1:8080
}
```

With nginx (the certificate comes from your usual tool, for example certbot):

```
server {
    listen 443 ssl;
    server_name study.lab.example.org;
    # ssl_certificate and ssl_certificate_key here
    client_max_body_size 1m;
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Two settings tie the server to the proxy:

- `PUBLIC_HOST` must be the name in `server_name`. If visitors get "421", this is the cause.
- `TRUST_PROXY=1` tells the server to believe the proxy about the visitor's address and about https. Set it only when a proxy
  really is there, and make sure nobody can reach the server's port without going through the proxy. With `TRUST_PROXY=0` (the
  default) those headers are ignored, so a visitor cannot forge them. Use a number higher than 1 only when several proxies stand
  in a row.

The limits of the booking pages (how often one address can try) use the visitor's address, so a wrong `TRUST_PROXY` makes every
visitor look like the proxy.

## Mail

Without mail, bookings are confirmed at once and no e-mail or reminder goes out. For confirmations, reminders and notices there are
two ways.

**By SMTP, from your own mail server.** This needs nothing else installed. Put these in `.env.server`:

```
SMTP_HOST=mail.lab.example.org
SMTP_PORT=587
SMTP_USER=studies@lab.example.org
SMTP_PASS=the-password-of-that-account
SMTP_FROM=Study team <studies@lab.example.org>
```

- Port 587 starts in the clear and switches to TLS (STARTTLS) when the server offers it. For TLS from the first byte, which is port
  465 usually, set `SMTP_SECURE=1` and `SMTP_PORT=465`.
- The password is only sent over an encrypted connection. The only exception is a server on the same machine. If your server offers
  no TLS at all, the server refuses to log in and the mail fails with the reason `smtp refuses to send the password without encryption`.
- The certificate of the mail server must be one that Node trusts. A self-signed certificate is refused.
- `SMTP_FROM` is required. It is an address, or `Name <address>`. If you leave it out, the user name is used when it is an address.
- `SMTP_PASS` is a secret. It is never written to the log.
- The server refuses to send without encryption, unless the mail server is on this machine: if STARTTLS is not offered (or an attacker removed it from the answer) nothing goes out and the admin log says `smtp refuses to send without encryption`. For an internal relay on a private network that really has no TLS, set `SMTP_ALLOW_PLAIN=1`.
- With `SMTP_HOST` set, `MAIL_RELAY_URL` and `MAIL_RELAY_KEY` are ignored and the server says so at start.
- The limit of the daily number of e-mails that the site keeps (80 a day, built on the limit of a free Gmail account) stays. When
  the site has sent that many in 24 hours it stops taking new bookings. If your mail server allows more, ask for a change of the
  number in the code.

A failed message leaves a short reason in the mail log of the booking, for example `smtp rcpt 550` (the server refused the recipient) or `smtp auth 535` (wrong user or password).
The log never holds the text of the server's answer.

**By the Apps Script relay**, as on Cloudflare: set `MAIL_RELAY_URL` and `MAIL_RELAY_KEY` as [posta.md](posta.md) explains. The
server then calls your script over the internet.

The reminders of tomorrow's bookings are sent by a timer inside the server, once a day, after `REMINDER_HOUR` (10 by default) of the
lab's time zone. If a mail goes wrong, the next check, 15 minutes later, tries again. `REMINDER_INTERVAL_MINUTES=0` turns the timer
off.

## Backups

The data is one file, but it changes while the server runs, so do not simply copy it. Use the backup command, which is safe while the
server is running:

```
# systemd
cd /opt/approdo && sudo -u approdo env DB_PATH=/var/lib/approdo/approdo.sqlite node server/backup.mjs /var/lib/approdo/backups
# Docker
docker compose -f server/docker-compose.yml exec approdo node server/backup.mjs /data/backups
```

Check that the line "database copied" names your real database and that the number of bookings makes sense.

It writes `approdo-YYYYMMDD-HHMMSS.sqlite` into `./backups` (or into `BACKUP_DIR`, or into the folder you name after the command),
checks the copy, and never overwrites a file. The copy is readable only by its owner.

A backup holds names and e-mail addresses. Treat it as you treat the live data: keep it on an encrypted disk and delete old ones. Do
not leave copies on a shared drive. To make it daily, put the command in cron or in a systemd timer. Then copy the folder off the
machine, because a backup that lives on the same disk does not survive a broken disk. Try a restore once, on another machine, before
you need it.

To restore: stop the server. Move the database file away together with the files of the same name ending in `-wal` and `-shm`, if they
are there: a `-wal` left by a crash would be applied on top of the restored copy. Put the backup file in place of the database file,
give it the same owner as before (`approdo` with systemd) and mode 600, then start the server.

Set `BACKUP_KEEP_DAYS=30` to have the command delete its own copies older than that. Without it the copies keep the data of people
whose bookings the site has already deleted.

## Updating

1. Make a backup, with the command above.
2. Put the new version of the repository in place (`git pull`, or copy the files). Keep your `site.config.js` and `.env.server`.
3. Restart: `systemctl restart approdo`, or `docker compose -f server/docker-compose.yml up -d --build`.

The database upgrades itself at the first visit after the restart. There is no command to run. See also
[aggiornare.md](aggiornare.md) for what changes between versions.

## Moving from Cloudflare

You can move a live site with its bookings. The old site keeps working until you switch the name over, but any booking made after
the export is not in the copy, so do the last step at a quiet time.

1. Set up the new server as in "First start", but do not start it yet. Use the same `site.config.js`.
2. Export the database from Cloudflare, with your own account, on your own computer:

   ```
   npx --yes wrangler@4 d1 export <database-name> --remote --output dump.sql
   ```

   The file holds names and e-mail addresses. Move it to the server over a secure channel (for example `scp`) and delete it from
   every other place when you are done.
3. On the server, load it into a new database file:

   ```
   node server/import-d1.mjs dump.sql
   ```

   The tool refuses to touch a file that exists. It builds the database next to the target, checks that every table has all the
   rows of the dump, and moves it into place only if everything is fine. It prints table names and row counts, never a row. If it
   reports an SQL error without text, run it again with `--show-errors`: the error may then quote a row, so do it only where you
   may see the data.
4. Start the server and look at the admin panel: the days, the studies and the counts must be what you expect.
5. Change the DNS name of the site to point at the new machine (or put the new address in the links you gave out). Keep the Cloudflare
   site for a few days. Then switch it off as `AGENTS.md`, section "Tearing down", explains.
6. Secrets do not come with the export. Set `ADMIN_PASSWORD` and, if you use mail, the SMTP settings again in `.env.server`.

If you used the Apps Script relay with its daily trigger for the reminders, remove that trigger: the server sends the reminders by
itself now, and two senders would send two e-mails.

## Good to know

- The anonymous usage count that the Cloudflare site sends once a day is **off** on your server, unless you set `USAGE_COUNT=1`. See
  [privacy.md](privacy.md).
- `ADMIN_PASSWORD`, `SMTP_PASS` and the other secrets stay in `.env.server` (mode 600, never committed: `.gitignore` already lists
  it). Never put them on a command line.
- Request bodies are limited to 64 KB (`MAX_BODY_BYTES`). The booking forms are small, so leave it.
- The credit line at the bottom of the public pages stays, as the licence asks.
