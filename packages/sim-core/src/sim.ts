import { Rng } from './rng.js';
import type {
  EndedReason,
  EnemyDef,
  FrameInput,
  GameSnapshot,
  RunTelemetry,
  SimConfig,
  SimContent,
  SimInit,
} from './types.js';

const DEFAULTS: SimConfig = {
  dtSec: 1 / 60,
  maxDurationSec: 1800,
  playerHp: 100,
  playerSpeed: 4,
  contactRadius: 0.5,
  spawnRingRadius: 12,
  telemetryBinSec: 5,
};

const _f64 = new Float64Array(1);
const _u32 = new Uint32Array(_f64.buffer);

function foldChecksum(acc: number, x: number): number {
  _f64[0] = x;
  let h = acc >>> 0;
  h = Math.imul(h ^ _u32[0]!, 0x01000193) >>> 0;
  h = Math.imul(h ^ _u32[1]!, 0x01000193) >>> 0;
  return h >>> 0;
}

export class Simulation {
  private cfg: SimConfig;
  private rng: Rng;
  private content: SimContent;
  private initialSeed: number;

  private _tick = 0;
  private _px = 0;
  private _py = 0;
  private _playerHp: number;
  private _kills = 0;
  private _ended = false;
  private _endedReason: EndedReason = 'survived';
  private _weaponCooldown = 0;

  private _ex: number[] = [];
  private _ey: number[] = [];
  private _ehp: number[] = [];
  private _eDef: EnemyDef[] = [];
  private _eSpeed: number[] = [];

  private _bx: number[] = [];
  private _by: number[] = [];
  private _bdx: number[] = [];
  private _bdy: number[] = [];

  private _peakEntityCount = 0;
  private _totalContactEvents = 0;
  private _traceChecksum = 0;
  private _totalTicks: number;

  // Telemetry series (M3)
  private _binTicks: number;
  private _currentBin = 0;
  private _binEnemySum = 0;   // sum of enemy counts this bin (for average)
  private _binEnemyTicks = 0; // ticks counted in current bin
  private _binKills = 0;      // kills this bin
  private _binDamage = 0;     // damage dealt this bin
  private _enemyPressureSeries: number[] = [];
  private _clearPowerSeries: number[] = [];
  private _damageDealtSeries: number[] = [];

  constructor(init: SimInit) {
    this.cfg = { ...DEFAULTS, ...(init.config ?? {}) };
    this.rng = new Rng(init.seed);
    this.content = init.content;
    this.initialSeed = init.seed;
    this._playerHp = this.cfg.playerHp;
    this._totalTicks = Math.floor(this.cfg.maxDurationSec / this.cfg.dtSec);
    this._binTicks = Math.max(1, Math.round(this.cfg.telemetryBinSec / this.cfg.dtSec));
  }

  step(input: FrameInput): void {
    if (this._ended) return;

    const cfg = this.cfg;
    const dt = cfg.dtSec;

    // player movement (normalize input vector)
    let mx = input.moveX;
    let my = input.moveY;
    const mlen = Math.sqrt(mx * mx + my * my);
    if (mlen > 1e-6) { mx /= mlen; my /= mlen; }
    this._px += mx * cfg.playerSpeed * dt;
    this._py += my * cfg.playerSpeed * dt;

    // spawn enemies
    const waveRule = this.content.waveRules[0]!;
    if (this._tick % waveRule.spawnIntervalTicks === 0) {
      let dx = this.rng.range(-1, 1);
      let dy = this.rng.range(-1, 1);
      let len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-6) { dx = 1; dy = 0; len = 1; }
      const enemyDef =
        this.content.enemyDefs.find(e => e.id === waveRule.enemyId) ??
        this.content.enemyDefs[0]!;
      this._ex.push(this._px + (dx / len) * cfg.spawnRingRadius);
      this._ey.push(this._py + (dy / len) * cfg.spawnRingRadius);
      this._ehp.push(enemyDef.hp);
      this._eDef.push(enemyDef);
      this._eSpeed.push(enemyDef.speed * this.rng.range(0.8, 1.2));
    }

    // weapon auto-aim fire
    this._weaponCooldown--;
    if (this._weaponCooldown <= 0 && this._ex.length > 0) {
      const wpn = this.content.weapon;
      let nearestIdx = 0;
      let nearestDist = Infinity;
      for (let i = 0; i < this._ex.length; i++) {
        const ddx = this._ex[i]! - this._px;
        const ddy = this._ey[i]! - this._py;
        const d2 = ddx * ddx + ddy * ddy;
        if (d2 < nearestDist) { nearestDist = d2; nearestIdx = i; }
      }
      const ddx = this._ex[nearestIdx]! - this._px;
      const ddy = this._ey[nearestIdx]! - this._py;
      const dlen = Math.sqrt(ddx * ddx + ddy * ddy);
      this._bx.push(this._px);
      this._by.push(this._py);
      this._bdx.push(dlen > 1e-6 ? (ddx / dlen) * wpn.bulletSpeed : wpn.bulletSpeed);
      this._bdy.push(dlen > 1e-6 ? (ddy / dlen) * wpn.bulletSpeed : 0);
      this._weaponCooldown = wpn.cooldownTicks;
    }

    // bullet movement + collision
    const wpn = this.content.weapon;
    const bulletRadiusSq = wpn.bulletRadius * wpn.bulletRadius;
    const bulletsToRemove = new Set<number>();
    const enemiesToRemove = new Set<number>();

    for (let b = 0; b < this._bx.length; b++) {
      this._bx[b]! += this._bdx[b]! * dt;
      this._by[b]! += this._bdy[b]! * dt;
      for (let e = 0; e < this._ex.length; e++) {
        if (enemiesToRemove.has(e)) continue;
        const cdx = this._bx[b]! - this._ex[e]!;
        const cdy = this._by[b]! - this._ey[e]!;
        if (cdx * cdx + cdy * cdy <= bulletRadiusSq) {
          this._ehp[e]! -= wpn.damage;
          this._binDamage += wpn.damage;
          bulletsToRemove.add(b);
          if (this._ehp[e]! <= 0) {
            enemiesToRemove.add(e);
            this._kills++;
            this._binKills++;
          }
          break;
        }
      }
    }

    for (let b = this._bx.length - 1; b >= 0; b--) {
      if (bulletsToRemove.has(b)) {
        this._bx.splice(b, 1); this._by.splice(b, 1);
        this._bdx.splice(b, 1); this._bdy.splice(b, 1);
      }
    }
    for (let e = this._ex.length - 1; e >= 0; e--) {
      if (enemiesToRemove.has(e)) {
        this._ex.splice(e, 1); this._ey.splice(e, 1);
        this._ehp.splice(e, 1); this._eDef.splice(e, 1);
        this._eSpeed.splice(e, 1);
      }
    }

    // enemy movement + contact damage
    const contactSq = cfg.contactRadius * cfg.contactRadius;
    for (let i = 0; i < this._ex.length; i++) {
      const step = this._eSpeed[i]! * dt;
      const ddx = this._px - this._ex[i]!;
      const ddy = this._py - this._ey[i]!;
      const len = Math.sqrt(ddx * ddx + ddy * ddy);
      if (len > 1e-6) {
        this._ex[i]! += (ddx / len) * step;
        this._ey[i]! += (ddy / len) * step;
      }
      const cdx = this._px - this._ex[i]!;
      const cdy = this._py - this._ey[i]!;
      if (cdx * cdx + cdy * cdy <= contactSq) {
        this._playerHp -= this._eDef[i]!.contactDamage;
        this._totalContactEvents++;
      }
    }

    if (this._ex.length > this._peakEntityCount) this._peakEntityCount = this._ex.length;

    // Telemetry series accumulation (M3): count enemy presence this tick
    this._binEnemySum += this._ex.length;
    this._binEnemyTicks++;

    // Flush bin when enough ticks have accumulated
    if (this._binEnemyTicks >= this._binTicks) {
      this._enemyPressureSeries.push(
        this._binEnemyTicks > 0 ? this._binEnemySum / this._binEnemyTicks : 0,
      );
      this._clearPowerSeries.push(this._binKills);
      this._damageDealtSeries.push(this._binDamage);
      this._binEnemySum = 0;
      this._binEnemyTicks = 0;
      this._binKills = 0;
      this._binDamage = 0;
      this._currentBin++;
    }

    // trace checksum
    this._traceChecksum = foldChecksum(this._traceChecksum, this._playerHp);
    this._traceChecksum = foldChecksum(this._traceChecksum, this._kills);
    for (let i = 0; i < this._ex.length; i++) {
      this._traceChecksum = foldChecksum(this._traceChecksum, this._ex[i]!);
      this._traceChecksum = foldChecksum(this._traceChecksum, this._ey[i]!);
    }
    for (let b = 0; b < this._bx.length; b++) {
      this._traceChecksum = foldChecksum(this._traceChecksum, this._bx[b]!);
      this._traceChecksum = foldChecksum(this._traceChecksum, this._by[b]!);
    }

    this._tick++;

    if (this._playerHp <= 0) {
      this._ended = true;
      this._endedReason = 'died';
    } else if (this._tick >= this._totalTicks) {
      this._ended = true;
      this._endedReason = 'survived';
    }
  }

  snapshot(): GameSnapshot {
    const enemies: { x: number; y: number; hp: number }[] = [];
    for (let i = 0; i < this._ex.length; i++) {
      enemies.push({ x: this._ex[i]!, y: this._ey[i]!, hp: this._ehp[i]! });
    }
    const bullets: { x: number; y: number }[] = [];
    for (let b = 0; b < this._bx.length; b++) {
      bullets.push({ x: this._bx[b]!, y: this._by[b]! });
    }
    return {
      tick: this._tick,
      playerX: this._px,
      playerY: this._py,
      playerHp: this._playerHp,
      playerMaxHp: this.cfg.playerHp,
      kills: this._kills,
      elapsedSec: this._tick * this.cfg.dtSec,
      enemies,
      bullets,
      ended: this._ended,
      endedReason: this._endedReason,
    };
  }

  isEnded(): boolean { return this._ended; }

  telemetry(): RunTelemetry {
    // Flush any partial bin at end of run
    const enemyPressureSeries = this._enemyPressureSeries.slice();
    const clearPowerSeries = this._clearPowerSeries.slice();
    const damageDealtSeries = this._damageDealtSeries.slice();
    if (this._binEnemyTicks > 0) {
      enemyPressureSeries.push(this._binEnemySum / this._binEnemyTicks);
      clearPowerSeries.push(this._binKills);
      damageDealtSeries.push(this._binDamage);
    }
    return {
      seed: this.initialSeed,
      endedReason: this._endedReason,
      survivalTicks: this._tick,
      survivalTimeSec: this._tick * this.cfg.dtSec,
      peakEntityCount: this._peakEntityCount,
      totalContactEvents: this._totalContactEvents,
      kills: this._kills,
      playerHpRemaining: this._playerHp,
      traceChecksum: this._traceChecksum,
      rngFinalState: this.rng.getState(),
      enemyPressureSeries,
      clearPowerSeries,
      damageDealtSeries,
      crashed: false,
    };
  }
}

export function runSimulation(
  seed: number,
  content: SimContent,
  inputs: FrameInput[] = [],
  config?: Partial<SimConfig>,
): RunTelemetry {
  const sim = new Simulation({ seed, content, config });
  const zeroInput: FrameInput = { moveX: 0, moveY: 0 };
  while (!sim.isEnded()) {
    const t = sim.snapshot().tick;
    sim.step(inputs[t] ?? zeroInput);
  }
  return sim.telemetry();
}
