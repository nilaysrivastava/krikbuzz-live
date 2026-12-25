-- The chance, in per cent, that the side batting first wins, worked out just after the ball. Null
-- for balls bowled before this existed, and for any an older copy of the app bowls in a release.
alter table balls add column win_chance smallint check (win_chance between 0 and 100);
