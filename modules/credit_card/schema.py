"""The tables of Credit Card. Steps that were shipped never change; new ones go at the end."""

migrations = [
    '''
create table cc_card (
  id int generated always as identity primary key,
  name text not null,
  bank text, network text,
  last4 text check (last4 ~ '^[0-9]{4}$'),
  credit_limit numeric(14,2) check (credit_limit >= 0),
  billing_day int check (billing_day between 1 and 31),
  due_day int check (due_day between 1 and 31),
  color int check (color between 1 and 8),
  notes text,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index cc_card_name on cc_card (lower(name));

create table cc_statement (
  id int generated always as identity primary key,
  card_id int not null references cc_card on delete cascade,
  period date not null check (extract(day from period) = 1),
  statement_date date, due_date date,
  amount_override numeric(14,2),
  min_due numeric(14,2) check (min_due >= 0),
  paid_on date,
  paid_amount numeric(14,2) check (paid_amount >= 0),
  notes text,
  created_at timestamptz not null default now(),
  unique (card_id, period),
  check (paid_on is not null or paid_amount is null)
);
create index cc_statement_period on cc_statement (period);

create table cc_transaction (
  id int generated always as identity primary key,
  statement_id int not null references cc_statement on delete cascade,
  date date not null,
  time time,
  merchant text not null,
  location text,
  category text not null default 'Other',
  bank_category text,
  amount numeric(14,2) not null check (amount >= 0),
  kind text not null check (kind in ('debit','credit','payment')),
  counted boolean not null default true,
  reference text, note text,
  created_at timestamptz not null default now()
);
create index cc_transaction_statement on cc_transaction (statement_id);
create index cc_transaction_date on cc_transaction (date);
create index cc_transaction_category on cc_transaction (category);

-- One row per transaction with everything the screens filter or group on.
-- net: what the row adds to the statement (payments and uncounted rows add nothing).
create view cc_tx as
select t.*, s.card_id, s.period, c.name as card, c.color,
  case when not t.counted or t.kind = 'payment' then 0 when t.kind = 'debit' then t.amount else -t.amount end as net,
  upper(regexp_replace(t.merchant, '^(EMI )?UPI-', '', 'i')) as merchant_key
from cc_transaction t join cc_statement s on s.id = t.statement_id join cc_card c on c.id = s.card_id;

create view cc_bill as
select s.*, c.name as card, c.color, c.last4, x.computed, x.tx_count, x.payments,
  coalesce(s.amount_override, x.computed) as amount,
  case when s.paid_on is not null then 'paid'
       when coalesce(s.amount_override, x.computed) <= 0 then 'nothing due'
       when s.due_date < current_date then 'overdue' else 'unpaid' end as status
from cc_statement s join cc_card c on c.id = s.card_id
cross join lateral (select coalesce(sum(net),0) computed, count(*) tx_count,
  coalesce(sum(amount) filter (where kind='payment'),0) payments from cc_tx where statement_id = s.id) x;
''',

    # "due" is the day a bill has to be paid: the one entered, or else the one the card's due day gives
    '''drop view cc_bill;
create view cc_bill as
select s.*, c.name as card, c.color, c.last4, x.computed, x.tx_count, x.payments,
  coalesce(s.amount_override, x.computed) as amount, d.due,
  case when s.paid_on is not null then 'paid'
       when coalesce(s.amount_override, x.computed) <= 0 then 'nothing due'
       when d.due < current_date then 'overdue' else 'unpaid' end as status
from cc_statement s join cc_card c on c.id = s.card_id
cross join lateral (select coalesce(sum(net),0) computed, count(*) tx_count,
  coalesce(sum(amount) filter (where kind='payment'),0) payments from cc_tx where statement_id = s.id) x
cross join lateral (select (s.period + case when c.due_day <= c.billing_day then interval '1 month' else interval '0' end)::date as first) m
cross join lateral (select coalesce(s.due_date, case when c.due_day is not null then least(m.first + c.due_day - 1, (m.first + interval '1 month' - interval '1 day')::date) end) as due) d;
''',
]
