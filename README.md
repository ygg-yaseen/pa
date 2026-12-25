# PA

A personal assistant made of small apps that you turn on as you need them. It keeps records only: it never connects to a bank or moves money. The one thing it can talk to is your own Google Calendar, if you connect it.

| App | State |
| --- | --- |
| Credit Card | Ready: cards, monthly statements, payments, transactions, dashboard, Excel import |
| Planner | Ready: calendar with two-way Google Calendar sync, tasks, a page for each day, habits, notes, reminders |
| Finance, Wishlist | Listed in the App Store as "coming later" |

Connections make the apps work together: **Google Calendar** keeps the Planner in step with Google, and **Card payments in the Planner** shows every card bill on the day it is due. They turn on by themselves with the apps they connect, and you can turn them off in the App Store.

## Run it

Needs Python 3.15, PostgreSQL 14 or newer running locally, and Node 22.12 or newer to build the screens.

```bash
python3.15 -m venv .venv
.venv/bin/pip install --only-binary :all: -r pylock.dev.toml
npm install
npm start
```

`pylock.dev.toml` names the exact packages with their checksums, for a Mac with Apple silicon. On another computer install `requirements-dev.txt` instead.

Open http://localhost:4400. On first use you will:

1. Set a **master password**, which protects the database manager.
2. Create a **database** with its own login and password.
3. Enable the apps you want in the App Store.
4. Optionally use **Import** in Credit Card to load the "Credit Card" sheet of an `.xlsx` workbook.

`npm run dev` starts the server and shows changes to the screens at once, on http://localhost:5173. Settings are optional and listed in `.env.example`.

## Mac app

```bash
npm run mac-app
```

This builds `PA.app` and puts it in Applications, so PA opens in a window of its own with nothing else to start. It needs Apple's command line tools (`xcode-select --install`). The app brings its own packages and uses the Python 3.15 and PostgreSQL already on the Mac. Run it again after changing PA: your records are in PostgreSQL, not in the app.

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
- The server listens on this computer only. To use it from elsewhere, turn sign-in on for every database first, then put it behind HTTPS and set `PA_SECURE_COOKIE` and `PA_ALLOWED_HOSTS`.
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

## How it is built

The server is written in Python with [FastAPI](https://fastapi.tiangolo.com), the screens in JavaScript with Vue and [Frappe UI](https://github.com/frappe/frappe-ui).

```
base/                          databases, sign-in, the App Store, settings
modules/credit_card/           an app
modules/planner/               an app
modules/planner_google/        a connection: the Planner and Google Calendar
modules/planner_credit_card/   a connection: the Planner and Credit Card
mac/                           the Mac app
```

A module is one folder with everything that belongs to it: `__manifest__.py` says what it is, `__init__.py` what it does, `web/` has its screens and `tests/` its tests. PA finds it by itself, and it works in a database once somebody turns it on in the App Store.

### Adding an app

This is a whole app. Its id is the name of its folder, with dashes instead of underscores.

`modules/books/__manifest__.py`

```python
{
    'name': 'Books',
    'summary': 'What I want to read',
    'application': True,
}
```

`modules/books/__init__.py`

```python
from base.fields import words
from base.sessions import Db
from base.web import Body, Router

migrations = ['create table bk_book (id int generated always as identity primary key, title text not null)']
router = Router()


class Book(Body):
    title: words()


@router.get('/books')
async def books(db: Db):
    return await db.rows('select id, title from bk_book order by title')


@router.post('/books', status_code=201)
async def add(b: Book, db: Db):
    return await db.one('insert into bk_book(title) values ($1) returning id', b.title)
```

`modules/books/web/index.js`

```js
export default {
  icon: 'lucide-book-open',
  menu: [{ label: 'Books', icon: 'lucide-book-open', route: '/books', mobile: true }],
  pages: [{ path: '', component: () => import('./Books.vue') }],
};
```

`modules/books/web/Books.vue`

```vue
<script setup>
import { Button, TextInput } from 'frappe-ui';
import { ref } from 'vue';
import { post, useGet } from '#base/api.js';
import AppHeader from '#base/components/AppHeader.vue';
import PageState from '#base/components/PageState.vue';

const { data, error, reload } = useGet(() => '/apps/books/books');
const title = ref('');
async function add() {
  await post('/apps/books/books', { title: title.value });
  title.value = '';
  await reload();
}
</script>
<template>
  <AppHeader title="Books" />
  <PageState v-if="!data" :error="error" @retry="reload" />
  <div v-else class="page">
    <form class="flex items-end gap-2" @submit.prevent="add"><TextInput v-model="title" label="Title" required /><Button label="Add" type="submit" /></form>
    <ul><li v-for="b in data" :key="b.id" class="py-2 text-base">{{ b.title }}</li></ul>
  </div>
</template>
```

- `migrations` make its tables, one step after the other. Only ever add steps at the end: those that were shipped have run in somebody's database.
- Its addresses are below `/api/apps/<id>`. They answer only while the app is on, and only to the owner of the database.
- Everything else a module can have is described at the top of [`base/modules.py`](base/modules.py) and [`base/web/modules.js`](base/web/modules.js).

### Connecting apps

A connection is a module of its own, so that the apps do not need to know about each other. It names them in `depends`, and `'auto_install': True` turns it on as soon as all of them are on. [`modules/planner_credit_card`](modules/planner_credit_card) is a small one: it offers the card bills to the Planner.

In the screens, an app marks where others may add something with `<Place name="planner/side/top" />`, and a connection names what goes there under `places` in its `index.js`.

## Checks

```bash
npm test
```

The tests create temporary databases in your local PostgreSQL, drop them afterwards, and refuse to run on the real ones. [`tests/test_security.py`](tests/test_security.py) goes through every address of every module, so a new module is checked as well: without signing in, with the app turned off, and with hostile values.

To update the Python packages, write a new lock and run the tests:

```bash
.venv/bin/pip lock --only-binary :all: -r requirements.txt -o pylock.toml
.venv/bin/pip lock --only-binary :all: -r requirements-dev.txt -o pylock.dev.toml
.venv/bin/pip install --only-binary :all: -r pylock.dev.toml
```
