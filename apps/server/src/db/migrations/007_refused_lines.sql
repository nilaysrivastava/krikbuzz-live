-- Sentences the model wrote that our checks refused. Fans can read them on the page about how the app
-- works. They never appear anywhere else.
create table refused_lines (
  id bigint primary key generated always as identity,
  feature text not null check (feature in ('commentary', 'summary')),
  -- What the model wrote, with its gaps still open.
  line text not null check (char_length(line) between 1 and 300),
  problem text not null check (char_length(problem) between 1 and 120),
  -- The line fans saw instead.
  instead text not null check (char_length(instead) between 1 and 300),
  created_at timestamptz not null default now()
);
create index refused_lines_created_at_idx on refused_lines (created_at desc);
