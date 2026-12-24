import { hash, verify } from '@node-rs/argon2';

// Argon2id (this library's default type) with OWASP's recommended cost.
const COST = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

/**
 * Hashing is slow on purpose, so 50 people signing up together could take every CPU core and delay
 * the next ball. Only two hashes run at a time; the rest wait their turn.
 */
const MAX_AT_ONCE = 2;
let running = 0;
const waiting: (() => void)[] = [];

async function takeTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
  else running += 1;
  try {
    return await work();
  } finally {
    // Hand the place straight to the next in line, so `running` only drops when nobody is waiting.
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

export function hashPassword(password: string): Promise<string> {
  return takeTurn(() => hash(password, COST));
}

const decoy = hashPassword('no account has this password');

/**
 * Checks a password. When the account does not exist it still does the same amount of work, so
 * response times do not reveal which emails are registered.
 */
export async function checkPassword(stored: string | null, password: string): Promise<boolean> {
  const target = stored ?? (await decoy);
  const matches = await takeTurn(() => verify(target, password));
  return stored !== null && matches;
}
