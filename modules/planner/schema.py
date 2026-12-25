"""The tables of the Planner. Steps that were shipped never change; new ones go at the end."""

migrations = [
    # 1: calendars and events
    '''create table pl_setting (key text primary key, value jsonb not null);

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

   insert into pl_calendar(name, color) values ('Personal', '#257de0');''',

    # 2: tasks
    '''create table pl_list (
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
   create index on pl_task (done_at);''',

    # 3: Google Calendar. The module planner_google keeps what it needs to know here
    '''create table pl_google (
     one boolean primary key default true check (one), -- a single account
     client text not null, -- sealed: the key file Google gave for this PA
     refresh text, -- sealed: the way in, null until somebody signed in
     scopes text not null default '',
     email text,
     listed_at timestamptz, -- when the list of calendars was last read
     synced_at timestamptz,
     problem text, message text);
   -- Which of the account's calendars PA shows. Kept also for those it does not.
   create table pl_google_calendar (google_id text primary key, sync boolean not null);

   alter table pl_calendar
     add google_id text unique,
     add google_base json, -- name, colour and reminders as Google last had them
     add zone text,
     add sync_token text, -- Google then sends only what is new
     add synced_at timestamptz;

   alter table pl_event
     add google_id text,
     add google_home text, -- the Google calendar it is in
     add google_etag text,
     add google_base json, -- how Google last had it: what differs has been changed here
     add google_info json, -- what only Google knows: guests, links
     add google_error text, -- why Google did not take a change
     add sent int; -- the version Google has. Another one still has to go there.
   create unique index pl_event_google on pl_event (google_home, google_id);
   create index on pl_event (id) where version is distinct from sent;''',

    # 4: habits
    '''create table pl_habit (
     id int generated always as identity primary key,
     name text not null check (name <> ''),
     color text not null check (color ~ '^#[0-9a-f]{6}$'),
     days int[] check (days <> '{}'), -- on these weekdays (0 is Sunday) ...
     times smallint check (times between 1 and 7), -- ... or so often a week, on any days
     remind_at time,
     created_at timestamptz not null default now(),
     check ((days is null) <> (times is null)));
   create table pl_habit_day (habit_id int references pl_habit on delete cascade, day date, primary key (habit_id, day));''',

    # 5: a note for each day
    '''create table pl_note (day date primary key, text text not null, changed_at timestamptz not null default now());''',
]
