# M6a キックオフ — 自動バランス実験機構（design.md §10.1〜§10.4・§10.7 の一部・§10.9）

> 実装エージェントへの指示書。仕様の根拠は `design.md` §10・§12・§14（M6 行）。
> M6 は 2 分割する：**M6a（本書）= 実験機構**（CRN・採用/破棄・逐次検定・実験ログ・高水位マーク）。
> M6b（次回）= 仮説生成・感度解析（§10.6）・自律ループドライバ（§10.10）。
> **§14 M6 の受け入れ基準は全て M6a で満たす。**
> 判断の余地がある設計は検証者が事前決定済み。本書の凍結値・定義・判定式を変えない。

## ゴール

1. **G_diff の m(t) を生存曲線ベースに刷新**（バランスループ稼働前の最後の物差し確定。HANDOFF §3.9 の宿題）。
2. **ペアシード（CRN）実験機構** `packages/balance`：ベースライン vs 候補 content を同一シードで走らせ、
   ブロック化ペア差分の CI で採用/破棄/継続を逐次判定する。
3. **実験ログ** `/state/experiment_log.json`（§10.9 スキーマ＋拡張）と **1 実験 CLI**。
4. **score-cycle の高水位マーク化**（HANDOFF §3.6 の宿題）。

**M6a でやらないこと**：仮説の自動生成・感度解析・content 実ファイルの書き換え（採用の永続化は M6b）。
`packages/content` のソースは**変更禁止**（実験候補は in-memory で `SimContent` を書き換える）。

## 1. `difficultyFitSurvival`（packages/eval/src/difficulty.ts に追加）

**背景（重要）**：現行 `difficultyFit` の m=C/(C+P) はスケール混在で符号が逆に出る
（Tier1 に簡単すぎる現状を「難しすぎ」と誤読。HANDOFF §3.9）。バランスのターゲットには使えない。
design.md §9.3 が認める「瞬間死亡ハザード」系として**生存曲線**を採用する。

- `m_k = S(t_k)` = **ビン k の末尾時刻 `t_k = (k+1)·binSec` 時点で生存しているランの割合** ∈ [0,1]。
  `survivalTicks ≥ t_k / dtSec`（dtSec = 1/60 固定）で判定。ビン数 = `ceil(maxDurationSec / binSec)`。
  高いほど楽（a_over=楽すぎの向きと整合）。
- **回廊中心は曲線**：`center_k = 1.0 − 0.4 · (t_k / maxDurationSec)`（t=0 で 1.0 → 終端で 0.6 の線形）。
  半幅は凍結値 0.12（`CORRIDOR_HALF_WIDTH`）。
- 平滑化・微分・罰則・凍結値（β1β2β3・a_over/a_under）は既存 `difficultyFit` の機構をそのまま使う。
  **共通の罰則コアを関数に切り出して両者で共有**し、既存 `difficultyFit` の入出力挙動はビット単位で不変に保つ
  （既存 M5 テストは無変更で緑のまま）。
- シグネチャ：
  `difficultyFitSurvival(runs: RunTelemetry[], binSec: number, maxDurationSec: number, opts?: DifficultyFitOptions)`
  → 既存 `DifficultyFitResult` と同型。`opts.corridorCenter`（定数）を渡された場合は曲線でなく定数を使う
  （テスト用）。τ 既定 0.02/s・bossWindows 既定 [] は同じ。
- **バージョン識別子** `export const GDIFF_M_VERSION = 'survival-v1';` を追加（測定エポックの記録用）。
- `scripts/m5-report.ts` の difficulty セクションに `gDiffSurvival` を**追加**（既存フィールドは残す。additive）。

## 2. `packages/balance`（@game/balance、新規パッケージ）

依存：sim-core / content / bots / harness / eval。純関数＋バッテリー実行。`Math.random`・壁時計禁止
（実行時間計測もしない。ログの timestamp は CLI 層でのみ `new Date().toISOString()` 可）。

### 2.1 ヘルスメトリクス（1 コンテンツ × 1 シードブロックの評価）

```ts
interface BlockMetrics {
  dDiv: number;          // 4 単武器ビルド行列（runBuildMatrix, Tier1）→ diversityScore
  gDiff: number;         // Tier1 自由選択（greedy-dps）→ difficultyFitSurvival
  tier1SurvivalTicks: number[];   // 自由選択ランのシード毎生存 tick（ブロック内、シード昇順）
  tier0SurvivalTicks: number[];   // idle ランの同上
  crashes: number;                // 全ラン合計
  freeChoiceRuns: RunTelemetry[]; // 採択率・支配 z の集計用に保持
  matrixTelemetries: { buildId: string; telemetries: RunTelemetry[] }[];
}
function evaluateBlock(content: SimContent, seeds: number[], maxDurationSec: number): BlockMetrics;
```

- **ブロック = 5 シード**。D_div/G_diff はバッテリー集計量でシード単位のペア差分が取れないため、
  ブロック単位でペアにする（CRN：ベースラインと候補は同一ブロック＝同一シード集合）。
- D_div の重みは m5-report と同じ `w_i = median(survivalTicks)/maxTicks`。
- binSec = 5・maxDurationSec = 60（現行開発シナリオ。定数として一箇所に）。

### 2.2 ペア比較と逐次判定

```ts
interface PairedComparison {
  blockDiffs: { dDiv: number[]; gDiff: number[] };   // 候補 − ベースライン（ブロック毎）
  targets: { dDiv: CiStat; gDiff: CiStat };          // d̄・SE・CI95（z=1.96）
  guardrails: GuardrailReport;                        // 下記の絶対/相対チェック
}
interface CiStat { mean: number; se: number; ciLow: number; ciHigh: number; n: number }
type Decision = 'accept' | 'reject' | 'continue';
function decideExperiment(cmp: PairedComparison, batchIndex: number): { decision: Decision; reason: string };
```

**凍結する判定式（design.md §10.3 の具体化。初期値だが M6a〜M6b 間は動かさない）**：

- `DELTA_MIN_DDIV = 0.05`／`DELTA_MIN_GDIFF = 0.02`（最小有意効果 δ_min）
- `EPS_DDIV = 0.05`／`EPS_GDIFF = 0.02`（ターゲット相互の非劣性 ε）
- **採用**（全条件 AND）：
  1. `dDiv.ciLow ≥ 0.05` **または** `gDiff.ciLow ≥ 0.02`（優越性）
  2. もう一方のターゲットが非劣性：`ciHigh > −ε`（dDiv なら −0.05、gDiff なら −0.02）
  3. 全ガードレール合格（§2.3）
- **破棄**（いずれか）：
  1. ガードレール不合格
  2. 両ターゲットとも見込みなし：`dDiv.ciHigh < 0.05` **かつ** `gDiff.ciHigh < 0.02`
  3. バッチ上限（10 バッチ = 100 ブロック = 500 シード）到達で採用条件未達（**曖昧なら破棄**）
- それ以外は **continue**（次バッチへ）
- 1 バッチ = 10 ブロック（50 シード）。CI は累積ブロックで再計算。

### 2.3 ガードレール（凍結。§10.2 の具体化）

累積の全ラン/全ブロックで評価：

| # | 種別 | 条件（破ったら即 reject） |
|---|---|---|
| G1 | ハード絶対 | 候補の crashes = 0 |
| G2 | 絶対レンジ | 候補 Tier1 生存中央値（自由選択・累積）∈ [1800, 3600] ticks |
| G3 | 絶対レンジ | 候補 Tier0 生存中央値（累積）∈ [180, 1800] ticks |
| G4 | 相対非劣化 | 候補 adoptionMaxShare ≤ ベースライン + 0.05（detectAdoptionDominance、累積自由選択ラン） |
| G5 | 相対非劣化 | 候補 max\|z\| ≤ ベースライン + 0.5（detectDominance、累積ビルド行列） |

- G2/G3 は「意図レンジ」。ベースラインが現にレンジ内なので絶対ゲートで運用できる
  （Tier1 の 60 秒天井を突き破る改変も、Tier1 を 30 秒未満に沈める改変も弾く）。
- G4/G5 は絶対しきい値だとベースライン自身が違反中（wand 88%）のため**非劣化**で運用。

### 2.4 ホールドアウト検証（§10.8。採用直前の最終関門）

- 採用条件を満たしたら、**ホールドアウトシード**（`m6-holdout-v1`）で両 content の Tier1 自由選択
  50 ラン＋ビルド行列を 1 回だけ実行し：
  - ペア平均生存差 ≥ −180 ticks、かつ gDiffSurvival（点比較）≥ ベースライン − 0.02
  - 満たさなければ **reject（reason: 'holdout-fail'）**。ホールドアウトは学習に使わない（この 1 回のみ）。

### 2.5 シード集合（state/seed_sets.json に追加）

- `m6-balance-v1`: seeds 1001..1500（500 個。ブロックは先頭から 5 個ずつの連続チャンク）
- `m6-holdout-v1`: seeds 2001..2050（50 個）
- 既存の `m3-battery-v1` は変更しない。

### 2.6 パラメータパッチとクールダウン

```ts
// path 形式（凍結）: "weapons.<id>.<field>" | "passives.<id>.modifiers.<key>" |
//                    "enemyDefs.<id>.<field>" | "waveRules.<id>.<field>" | "xpCurve.<field>"
function applyParamChange(content: SimContent, path: string, to: number): SimContent; // 非破壊コピー
function cooldownViolation(log: ExperimentRecord[], path: string): boolean;
// 直近 5 件の decision==='accept' の実験の paramChanges.path と重複したら true（§12 クールダウン 5 サイクル）
```

### 2.7 実験ランナーと CLI

```ts
function runExperiment(opts: {
  baseline: SimContent; candidate: SimContent;
  paramChanges: { path: string; from: number; to: number }[];
  hypothesis: string; seedSetId: string; holdoutSeedSetId: string;
}): ExperimentRecord;   // §10.9 スキーマ + batchesUsed + holdout 結果 + botVersion + gdiffVersion
```

- CLI `scripts/balance-cycle.ts`（ルート package.json に `"balance"` スクリプト）：
  `pnpm run balance -- --param enemyDefs.goblin.xpValue --to 3 --hypothesis "XP economy too thin"`
  → DEFAULT_CONTENT をベースラインに 1 実験実行 → experiment_log.json に追記 → 判定を stdout。
  `--dry-run` で追記なし。クールダウン違反時は実験せず exit 1（reason を表示）。
- `/state/experiment_log.json`：追記型 JSON 配列（score_history と同じ流儀）。

## 3. score-cycle の高水位マーク化（HANDOFF §3.6 の宿題）

- 純関数 `highWaterRegression(history: HistoryEntry[], entry: HistoryEntry, epsilon = 0.01)` を
  **@game/eval**（src/score-guard.ts）に追加しテストを書く：
  比較対象 = **同一 `botVersion` かつ同一 `rubricVersion` のエントリの最高 total**（高水位マーク）。
  `entry.total < highWater − epsilon` なら退行。該当エントリがなければ退行なし（新エポックの初回）。
- `scripts/score-cycle.ts` の「直前エントリとの比較」をこれに差し替える。
  **「退行値を履歴に積んで再実行すると忘却する」問題（§3.6）がこれで解消**することがテストで示されること
  （高水位は履歴に残り続けるため、退行後の再実行でも同じ高水位と比較される）。

## 4. 受け入れテスト（design.md §14 M6 行が本丸）`packages/balance/test/m6a.test.ts` ほか

- **判定ロジック単体（合成ブロック差分で）**：
  - 明確な改善（dDiv 差 +0.2、SE 小）→ accept
  - ガードレール違反（G1〜G5 それぞれ）→ reject（G ごとに 1 ケース）
  - 曖昧（差 ≈ 0）→ continue、バッチ上限到達 → reject（保守的破棄）
  - **ヒステリシス**：改善が正でも `ciLow < δ_min` なら accept しない
- **E2E 改悪 → 破棄（実 content）**：`enemyDefs.goblin.speed` 1.6 → 4.8（M4b で実証済みの破滅シナリオ）
  → Tier1 が逃走不能で G2 割れ → reject。
- **E2E 改善 → 採用（実 content）**：`enemyDefs.goblin.xpValue` 1 → 3〜4 を試す
  （XP 経済が太る → ビルドが実際に形成される → 挙動署名が分岐 → D_div 上昇、が仮説。
  M4b で xpValue 増量によりボットがレベルアップすることは実証済み）。
  **効果量は実測して、accept が出る倍率をテストに焼き込む**こと。どの倍率でも
  `ciLow ≥ 0.05` に届かない場合は、届いた実測値と共に逸脱として報告（テストを緩めて偽装しない）。
- **CRN の分散縮小（§14 M6 の後半）**：`goblin.speed +20%` の効果測定で、
  同一シードのペア差分の分散 < 独立シード比較の分散 × 0.5 を実測アサート
  （独立側はシード 1001..1050 vs 1051..1100 の差、ペア側は 1001..1050 同士）。
- **決定論**：同一入力（content・シード集合）で `runExperiment` の判定・メトリクスが 2 回ビット一致
  （timestamp を除く）。
- **difficultyFitSurvival**：
  - 全ラン完走 → m 全ビン 1.0 → 序盤は回廊内（center 1.0）・終盤は over（楽すぎ）で pBand > 0
  - 全ラン即死 → m ≈ 0 → under（難しすぎ）罰が支配
  - 現行 DEFAULT_CONTENT Tier1 で **gDiffSurvival が「楽すぎ側」の逸脱を報告する**こと
    （現行の share 版が「難しすぎ」と誤読していた症状の解消を実測で示す）
  - 既存 `difficultyFit` の M5 テストは**無変更で**全緑のまま
- **highWaterRegression**：退行 → 検出、退行値を積んだ後の再実行 → **同じ高水位と比較して再度検出**
  （忘却しない）、botVersion が変わったら新エポックとして比較しない。

## 厳守事項

- **凍結値を変えない**：β_f・ルーブリック v1・回廊半幅 0.12・β1β2β3・a_over/a_under・c=3・p*=0.6・
  T_min/q・クールダウン 5。本書の δ_min・ε_g・ガードレールレンジ・ブロック/バッチ構成も実装中は凍結。
- **bots・content・renderer・sim-core 変更禁止**（今回は sim-core のテレメトリ追加も不要）。
- **既存テストの変更禁止**。`difficultyFit`（share 版）の挙動もビット単位で不変。
- eval/balance は純関数（`Math.random`・壁時計禁止。CLI 層の timestamp のみ例外）。
- 実験は in-memory。**content パッケージのファイルを書き換えない**（採用の永続化は M6b）。
- E2E テストの実行時間に注意：テストでは maxDurationSec 60・バッチを縮小してよいが、
  **判定式・しきい値は本番と同一の定数を参照**すること（テスト専用の緩い定数を作らない）。
- 完了前に `pnpm run gate` exit 0（ルートで実行）。**コミットしない**（検証者が行う）。
- 報告書：変更ファイル一覧／新テスト一覧／gate exit code／E2E 改善実験の実測（xpValue 倍率・CI・判定）／
  CRN 分散比の実測／DEFAULT_CONTENT の gDiffSurvival 実測／逸脱点／
  不自然にきれいな数値（完全一致・全 0・ちょうど 1.0）は解釈せず生データつきで明記。
