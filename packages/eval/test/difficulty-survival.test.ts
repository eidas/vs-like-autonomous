/**
 * difficultyFitSurvival 受け入れテスト — M6a-kickoff-prompt.md §1・§4。
 *
 * HANDOFF.md §3.9 の宿題: 現行 difficultyFit（m=C/(C+P)）はスケール混在で符号が逆に出て
 * 「Tier1 に簡単すぎる現状」を「難しすぎ」と誤読していた。生存曲線ベースの新関数が
 * その誤読を解消し「楽すぎ側」を正しく報告することを実測で示す。
 */

import { describe, it, expect } from 'vitest';
import type { RunTelemetry } from '@game/sim-core';
import { BASE_CONTENT } from '@game/content';
import { GreedySurvivalBot, GreedyDpsPolicy } from '@game/bots';
import { runBattery } from '@game/harness';
import {
  difficultyFit,
  difficultyFitSurvival,
  GDIFF_M_VERSION,
  CORRIDOR_HALF_WIDTH,
} from '../src/difficulty.js';

function fakeRun(survivalTicks: number): RunTelemetry {
  return {
    seed: 0,
    endedReason: survivalTicks > 0 ? 'survived' : 'died',
    survivalTicks,
    survivalTimeSec: survivalTicks / 60,
    peakEntityCount: 0,
    totalContactEvents: 0,
    kills: 0,
    playerHpRemaining: 0,
    traceChecksum: 0,
    rngFinalState: 0,
    enemyPressureSeries: [],
    clearPowerSeries: [],
    damageDealtSeries: [],
    crashed: false,
    buildId: '',
    levelUpTimes: [],
    finalLevel: 1,
    killDistanceHistogram: [0, 0, 0, 0, 0, 0, 0, 0],
    movementEntropy: 0,
  };
}

describe('difficultyFitSurvival - synthetic endpoints (M6a-kickoff-prompt.md §4)', () => {
  it('全ラン完走(survivalTicks=maxTicks) -> m 全ビン 1.0、序盤は回廊内・終盤は over（楽すぎ）で pBand>0', () => {
    const maxTicks = 60 * 60; // maxDurationSec=60, dtSec=1/60
    const runs = Array.from({ length: 5 }, () => fakeRun(maxTicks));
    const fit = difficultyFitSurvival(runs, 5, 60);

    expect(fit.m.length).toBe(12); // ceil(60/5)
    expect(fit.m.every(v => v === 1)).toBe(true);

    // 序盤ビン(k=0, tkEnd=5): center = 1 - 0.4*(5/60) ≈ 0.9667、U ≈ 1.0867 > m=1 -> 回廊内
    const earlyCenter = 1 - 0.4 * (5 / 60);
    expect(1).toBeLessThanOrEqual(earlyCenter + CORRIDOR_HALF_WIDTH);

    // 終盤ビン(最終, tkEnd=60): center = 1 - 0.4*(60/60) = 0.6、U = 0.72 < m=1 -> over（楽すぎ）
    const lateCenter = 1 - 0.4 * (60 / 60);
    expect(1).toBeGreaterThan(lateCenter + CORRIDOR_HALF_WIDTH);

    expect(fit.pBand).toBeGreaterThan(0);
  });

  it('全ラン即死(survivalTicks=0) -> m 全ビン 0、under（難しすぎ）罰のみが立つ（over は恒に 0）、gDiff≈0', () => {
    const runs = Array.from({ length: 5 }, () => fakeRun(0));
    const fit = difficultyFitSurvival(runs, 5, 60);

    expect(fit.m.every(v => v === 0)).toBe(true);

    // 回廊中心は curve 全域で > 0（0.6〜0.9667）なので over=max(0, m-U)=0 が全ビンで厳密に成り立つ。
    // つまり pBand は 100% under 由来（「難しすぎ」の誤読が起きない）。
    for (let k = 0; k < fit.m.length; k++) {
      const tkEnd = (k + 1) * 5;
      const center = 1 - 0.4 * (tkEnd / 60);
      const U = center + CORRIDOR_HALF_WIDTH;
      expect(Math.max(0, fit.m[k]! - U)).toBe(0);
    }
    expect(fit.pBand).toBeGreaterThan(0);
    expect(fit.gDiff).toBeLessThan(0.01);
  });

  it('opts.corridorCenter を渡すと m(t) は不変のまま罰則だけ定数回廊に切り替わる（テスト用オーバーライド）', () => {
    const runs = Array.from({ length: 5 }, () => fakeRun(1800)); // 半分だけ生存
    const fitCurve = difficultyFitSurvival(runs, 5, 60);
    const fitConst = difficultyFitSurvival(runs, 5, 60, { corridorCenter: 0.5 });
    expect(fitConst.m).toEqual(fitCurve.m);
    // 罰則は回廊中心の違いにより一般に異なる
    expect(fitConst.penalty).not.toBeCloseTo(fitCurve.penalty, 3);
  });

  it('GDIFF_M_VERSION は survival-v1', () => {
    expect(GDIFF_M_VERSION).toBe('survival-v1');
  });

  it('決定論: 同一入力で 2 回ともビット一致', () => {
    const runs = [fakeRun(1000), fakeRun(2000), fakeRun(3600)];
    const r1 = difficultyFitSurvival(runs, 5, 60);
    const r2 = difficultyFitSurvival(runs, 5, 60);
    expect(r2).toEqual(r1);
  });
});

describe('difficultyFitSurvival - BASE_CONTENT Tier1 実測（HANDOFF §3.9 の誤読解消。M6b-kickoff-prompt.md §2: 実 content 測定テストは DEFAULT_CONTENT ではなく BASE_CONTENT に固定する）', () => {
  it('現行 BASE_CONTENT の Tier1 自由選択は「楽すぎ側」の逸脱のみを報告する（under 寄与は 0）', () => {
    const seeds = Array.from({ length: 50 }, (_, i) => i + 1);
    const result = runBattery({
      seeds,
      botFactory: () => new GreedySurvivalBot(),
      content: BASE_CONTENT,
      config: { maxDurationSec: 60 },
      upgradePolicy: new GreedyDpsPolicy(),
    });

    const survivalFit = difficultyFitSurvival(result.telemetries, 5, 60);
    const shareFit = difficultyFit(result.telemetries, 5); // 旧 share 版（参考測定・比較用）

    // under 寄与が恒に 0（=「難しすぎ」誤読が発生しない）ことを、m(t) と回廊中心から直接検証する。
    let underContribution = 0;
    let overContribution = 0;
    for (let k = 0; k < survivalFit.m.length; k++) {
      const tkEnd = (k + 1) * 5;
      const center = 1 - 0.4 * (tkEnd / 60);
      const U = center + CORRIDOR_HALF_WIDTH;
      const L = center - CORRIDOR_HALF_WIDTH;
      const mk = survivalFit.m[k]!;
      underContribution += Math.max(0, L - mk);
      overContribution += Math.max(0, mk - U);
    }

    expect(underContribution).toBe(0);
    expect(overContribution).toBeGreaterThan(0);
    expect(survivalFit.pBand).toBeGreaterThan(0);
    // gDiff は 1 未満（楽すぎペナルティが乗っている）だが 0 に潰れるほどではない
    // （旧 share 版のように「難しすぎ」側で崩壊していないことの参考比較として shareFit も記録する）。
    expect(survivalFit.gDiff).toBeLessThan(1);
    expect(survivalFit.gDiff).toBeGreaterThan(0);
    // 参考: 旧 share 版の実測値もログに残す（解釈しない。読者が実測を追えるように）。
    // eslint-disable-next-line no-console
    console.log('[difficulty-survival] survivalFit.gDiff=%s shareFit.gDiff=%s', survivalFit.gDiff, shareFit.gDiff);
  });
});
