/**
 * 感度解析とステップ幅 — M6b-kickoff-prompt.md §3.2（design.md §10.6）。
 * 純関数（乱数・壁時計禁止）。凍結定数は constants.ts（SENSITIVITY_GAMMA・MAX_STEP_FRACTION）。
 */

import type { SimContent } from '@game/sim-core';
import { getParamValue, applyParamChange } from './params.js';
import {
  SENSITIVITY_H_REL_DEFAULT,
  SENSITIVITY_GAMMA,
  MAX_STEP_FRACTION,
  SENSITIVITY_GRADIENT_EPS,
} from './constants.js';

export interface EstimateSensitivityOpts {
  content: SimContent;
  path: string;
  /** 相対摂動幅 ±h（既定 SENSITIVITY_H_REL_DEFAULT=0.10。初期値であり凍結ではない）。 */
  hRel?: number;
  /** CRN: θ(1+h)・θ(1−h) 両方を同一シード集合で評価する。 */
  seeds: number[];
  /** 指標関数（テスト用に注入可能）。 */
  metric: (content: SimContent, seeds: number[]) => number;
  /**
   * 逸脱点（M6b-kickoff-prompt.md のスケッチには無いフィールド。実測で発見した不具合の修正のため
   * 追加した）: *Ticks 系フィールドは true にすると θ(1±h) を整数へ丸めてから評価する。
   * 理由: sim-core は spawnIntervalTicks を `tick % spawnIntervalTicks !== 0` という厳密な整数剰余で
   * 判定する（packages/sim-core/src/sim.ts）。非整数の摂動値（例: 12 → 10.8/13.2）を渡すと
   * 「ほぼ一致しない剰余」になり、実質的にスポーンが起きなくなる退化領域に落ちる。これは滑らかな
   * ±10% 摂動ではなく、baseline(12) と全く異質な壊れた挙動になり、勾配が偽の 0（もしくは無意味な値）
   * に潰れる。丸めで両側が baseline と同値になった場合は proposeStep と同じ規約で最小 |Δθ|=1 の
   * 対称摂動にフォールバックする。実際に使った摂動幅（非対称になりうる）から中心差分の分母を
   * 再計算するため、hAbs は理論値ではなく実測の (thetaPlus−thetaMinus)/2 を使う。
   */
  integerParam?: boolean;
}

export interface SensitivityResult {
  gradient: number;
  metricPlus: number;
  metricMinus: number;
}

/**
 * ∂指標/∂θ を中心差分で推定する（design.md §10.6）:
 *   gradient = (M(θ(1+h)) − M(θ(1−h))) / (2·h·θ)
 * θ=0 の場合（絶対摂動幅が定義できない）は gradient=0 を返す（呼び出し側の
 * proposeStep が |gradient|<eps でステップ不能として扱う）。
 */
export function estimateSensitivity(opts: EstimateSensitivityOpts): SensitivityResult {
  const hRel = opts.hRel ?? SENSITIVITY_H_REL_DEFAULT;
  const theta = getParamValue(opts.content, opts.path);
  const hAbs = hRel * theta;

  let thetaPlus = theta + hAbs;
  let thetaMinus = theta - hAbs;
  let halfSpan = hAbs;

  if (opts.integerParam) {
    thetaPlus = Math.round(thetaPlus);
    thetaMinus = Math.round(thetaMinus);
    if (thetaPlus === theta) thetaPlus = theta + 1;
    if (thetaMinus === theta) thetaMinus = theta - 1;
    halfSpan = (thetaPlus - thetaMinus) / 2;
  }

  const contentPlus = applyParamChange(opts.content, opts.path, thetaPlus);
  const contentMinus = applyParamChange(opts.content, opts.path, thetaMinus);

  const metricPlus = opts.metric(contentPlus, opts.seeds);
  const metricMinus = opts.metric(contentMinus, opts.seeds);

  const gradient = halfSpan !== 0 ? (metricPlus - metricMinus) / (2 * halfSpan) : 0;

  return { gradient, metricPlus, metricMinus };
}

export interface ProposeStepOpts {
  currentValue: number;
  gradient: number;
  /** 目標との差 Δ（正 = metric を上げたい量）。 */
  deficit: number;
  /** *Ticks 系フィールドは true（整数丸め・最小 |Δθ|=1 を保証）。 */
  integerParam: boolean;
}

/**
 * 減衰ニュートン法によるステップ幅（design.md §10.6・§12、凍結）:
 *   Δθ = +γ·deficit/gradient （metric を deficit ぶん動かす向き。γ=0.5 固定）
 *   |Δθ| ≤ 0.15·|currentValue| にクランプ
 *   integerParam なら丸めて最小 |Δθ|=1 を保証
 * |gradient| < 1e-9（勾配 0 近傍）なら null（ステップ不能）。
 */
export function proposeStep(opts: ProposeStepOpts): number | null {
  const { currentValue, gradient, deficit, integerParam } = opts;

  if (Math.abs(gradient) < SENSITIVITY_GRADIENT_EPS) return null;

  let deltaTheta = (SENSITIVITY_GAMMA * deficit) / gradient;

  const maxAbs = MAX_STEP_FRACTION * Math.abs(currentValue);
  if (Math.abs(deltaTheta) > maxAbs) {
    deltaTheta = Math.sign(deltaTheta) * maxAbs;
  }

  if (integerParam) {
    let rounded = Math.round(deltaTheta);
    if (rounded === 0 && deltaTheta !== 0) {
      rounded = deltaTheta > 0 ? 1 : -1;
    }
    deltaTheta = rounded;
  }

  return currentValue + deltaTheta;
}
