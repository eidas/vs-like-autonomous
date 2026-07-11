/**
 * 高水位マーク退行検出 — HANDOFF.md §3.6 の宿題（M6a-kickoff-prompt.md §3）。
 *
 * 従来の score-cycle は「直前エントリとの比較」で退行を判定していた。
 * これだと退行値がいったん履歴に積まれた後に再実行すると、「直前」が退行値そのものになり、
 * 同じ退行を二度と検出できなくなる（忘却する。HANDOFF §3.6）。
 *
 * 高水位マーク（同一 botVersion かつ同一 rubricVersion のエントリの最高 total）と比較すれば、
 * 退行値を履歴に積んでも高水位そのものは動かないため、再実行しても同じ基準で検出し続けられる。
 *
 * 純関数。Math.random・壁時計禁止。
 */

export interface ScoreHistoryEntry {
  rubricVersion: number;
  seedSetId: string;
  total: number;
  /** ボット識別子（測定エポックの記録）。既存エントリには無い場合がある。 */
  botVersion?: string;
}

export interface HighWaterRegressionResult {
  /** 高水位より epsilon を超えて下回っていれば true。 */
  isRegression: boolean;
  /** 比較に使った高水位（同一 botVersion・同一 rubricVersion の履歴の最高 total）。
   *  該当エントリが無ければ undefined（新エポックの初回、退行なし扱い）。 */
  highWater: number | undefined;
  /** highWater − entry.total。highWater が undefined のときは undefined。 */
  decline: number | undefined;
}

/**
 * entry を、history の中で「同一 botVersion かつ同一 rubricVersion」を持つエントリの
 * 最高 total（高水位マーク）と比較する。
 *
 * - history に entry 自身が含まれていても、含まれていなくても結果は変わらない
 *   （entry.total 自身が最高値であれば highWater === entry.total となり decline <= 0 で退行なし）。
 * - 該当するエントリが history に 1 件も無ければ、新エポックの初回として退行なしを返す。
 * - `entry.total < highWater − epsilon` なら退行（isRegression = true）。
 */
export function highWaterRegression(
  history: ScoreHistoryEntry[],
  entry: ScoreHistoryEntry,
  epsilon = 0.01,
): HighWaterRegressionResult {
  let highWater: number | undefined;

  for (const e of history) {
    if (e.rubricVersion !== entry.rubricVersion) continue;
    if (e.botVersion !== entry.botVersion) continue;
    if (highWater === undefined || e.total > highWater) {
      highWater = e.total;
    }
  }

  if (highWater === undefined) {
    return { isRegression: false, highWater: undefined, decline: undefined };
  }

  const decline = highWater - entry.total;
  return { isRegression: decline > epsilon, highWater, decline };
}
