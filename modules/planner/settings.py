"""How somebody likes the Planner."""

import json
import re
from typing import Annotated, Literal

from pydantic import Field

from base.db import Database
from base.fields import part_of, sent, whole
from base.web import Exactly, Problem, rule

Quarter = Annotated[str, rule(re.compile('([01][0-9]|2[0-3]):(00|15|30|45)').fullmatch, 'Choose a time')]


class Settings(Exactly):
    week_start: whole(0, 6) = 0  # 0 is Sunday
    clock: Literal['12', '24'] = '12'
    day_start: Quarter = '09:00'  # working hours
    day_end: Quarter = '18:00'
    length: whole(5, 480) = 60  # minutes of a new event
    default_calendar: int | None = None
    show_tasks: bool = True  # on the calendar
    hidden_apps: Annotated[list[Annotated[str, Field(max_length=40)]], Field(max_length=40)] = []  # apps whose days are not shown
    app_reminder: whole(0, 14) | None = 1  # how many days ahead to be reminded of what other apps want done, such as a payment. None: not at all
    task_reminder: Quarter | None = '09:00'  # when to be reminded of the tasks that only have a day. None: not at all


SettingsChange = part_of(Settings)
_defaults = Settings().model_dump()


async def read_settings(db: Database) -> dict:
    return _defaults | {r['key']: r['value'] for r in await db.rows('select key, value from pl_setting') if r['key'] in _defaults}


async def write_settings(db: Database, change: SettingsChange):
    values = sent(change)
    now = await read_settings(db) | values
    if now['day_end'] <= now['day_start']:
        raise Problem(400, 'The day must end after it starts')
    for key, value in values.items():
        await db.run('insert into pl_setting values ($1,$2) on conflict (key) do update set value=excluded.value', key, json.dumps(value))
