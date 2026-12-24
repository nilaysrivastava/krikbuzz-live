-- Adds one table only, so the version of the app already running is not affected.

create table wicket_alerts (
  -- The address the browser's push service gave this device. One device has one row.
  endpoint text primary key check (char_length(endpoint) between 1 and 1000),
  user_id uuid not null references users (id) on delete cascade,
  match_id text not null references matches (id) on delete cascade,
  -- Alerts last for one match. The demo never stops, so without this they never would either.
  run_no integer not null check (run_no > 0),
  -- The device's own keys. Alerts are encrypted with them, so the push service cannot read them.
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index wicket_alerts_match_idx on wicket_alerts (match_id, run_no);
create index wicket_alerts_user_idx on wicket_alerts (user_id, created_at desc);
