/**
 * 決定論的・シード可能 PRNG（mulberry32）。
 *
 * §4.4 のフットガン対策：sim 内の乱数は必ずこの Rng 経由にする。
 * `Math.random()` は使用禁止。状態前進は整数演算（imul / shift）のみで行うため、
 * JS エンジン間でビット一致する（超越関数を含まない）。
 */
export class Rng {
  private state: number;

  constructor(seed: number) {
    // 32bit 符号なしに正規化
    this.state = seed >>> 0;
  }

  /** [0, 1) の浮動小数を返し、内部状態を 1 ステップ進める。 */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** [min, max) の浮動小数。 */
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  /** [0, maxExclusive) の整数。 */
  int(maxExclusive: number): number {
    return Math.floor(this.next() * maxExclusive);
  }

  /**
   * 現在の内部状態（32bit 符号なし整数）。
   * 決定論のカナリアとしてテレメトリに含める：呼び出し回数が同じなら一致する。
   */
  getState(): number {
    return this.state >>> 0;
  }
}
