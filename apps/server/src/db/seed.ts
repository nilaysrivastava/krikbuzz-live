import { TEAMS } from '@krikbuzz/engine';
import { hashPassword } from '../auth/passwords.ts';
import type { Config } from '../config.ts';
import type { Sql } from './client.ts';

/** Creates the teams, matches and test logins if they are missing. Safe to run on every start. */
export async function seed(sql: Sql, config: Config): Promise<void> {
  const teams = TEAMS.map(({ id, name, shortName, color }) => ({ id, name, shortName, color }));
  const players = TEAMS.flatMap((team) =>
    team.players.map((player, index) => ({
      id: player.id,
      teamId: team.id,
      name: player.name,
      role: player.role,
      batHand: player.batHand,
      battingPosition: index + 1,
    })),
  );
  const matches = [
    {
      id: 'demo',
      title: 'Comets v Tuskers',
      venue: 'Floodlight Oval, Hyderabad',
      homeTeamId: 'comets',
      awayTeamId: 'tuskers',
      oversPerInnings: 20,
      loops: true,
      status: 'live',
    },
    {
      id: 'super-five',
      title: 'Super Five: Tuskers v Comets',
      venue: 'Riverside Ground, Kolkata',
      homeTeamId: 'tuskers',
      awayTeamId: 'comets',
      oversPerInnings: 5,
      loops: false,
      status: 'scheduled',
    },
  ];

  await sql.begin(async (tx) => {
    await tx`insert into teams ${tx(teams)} on conflict (id) do nothing`;
    await tx`insert into players ${tx(players)} on conflict (id) do nothing`;
    await tx`insert into matches ${tx(matches)} on conflict (id) do nothing`;
  });

  await ensureUser(sql, 'admin', 'Match Admin', config.ADMIN_EMAIL, config.ADMIN_PASSWORD);
  await ensureUser(sql, 'fan', 'Test Fan', config.FAN_EMAIL, config.FAN_PASSWORD);
}

async function ensureUser(
  sql: Sql,
  role: 'fan' | 'admin',
  name: string,
  email: string | undefined,
  password: string | undefined,
): Promise<void> {
  if (!email || !password) return;
  const address = email.toLowerCase();
  const [existing] = await sql`select 1 from users where email = ${address}`;
  if (existing) return;
  const passwordHash = await hashPassword(password);
  await sql`
    insert into users (email, password_hash, name, role)
    values (${address}, ${passwordHash}, ${name}, ${role})
    on conflict (email) do nothing`;
}
