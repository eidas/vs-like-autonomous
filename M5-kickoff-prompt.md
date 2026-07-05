# M5 キックオフ — 多様性スコア D_div（design.md §9.2）＋ 難易度適合 G_diff（§9.3）

> 実装エージェントへの指示書。仕様の根拠は `design.md` §9.2・§9.3・§12（凍結値）・§14（M5 行）。
> M4b（支配検出・ビルド行列）は完了済み。本書はその上に評価 2 指標を載せる。
> 判断の余地がある箇所は検証者が事前決定済み。**本書の凍結値・定義を変えない。**

## ゴール

1. **多様性スコア `D_div`**：Rao の二次エントロピーから「実質的に異なる有効ビルド数」を計算する。
2. **難易度適合 `G_diff`**：難易度曲線 `m(t)` の回廊逸脱・崖・粗さを罰し `exp(−Penalty)` を返す。
3. 両指標を DEFAULT_CONTENT で実測するレポートスクリプト。
4. score_history エントリにボット識別子を追加（測定エポックの記録）。

**M5 ではルーブリックに組み込まない**（ルーブリック v1 は凍結。D_div/G_diff が採用判定に入るのは M6 の健全度）。

## 1. sim-core テレメトリ拡張（挙動署名の材料）

`RunTelemetry` に 2 フィールド追加。**M3 と同じ流儀**：既存フィールド・traceChecksum 計算・既存テストは一切変更しない
（新フィールドを checksum に混ぜない）。sim 内は決定論厳守（`Math.random`/壁時計禁止・安定順序）。

- `killDistanceHistogram: number[]` — 撃破時のプレイヤー↔敵距離のヒストグラム。
  **8 ビン固定**。ビン割り当て = `min(floor(dist / spawnRingRadius * 8), 7)`（spawnRingRadius 超は最終ビン）。
  各要素はキル数。`Σ = kills` になる。
- `movementEntropy: number` — プレイヤーの**実変位**（tick ごとの (dx,dy)、変位ゼロの tick は除外）を
  8 方位セクタに量子化した分布の Shannon エントロピーを `log2(8) = 3` で正規化した値 ∈ [0,1]。
  移動 tick が 0 なら 0。

## 2. `packages/eval/src/diversity.ts`（§9.2）

### 2.1 挙動署名

```ts
interface BuildSignature {
  buildId: string;
  killTimingDist: number[];    // clearPowerSeries をラン間で合算 → 確率分布に正規化
  killDistanceDist: number[];  // killDistanceHistogram をラン間で合算 → 正規化（8 ビン）
  burstiness: number;          // 各ランの damageDealtSeries の変動係数 CV → ラン間中央値
  movementEntropy: number;     // ラン間中央値
}
function computeSignature(buildId: string, runs: RunTelemetry[]): BuildSignature;
```

- 分布系はラン間で**合算してから**正規化（プール）。series 長がラン間で異なる場合は**短い方をゼロ埋め**して
  最長に揃えてから合算（早死にランのキルなしビンは 0 が意味的に正しい）。
- CV = 標準偏差/平均 … ではなく本プロジェクトは平均・SD 禁止ではない点に注意：CV は挙動特徴量であり
  支配検出の性能推定ではないので mean/SD を使ってよい（§10.5 の禁止は支配検出の文脈）。
  damageDealtSeries が全 0 のランは CV = 0 とする。

### 2.2 部分距離と d_ij（β_f は本書で凍結）

```ts
function behaviorDistance(a: BuildSignature, b: BuildSignature): number; // ∈ [0,1]
```

| 特徴量 | 型 | 部分距離 δ_f | β_f（凍結） |
|---|---|---|---|
| killTimingDist | 順序つき分布 | 1-Wasserstein（台を [0,1] に正規化） | **1.0** |
| killDistanceDist | 順序つき分布 | 1-Wasserstein（台を [0,1] に正規化） | **1.0** |
| burstiness | スカラー ≥0 | `|s(a)−s(b)|`、`s(x)=x/(1+x)` で [0,1) に圧縮 | **0.5** |
| movementEntropy | スカラー [0,1] | `|a−b|` | **0.5** |

- `d_ij = Σ β_f δ_f / Σ β_f`（Σβ = 3.0）∈ [0,1]。各 δ_f が距離（三角不等式）なので加重平均も距離。
- Wasserstein の実装：両分布を同ビン数に（ゼロ埋めで）揃え、`W1 = Σ_k |CDF_a(k) − CDF_b(k)| / nBins`。
- **ゼロ質量分布の規約**：両方ゼロ質量 → δ = 0、片方だけゼロ質量 → δ = 1（キルが無い挙動は
  キルする挙動と最大に異なる）。
- β_f は定数としてエクスポートし、テストで値をピン留めする（**凍結の物差し**。design.md §15）。

### 2.3 Rao → 有効ビルド数

```ts
function raoDiversity(weights: number[], distance: (i: number, j: number) => number)
  : { Q: number; dDiv: number };
function diversityScore(builds: { signature: BuildSignature; weight: number }[])
  : { Q: number; dDiv: number; pairwise: number[][] };
```

- `p_i = w_i / Σ w_j`（w は呼び出し側が与える。実測レポートでは
  `w_i = median(survivalTicks) / maxTicks`）。Σw = 0 なら `{ Q: 0, dDiv: 1 }`。
- `Q = Σ_i Σ_j p_i p_j d_ij`、`D_div = 1/(1−Q)`。浮動小数点対策で `Q` を `min(Q, 1 − 1e-9)` にクランプ。

## 3. `packages/eval/src/difficulty.ts`（§9.3）

### 3.1 難易度曲線 m(t)

- `m(t_k)` = ビン k のラン間中央値による**正規化パワーレース余裕**：
  `m_k = C_k / (C_k + P_k + 1e-9)`。C = clearPowerSeries 中央値、P = enemyPressureSeries 中央値。
  **高いほど楽**（= §12 の a_over「楽すぎ」と整合する向き）。∈ [0,1]。
- **微分の前に必ず平滑化**：ガウスカーネル（σ = 1 ビン、半径 2 ビン、境界は重み再正規化）。
- 導関数は中心差分、`Δt = telemetryBinSec`。

### 3.2 罰則と G_diff

```ts
interface DifficultyFitOptions {
  corridorCenter?: number;              // 既定 0.5
  bossWindows?: { fromSec: number; toSec: number }[];  // 既定 []
  tauPerSec?: number;                   // 既定 0.02（初期値・凍結ではない）
}
function difficultyFit(runs: RunTelemetry[], binSec: number, opts?: DifficultyFitOptions)
  : { gDiff: number; penalty: number; pBand: number; pCliff: number; pRough: number; m: number[] };
```

- 回廊 `[L, U] = center ± 0.12`（**半幅 0.12 は §12 凍結**）。
- §9.3 の式のとおり：
  `P_band = Σ Δt·[a_over·(m−U)₊² + a_under·(L−m)₊²]`（**a_over=1.0, a_under=1.5 凍結**。
  m は「余裕」なので上超過=楽すぎ）
  `P_cliff = Σ Δt·(|m′|−τ)₊²`、`P_rough = Σ Δt·(m″)²`
  `Penalty = β1·P_band + β2·P_cliff + β3·P_rough`（**β1,β2,β3 = 1.0, 1.0, 0.5 凍結**）
  `G_diff = exp(−Penalty)`
- `bossWindows` 内のビンは P_cliff・P_rough から除外（P_band には含める）。
- ラン 0 件・ビン 2 未満は `gDiff = 1`（罰なし）ではなく **`gDiff = 0` を返さない**こと。
  ビン数不足時は微分項を 0 とし P_band のみで評価する。

## 4. レポートスクリプト `scripts/m5-report.ts`（`pnpm run m5-report`）

- ビルド行列（M4b の `runBuildMatrix`）：4 武器ビルド × `m3-battery-v1` の先頭 12 シード ×
  maxDurationSec 60、Tier1 ボット → 各ビルドの署名 → `D_div` を stdout に JSON で出す。
- greedy-dps 自由選択 50 ラン（seeds 1..50・60 秒）→ Tier1 の `difficultyFit`（binSec 5）→ `gDiff` 同上。
- 併せて Tier0（idle）の gDiff も出す（回廊は同じ 0.5 中心でよい。Tier0 が低 m に張り付くのは想定どおり）。
- 実測値が低くても（D_div ≈ 1 の想定）**content・bots・しきい値をいじって「改善」しない**。報告するだけ。
  これは M6 自動バランスのターゲットであり、現状の低値は正しい読みである。

## 5. score_history にボット識別子（TODO(M5) の消化）

- `packages/bots/src/index.ts` に `export const BOT_VERSION = 'tier1-potential-field-v2';` を追加
  （**bots の変更はこの 1 行のみ。ロジック変更は禁止**＝測定エポックを動かさない）。
- `scripts/score-cycle.ts` の履歴エントリに `botVersion: BOT_VERSION` を追加。既存エントリは書き換えない。
  退行比較は従来どおり（高水位マーク化は M6）。

## 6. 受け入れテスト（design.md §14 M5 行が本丸）`packages/eval/test/m5.test.ts` ほか

- **端点検証（数値で再現）**：
  - `raoDiversity`：K=4・等重み・d_ij=1(i≠j) → `Q = 0.75`、`D_div = 4`（誤差 1e-9 以内）。
  - 全 d_ij=0 → `D_div = 1`（厳密）。
  - K=8 でも `D_div = 8` を確認（K 依存の一般性）。
- **署名レベルの端点**：最大に異なる合成署名（分布は両端の点質量、burstiness 0 vs 大、entropy 0 vs 1）
  → `behaviorDistance ≥ 0.9`。同一署名 → `= 0`。
- **重みの意味**：ほぼ死にビルド（w≈0）を 1 つ加えても D_div がほぼ不変。
- **難易度適合が回廊逸脱を罰する**：合成 series で
  (a) 回廊内一定 → `pBand = 0`・`gDiff` 最大、
  (b) 同じ逸脱幅の上超過 vs 下超過 → 下超過（難しすぎ）の罰が 1.5 倍、
  (c) ステップ状の崖 → `pCliff > 0`、bossWindows 指定で除外されること、
  (d) ギザギザ vs 平坦 → `pRough` の大小。
- **凍結値ピン留め**：β_f・回廊半幅 0.12・β1β2β3・a_over/a_under を数値でアサート。
- **決定論**：同一入力 → `diversityScore`・`difficultyFit` の結果が 2 回ともビット一致。
- **sim-core 追加分**：`Σ killDistanceHistogram = kills`、`movementEntropy ∈ [0,1]`、
  移動しないボット（idle・敵が来るまで）で低エントロピー等のもっともらしさ。
  既存 determinism テストが**無変更で**全緑のまま。

## 厳守事項

- **凍結値**（β_f・回廊半幅 0.12・β1,β2,β3=1.0,1.0,0.5・a_over=1.0,a_under=1.5）を変えない。定数エクスポート＋テストでピン留め。
- **ルーブリック v1・rubric.ts は変更禁止**。D_div/G_diff をルーブリックに足さない（M6 でやる）。
- **bots のロジック変更禁止**（BOT_VERSION 定数追加の 1 行のみ可）。renderer・content 変更禁止。
- sim-core は §1 のテレメトリ追加のみ。**traceChecksum の計算に新フィールドを混ぜない**。
  既存テストの変更禁止。テストを弱めない。
- eval は純関数（`Math.random` 禁止・壁時計禁止・反復は安定順序）。
- 完了前に `pnpm run gate` exit 0。**コミットしない**（検証者が行う）。
- 報告書：変更ファイル一覧／新テスト一覧／DEFAULT_CONTENT での D_div・G_diff 実測値
  （m5-report の生出力を貼る）／逸脱点。実測値の解釈（良い/悪い）は書いてよいが、
  **不自然にきれいな数値（完全一致・全 0・ちょうど 1.0）が出たら解釈せず生データを添えて報告**すること。
