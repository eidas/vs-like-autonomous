/**
 * 統計プリミティブ — 外部依存なし、純関数、将来 packages/stats に移動予定。
 * Math.random 禁止・壁時計禁止。ソートは安定（Array.prototype.sort は ES2019 以降安定保証）。
 */

/**
 * 昇順ソートずみ配列から p パーセンタイル値を返す（線形補間）。
 * p は 0..1。空配列の場合は 0 を返す。
 */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return sorted[lo]! * (1 - frac) + sorted[hi]! * frac;
}

/**
 * 数値配列を昇順ソートして返す（元の配列を変更しない）。
 */
export function sortedAsc(values: number[]): number[] {
  return values.slice().sort((a, b) => a - b);
}

/**
 * 中央値。空配列の場合は 0。
 */
export function median(values: number[]): number {
  return percentile(sortedAsc(values), 0.5);
}

/**
 * 算術平均。空配列の場合は 0。
 */
export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}
