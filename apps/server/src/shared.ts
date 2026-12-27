/**
 * When many fans ask for the same thing at the same moment, the work is done once and shared.
 *
 * Put whatever would change the answer into the key. Then an old answer can never be given for a new
 * question, and `freshForMs` only limits how long small things around it may lag behind.
 */
export class Shared<T> {
  private readonly freshForMs: number;
  private readonly known = new Map<string, { at: number; answer: Promise<T> }>();

  constructor(freshForMs: number) {
    this.freshForMs = freshForMs;
  }

  get(key: string, work: () => Promise<T>): Promise<T> {
    const now = Date.now();
    // Few keys are fresh at any time, so looking through all of them is quick.
    for (const [old, { at }] of this.known) {
      if (now - at >= this.freshForMs) this.known.delete(old);
    }
    const found = this.known.get(key);
    if (found) return found.answer;
    const entry = { at: now, answer: work() };
    this.known.set(key, entry);
    // A failure must not be handed to those who come after it.
    entry.answer.catch(() => {
      if (this.known.get(key) === entry) this.known.delete(key);
    });
    return entry.answer;
  }
}
