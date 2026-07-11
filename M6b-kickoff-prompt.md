# M6b キックオフ — 仮説生成・感度解析・自律ループドライバ・採用の永続化（design.md §10.6・§10.7・§10.10）

> 実装エージェントへの指示書。仕様の根拠は `design.md` §10.6（感度・ステップ）・§10.7（振動防止）・
> §10.10（探索戦略）・§12（γ=0.5・最大ステップ 15%・クールダウン 5）。
> M6a（実験機構 = `packages/balance`）は完了・検証済み。本書はその上にループを載せる。
> 判断の余地がある設計は検証者が事前決定済み。凍結値・ルール・優先順位を変えない。

## ゴール

1. **採用の永続化**：accept された paramChange を実効 content に反映する仕組み（オーバーライド JSON）。
2. **仮説生成**：ヘルス測定から決定的ルールで候補実験を提案する。
3. **感度解析とステップ幅**（§10.6）：±h 摂動 × CRN で局所勾配を推定し、減衰ニュートンでステップを決める。
4. **ループドライバ**：測定 → 提案 → 感度 → 実験（M6a）→ 採用なら永続化 → 単調性ゲート、の 1 サイクルを
   CLI 1 コマンドで回せるようにする（`--cycles N` で複数回）。

**M6b でやらないこと**：git 操作（コミットは検証者）。ベイズ最適化/CMA-ES（§10.10 の二段目。局所最適で
詰まってから）。Tier2 ボット（M7）。**実リポジトリの balance-overrides.json をテストから書き換えること**（下記）。

## 1. 採用の永続化 — `packages/content` の拡張（アーキテクチャ決定済み）

- `packages/content/src/balance-overrides.json`（新規）：**初期値は空配列 `[]`**。
  スキーマ：`{ path: string; value: number; experimentId: number; adoptedAt: string }[]`
  （path 形式は M6a `applyParamChange` と同一の凍結形式）。
- `packages/content/src/overrides.ts`（新規）：`applyOverrides(base: SimContent, overrides): SimContent`。
  path 解決は M6a と同一セマンティクス（balance への依存は循環リスクがあるため**小さく再実装**してよい。
  ただし §4 の等価性テストで `applyParamChange` との一致を機械的に担保する）。
- `packages/content/src/index.ts`：現行の手書き定義を **`BASE_CONTENT`** として export し、
  **`DEFAULT_CONTENT = applyOverrides(BASE_CONTENT, overrides.json)`** に変更する。
  オーバーライドが空の今日時点では `DEFAULT_CONTENT` は**ビット単位で不変**（テストで担保）。
  これにより renderer・harness・score-cycle・m5-report は採用結果に自動追従する（実効 content が正）。
- weapons/enemies/waves/passives の**手書き定義値は変更禁止**（BASE は凍結。動かすのはオーバーライドだけ）。

## 2. 回帰テストの固定点 — DEFAULT→BASE 付け替え（検証者承認済みの例外）

実 content の実測値をピン留めした回帰テストは、ゲームがバランス採用で動き出すと壊れる。
以下のテストの `DEFAULT_CONTENT` を `BASE_CONTENT` に付け替える（**今日時点でビット同一なので
挙動不変**。「生きたゲーム」と「凍結された回帰スイート」の分離。これ以外の既存テスト変更は禁止）：

- `packages/balance/test/m6a.test.ts` の全 `DEFAULT_CONTENT` 使用箇所（E2E 改悪/改善/CRN/自己実験/ホールドアウト）
- `packages/eval/test/difficulty-survival.test.ts` の実 content 測定テスト

`packages/eval/test/eval.test.ts`（ルーブリック系）は**そのまま DEFAULT を使う**（生きたゲームの健全性を
測るのが役目。ガードレールが保つ広い性質のみをアサートしているため採用ドリフトに頑健）。

## 3. `packages/balance` への追加

### 3.1 仮説生成（hypotheses.ts）— 決定的ルールベース（§10.10 仮説駆動）

```ts
interface HealthReport {   // 1 バッチ分の evaluateBlock 群 + ガードレール集計から構築
  gDiffFit: DifficultyFitResult;        // difficultyFitSurvival（Tier1 自由選択、累積）
  adoption: AdoptionReport;             // 自由選択ランから
  dominance: DominanceReport;           // ビルド行列から
  dDiv: number;
}
interface Hypothesis {
  rule: 'R5-dominant-nerf' | 'R3-adoption-nerf' | 'R4-dead-buff' | 'R1-too-easy' | 'R2-too-hard';
  path: string;
  direction: 'up' | 'down';
  targetMetric: 'gDiff' | 'dDiv';
  hypothesis: string;                   // 人間可読の仮説文（実験ログに載る）
}
function measureHealth(content: SimContent, seeds: number[]): HealthReport;
function proposeHypotheses(health: HealthReport, log: ExperimentRecord[]): Hypothesis[];
```

**ルールと優先順位（凍結。上から評価し、クールダウン中の path はスキップ）**：

| 優先 | 条件 | 提案 |
|---|---|---|
| R5 | dominance.dominant 非空（z > 3） | 該当ビルドの武器 `weapons.<id>.baseDamage` down |
| R3 | adoption.dominant 非空（π > 0.6） | 支配ビルドの主要武器 `weapons.<id>.baseDamage` down |
| R4 | dominance.dead 非空 | 該当ビルドの武器 `weapons.<id>.baseDamage` up |
| R1 | gDiff の逸脱が over（楽すぎ）優勢 | over が最大のビンを含む wave の `waveRules.<id>.spawnIntervalTicks` down |
| R2 | gDiff の逸脱が under（難しすぎ）優勢 | 同上の wave の interval up |

- over/under 優勢の判定：平滑化後 m と回廊のビン毎ヒンジ逸脱（over・under）を別々に合計し大きい側。
- ビン→wave の対応：ビン末尾時刻が `[fromSec, toSec)` に入る wave（複数なら該当ビンが最多の wave）。
- normalizeBuild 済みビルド → 武器 id の対応：ビルド内の**辞書順最初の武器 id**（決定的）。
- 返り値は優先順位順の配列（先頭が最有力）。全ルール不発なら空配列（ドライバはサイクルをスキップし
  reason を出力）。**乱数禁止・全て決定的**。

### 3.2 感度解析とステップ幅（sensitivity.ts）— §10.6

```ts
function estimateSensitivity(opts: {
  content: SimContent; path: string; hRel?: number;    // 既定 0.10（初期値・凍結ではない）
  seeds: number[];                                     // m6-sensitivity-v1 を使う
  metric: (content: SimContent, seeds: number[]) => number;  // 注入可能（テスト用）
}): { gradient: number; metricPlus: number; metricMinus: number };
// gradient = (M(θ(1+h)) − M(θ(1−h))) / (2·h·θ)   … CRN: 両側とも同一シード

function proposeStep(opts: {
  currentValue: number; gradient: number; deficit: number;  // deficit = 目標との差 Δ（正=metric を上げたい量）
  integerParam: boolean;                                    // *Ticks 系は true
}): number | null;   // 新しい値。勾配が 0 近傍（|g| < 1e-9）なら null（ステップ不能）
// Δθ = +γ·deficit/gradient（metric を deficit ぶん動かす向き）、γ = 0.5（凍結）
// |Δθ| ≤ 0.15·|currentValue| にクランプ（凍結）。integerParam は丸めて最小 |Δθ|=1 を保証。
```

- 凍結定数：`SENSITIVITY_GAMMA = 0.5`・`MAX_STEP_FRACTION = 0.15`（§12。テストでピン留め）。
- deficit の既定：targetMetric=gDiff なら `1 − gDiff_現状`（上限まで上げたい量。粗くてよい。
  どうせクランプと逐次検定が守る）。dDiv なら `+0.5`。
- 感度プローブ用シード集合 `m6-sensitivity-v1`（seeds 3001..3020）を `state/seed_sets.json` に追加。
  **実験用（m6-balance-v1）・ホールドアウト（m6-holdout-v1）と混ぜない**。

### 3.3 ループドライバ（driver.ts）

```ts
interface CycleResult {
  cycle: number;
  hypothesis: Hypothesis | null;      // null = 提案なしスキップ
  sensitivity?: { gradient: number };
  proposedChange?: ParamChange;
  record?: ExperimentRecord;          // runExperiment の結果（実行した場合）
  persisted: boolean;                 // accept して永続化したか
  rollback?: { before: number; after: number };  // 単調性ゲート発動時
  reason: string;
}
function runCycle(opts: {
  overridesPath: string;              // balance-overrides.json のパス（テストは一時パスを渡す）
  experimentLogPath: string;          // 同上
  seedSetId: string; holdoutSeedSetId: string; sensitivitySeedSetId: string;
  runExperimentFn?: typeof runExperiment;   // 注入可能（単体テスト用）
}): CycleResult;
```

サイクルの流れ（§10.10 の仮説駆動山登り）：
1. `loadEffectiveContent(overridesPath)` = BASE_CONTENT + オーバーライド（ドライバは content パッケージの
   静的 DEFAULT ではなく**ファイルから毎サイクル再構築**する。採用直後の次サイクルに反映するため）。
2. `measureHealth`（1 バッチ相当 = m6-balance-v1 の先頭 50 シード）→ `proposeHypotheses`（実験ログを渡し
   クールダウン考慮）→ 先頭仮説。なければスキップ。
3. `estimateSensitivity`（targetMetric を測る metric 関数を渡す）→ `proposeStep` → 候補値。
   ステップ不能（勾配 ≈ 0）なら次の仮説へ（全滅ならスキップ）。
4. `runExperiment`（M6a。baseline = 実効 content、candidate = applyParamChange 適用）。
5. accept なら：オーバーライド追記保存 → **単調性ゲート**（§10.7）：`scoreRubric` を in-memory で
   採用前/採用後の実効 content について同一シード（m3-battery-v1）で計算し、total が **0.01 超**下がったら
   オーバーライドを巻き戻し、実験ログの decision を `'rollback'` に上書きして保存（reason に両スコア併記）。
6. 実験ログ追記（timestamp はここで `new Date().toISOString()`。CLI 層の壁時計は許可）。

- CLI `scripts/balance-loop.ts`（ルート package.json に `"balance-loop"`）：
  `pnpm run balance-loop -- [--cycles 1] [--dry-run]`。`--dry-run` は永続化・ログ追記なしで
  サイクル内容（提案・感度・判定）を stdout に出す。既定パスは実リポジトリの
  balance-overrides.json / experiment_log.json。
- **テストから実リポジトリの balance-overrides.json / experiment_log.json を書き換えない**
  （一時ディレクトリのパスを渡す。gate の再現性を守る）。

## 4. 受け入れテスト（M6b は §14 に行がないため検証者が定義。これが受け入れ基準）

- **永続化**：空オーバーライドで `DEFAULT_CONTENT` が BASE と深い等価（ビット不変）。一時ファイルへの
  追記→再読込ラウンドトリップ。**`applyOverrides` と M6a `applyParamChange` の等価性**を全 5 path 形式で
  機械的に比較（balance のテストで両方 import して同一入力→深い等価）。
- **仮説生成**：合成 HealthReport で R1〜R5 が各々正しく発火・優先順位どおり並ぶ・クールダウン中 path が
  スキップされる・全て決定的（2 回呼んで同一）。実 content（BASE）1 バッチで**現状の最有力仮説が
  R3（wand 採択率支配 88% → wand nerf）になる**ことを実測アサート（現状の既知状態と整合する読み）。
- **感度解析**：metric 注入の単体（線形 metric → 勾配が解析値と一致、CRN で両側同一シード）。
  実 content スモーク：`∂gDiff/∂(wave3.spawnIntervalTicks) < 0`（interval を下げると gDiff が上がる向き。
  M6a の accept 実証と整合）。`proposeStep`：γ=0.5・15% クランプ・整数丸め・勾配 0 → null をピン留め。
- **ドライバ単体**（runExperimentFn を stub 注入・一時パス）：accept stub → オーバーライド追記＋ログ追記＋
  persisted=true。reject stub → 永続化なし。**単調性ゲート**：scoreRubric が下がる状況を作り（stub で
  accept を返しつつ、rubric が退行する candidate を仕込む）→ rollback がオーバーライドを巻き戻し
  decision='rollback' で保存されること。
- **ドライバ E2E（実 content・一時パス・1 サイクル）**：スキップされずに仮説→感度→実験まで走り、
  CycleResult と実験ログが整合（decision がログに記録される）。判定そのもの（accept/reject）は
  実測に従い、**観測された結果をそのままアサート**する（緩めて偽装しない。M6a の教訓）。
- **決定論**：同一入力（同一オーバーライド状態・シード集合）で `runCycle` の judgment 部分
  （timestamp 以外）が 2 回ビット一致。

## 厳守事項

- **凍結値を変えない**：M6a の判定式・δ_min・ε_g・ガードレール・ブロック構成、γ=0.5・最大ステップ 15%・
  クールダウン 5、β_f・ルーブリック v1。仮説ルール表と優先順位も本書で凍結。
- **BASE_CONTENT の手書き定義値・bots・renderer・sim-core 変更禁止**。
- 既存テストの変更は §2 の DEFAULT→BASE 付け替え**のみ**（それも列挙したファイルに限る）。
- balance/content は純関数（乱数・壁時計禁止。CLI/ドライバのログ書き込み時 timestamp のみ例外）。
- テストは実リポジトリの overrides/experiment_log を書き換えない（一時パス必須）。
- **実際の採用サイクル（本物の balance-overrides.json への書き込み）は実行しない**（検証者が検証後に行う）。
- 完了前にルートで `pnpm run gate` exit 0。**コミットしない**（検証者が行う）。
- 報告書：変更ファイル一覧／新テスト一覧／gate exit code／実 content での最有力仮説と感度の実測値
  （R3 wand nerf の勾配・提案ステップ）／ドライバ E2E 1 サイクルの実測（--dry-run 出力）／逸脱点／
  不自然にきれいな数値は解釈せず生データつきで明記。
