/**
 * One login that opens every feature, shown on the login page. It is public on purpose.
 *
 * It may nudge the next ball and remove chat messages. The server refuses to change its password or
 * to delete it, so one visitor cannot lock out the next.
 */
export const DEMO_LOGIN = { email: 'admin@krikbuzz.test', password: 'admin-demo-2026' };
