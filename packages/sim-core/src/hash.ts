/**
 * テレメトリの安定ハッシュ。
 *
 * 数値は IEEE754 の 8 バイト表現をそのまま投入する（toString の丸め曖昧さを避け、
 * ビット単位で一致を判定できる）。オブジェクトはキーをソートして順序非依存にする。
 * 決定論が成立していれば、同一シードの 2 ラン間でこのハッシュが完全一致する（§4.3）。
 *
 * 32bit FNV-1a。等価/非等価の判定が目的なので 32bit で十分。
 */

const _f64 = new Float64Array(1);
const _bytes = new Uint8Array(_f64.buffer);

export class StableHasher {
  private h = 0x811c9dc5;

  private byte(b: number): void {
    this.h ^= b & 0xff;
    this.h = Math.imul(this.h, 0x01000193) >>> 0;
  }

  private number(n: number): void {
    _f64[0] = n;
    for (let i = 0; i < 8; i++) this.byte(_bytes[i]!);
  }

  private string(s: string): void {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      this.byte(c & 0xff);
      this.byte((c >>> 8) & 0xff);
    }
  }

  /** 任意の JSON 的な値を再帰的に投入する。型タグ付きで衝突を避ける。 */
  value(v: unknown): this {
    if (typeof v === 'number') {
      this.byte(1);
      this.number(v);
    } else if (typeof v === 'string') {
      this.byte(2);
      this.string(v);
    } else if (typeof v === 'boolean') {
      this.byte(3);
      this.byte(v ? 1 : 0);
    } else if (v === null || v === undefined) {
      this.byte(0);
    } else if (Array.isArray(v)) {
      this.byte(4);
      this.number(v.length);
      for (const x of v) this.value(x);
    } else if (typeof v === 'object') {
      this.byte(5);
      const keys = Object.keys(v as Record<string, unknown>).sort();
      this.number(keys.length);
      for (const k of keys) {
        this.string(k);
        this.value((v as Record<string, unknown>)[k]);
      }
    }
    return this;
  }

  digest(): string {
    return (this.h >>> 0).toString(16).padStart(8, '0');
  }
}

export function hashTelemetry(t: unknown): string {
  return new StableHasher().value(t).digest();
}
