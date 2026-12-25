/** Round numbers from 0 to a little above the highest value. */
export function ticksUpTo(highest: number, about = 4): number[] {
  const rough = Math.max(1, highest) / about;
  const step = [2, 5, 10, 20, 25, 50, 100].find((size) => size >= rough) ?? 100;
  const count = Math.max(1, Math.ceil(highest / step));
  return Array.from({ length: count + 1 }, (_, index) => index * step);
}
