import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import type { Sql } from './client.ts';

const folder = new URL('./migrations/', import.meta.url);
const LOCK_ID = 727_001;

/** Applies each new .sql file once, in name order. Safe when several instances start together. */
export async function migrate(sql: Sql): Promise<string[]> {
  const names = (await readdir(folder)).filter((name) => name.endsWith('.sql')).sort();
  const files = await Promise.all(
    names.map(async (name) => {
      const text = await readFile(new URL(name, folder), 'utf8');
      return { name, text, checksum: createHash('sha256').update(text).digest('hex') };
    }),
  );

  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK_ID})`;
    await tx`
      create table if not exists schema_migrations (
        name text primary key,
        checksum text not null,
        applied_at timestamptz not null default now()
      )`;
    const rows = await tx<{ name: string; checksum: string }[]>`
      select name, checksum from schema_migrations`;
    const done = new Map(rows.map((row) => [row.name, row.checksum]));

    const applied: string[] = [];
    for (const { name, text, checksum } of files) {
      const previous = done.get(name);
      if (previous === checksum) continue;
      if (previous)
        throw new Error(`${name} was edited after it ran. Add a new migration instead.`);
      await tx.unsafe(text);
      await tx`insert into schema_migrations (name, checksum) values (${name}, ${checksum})`;
      applied.push(name);
    }
    return applied;
  });
}
