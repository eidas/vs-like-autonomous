# M4b キックオフ — 支配ビルド検出（design.md §10.5）

> 実装エージェントへの指示書。仕様の根拠は `design.md` §10.5・§12（c=3, p*=0.6, T_min=0.5×maxDuration, q=50%）・§14（M4 行）。
> M4a（ゲームシステム・buildId テレメトリ）は完了済み。本書はその上に支配検出を載せる。

## ゴール

「どのビルドが強すぎ/弱すぎるか」を統計的に検出する機構。M6 自動バランスの目玉検出器。
design.md §10.5 の 3 種類の支配のうち **タイプ 1（生存力の支配）とタイプ 2（選択肢空間の支配）** を実装する。
タイプ 3（文脈依存）は M6 で扱う（実装しない）。

## 1. `packages/eval` に統計プリミティブ追加（stats.ts）

- `mad(values)`: 中央絶対偏差
- `robustZ(values)`: `§10.5` の式そのまま。`m = median`、`σ̂ = 1.4826 × MAD`、`z_i = (P_i − m) / σ̂`。
  **MAD = 0 の場合の扱いを明示的に定義**（全値同一なら全 z = 0。0 除算を返さない）。

## 2. `packages/eval/src/dominance.ts`

```ts
interface BuildPerformance {
  buildId: string;               // 正規化キー（レベル無視: ソート済みアイテムID結合。下記参照）
  survivalTicks: number[];       // シードごとの生存 tick（CRN: 全ビルド同一シード集合）
  reachedTmin: number;           // T_min（0.5×maxTicks）に到達したラン数
  totalRuns: number;
}

interface DominanceReport {
  dominant: { buildId: string; z: number }[];   // z > c（c = 3、凍結）
  dead: { buildId: string; z: number }[];       // z < −c または絶対床割れ
  floorFailures: { buildId: string; reachRate: number }[];  // 到達率 < q (50%)
  zScores: Record<string, number>;              // 全ビルドの z（中央値生存 tick ベース）
}

function detectDominance(builds: BuildPerformance[], config?): DominanceReport;
```

- 性能指標 P_i = ビルド i の**生存 tick 中央値**。
- 支配: `z_i > 3` → dominant。死に: `z_i < −3` → dead。
- **絶対床**（§10.5 末尾）: 統計的外れ値でなくても `T_min = 0.5 × maxTicks` 到達率が `q = 50%` 未満なら
  dead に加える（floorFailures にも記録）。
- しきい値 c=3・p*=0.6・T_min 係数 0.5・q=50% は定数として凍結（§12 の表と一致させる）。

## 3. 選択肢空間の支配（タイプ 2）

```ts
interface AdoptionReport {
  shares: Record<string, number>;   // 正規化ビルドごとの採択率 π_i
  dominant: string[];               // π_i > p* (0.6) のビルド
  effectiveBuildCount: number;      // 1 / Σ π_i²（Simpson の逆数。参考値）
}

function detectAdoptionDominance(freeChoiceRuns: RunTelemetry[], p?): AdoptionReport;
```

- 入力は**自由選択ボット**（greedy-dps ポリシー）のバッテリー結果。
- ビルドの正規化: `buildId`（例 `"axe:3|wand:2|power:1"`）から**レベルを落とし**
  アイテム ID のソート済み結合（例 `"axe|power|wand"`）にする関数 `normalizeBuild(buildId)` を
  dominance.ts に置く（レベル込みだと一致しにくくクラスタにならないため）。

## 4. `packages/harness` にビルド行列バッテリー

```ts
function runBuildMatrix(opts: {
  targetBuilds: string[][];        // 例 [['wand'],['axe'],['knife'],['orbit']] — ScriptedPolicy に渡す
  seeds: number[];                 // CRN: 全ビルド同一シード
  content: SimContent;
  config?: Partial<SimConfig>;
  botFactory: () => Bot;
}): { buildId: string; telemetries: RunTelemetry[] }[];
```

- 各 targetBuild に対し `ScriptedPolicy(build)` で全シードを実行。
- 返り値の buildId はターゲット指定の正規化キー（`build.join('|')`）でよい
  （実到達ビルドは telemetry 側にある）。

## 5. 受け入れテスト（design.md §14 M4 行が本丸）

- **既知の支配ビルドを仕込み、検出器が z>3 で正しくフラグする**:
  テスト用 content で 1 武器だけ `baseDamage × 20` にし、武器 4 種の forced-build 行列
  （12 シード以上、maxDurationSec 60）を回す → その武器のビルドだけ `dominant` に入り z > 3。
- **死にビルド検出**: 1 武器だけ `baseDamage × 0.05` にし、`dead`（z < −3 または絶対床割れ）に入る。
- **均衡ケース**: 全武器同一定義なら dominant も dead も空（MAD=0 の 0 除算ガード確認）。
- **採択率支配**: 人工 RunTelemetry 配列（buildId を偏らせる）で π_i > 0.6 のビルドがフラグされる。
  normalizeBuild のテスト（レベル剥がし・ソート）も。
- **決定論**: 同一シード集合で detectDominance の結果が 2 回とも一致。
- **現行 DEFAULT_CONTENT での実測レポート**: テストではなく報告書に、武器 4 ビルドの z スコアと
  greedy-dps 自由選択 50 ランの採択率を記載する（現行バランスの現状把握。dominant が出ても
  コンテンツをいじって隠さない。報告するだけ）。

## 厳守事項

- しきい値（c=3, p*=0.6, T_min=0.5×max, q=50%）は §12 の凍結値。変えない。
- ルーブリック v1・score-cycle・sim-core・content・bots・renderer は**変更禁止**
  （harness の runBuildMatrix 追加と eval の追加のみ）。
- 平均・標準偏差を使わない（§10.5 の理由: 支配ビルド自身が推定量を汚染する。中央値・MAD のみ）。
- `Math.random` 禁止・壁時計禁止（eval は純関数）。
- 既存テストの変更禁止。テストを弱めない。
- 完了前に `pnpm run gate` exit 0。コミットしない（検証者が行う）。
- 報告書: 変更ファイル一覧／新テスト一覧／DEFAULT_CONTENT の z スコアと採択率の実測／逸脱点。
