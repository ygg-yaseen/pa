import type { Migration } from '../registry.ts';

/** One entry per version. Never edit an entry that has shipped; add a new one. */
export const migrations: Migration[] = [
  `create table pl_setting (key text primary key, value jsonb not null);

   create table pl_calendar (
     id int generated always as identity primary key,
     name text not null check (name <> ''),
     color text not null check (color ~ '^#[0-9a-f]{6}$'),
     visible boolean not null default true,
     writable boolean not null default true,
     reminders int[] not null default '{10}');

   create table pl_event (
     id bigint generated always as identity primary key,
     calendar_id int not null references pl_calendar on delete cascade,
     -- A changed or cancelled occurrence belongs to its series and remembers its planned start.
     series_id bigint references pl_event on delete cascade,
     origin text,
     cancelled boolean not null default false,
     title text not null default '', notes text, location text,
     -- All-day events run from midnight to midnight in UTC.
     all_day boolean not null, starts timestamptz not null, ends timestamptz not null, time_zone text not null,
     rule text, dates text[] not null default '{}',
     over_at timestamptz, -- when nothing is left to show; null for a series without an end
     color smallint check (color between 1 and 11),
     busy boolean not null default true,
     reminders int[], -- null: as the calendar says
     version int not null default 1,
     deleted_at timestamptz, -- kept for a moment, so that it can be undone
     created_at timestamptz not null default now(), changed_at timestamptz not null default now(),
     check (ends >= starts), check ((series_id is null) = (origin is null)));
   create unique index pl_event_origin on pl_event (series_id, origin) where deleted_at is null;
   create index on pl_event (calendar_id);
   create index on pl_event (starts);

   insert into pl_calendar(name, color) values ('Personal', '#257de0');`,

  // 2: tasks
  `create table pl_list (
     id int generated always as identity primary key,
     name text not null check (name <> ''),
     color text not null check (color ~ '^#[0-9a-f]{6}$'));
   insert into pl_list(name, color) values ('My tasks', '#257de0');

   create table pl_task (
     id bigint generated always as identity primary key,
     list_id int not null references pl_list on delete cascade,
     parent_id bigint references pl_task on delete cascade, -- a step of another task
     title text not null check (title <> ''), notes text,
     due date, due_time time, -- on the clock of wherever you are
     minutes int check (minutes > 0), -- how long it takes
     priority smallint not null default 0 check (priority between 0 and 3), -- 3 is high
     rule text, -- ticking it off adds the next one
     reminders int[], -- minutes before its time; null: when it is time
     done_at timestamptz,
     position double precision not null,
     version int not null default 1,
     deleted_at timestamptz,
     created_at timestamptz not null default now(), changed_at timestamptz not null default now(),
     check (due is not null or (due_time is null and rule is null)));
   create index on pl_task (list_id);
   create index on pl_task (parent_id);
   create index on pl_task (due);
   create index on pl_task (done_at);`,
];
