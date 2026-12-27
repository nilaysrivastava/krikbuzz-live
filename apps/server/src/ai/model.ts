/**
 * All we need from a language model. Each provider is one file that implements this, so changing
 * provider never touches the features.
 */
export interface Model {
  readonly name: string;
  /** US dollars per million tokens. */
  readonly price: { input: number; output: number };
  /** For a spare with few calls: it is only asked when a fan is waiting for the reply. */
  readonly onlyIfUrgent?: boolean;
  /** Must stop when the signal aborts, and throw if anything goes wrong. */
  generate(request: ModelRequest): Promise<ModelReply>;
}

export interface ModelRequest {
  /** Written by us. */
  instructions: string;
  /** Data to work on. It can hold a fan's own words, so it is never treated as instructions. */
  input: string;
  /** The shape the reply must have, as JSON Schema. */
  schema: Record<string, unknown>;
  maxTokens: number;
  /** Whether a fan is waiting for the reply. */
  urgent: boolean;
  signal: AbortSignal;
}

export interface ModelReply {
  /** The parsed JSON. Not trusted: every caller checks it. */
  output: unknown;
  inputTokens: number;
  outputTokens: number;
  /** Who wrote it, when several models work as one. */
  by?: Pick<Model, 'name' | 'price'>;
}

/** The day's allowance does not come back in a few seconds, whatever wait a provider suggests. */
export const TODAY_IS_USED_UP_MS = 10 * 60_000;

/** Undefined if it is not JSON, which then fails the caller's own check. */
export function parseOrNothing(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The provider answered, but did not do the work.
 * - `busy`: we asked too often. It works again after a while.
 * - `refused`: it will not handle this text, because of what the text says.
 * - `failed`: anything else, such as a wrong key or a fault at their end.
 */
export class ModelError extends Error {
  readonly reason: 'busy' | 'refused' | 'failed';
  readonly retryAfterMs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;

  constructor(
    reason: ModelError['reason'],
    message: string,
    more: { retryAfterMs?: number; inputTokens?: number; outputTokens?: number } = {},
  ) {
    super(message);
    this.reason = reason;
    this.retryAfterMs = more.retryAfterMs ?? 0;
    this.inputTokens = more.inputTokens ?? 0;
    this.outputTokens = more.outputTokens ?? 0;
  }
}
