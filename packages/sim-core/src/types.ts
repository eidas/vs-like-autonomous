export interface SimConfig {
  dtSec: number;
  maxDurationSec: number;
  playerHp: number;
  playerSpeed: number;
  contactRadius: number;
  spawnRingRadius: number;
  /** Width of each telemetry bin in seconds. Default: 5. */
  telemetryBinSec: number;
}

export interface FrameInput {
  moveX: number;
  moveY: number;
  /** 0..2 - resolves pendingOffer */
  choose?: number;
}

export interface WeaponDef {
  id: string;
  baseDamage: number;
  cooldownTicks: number;
  bulletSpeed: number;
  bulletRadius: number;
  projectileCount: number;
  pierce: number;
  targeting: 'nearest' | 'random';
  maxLevel: number;
}

export interface PassiveDef {
  id: string;
  maxLevel: number;
  /** Per-level multiplicative modifier e.g. { damage: 0.10, cooldown: -0.08, moveSpeed: 0.10, pickupRadius: 0.25 } */
  modifiers: Record<string, number>;
}

export interface EnemyDef {
  id: string;
  hp: number;
  speed: number;
  contactDamage: number;
  xpValue: number;
}

export interface WaveRule {
  id: string;
  fromSec: number;
  toSec: number;
  spawnIntervalTicks: number;
  enemyMix: { enemyId: string; weight: number }[];
}

export interface SimContent {
  weapons: WeaponDef[];
  passives: PassiveDef[];
  enemyDefs: EnemyDef[];
  waveRules: WaveRule[];
  startingWeaponId: string;
  maxWeaponSlots: number;
  maxPassiveSlots: number;
  xpCurve: { base: number; growth: number };
}

export interface SimInit {
  seed: number;
  content: SimContent;
  config?: Partial<SimConfig>;
}

export interface UpgradeChoice {
  kind: 'new-weapon' | 'weapon-level' | 'new-passive' | 'passive-level';
  refId: string;
  currentLevel: number;
  newLevel: number;
  label: string;
}

export interface UpgradeOffer {
  choices: UpgradeChoice[];
}

export interface GameSnapshot {
  tick: number;
  playerX: number;
  playerY: number;
  playerHp: number;
  playerMaxHp: number;
  kills: number;
  elapsedSec: number;
  enemies: ReadonlyArray<{ x: number; y: number; hp: number }>;
  bullets: ReadonlyArray<{ x: number; y: number }>;
  ended: boolean;
  endedReason: EndedReason;
  level: number;
  xp: number;
  xpForNextLevel: number;
  pendingOffer: UpgradeOffer | null;
  gems: ReadonlyArray<{ x: number; y: number; value: number }>;
}

export type EndedReason = 'died' | 'survived';

export interface RunTelemetry {
  seed: number;
  endedReason: EndedReason;
  survivalTicks: number;
  survivalTimeSec: number;
  peakEntityCount: number;
  totalContactEvents: number;
  kills: number;
  playerHpRemaining: number;
  traceChecksum: number;
  rngFinalState: number;
  /** Per-bin average enemy count. Bin width = SimConfig.telemetryBinSec. */
  enemyPressureSeries: number[];
  /** Per-bin kill count. */
  clearPowerSeries: number[];
  /** Per-bin total damage dealt to enemies. */
  damageDealtSeries: number[];
  /** True if the harness caught an exception during this run. */
  crashed: boolean;
  /** Normalized key of acquired items. Sort by id alphabetically, format "id:level". */
  buildId: string;
  /** Seconds at each level-up. */
  levelUpTimes: number[];
  finalLevel: number;
  /**
   * 撃破時のプレイヤー↔敵距離のヒストグラム（M5, design.md §9.2 の材料）。
   * 8 ビン固定。ビン割り当て = min(floor(dist / spawnRingRadius * 8), 7)。
   * Σ = kills。traceChecksum には含まれない。
   */
  killDistanceHistogram: number[];
  /**
   * プレイヤーの実変位を 8 方位セクタに量子化した分布の Shannon エントロピー、
   * log2(8)=3 で正規化した値 ∈ [0,1]（M5, design.md §9.2 の材料）。
   * 変位ゼロの tick は集計から除外。移動 tick が 0 なら 0。
   * traceChecksum には含まれない。
   */
  movementEntropy: number;
}
