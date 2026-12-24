-- Adds tables only, so the version of the app already running is not affected.

-- Lines written by the model. A ball without one shows a line written by code, which is worked out
-- from the ball each time and so never needs storing.
create table commentary (
  match_id text not null,
  seq bigint not null,
  text text not null check (char_length(text) between 1 and 300),
  created_at timestamptz not null default now(),
  primary key (match_id, seq),
  -- Old balls are cleared after two hours, and their lines go with them.
  foreign key (match_id, seq) references balls (match_id, seq) on delete cascade
);

create table innings_summaries (
  match_id text not null references matches (id) on delete cascade,
  run_no integer not null check (run_no > 0),
  innings smallint not null check (innings in (1, 2)),
  headline text not null check (char_length(headline) between 1 and 200),
  -- Always read and written as one piece: three of { label, figure, text }.
  highlights jsonb not null check (
    jsonb_typeof(highlights) = 'array' and jsonb_array_length(highlights) = 3
  ),
  written_by text not null default 'code' check (written_by in ('code', 'ai')),
  created_at timestamptz not null default now(),
  primary key (match_id, run_no, innings)
);

-- What the model has cost, so that spending can stop at a daily limit shared by every server.
create table ai_usage (
  day date not null,
  feature text not null check (feature in ('commentary', 'ask', 'moderation', 'summary')),
  calls integer not null default 0 check (calls >= 0),
  failures integer not null default 0 check (failures between 0 and calls),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  -- Millionths of a US dollar.
  cost_microusd bigint not null default 0 check (cost_microusd >= 0),
  primary key (day, feature)
);
