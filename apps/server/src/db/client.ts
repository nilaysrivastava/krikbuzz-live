import postgres from 'postgres';

type ConnectOptions = Pick<
  postgres.Options<Record<string, never>>,
  'max' | 'idle_timeout' | 'max_lifetime' | 'onclose'
>;

export type Sql = ReturnType<typeof connect>;
export type Transaction = Parameters<Parameters<Sql['begin']>[1]>[0];
/** Anything that can run a query: the pool, or a transaction already in progress. */
export type Queryable = Sql | Transaction;

export function connect(url: string, overrides: ConnectOptions = {}) {
  return postgres(url, {
    max: 10,
    connect_timeout: 10,
    idle_timeout: 60,
    onnotice: () => {},
    // snake_case columns in SQL, camelCase in TypeScript.
    transform: postgres.camel,
    types: {
      // seq is a bigint. It fits a JavaScript number until 9 quadrillion balls have been bowled.
      bigint: { to: 20, from: [20], serialize: String, parse: Number },
    },
    connection: {
      application_name: 'krikbuzz',
      // A stuck query must fail, not hold the match row and freeze the live feed.
      statement_timeout: 5_000,
      lock_timeout: 3_000,
      idle_in_transaction_session_timeout: 10_000,
    },
    ...overrides,
  });
}
