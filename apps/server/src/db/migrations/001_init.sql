create table users (
  id uuid primary key default uuidv7(),
  email text not null unique check (email = lower(email) and length(email) <= 254),
  password_hash text not null,
  name text not null check (char_length(name) between 1 and 40),
  role text not null default 'fan' check (role in ('fan', 'admin')),
  created_at timestamptz not null default now()
);

-- Only a hash of each token is kept, so a leaked database cannot be used to log in as anyone.
create table sessions (
  token_hash bytea primary key check (octet_length(token_hash) = 32),
  user_id uuid not null references users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check (expires_at > created_at)
);
create index sessions_user_id_idx on sessions (user_id);
create index sessions_expires_at_idx on sessions (expires_at);

create table teams (
  id text primary key,
  name text not null unique,
  short_name text not null unique,
  color text not null check (color ~ '^#[0-9A-F]{6}$')
);

create table players (
  id text primary key,
  team_id text not null references teams (id) on delete restrict,
  name text not null,
  role text not null check (role in ('batter', 'keeper', 'allrounder', 'bowler')),
  bat_hand text not null check (bat_hand in ('left', 'right')),
  batting_position smallint not null check (batting_position between 1 and 11),
  unique (team_id, batting_position)
);

create table matches (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  title text not null,
  venue text not null,
  home_team_id text not null references teams (id) on delete restrict,
  away_team_id text not null references teams (id) on delete restrict,
  overs_per_innings smallint not null check (overs_per_innings between 1 and 20),
  -- A looping match starts again when it finishes. Each time through is one "run".
  loops boolean not null default false,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'completed')),
  run_no integer not null default 0 check (run_no >= 0),
  run_first_seq bigint not null default 1,
  -- The only source of new sequence numbers. It never goes down, even across runs.
  last_seq bigint not null default 0 check (last_seq >= 0),
  batting_first_id text references teams (id) on delete restrict,
  -- The over being bowled. Predictions compare against this while holding a lock on the row.
  current_innings smallint not null default 0 check (current_innings between 0 and 2),
  current_over smallint not null default 0 check (current_over >= 0),
  -- An outcome an admin has asked for. The next ball uses it once and clears it.
  next_outcome text check (next_outcome in (
    'dot', 'one', 'two', 'three', 'four', 'six', 'wicket', 'wide', 'noball', 'bye', 'legbye'
  )),
  updated_at timestamptz not null default now(),
  check (home_team_id <> away_team_id),
  check (batting_first_id is null or batting_first_id in (home_team_id, away_team_id)),
  check (run_first_seq <= last_seq + 1),
  check ((run_no = 0) = (batting_first_id is null))
);

-- The source of truth. Every score is worked out from these rows and never stored separately,
-- apart from score_*, a copy of the total straight after each ball that is handy for the feed.
create table balls (
  match_id text not null references matches (id) on delete cascade,
  seq bigint not null check (seq > 0),
  run_no integer not null check (run_no > 0),
  innings smallint not null check (innings in (1, 2)),
  over_no smallint not null check (over_no between 0 and 19),
  ball_no smallint not null check (ball_no between 1 and 6),
  striker_id text not null references players (id) on delete restrict,
  non_striker_id text not null references players (id) on delete restrict,
  bowler_id text not null references players (id) on delete restrict,
  runs_bat smallint not null check (runs_bat between 0 and 6),
  extra_type text check (extra_type in ('wide', 'noball', 'bye', 'legbye')),
  extra_runs smallint not null check (extra_runs between 0 and 6),
  is_legal boolean not null generated always as (
    extra_type is null or extra_type in ('bye', 'legbye')
  ) stored,
  wicket_kind text check (wicket_kind in ('bowled', 'caught', 'lbw', 'stumped', 'runout')),
  player_out_id text references players (id) on delete restrict,
  fielder_id text references players (id) on delete restrict,
  shot_angle smallint check (shot_angle between 0 and 359),
  shot_distance smallint check (shot_distance between 0 and 130),
  speed_kph smallint not null check (speed_kph between 40 and 170),
  score_runs smallint not null check (score_runs >= 0),
  score_wickets smallint not null check (score_wickets between 0 and 10),
  score_legal_balls smallint not null check (score_legal_balls between 0 and 120),
  created_at timestamptz not null default now(),
  -- Two servers can never store the same ball twice, and replay reads straight down this index.
  primary key (match_id, seq),
  check (striker_id <> non_striker_id),
  check ((extra_type is null) = (extra_runs = 0)),
  check ((wicket_kind is null) = (player_out_id is null)),
  check (fielder_id is null or wicket_kind is not null),
  check ((shot_angle is null) = (shot_distance is null))
);
