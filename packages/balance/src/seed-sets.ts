/**
 * シード集合ローダー — state/seed_sets.json（score-cycle.ts・m5-report.ts と同じ流儀）。
 * ファイル読み込みのみ（乱数・壁時計は使わない）で決定論を損なわない。
 */

import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
// packages/balance/src -> packages/balance -> packages -> リポジトリルート
const ROOT = join(__dirname, '..', '..', '..');

export function loadSeedSet(seedSetId: string): number[] {
  const seedSetsPath = join(ROOT, 'state', 'seed_sets.json');
  const raw = JSON.parse(readFileSync(seedSetsPath, 'utf-8')) as Record<
    string,
    { seeds: number[] }
  >;
  const entry = raw[seedSetId];
  if (!entry) throw new Error(`Seed set "${seedSetId}" not found in seed_sets.json`);
  return entry.seeds;
}

/** seeds を size 個ずつの連続チャンクに分割する（先頭から順、割り切れない端数はそのまま最後のブロックに残す）。 */
export function chunkSeeds(seeds: number[], size: number): number[][] {
  const chunks: number[][] = [];
  for (let i = 0; i < seeds.length; i += size) {
    chunks.push(seeds.slice(i, i + size));
  }
  return chunks;
}
