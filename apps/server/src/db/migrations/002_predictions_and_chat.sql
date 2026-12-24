-- Adds tables only, so the version of the app already running is not affected.

create table predictions (
  id bigint primary key generated always as identity,
  user_id uuid not null references users (id) on delete cascade,
  match_id text not null references matches (id) on delete cascade,
  run_no integer not null check (run_no > 0),
  innings smallint not null check (innings in (1, 2)),
  over_no smallint not null check (over_no between 0 and 19),
  bucket text not null check (bucket in ('0-5', '6-10', '11+')),
  -- void means the over was never bowled, because the innings ended first.
  status text not null default 'open' check (status in ('open', 'scored', 'void')),
  points smallint check (points in (0, 3, 10)),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  -- One prediction per fan per over, however many requests arrive at once.
  unique (user_id, match_id, run_no, innings, over_no),
  check ((status = 'scored') = (points is not null)),
  check ((status = 'open') = (settled_at is null))
);
-- Finds predictions waiting for a result. Stays tiny, because rows leave it once settled.
create index predictions_open_idx on predictions (match_id, run_no, innings, over_no)
  where status = 'open';
-- Reads the leaderboard.
create index predictions_scored_idx on predictions (match_id, run_no, user_id) include (points)
  where status = 'scored';

create table chat_messages (
  -- Version 7 ids sort by time, so the newest messages are read straight off the index.
  id uuid primary key default uuidv7(),
  match_id text not null references matches (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  text text not null check (char_length(text) between 1 and 300),
  created_at timestamptz not null default now()
);
create index chat_messages_match_idx on chat_messages (match_id, id desc);
create index chat_messages_user_idx on chat_messages (user_id);
