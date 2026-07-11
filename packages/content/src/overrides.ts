/**
 * 採用の永続化 — M6b-kickoff-prompt.md §1。
 *
 * path 形式は @game/balance の applyParamChange と同一セマンティクス:
 *   "weapons.<id>.<field>" | "passives.<id>.modifiers.<key>" |
 *   "enemyDefs.<id>.<field>" | "waveRules.<id>.<field>" | "xpCurve.<field>"
 *
 * balance パッケージへの依存は循環リスク（balance -> content が既存の依存方向）があるため、
 * ここでは path 解決ロジックを小さく再実装する。@game/balance の applyParamChange との
 * 等価性は packages/balance/test/m6b.test.ts で全 5 path 形式について機械的に検証する。
 * 純関数（乱数・壁時計・content パッケージ内ファイルの書き換えは一切行わない）。
 */

import type { SimContent, WeaponDef, PassiveDef, EnemyDef, WaveRule } from '@game/sim-core';

/** state/experiment_log.json の ExperimentRecord.experimentId（hashTelemetry 由来の文字列）をそのまま保持する。 */
export interface ContentOverride {
  path: string;
  value: number;
  experimentId: string;
  adoptedAt: string;
}

function applyOnePath(content: SimContent, path: string, value: number): SimContent {
  const parts = path.split('.');
  const [section, ...rest] = parts;

  switch (section) {
    case 'weapons': {
      const [id, field] = rest;
      if (!id || !field) throw new Error(`applyOverrides: invalid weapons path "${path}"`);
      const weapons: WeaponDef[] = content.weapons.map(w =>
        w.id === id ? ({ ...w, [field]: value } as WeaponDef) : w,
      );
      return { ...content, weapons };
    }
    case 'passives': {
      const [id, modifiersLit, key] = rest;
      if (!id || modifiersLit !== 'modifiers' || !key) {
        throw new Error(`applyOverrides: invalid passives path "${path}"`);
      }
      const passives: PassiveDef[] = content.passives.map(p =>
        p.id === id ? { ...p, modifiers: { ...p.modifiers, [key]: value } } : p,
      );
      return { ...content, passives };
    }
    case 'enemyDefs': {
      const [id, field] = rest;
      if (!id || !field) throw new Error(`applyOverrides: invalid enemyDefs path "${path}"`);
      const enemyDefs: EnemyDef[] = content.enemyDefs.map(e =>
        e.id === id ? ({ ...e, [field]: value } as EnemyDef) : e,
      );
      return { ...content, enemyDefs };
    }
    case 'waveRules': {
      const [id, field] = rest;
      if (!id || !field) throw new Error(`applyOverrides: invalid waveRules path "${path}"`);
      const waveRules: WaveRule[] = content.waveRules.map(w =>
        w.id === id ? ({ ...w, [field]: value } as WaveRule) : w,
      );
      return { ...content, waveRules };
    }
    case 'xpCurve': {
      const [field] = rest;
      if (!field) throw new Error(`applyOverrides: invalid xpCurve path "${path}"`);
      return { ...content, xpCurve: { ...content.xpCurve, [field]: value } };
    }
    default:
      throw new Error(`applyOverrides: unsupported path section "${section}" in "${path}"`);
  }
}

/**
 * base に overrides を配列順に適用する（非破壊。base・overrides 引数は変更しない）。
 * 同一 path が複数回登場した場合は後勝ち（配列順、adoptedAt 昇順を前提とする）。
 * overrides が空なら base をそのまま返す（DEFAULT_CONTENT === BASE_CONTENT のビット不変性はここで担保）。
 */
export function applyOverrides(base: SimContent, overrides: ContentOverride[]): SimContent {
  if (overrides.length === 0) return base;
  return overrides.reduce((acc, o) => applyOnePath(acc, o.path, o.value), base);
}
