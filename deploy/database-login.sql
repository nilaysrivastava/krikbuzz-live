-- Gives the app its own database login. It owns the app's tables and nothing more, so a hole in the
-- app would not hand over the whole database server, as a superuser login would.
--
-- Runs before the app starts, in every release. Safe to repeat.
select set_config('login.password', :'password', false) as hidden \g /dev/null

do $$
declare
  item regclass;
begin
  if not exists (select from pg_roles where rolname = 'krikbuzz_app') then
    create role krikbuzz_app login;
  end if;
  execute format('alter role krikbuzz_app password %L', current_setting('login.password'));
  grant usage, create on schema public to krikbuzz_app;

  -- Tables made before this login existed belong to the superuser.
  for item in
    select oid::regclass from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'r'
      and relowner <> 'krikbuzz_app'::regrole
  loop
    execute format('alter table %s owner to krikbuzz_app', item);
  end loop;
end $$;
