# PA

A personal assistant made of small apps that you turn on as you need them. It keeps records only: it never connects to a bank or moves money. The one thing it can talk to is your own Google Calendar, if you connect it.

| App | State |
| --- | --- |
| Credit Card | Ready: cards, monthly statements, payments, transactions, dashboard, Excel import |
| Planner | Ready: calendar with two-way Google Calendar sync, tasks, a page for each day, habits, notes, reminders |
| Finance, Wishlist | Listed in the App Store as "coming later" |

## Run it

Needs Node 22.18 or newer and PostgreSQL 14 or newer running locally. The screens are built with Vue and [Frappe UI](https://github.com/frappe/frappe-ui), the server with Express.

```bash
npm install
npm start
```

Open http://localhost:4400. On first use you will:

1. Set a **master password**, which protects the database manager.
2. Create a **database** with its own login and password.
3. Enable the apps you want in the App Store.
4. Optionally use **Import** in Credit Card to load the "Credit Card" sheet of an `.xlsx` workbook.

`npm run dev` starts the API and a hot-reloading web server on http://localhost:5173. Settings are optional and listed in `.env.example`.

## Mac app

```bash
npm run mac-app
```

This builds `PA.app` and puts it in Applications, so PA opens in a window of its own with nothing else to start. It needs Apple's command line tools (`xcode-select --install`) and uses the Node and PostgreSQL already on the Mac. Run it again after changing PA: your records are in PostgreSQL, not in the app.

- Opening PA starts its server on port 4410, and Postgres.app if that is not running. Quitting PA stops the server.
- The planner's reminders are handed to macOS, so they also arrive while PA is closed. Turn them on in *Planner settings*; macOS asks once, and may ask again after an update.
- The first time, Postgres.app asks whether PA may connect. Click OK. You can change the answer in its settings.
- If PA does not open, the reason is in `~/Library/Logs/PA.log`.

## Databases and security

- Each database has exactly one login, its own PostgreSQL database and its own PostgreSQL role. Other PA roles cannot connect to it.
- The role's password is random and stored encrypted (AES-256-GCM) with a key derived from your password (scrypt). Sessions hold it encrypted with a key derived from your cookie, so the control database alone cannot open your data.
- Sign-in locks for five minutes after five wrong attempts. Sessions end after 12 hours without use.
- You can turn sign-in off for one database in *Settings*, with its password. Anyone using this computer can then open it. Other devices, other websites and requests through a proxy still need the password. The same page turns sign-in on again.
- Creating or listing databases needs the master password. Deleting one also needs that database's own password.
- The server listens on this computer only. To use it from elsewhere, put it behind HTTPS and set `PA_SECURE_COOKIE` and `PA_ALLOWED_HOSTS`.
- Only the last 4 digits of a card are stored.

**Limits to know about.** The records themselves are not encrypted on disk, and a PostgreSQL superuser can always read them. If your `pg_hba.conf` uses `trust` for local connections (the Postgres.app default), any program on this computer can connect to PostgreSQL without a password and go around PA's sign-in. Use `scram-sha-256` there to close that gap; other local projects will then need passwords too.

Forgot a database password? With the PostgreSQL admin connection you can set a new one:

```bash
npm run reset-password -- <database>
```

Back up with `pg_dump pa_<database>`.

## Planner

- **Today** shows one day: overdue and open tasks, card payments, habits, a note that saves itself, and the hours beside it. **Calendar** shows a month, a week, a day or a list. Drag to add, move or stretch events, and drag tasks onto a day or an hour.
- Tasks can be typed in one go: `Pay rent tomorrow 5pm !high #home`. Press `?` for the keyboard shortcuts, `/` to search, and ⌘Z to take back the last change.
- An event with a link to a video call (Google Meet, Zoom, Teams and others) in its place or notes gets a **Join** button, in its reminder too.
- Credit card bills appear on the day they are due. They come from the Credit Card app and are never sent to Google.

### Google Calendar

Open *Planner settings*, choose **Connect** and follow the four steps. Google wants everybody who runs an app of their own to make a key for it, which is free and takes a few minutes. The key works for your account only.

- **What is shared.** Events go both ways: title, time, repeats, place, notes, colour, reminders and whether you are busy. Changes made in PA reach Google within seconds, deletions after half a minute, while they can still be undone. Changes made in Google arrive within a minute while PA is open, and otherwise the next time you open it. Tasks, habits and notes stay in PA.
- **Which calendars.** You tick them. Calendars that others share with you for reading are shown, not changed. A calendar that is only in PA can be moved to Google later.
- **When both sides changed the same event**, the later change wins. If Google refuses a change, PA says so and lets you try again or take Google's version. PA never sends mail to guests.
- **What is kept.** The key and Google's permission are stored in your database, sealed with a key file that stays on this computer (`~/Library/Application Support/PA/secret.key` on a Mac, `~/.config/pa/secret.key` elsewhere). Without that file, connect again. Disconnecting hands the permission back to Google.

## How statement totals work

Total = purchases − refunds and credits, for rows marked "count in total".

- **Bill payments** are listed on a statement but never change its total, because they settle the previous one.
- **Purchases converted to EMI** are kept but not counted, along with the credit that cancels them. The instalments are counted instead.
- You can type the bank's own amount in *Edit* to override the calculated total.
- A bill without a due date gets it from the card's due day.

## Adding an app

1. Create `server/apps/<id>/` exporting a `PaApp` with a router and SQL migrations.
2. List it in `server/apps/registry.ts`.
3. Add its icon, menu and pages in `web/src/apps/registry.ts`, with the screens themselves in `web/src/apps/<id>/`.

The App Store, the enable check and per-database migrations then work without more code. An app can also run work of its own (`start`, `stop`), run something on every page of PA (`background`), and offer what it has on a day, such as a payment, for the planner to show (`days`). Migrations are append-only: add a new entry, never edit an old one.

## Checks

```bash
npm run typecheck
npm test
```

The tests create temporary databases in your local PostgreSQL and drop them afterwards.
