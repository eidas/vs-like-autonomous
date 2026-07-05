# M4a キックオフ — ゲームシステム拡張（XP・レベルアップ・複数武器・パッシブ）＋ コンテンツ拡充

> 実装エージェントへの指示書。仕様の根拠は `design.md` §6（データモデル）・§7.1・§7.2・§8.2・§13（M4 行）。
> M4 は 2 分割で進める。本書は前半（M4a）。支配検出（§10.5）は M4b で別途行う。

## ゴール

VS-like の中核ループ「敵を倒す → XP → レベルアップ → ビルド構築」を sim-core に入れ、
コンテンツを拡充し、ビルドが `RunTelemetry.buildId` として観測可能になること。
**これが M4b の支配検出と M5 の多様性スコアの前提になる。**

## 1. sim-core: ゲームシステム（design.md §6 準拠、M4 スケール）

### スキーマ v2（`SimContent`）

```ts
interface WeaponDef {
  id: string;
  baseDamage: number;
  cooldownTicks: number;
  bulletSpeed: number;
  bulletRadius: number;
  projectileCount: number;   // 同時発射数（扇状に散らす）
  pierce: number;            // 貫通数（0 = 1体で消滅）
  targeting: 'nearest' | 'random';
  maxLevel: number;          // レベルごとに damage +25%/lv, cooldown -8%/lv（実装定数として明記）
}

interface PassiveDef {
  id: string;
  maxLevel: number;
  modifiers: Record<string, number>; // 1レベルあたりの乗算的modifier 例 { damage: 0.10, cooldown: -0.08, moveSpeed: 0.10, pickupRadius: 0.25 }
}

interface EnemyDef { id; hp; speed; contactDamage; xpValue: number; }

interface WaveRule {
  id: string;
  fromSec: number; toSec: number;         // 時間窓
  spawnIntervalTicks: number;
  enemyMix: { enemyId: string; weight: number }[];  // Rng で重み選択
}

interface SimContent {
  weapons: WeaponDef[];      // 旧 weapon（単数）は廃止
  passives: PassiveDef[];
  enemyDefs: EnemyDef[];
  waveRules: WaveRule[];
  startingWeaponId: string;
  maxWeaponSlots: number;    // 既定 3
  maxPassiveSlots: number;   // 既定 3
  xpCurve: { base: number; growth: number }; // 次レベル必要XP = base * growth^(level-1)
}
```

### システム挙動（すべて決定論的・Rng 経由・固定順序）

- **XP ジェム**: 敵死亡位置にドロップ（xpValue）。プレイヤーの pickupRadius（基本 1.5、パッシブで拡張）内で自動回収。ジェムは配列で安定順序管理。
- **レベルアップ**: XP が必要量に達したら `pendingOffer` を生成：アップグレードプールから
  **Rng で 3 択を抽出**（重複なし。取得済み maxLevel 到達分・スロット満杯時の新規は除外）。
  選択肢: new-weapon / weapon-level / new-passive / passive-level。
- **選択の解決**: `FrameInput` に `choose?: number`（0..2）を追加。`pendingOffer` がある間、
  sim は choose 入力を待つ（**ゲーム時間は停止**＝tick を進めない。ただし choose が来るまで
  step() は no-op でなく「offer 待ち」状態として snapshot に出す）。
  ボット用に `UpgradePolicy` インターフェースを bots 側に作り、harness が offer を見て choose を注入する。
- **武器複数運用**: 取得済み全武器がそれぞれの cooldown で自動発射。projectileCount > 1 は
  狙い角を中心に ±15° の扇状。pierce は敵ヒットごとに減少。
- **パッシブ効果**: damage/cooldown/moveSpeed/pickupRadius の乗算 modifier をレベル分累積。
- **buildId**: 取得アイテムの正規化キー。例 `"axe:2|wand:3|boots:1"`（id ソート・レベル付き）。
- **テレメトリ追加**: `buildId: string`、`levelUpTimes: number[]`（秒）、`finalLevel: number`。
- **traceChecksum**: 既存の fold 対象（playerHp・kills・敵座標・弾座標）に **ジェム座標と XP 値**を追加してよい
  （挙動が変わるので M3 とのハッシュ互換は求めない。run-to-run 決定論が保てればよい）。

## 2. content 拡充

- 武器 4 種（例: wand=単発近距離 / axe=高威力低頻度 / knife=多連射低威力貫通 / orbit=全方位）
- パッシブ 3 種（例: power=damage / boots=moveSpeed / magnet=pickupRadius）
- 敵 3 種（weak swarm / normal / tank。xpValue 差）
- WaveRule 3 窓以上（0-20s 弱 / 20-40s 混合 / 40-60s+ 強め。fromSec/toSec 方式）
- 数値は常識的な初期値でよい（自動バランスは M6。ただし Tier1 が 60 秒で「即死も完走も
  しない」程度を目安に、`pnpm run score -- --dry-run` で確認しながら置く）

## 3. bots: アップグレード選択ポリシー（design.md §8.2）

`UpgradePolicy` インターフェース（移動 Bot と直交）:
- `random(rng)`: シード付き Rng で一様選択（Math.random 禁止）
- `greedy-dps`: 理論 DPS 増分最大の選択肢（damage×projectileCount/cooldown の増分で近似。決定論的）
- `scripted(build: string[])`: 指定ビルド順に取得を目指す（offer に目標があれば選ぶ、なければ
  優先度規則で決定論的にフォールバック）。**M4b の forcedBuild・支配検出の土台。**

## 4. harness / renderer

- `runOne(seed, bot, content, config, upgradePolicy?)`: offer 発生時に policy で choose を注入。
  省略時は `random`（seed 派生の Rng）。
- CLI に `--policy=random|greedy-dps` オプション。
- renderer: `pendingOffer` を snapshot から描画し、キー 1/2/3 で選択（renderer はダム層のまま。
  選択も FrameInput.choose として sim に渡すだけ）。HUD に Level と XP バー追加。

## 5. 既存テストの扱い（重要・厳守）

スキーマ v2 で `SimContent` リテラルが変わるため、既存テストの **content 定義部分の機械的移行のみ許可**。
- **アサーション（expect 文）の削除・弱体化・数値緩和は禁止。**
- テスト構造・テスト名・検証ロジックは維持（例: 「同一 seed → 同一ハッシュ」の骨格は不変）。
- 移行が必要なテストファイルと変更内容を報告書に列挙すること（検証者が diff を精査する）。
- 新システム（XP・レベルアップ・複数武器・choose 込み決定論）の**新規テストを追加**：
  - 同一(seed + 入力列 + policy) → 同一 traceChecksum・同一 buildId
  - 異なる policy → buildId が分岐しうる
  - greedy-dps・scripted の決定論（2 回実行で一致）
  - XP 回収でレベルが上がり levelUpTimes が単調増加
  - scripted(build) が目標ビルドに到達する（60 秒で到達可能な短いビルドで）

## 6. 受け入れ基準

- `pnpm run gate` exit 0（12 段全部）。
- `pnpm run score -- --dry-run` が動く（スコア値は変わってよい。ただし crashFree=1・
  headlessSpeed=1 を維持。tier1SurvivalInBand が M3 の 0.857 から**改善する方向**
  （＝Tier1 中央値が完走 3600 ticks から帯域内に落ちる）なら理想だが、必須ではない。実測値を報告）。
- ヘッドレス速度: 100 runs/min 以上を維持（ジェム・複数武器で重くなるため注意。
  素朴な O(n²) が問題化したら空間ハッシュ導入は M4a 内で可）。
- ボット込み決定論・buildId 決定論の新規テスト全緑。

## 厳守事項

- `Math.random` 禁止・sim 内壁時計禁止・反復は安定順序（design.md §4.4）。
- ルーブリック v1（`packages/eval/src/rubric.ts`）と score-cycle は**変更禁止**。
- 支配検出（§10.5）に手を出さない（M4b）。多様性スコア（§9.2）に手を出さない（M5）。
- 完了前に `pnpm run gate` exit 0 確認。コミットしない（検証者が行う）。
- 報告書に含める: 変更ファイル一覧／既存テストの移行内容／新テスト一覧／score dry-run 実測値／
  バッテリー速度実測／逸脱点。
