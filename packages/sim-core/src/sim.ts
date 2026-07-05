import { Rng } from './rng.js';
import type {
  EndedReason,
  EnemyDef,
  FrameInput,
  GameSnapshot,
  PassiveDef,
  RunTelemetry,
  SimConfig,
  SimContent,
  SimInit,
  UpgradeChoice,
  UpgradeOffer,
  WeaponDef,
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

const BASE_PICKUP_RADIUS = 1.5;

const _f64 = new Float64Array(1);
const _u32 = new Uint32Array(_f64.buffer);

function foldChecksum(acc: number, x: number): number {
  _f64[0] = x;
  let h = acc >>> 0;
  h = Math.imul(h ^ _u32[0]!, 0x01000193) >>> 0;
  h = Math.imul(h ^ _u32[1]!, 0x01000193) >>> 0;
  return h >>> 0;
}

function weaponDamage(def: WeaponDef, level: number): number {
  return def.baseDamage * (1 + 0.25 * (level - 1));
}

function weaponCooldown(def: WeaponDef, level: number): number {
  return def.cooldownTicks * Math.pow(0.92, level - 1);
}

function nextLevelXp(base: number, growth: number, level: number): number {
  return Math.round(base * Math.pow(growth, level - 1));
}

function computeBuildId(
  ownedWeapons: { def: WeaponDef; level: number }[],
  ownedPassives: { def: PassiveDef; level: number }[],
): string {
  const items: string[] = [];
  for (const w of ownedWeapons) items.push(`${w.def.id}:${w.level}`);
  for (const p of ownedPassives) items.push(`${p.def.id}:${p.level}`);
  items.sort();
  return items.join('|');
}

function generateOffer(
  content: SimContent,
  ownedWeapons: { def: WeaponDef; level: number }[],
  ownedPassives: { def: PassiveDef; level: number }[],
  rng: Rng,
): UpgradeOffer {
  const pool: UpgradeChoice[] = [];
  const ownedWeaponIds = new Set(ownedWeapons.map(w => w.def.id));
  const ownedPassiveIds = new Set(ownedPassives.map(p => p.def.id));

  // new weapons
  for (const wpn of content.weapons) {
    if (!ownedWeaponIds.has(wpn.id) && ownedWeapons.length < content.maxWeaponSlots) {
      pool.push({ kind: 'new-weapon', refId: wpn.id, currentLevel: 0, newLevel: 1, label: `New: ${wpn.id}` });
    }
  }
  // weapon levels
  for (const owned of ownedWeapons) {
    if (owned.level < owned.def.maxLevel) {
      pool.push({
        kind: 'weapon-level',
        refId: owned.def.id,
        currentLevel: owned.level,
        newLevel: owned.level + 1,
        label: `Upgrade ${owned.def.id} to lv${owned.level + 1}`,
      });
    }
  }
  // new passives
  for (const psv of content.passives) {
    if (!ownedPassiveIds.has(psv.id) && ownedPassives.length < content.maxPassiveSlots) {
      pool.push({ kind: 'new-passive', refId: psv.id, currentLevel: 0, newLevel: 1, label: `New: ${psv.id}` });
    }
  }
  // passive levels
  for (const owned of ownedPassives) {
    if (owned.level < owned.def.maxLevel) {
      pool.push({
        kind: 'passive-level',
        refId: owned.def.id,
        currentLevel: owned.level,
        newLevel: owned.level + 1,
        label: `Upgrade ${owned.def.id} to lv${owned.level + 1}`,
      });
    }
  }

  // Fisher-Yates partial shuffle, pick up to 3
  const n = pool.length;
  const take = Math.min(3, n);
  for (let i = 0; i < take; i++) {
    const j = i + rng.int(n - i);
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }

  return { choices: pool.slice(0, take) };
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

  // Weapons: parallel arrays for owned weapons
  private _ownedWeapons: { def: WeaponDef; level: number }[] = [];
  private _weaponCooldowns: number[] = [];

  // Passives: parallel array for owned passives
  private _ownedPassives: { def: PassiveDef; level: number }[] = [];

  // XP / leveling
  private _level = 1;
  private _xp = 0;
  private _pendingOffer: UpgradeOffer | null = null;
  private _levelUpTimes: number[] = [];
  private _buildId = '';

  // Enemies
  private _ex: number[] = [];
  private _ey: number[] = [];
  private _ehp: number[] = [];
  private _eDef: EnemyDef[] = [];
  private _eSpeed: number[] = [];

  // Bullets: parallel arrays per bullet
  private _bx: number[] = [];
  private _by: number[] = [];
  private _bdx: number[] = [];
  private _bdy: number[] = [];
  private _bDamage: number[] = [];       // damage per bullet (weapon-level-scaled)
  private _bRadius: number[] = [];       // bullet radius
  private _bPierce: number[] = [];       // remaining pierce hits

  // XP gems
  private _gx: number[] = [];
  private _gy: number[] = [];
  private _gValue: number[] = [];

  private _peakEntityCount = 0;
  private _totalContactEvents = 0;
  private _traceChecksum = 0;
  private _totalTicks: number;

  // Telemetry series (M3)
  private _binTicks: number;
  private _currentBin = 0;
  private _binEnemySum = 0;
  private _binEnemyTicks = 0;
  private _binKills = 0;
  private _binDamage = 0;
  private _enemyPressureSeries: number[] = [];
  private _clearPowerSeries: number[] = [];
  private _damageDealtSeries: number[] = [];

  // Behavior signature telemetry (M5)
  private _killDistanceHistogram: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
  private _moveSectorCounts: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
  private _totalMoveTicks = 0;

  constructor(init: SimInit) {
    this.cfg = { ...DEFAULTS, ...(init.config ?? {}) };
    this.rng = new Rng(init.seed);
    this.content = init.content;
    this.initialSeed = init.seed;
    this._playerHp = this.cfg.playerHp;
    this._totalTicks = Math.floor(this.cfg.maxDurationSec / this.cfg.dtSec);
    this._binTicks = Math.max(1, Math.round(this.cfg.telemetryBinSec / this.cfg.dtSec));

    // Initialize starting weapon
    const startDef = this.content.weapons.find(w => w.id === this.content.startingWeaponId)
      ?? this.content.weapons[0];
    if (startDef) {
      this._ownedWeapons.push({ def: startDef, level: 1 });
      this._weaponCooldowns.push(0);
    }
    this._buildId = computeBuildId(this._ownedWeapons, this._ownedPassives);
  }

  /** Compute current passive modifier for a key (multiplicative per level). */
  private _passiveMultiplier(key: string): number {
    let mult = 1;
    for (const p of this._ownedPassives) {
      const mod = p.def.modifiers[key] ?? 0;
      mult *= Math.pow(1 + mod, p.level);
    }
    return mult;
  }

  private _pickupRadius(): number {
    return BASE_PICKUP_RADIUS * this._passiveMultiplier('pickupRadius');
  }

  private _effectiveMoveSpeed(): number {
    return this.cfg.playerSpeed * this._passiveMultiplier('moveSpeed');
  }

  step(input: FrameInput): void {
    if (this._ended) return;

    // --- Handle pending offer ---
    if (this._pendingOffer !== null) {
      if (input.choose !== undefined) {
        const idx = input.choose;
        const choices = this._pendingOffer.choices;
        const choice = choices[idx] ?? choices[0];
        if (choice) {
          this._applyChoice(choice);
        }
        this._pendingOffer = null;
      }
      // Don't advance tick or physics while offer is pending
      return;
    }

    const cfg = this.cfg;
    const dt = cfg.dtSec;

    // player movement (normalize input vector)
    let mx = input.moveX;
    let my = input.moveY;
    const mlen = Math.sqrt(mx * mx + my * my);
    if (mlen > 1e-6) { mx /= mlen; my /= mlen; }
    const effectiveSpeed = this._effectiveMoveSpeed();
    const stepDx = mx * effectiveSpeed * dt;
    const stepDy = my * effectiveSpeed * dt;
    this._px += stepDx;
    this._py += stepDy;

    // Movement sector tracking (M5): real displacement, zero-displacement ticks excluded.
    if (stepDx !== 0 || stepDy !== 0) {
      const twoPi = Math.PI * 2;
      const angle = Math.atan2(stepDy, stepDx);
      const norm = ((angle % twoPi) + twoPi) % twoPi;
      const sector = Math.min(7, Math.floor(norm / (twoPi / 8)));
      this._moveSectorCounts[sector]!++;
      this._totalMoveTicks++;
    }

    // spawn enemies based on wave rules
    const elapsedSec = this._tick * dt;
    for (const waveRule of this.content.waveRules) {
      if (elapsedSec < waveRule.fromSec || elapsedSec >= waveRule.toSec) continue;
      if (this._tick % waveRule.spawnIntervalTicks !== 0) continue;

      // Weighted random enemy selection from enemyMix
      const mix = waveRule.enemyMix;
      let totalWeight = 0;
      for (const m of mix) totalWeight += m.weight;
      let roll = this.rng.range(0, totalWeight);
      let selectedEnemyId = mix[0]?.enemyId ?? '';
      for (const m of mix) {
        roll -= m.weight;
        if (roll <= 0) { selectedEnemyId = m.enemyId; break; }
      }

      const enemyDef = this.content.enemyDefs.find(e => e.id === selectedEnemyId)
        ?? this.content.enemyDefs[0];
      if (!enemyDef) continue;

      let dx = this.rng.range(-1, 1);
      let dy = this.rng.range(-1, 1);
      let len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-6) { dx = 1; dy = 0; len = 1; }
      this._ex.push(this._px + (dx / len) * cfg.spawnRingRadius);
      this._ey.push(this._py + (dy / len) * cfg.spawnRingRadius);
      this._ehp.push(enemyDef.hp);
      this._eDef.push(enemyDef);
      this._eSpeed.push(enemyDef.speed * this.rng.range(0.8, 1.2));
    }

    // weapon auto-fire (all owned weapons)
    for (let wi = 0; wi < this._ownedWeapons.length; wi++) {
      this._weaponCooldowns[wi]!--;
      const owned = this._ownedWeapons[wi]!;
      const wpn = owned.def;
      const dmg = weaponDamage(wpn, owned.level) * this._passiveMultiplier('damage');
      const cd = weaponCooldown(wpn, owned.level);

      if (this._weaponCooldowns[wi]! <= 0 && this._ex.length > 0) {
        // Pick target
        let targetIdx = 0;
        if (wpn.targeting === 'nearest') {
          let nearestDist = Infinity;
          for (let i = 0; i < this._ex.length; i++) {
            const ddx = this._ex[i]! - this._px;
            const ddy = this._ey[i]! - this._py;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 < nearestDist) { nearestDist = d2; targetIdx = i; }
          }
        } else {
          // random targeting
          targetIdx = this.rng.int(this._ex.length);
        }

        const tdx = this._ex[targetIdx]! - this._px;
        const tdy = this._ey[targetIdx]! - this._py;
        const tlen = Math.sqrt(tdx * tdx + tdy * tdy);
        const baseAngle = tlen > 1e-6 ? Math.atan2(tdy, tdx) : 0;

        const pc = wpn.projectileCount;
        const spreadRad = (pc - 1) * 15 * (Math.PI / 180) / 2;
        const step = pc > 1 ? (spreadRad * 2) / (pc - 1) : 0;

        for (let pi = 0; pi < pc; pi++) {
          const angle = pc > 1 ? baseAngle - spreadRad + step * pi : baseAngle;
          const bvx = Math.cos(angle) * wpn.bulletSpeed;
          const bvy = Math.sin(angle) * wpn.bulletSpeed;
          this._bx.push(this._px);
          this._by.push(this._py);
          this._bdx.push(bvx);
          this._bdy.push(bvy);
          this._bDamage.push(dmg);
          this._bRadius.push(wpn.bulletRadius);
          this._bPierce.push(wpn.pierce);
        }

        this._weaponCooldowns[wi] = Math.max(1, Math.round(cd));
      }
    }

    // bullet movement + collision
    const bulletsToRemove = new Set<number>();
    const enemiesToRemove = new Set<number>();
    const enemyXpDrop: { x: number; y: number; value: number }[] = [];

    for (let b = 0; b < this._bx.length; b++) {
      if (bulletsToRemove.has(b)) continue;
      this._bx[b]! += this._bdx[b]! * dt;
      this._by[b]! += this._bdy[b]! * dt;

      const bRadSq = this._bRadius[b]! * this._bRadius[b]!;

      for (let e = 0; e < this._ex.length; e++) {
        if (enemiesToRemove.has(e)) continue;
        const cdx = this._bx[b]! - this._ex[e]!;
        const cdy = this._by[b]! - this._ey[e]!;
        if (cdx * cdx + cdy * cdy <= bRadSq) {
          const dmg = this._bDamage[b]!;
          this._ehp[e]! -= dmg;
          this._binDamage += dmg;
          if (this._ehp[e]! <= 0) {
            enemiesToRemove.add(e);
            this._kills++;
            this._binKills++;
            enemyXpDrop.push({ x: this._ex[e]!, y: this._ey[e]!, value: this._eDef[e]!.xpValue });

            // Kill distance histogram (M5): player↔enemy distance at kill time.
            const kdx = this._ex[e]! - this._px;
            const kdy = this._ey[e]! - this._py;
            const killDist = Math.sqrt(kdx * kdx + kdy * kdy);
            const killBin = Math.min(7, Math.floor((killDist / cfg.spawnRingRadius) * 8));
            this._killDistanceHistogram[killBin]!++;
          }
          // pierce: decrement counter; remove bullet if 0
          this._bPierce[b]!--;
          if (this._bPierce[b]! < 0) {
            bulletsToRemove.add(b);
            break;
          }
        }
      }
    }

    // Remove bullets (reverse order for splice stability)
    for (let b = this._bx.length - 1; b >= 0; b--) {
      if (bulletsToRemove.has(b)) {
        this._bx.splice(b, 1); this._by.splice(b, 1);
        this._bdx.splice(b, 1); this._bdy.splice(b, 1);
        this._bDamage.splice(b, 1); this._bRadius.splice(b, 1);
        this._bPierce.splice(b, 1);
      }
    }

    // Drop XP gems from killed enemies
    for (const drop of enemyXpDrop) {
      this._gx.push(drop.x);
      this._gy.push(drop.y);
      this._gValue.push(drop.value);
    }

    // Remove dead enemies (reverse order)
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
      const stepDist = this._eSpeed[i]! * dt;
      const ddx = this._px - this._ex[i]!;
      const ddy = this._py - this._ey[i]!;
      const len = Math.sqrt(ddx * ddx + ddy * ddy);
      if (len > 1e-6) {
        this._ex[i]! += (ddx / len) * stepDist;
        this._ey[i]! += (ddy / len) * stepDist;
      }
      const cdx = this._px - this._ex[i]!;
      const cdy = this._py - this._ey[i]!;
      if (cdx * cdx + cdy * cdy <= contactSq) {
        this._playerHp -= this._eDef[i]!.contactDamage;
        this._totalContactEvents++;
      }
    }

    // Auto-collect XP gems
    const pr = this._pickupRadius();
    const prSq = pr * pr;
    const gemsToRemove = new Set<number>();
    for (let g = 0; g < this._gx.length; g++) {
      const gdx = this._px - this._gx[g]!;
      const gdy = this._py - this._gy[g]!;
      if (gdx * gdx + gdy * gdy <= prSq) {
        this._xp += this._gValue[g]!;
        gemsToRemove.add(g);
      }
    }
    for (let g = this._gx.length - 1; g >= 0; g--) {
      if (gemsToRemove.has(g)) {
        this._gx.splice(g, 1); this._gy.splice(g, 1); this._gValue.splice(g, 1);
      }
    }

    // Level-up check
    const xpCurve = this.content.xpCurve;
    const xpNeeded = nextLevelXp(xpCurve.base, xpCurve.growth, this._level);
    if (this._xp >= xpNeeded) {
      this._xp -= xpNeeded;
      this._level++;
      this._levelUpTimes.push(this._tick * dt);
      this._pendingOffer = generateOffer(this.content, this._ownedWeapons, this._ownedPassives, this.rng);
    }

    if (this._ex.length > this._peakEntityCount) this._peakEntityCount = this._ex.length;

    // Telemetry series accumulation
    this._binEnemySum += this._ex.length;
    this._binEnemyTicks++;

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
    for (let g = 0; g < this._gx.length; g++) {
      this._traceChecksum = foldChecksum(this._traceChecksum, this._gx[g]!);
      this._traceChecksum = foldChecksum(this._traceChecksum, this._gy[g]!);
      this._traceChecksum = foldChecksum(this._traceChecksum, this._gValue[g]!);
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

  private _applyChoice(choice: UpgradeChoice): void {
    if (choice.kind === 'new-weapon') {
      const def = this.content.weapons.find(w => w.id === choice.refId);
      if (def && this._ownedWeapons.length < this.content.maxWeaponSlots) {
        this._ownedWeapons.push({ def, level: 1 });
        this._weaponCooldowns.push(0);
      }
    } else if (choice.kind === 'weapon-level') {
      const owned = this._ownedWeapons.find(w => w.def.id === choice.refId);
      if (owned && owned.level < owned.def.maxLevel) {
        owned.level = choice.newLevel;
      }
    } else if (choice.kind === 'new-passive') {
      const def = this.content.passives.find(p => p.id === choice.refId);
      if (def && this._ownedPassives.length < this.content.maxPassiveSlots) {
        this._ownedPassives.push({ def, level: 1 });
      }
    } else if (choice.kind === 'passive-level') {
      const owned = this._ownedPassives.find(p => p.def.id === choice.refId);
      if (owned && owned.level < owned.def.maxLevel) {
        owned.level = choice.newLevel;
      }
    }
    this._buildId = computeBuildId(this._ownedWeapons, this._ownedPassives);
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
    const gems: { x: number; y: number; value: number }[] = [];
    for (let g = 0; g < this._gx.length; g++) {
      gems.push({ x: this._gx[g]!, y: this._gy[g]!, value: this._gValue[g]! });
    }
    const xpCurve = this.content.xpCurve;
    const xpForNextLevel = nextLevelXp(xpCurve.base, xpCurve.growth, this._level);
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
      level: this._level,
      xp: this._xp,
      xpForNextLevel,
      pendingOffer: this._pendingOffer,
      gems,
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

    // Movement entropy (M5): Shannon entropy of the 8-sector displacement
    // distribution, normalized by log2(8) = 3. 0 if no movement ticks.
    let movementEntropy = 0;
    if (this._totalMoveTicks > 0) {
      let entropy = 0;
      for (const count of this._moveSectorCounts) {
        if (count === 0) continue;
        const p = count / this._totalMoveTicks;
        entropy -= p * Math.log2(p);
      }
      movementEntropy = entropy / 3;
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
      buildId: this._buildId,
      levelUpTimes: this._levelUpTimes.slice(),
      finalLevel: this._level,
      killDistanceHistogram: this._killDistanceHistogram.slice(),
      movementEntropy,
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
    const snap = sim.snapshot();
    if (snap.pendingOffer !== null) {
      // Auto-resolve pending offer with choice 0 (deterministic default)
      sim.step({ moveX: 0, moveY: 0, choose: 0 });
    } else {
      sim.step(inputs[snap.tick] ?? zeroInput);
    }
  }
  return sim.telemetry();
}
