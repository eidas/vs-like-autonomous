/**
 * パラメータパッチとクールダウン — M6a-kickoff-prompt.md §2.6。
 * path 形式（凍結）:
 *   "weapons.<id>.<field>" | "passives.<id>.modifiers.<key>" |
 *   "enemyDefs.<id>.<field>" | "waveRules.<id>.<field>" | "xpCurve.<field>"
 * 純関数。content パッケージのファイルは書き換えず、非破壊コピーを返す。
 */

import type { SimContent, WeaponDef, PassiveDef, EnemyDef, WaveRule } from '@game/sim-core';
import { COOLDOWN_CYCLES } from './constants.js';
import type { ExperimentRecord } from './types.js';

/**
 * content の path で指定したフィールドの現在値を読む（CLI が paramChanges.from を
 * 埋めるために使う）。applyParamChange と対になる読み取り専用ヘルパー。
 */
export function getParamValue(content: SimContent, path: string): number {
  const parts = path.split('.');
  const [section, ...rest] = parts;

  switch (section) {
    case 'weapons': {
      const [id, field] = rest;
      const w = content.weapons.find(w => w.id === id);
      if (!w || !field) throw new Error(`getParamValue: invalid weapons path "${path}"`);
      return (w as unknown as Record<string, number>)[field]!;
    }
    case 'passives': {
      const [id, modifiersLit, key] = rest;
      const p = content.passives.find(p => p.id === id);
      if (!p || modifiersLit !== 'modifiers' || !key) {
        throw new Error(`getParamValue: invalid passives path "${path}"`);
      }
      return p.modifiers[key] ?? 0;
    }
    case 'enemyDefs': {
      const [id, field] = rest;
      const e = content.enemyDefs.find(e => e.id === id);
      if (!e || !field) throw new Error(`getParamValue: invalid enemyDefs path "${path}"`);
      return (e as unknown as Record<string, number>)[field]!;
    }
    case 'waveRules': {
      const [id, field] = rest;
      const w = content.waveRules.find(w => w.id === id);
      if (!w || !field) throw new Error(`getParamValue: invalid waveRules path "${path}"`);
      return (w as unknown as Record<string, number>)[field]!;
    }
    case 'xpCurve': {
      const [field] = rest;
      if (!field) throw new Error(`getParamValue: invalid xpCurve path "${path}"`);
      return (content.xpCurve as unknown as Record<string, number>)[field]!;
    }
    default:
      throw new Error(`getParamValue: unsupported path section "${section}" in "${path}"`);
  }
}

/**
 * content の path で指定したフィールドを to に書き換えた非破壊コピーを返す。
 * 対象が見つからない（id 不一致）場合は該当要素を変更せずに返す（配列自体は新規コピー）。
 */
export function applyParamChange(content: SimContent, path: string, to: number): SimContent {
  const parts = path.split('.');
  const [section, ...rest] = parts;

  switch (section) {
    case 'weapons': {
      const [id, field] = rest;
      if (!id || !field) throw new Error(`applyParamChange: invalid weapons path "${path}"`);
      const weapons: WeaponDef[] = content.weapons.map(w =>
        w.id === id ? ({ ...w, [field]: to } as WeaponDef) : w,
      );
      return { ...content, weapons };
    }
    case 'passives': {
      const [id, modifiersLit, key] = rest;
      if (!id || modifiersLit !== 'modifiers' || !key) {
        throw new Error(`applyParamChange: invalid passives path "${path}"`);
      }
      const passives: PassiveDef[] = content.passives.map(p =>
        p.id === id ? { ...p, modifiers: { ...p.modifiers, [key]: to } } : p,
      );
      return { ...content, passives };
    }
    case 'enemyDefs': {
      const [id, field] = rest;
      if (!id || !field) throw new Error(`applyParamChange: invalid enemyDefs path "${path}"`);
      const enemyDefs: EnemyDef[] = content.enemyDefs.map(e =>
        e.id === id ? ({ ...e, [field]: to } as EnemyDef) : e,
      );
      return { ...content, enemyDefs };
    }
    case 'waveRules': {
      const [id, field] = rest;
      if (!id || !field) throw new Error(`applyParamChange: invalid waveRules path "${path}"`);
      const waveRules: WaveRule[] = content.waveRules.map(w =>
        w.id === id ? ({ ...w, [field]: to } as WaveRule) : w,
      );
      return { ...content, waveRules };
    }
    case 'xpCurve': {
      const [field] = rest;
      if (!field) throw new Error(`applyParamChange: invalid xpCurve path "${path}"`);
      return { ...content, xpCurve: { ...content.xpCurve, [field]: to } };
    }
    default:
      throw new Error(`applyParamChange: unsupported path section "${section}" in "${path}"`);
  }
}

/**
 * 直近 5 件（COOLDOWN_CYCLES）の decision==='accept' の実験の paramChanges.path と
 * path が重複していたら true（design.md §10.7・§12「クールダウン 5 サイクル」）。
 * log は時系列昇順（末尾が最新）を仮定する。
 */
export function cooldownViolation(log: ExperimentRecord[], path: string): boolean {
  const accepted = log.filter(e => e.decision === 'accept');
  const recent = accepted.slice(-COOLDOWN_CYCLES);
  return recent.some(e => e.paramChanges.some(pc => pc.path === path));
}
