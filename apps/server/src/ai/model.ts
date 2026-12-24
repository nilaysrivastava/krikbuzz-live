/**
 * All we need from a language model. Each provider is one file that implements this, so changing
 * provider never touches the features.
 */
export interface Model {
  readonly name: string;
  /** US dollars per million tokens. */
  readonly price: { input: number; output: number };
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
  signal: AbortSignal;
}

export interface ModelReply {
  /** The parsed JSON. Not trusted: every caller checks it. */
  output: unknown;
  inputTokens: number;
  outputTokens: number;
}
