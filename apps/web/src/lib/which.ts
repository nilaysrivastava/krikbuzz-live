/** The match this page is about, from an address such as "/?match=super-five". */
export function matchIn(search: string): string {
  const asked = new URLSearchParams(search).get('match') ?? '';
  return /^[a-z0-9-]{1,40}$/.test(asked) ? asked : 'demo';
}

/** Switching to another match opens the page again, so this never changes while it is open. */
export const MATCH_ID = matchIn(globalThis.location?.search ?? '');
/** Where the API keeps everything about it. */
export const MATCH_PATH = `/matches/${MATCH_ID}`;
export const linkTo = (id: string) => (id === 'demo' ? '/' : `/?match=${id}`);
