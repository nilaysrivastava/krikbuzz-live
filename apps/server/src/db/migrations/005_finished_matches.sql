-- Adds tables only, so the version of the app already running is not affected.

-- Balls are cleared an hour after they are bowled. This is what stays of a match for good. It is a
-- copy, but a safe one: once a match is over, nothing can change its score.
create table finished_matches (
  match_id text not null references matches (id) on delete cascade,
  run_no integer not null check (run_no > 0),
  result text not null check (char_length(result) between 1 and 100),
  -- Null for a tie.
  winner_id text references teams (id) on delete restrict,
  player_of_match_id text not null references players (id) on delete restrict,
  finished_at timestamptz not null,
  -- The scoring engine's final state, which is the whole scorecard. Always read as one piece.
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  primary key (match_id, run_no)
);

-- What each player did in each finished match, to add up records from.
create table player_figures (
  match_id text not null,
  run_no integer not null,
  player_id text not null references players (id) on delete restrict,
  -- All four are null for someone who did not bat.
  runs smallint check (runs >= 0),
  balls_faced smallint check (balls_faced >= 0),
  fours smallint check (fours >= 0),
  sixes smallint check (sixes >= 0),
  -- All three are null for someone who did not bowl.
  balls_bowled smallint check (balls_bowled >= 0),
  conceded smallint check (conceded >= 0),
  wickets smallint check (wickets between 0 and 10),
  primary key (match_id, run_no, player_id),
  foreign key (match_id, run_no) references finished_matches (match_id, run_no) on delete cascade,
  check (num_nulls(runs, balls_faced, fours, sixes) in (0, 4)),
  check (num_nulls(balls_bowled, conceded, wickets) in (0, 3))
);
