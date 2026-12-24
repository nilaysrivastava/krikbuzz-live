import type { Queryable } from '../db/client.ts';

export interface ChatMessage {
  id: string;
  matchId: string;
  user: { id: string; name: string };
  text: string;
  at: string;
}

interface ChatRow {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: Date;
}

const toMessage = (row: ChatRow): ChatMessage => ({
  id: row.id,
  matchId: row.matchId,
  user: { id: row.userId, name: row.userName },
  text: row.text,
  at: row.createdAt.toISOString(),
});

export async function saveMessage(
  sql: Queryable,
  matchId: string,
  user: { id: string; name: string },
  text: string,
): Promise<ChatMessage> {
  const [row] = await sql<ChatRow[]>`
    insert into chat_messages (match_id, user_id, text)
    values (${matchId}, ${user.id}, ${text})
    returning id, match_id, user_id, ${user.name}::text as user_name, text, created_at`;
  if (!row) throw new Error('The message was not stored');
  return toMessage(row);
}

export async function removeMessage(sql: Queryable, id: string): Promise<void> {
  await sql`delete from chat_messages where id = ${id}`;
}

/** The newest messages, oldest first. Pass `before` to page back through older ones. */
export async function recentMessages(
  sql: Queryable,
  matchId: string,
  { before = null, limit = 50 }: { before?: string | null; limit?: number } = {},
): Promise<ChatMessage[]> {
  const rows = await sql<ChatRow[]>`
    select c.id, c.match_id, c.user_id, u.name as user_name, c.text, c.created_at
    from chat_messages c join users u on u.id = c.user_id
    where c.match_id = ${matchId} and (${before}::uuid is null or c.id < ${before}::uuid)
    order by c.id desc
    limit ${limit}`;
  return rows.reverse().map(toMessage);
}
