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

/**
 * 中央絶対偏差（Median Absolute Deviation）。
 * MAD = median( |x_i - median(x)| )。空配列の場合は 0。
 */
export function mad(values: number[]): number {
  if (values.length === 0) return 0;
  const m = median(values);
  const deviations = values.map(v => Math.abs(v - m));
  return median(deviations);
}

/**
 * ロバスト z スコア（design.md §10.5 の式）。
 *
 * σ̂ = 1.4826 × MAD（正規分布でのσの一致推定）
 * z_i = (P_i − m) / σ̂
 *
 * MAD = 0 の場合（全値同一）: 全 z = 0。0 除算を返さない。
 * 空配列の場合は空配列を返す。
 */
export function robustZ(values: number[]): number[] {
  if (values.length === 0) return [];
  const m = median(values);
  const madVal = mad(values);
  if (madVal === 0) {
    // 全値が同一（または MAD が 0）: 全 z = 0
    return values.map(() => 0);
  }
  const sigmaHat = 1.4826 * madVal;
  return values.map(v => (v - m) / sigmaHat);
}
