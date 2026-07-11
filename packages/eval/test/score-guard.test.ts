/**
 * highWaterRegression の受け入れテスト — M6a-kickoff-prompt.md §3・§4。
 * HANDOFF.md §3.6「退行値を履歴に積むと再実行で忘却する」問題の解消を実測で示す。
 */

import { describe, it, expect } from 'vitest';
import { highWaterRegression } from '../src/score-guard.js';
import type { ScoreHistoryEntry } from '../src/score-guard.js';

function entry(total: number, overrides: Partial<ScoreHistoryEntry> = {}): ScoreHistoryEntry {
  return { rubricVersion: 1, seedSetId: 'm3-battery-v1', botVersion: 'bot-v1', total, ...overrides };
}

describe('highWaterRegression', () => {
  it('新エポックの初回（該当エントリなし）は退行なし', () => {
    const result = highWaterRegression([], entry(0.5));
    expect(result.isRegression).toBe(false);
    expect(result.highWater).toBeUndefined();
    expect(result.decline).toBeUndefined();
  });

  it('高水位より大きく下回る -> 退行検出', () => {
    const history = [entry(0.9), entry(0.95), entry(0.92)];
    const result = highWaterRegression(history, entry(0.85));
    expect(result.highWater).toBe(0.95);
    expect(result.decline).toBeCloseTo(0.1, 9);
    expect(result.isRegression).toBe(true);
  });

  it('高水位以上 -> 退行なし', () => {
    const history = [entry(0.9), entry(0.95)];
    const result = highWaterRegression(history, entry(0.96));
    expect(result.isRegression).toBe(false);
  });

  it('epsilon 境界: decline が epsilon をわずかに下回れば退行としない、わずかに超えれば退行とする', () => {
    const history = [entry(0.95)];
    const justUnder = highWaterRegression(history, entry(0.9401), 0.01); // decline ≈ 0.0099 < 0.01
    expect(justUnder.isRegression).toBe(false);
    const justOver = highWaterRegression(history, entry(0.9399), 0.01); // decline ≈ 0.0101 > 0.01
    expect(justOver.isRegression).toBe(true);
  });

  it('忘却しない: 退行値を履歴に積んだ後に再実行しても、同じ高水位と比較して再度退行検出する', () => {
    // 1 回目: 高水位 0.95 に対して 0.80 に退行 -> 検出される
    const historyBefore = [entry(0.9), entry(0.95)];
    const first = highWaterRegression(historyBefore, entry(0.80));
    expect(first.isRegression).toBe(true);
    expect(first.highWater).toBe(0.95);

    // 「直前エントリとの比較」であれば、退行値 0.80 が履歴に積まれた後の再実行は
    // 「直前 = 0.80」との比較になり退行を検出できなくなる（HANDOFF §3.6 の忘却バグ）。
    // 高水位マークならこの罠を回避できることを示す。
    const historyAfter = [...historyBefore, entry(0.80)];
    const second = highWaterRegression(historyAfter, entry(0.80));
    expect(second.highWater).toBe(0.95); // 高水位は 0.80 に引きずられず 0.95 のまま
    expect(second.isRegression).toBe(true); // 同じ退行が再び検出される（忘却しない）
  });

  it('botVersion が変わったら新エポックとして比較しない', () => {
    const history = [entry(0.95, { botVersion: 'bot-v1' })];
    const result = highWaterRegression(history, entry(0.10, { botVersion: 'bot-v2' }));
    expect(result.highWater).toBeUndefined();
    expect(result.isRegression).toBe(false);
  });

  it('rubricVersion が変わったら新エポックとして比較しない', () => {
    const history = [entry(0.95, { rubricVersion: 1 })];
    const result = highWaterRegression(history, entry(0.10, { rubricVersion: 2 }));
    expect(result.highWater).toBeUndefined();
    expect(result.isRegression).toBe(false);
  });

  it('自分自身が history に含まれていても最高値なら退行にならない（entry.total が高水位そのもの）', () => {
    const history = [entry(0.8), entry(0.9)];
    const candidate = entry(0.9);
    const historyWithSelf = [...history, candidate];
    const result = highWaterRegression(historyWithSelf, candidate);
    expect(result.highWater).toBe(0.9);
    expect(result.decline).toBe(0);
    expect(result.isRegression).toBe(false);
  });
});
