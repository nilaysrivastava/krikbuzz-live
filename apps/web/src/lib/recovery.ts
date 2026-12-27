export interface Verdict {
  missed: number;
  recovered: number;
  repeated: number;
  inOrder: boolean;
}

/** What came back, out of the balls after `had` and up to `upTo`. */
export function verdictOf(had: number, upTo: number, arrived: number[]): Verdict {
  const ours = arrived.filter((seq) => seq > had && seq <= upTo);
  const different = new Set(ours).size;
  return {
    missed: Math.max(0, upTo - had),
    recovered: different,
    repeated: ours.length - different,
    inOrder: ours.every((seq, index) => index === 0 || seq > (ours[index - 1] ?? 0)),
  };
}
