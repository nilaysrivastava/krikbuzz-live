-- Adds one table only, so the version of the app already running is not affected.
create table chat_reports (
  message_id uuid not null references chat_messages (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- One fan counts once, however often they press the button.
  primary key (message_id, user_id)
);
create index chat_reports_user_idx on chat_reports (user_id);
