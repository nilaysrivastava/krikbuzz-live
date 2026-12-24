import type { Queryable, Sql } from '../db/client.ts';
import type { Device } from './push.ts';

const DEVICES_PER_FAN = 5;

interface NewAlert extends Device {
  userId: string;
  matchId: string;
  run: number;
}

/** Asking again changes nothing, except that alerts move to the current match and fan. */
export async function saveDevice(
  sql: Sql,
  { userId, matchId, run, endpoint, keys }: NewAlert,
): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`
      insert into wicket_alerts (endpoint, user_id, match_id, run_no, p256dh, auth)
      values (${endpoint}, ${userId}, ${matchId}, ${run}, ${keys.p256dh}, ${keys.auth})
      on conflict (endpoint) do update set
        user_id = excluded.user_id, match_id = excluded.match_id, run_no = excluded.run_no,
        p256dh = excluded.p256dh, auth = excluded.auth, created_at = now()`;
    // Past the limit, the oldest devices make room.
    await tx`
      delete from wicket_alerts where endpoint in (
        select endpoint from wicket_alerts where user_id = ${userId}
        order by created_at desc, endpoint offset ${DEVICES_PER_FAN})`;
  });
}

export async function removeDevice(sql: Sql, userId: string, endpoint: string): Promise<void> {
  await sql`delete from wicket_alerts where user_id = ${userId} and endpoint = ${endpoint}`;
}

export async function devicesFor(sql: Queryable, matchId: string, run: number): Promise<Device[]> {
  const rows = await sql<{ endpoint: string; p256dh: string; auth: string }[]>`
    select endpoint, p256dh, auth from wicket_alerts
    where match_id = ${matchId} and run_no = ${run}`;
  return rows.map(({ endpoint, p256dh, auth }) => ({ endpoint, keys: { p256dh, auth } }));
}

export async function forgetDevices(sql: Sql, endpoints: string[]): Promise<void> {
  if (endpoints.length === 0) return;
  await sql`delete from wicket_alerts where endpoint in ${sql(endpoints)}`;
}

/** Also clears any left by an earlier match, in case a server stopped before doing so. */
export async function endAlerts(sql: Sql, matchId: string, run: number): Promise<void> {
  await sql`delete from wicket_alerts where match_id = ${matchId} and run_no <= ${run}`;
}
