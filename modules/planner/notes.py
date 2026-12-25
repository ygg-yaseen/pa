"""One note for each day."""

from typing import Annotated

from fastapi import Path

from base.db import Database, with_words
from base.fields import Day
from base.sessions import Db
from base.web import Exactly, Router, rule

from .live import tell

router = Router()
OnDay = Annotated[Day, Path()]


@router.get('/notes/{day}')
async def note(day: OnDay, db: Db):
    return {'text': await db.value('select text from pl_note where day=$1', day) or ''}


class Note(Exactly):
    text: Annotated[str, rule(lambda v: len(v) <= 50_000, 'This note is too long')]


@router.put('/notes/{day}')
async def keep_note(day: OnDay, b: Note, db: Db):
    if b.text.strip():
        await db.run('insert into pl_note(day,text) values ($1,$2) on conflict (day) do update set text=excluded.text, changed_at=now()', day, b.text)
    else:
        await db.run('delete from pl_note where day=$1', day)
    tell(db, notes=True)
    return {'ok': True}


async def search_notes(db: Database, words: str, limit: int = 30) -> list[dict]:
    """The notes with all these words, latest first, each with the place around the first of them."""
    first = words.split()[0].lower()
    return [{'day': r['day'], 'text': _around(r['text'], first)}
            for r in await db.rows('select day, text from pl_note where text ilike all($1) order by day desc limit $2', with_words(words), limit)]


def _around(text: str, word: str) -> str:
    flat = ' '.join(text.split())
    at = max(0, flat.lower().find(word))
    start = 0 if at < 40 else flat.rfind(' ', 0, at - 19) + 1
    return f'{"…" if start else ""}{flat[start:start + 160]}{"…" if len(flat) > start + 160 else ""}'
