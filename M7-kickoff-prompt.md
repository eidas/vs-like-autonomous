# M7 キックオフ — Tier 2 kiter ボット ＋ ボットアンサンブルのガード（design.md §8.1・§10.8・§14）

> 実装エージェントへの指示書。仕様の根拠は `design.md` §8.1（Tier 2 kiter の定義）・
> §10.8（ボットアンサンブル＝Goodhart 防止）・§14（M7 受け入れ基準）。
> 判断の余地がある設計は検証者が事前決定済み。凍結値・セマンティクスを変えない。

## ゴール

1. **Tier 2 `KiterBot`**：上級者を模す決定論的ボット。「上手いプレイがバランスを破壊しないか」を暴く測定器。
2. **アンサンブルガード**：バランス実験の採用条件に「Tier 2 でも悪化しない」を追加する（§10.8
   「片方のボットでだけ効いて別で悪化する変更は保留」）。

**M7 でやらないこと**：確率的ポリシーのアンサンブル追加（§10.8 に言及はあるが M7 は Tier2 のみ）。
Tier 2 用の専用回廊（per-tier corridor は将来。下記 §2 の注記参照）。ルーブリック v1 の変更
（Tier0/Tier1 のまま。**測定エポックを切らない**）。感度ノイズの方向矛盾対策（M6b 申し送りだが別件）。
evaluateBlock / 仮説生成の変更（アンサンブルは実験の判定時のみ）。

## 1. `packages/bots` — KiterBot（design.md §8.1）

> 定義：「円を描いて敵を背後の一塊に誘導し範囲武器を最大化。上級者を模す。」

- `id: 'kiter'`。**決定論的・純関数**（snapshot → FrameInput。内部状態なし。Math.random 禁止。
  接線方向の回転向きは固定（反時計回り）にし、snapshot の座標だけから決まるようにする）。
- アルゴリズム骨子（凍結。定数の数値は実装エージェントが実測で調整してよい）:
  1. 敵の重心 C と平均距離を計算。
  2. **軌道運動**: プレイヤーを C の周囲半径 `R_TARGET`（初期値 6）の円軌道に乗せる。
     移動ベクトル = 接線成分（C→P を +90° 回転した単位ベクトル）＋ 半径補正成分
     `k_r · (dist(P,C) − R_TARGET)` の C 向き/逆向き ＋ 近接緊急斥力（半径 2.5 以内の敵からの 1/d²）。
  3. **ジェム回収**: 危険圏（敵が半径 4 以内）に敵がいないときはジェム引力を加える
     （greedy-survival と同様の 1/d 引力。軌道成分より弱く）。
  4. 敵がいなければ原点弱引力のみ。
- **効きの実証（テスト必須）**: 現行 BASE_CONTENT は Tier1 でも完走できる天井があるため、
  「敵速度 ×1.5」の強圧 content（テスト内で合成）で 12 CRN シードの平均生存 tick が
  **KiterBot > GreedySurvivalBot** になることをアサートする。実測で kiter が勝てない場合は
  定数（R_TARGET・k_r 等）を調整して再測定し、それでも勝てないなら**数値を偽らず報告**する
  （テストを緩めて緑にしない。検証者が判断する）。
- 単体テスト: 接線運動（重心の右側にいる場合に上方向へ動く等、手計算できる配置）・
  決定論（同一 seed+content → 同一 traceChecksum、2 回一致）・出力が単位ベクトル。

## 2. `packages/balance` — アンサンブルガード（§10.8）

**セマンティクス（凍結）**: 逐次検定 accept ＋ ホールドアウト合格の**後**に、第三の関門として
アンサンブル評価を行う。不合格なら decision は `'reject'`・reason 先頭に `'ensemble-hold: '`
（§10.8 の「保留」。スキーマの decision enum は変えない）。

```ts
// experiment.ts に追加
interface EnsembleResult {
  seedSetId: string;
  passed: boolean;
  tier2SurvivalDeltaMean: number;   // candidate − baseline（CRN ペア平均、KiterBot 自由選択）
  tier2GDiffBaseline: number;
  tier2GDiffCandidate: number;
  reason: string;
}
function evaluateEnsemble(baseline: SimContent, candidate: SimContent, seedSetId: string): EnsembleResult;
```

- バッテリー構成: KiterBot ＋ GreedyDpsPolicy・`maxDurationSec: 60`・シード集合 `m7-ensemble-v1`
  （`state/seed_sets.json` に seeds 4001..4050 を追加。既存集合と混ぜない）。
- 合格条件（非劣性。ホールドアウトと同じ凍結しきい値を**別名の定数**として追加）:
  - `ENSEMBLE_MIN_SURVIVAL_DELTA_TICKS = -180`（Tier2 生存の CRN ペア差平均がこれ以上）
  - `ENSEMBLE_MIN_GDIFF_DELTA = -0.02`（Tier2 ラン群の gDiff 差がこれ以上）
- gDiff は既存の `difficultyFitSurvival` をそのまま使う（回廊は Tier1 較正のままで良い。
  **差分（candidate − baseline）の非劣性判定**なので較正ズレは相殺される。per-tier 回廊は
  M8 以降の課題として今回は持ち込まない）。
- `ExperimentRecord` に `ensemble: EnsembleResult | null` を追加（reject 時は null 可、
  accept 経路では必須）。`botVersion` を `'tier1-potential-field-v2+tier2-kiter-v1'` に更新
  （アンサンブル導入は測定系の拡張だが、ルーブリックは Tier0/1 のままなので score 履歴の
  エポックは切れない。実験ログの botVersion のみ更新）。
- **runExperiment に `evaluateEnsembleFn?: typeof evaluateEnsemble` の注入口を追加**
  （driver の computeRubricTotalFn と同じ流儀。§3 の受け入れテストで使う）。
  driver（runCycle）は変更不要（runExperiment 内部に組み込まれるため自動で効く）。

## 3. 受け入れテスト（design.md §14 M7 行 ＋ 検証者定義）

- **§14 の本丸（機構テスト）**: 「Tier 1 で良好・Tier 2 で破綻するビルドを仕込み、アンサンブルが保留する」。
  `evaluateEnsembleFn` に「Tier2 悪化」を返す stub を注入して runExperiment を実 content の
  改善実験（M6a で accept 実証済みの wave3 interval 12→6）で実行し、
  **逐次検定 accept ＋ ホールドアウト合格まで到達した上で ensemble-hold により reject になる**
  ことをアサート（reason 先頭一致・record.ensemble.passed === false・decision === 'reject'）。
- **実 content の実測（stub なし）**: 同じ wave3 実験を本物の evaluateEnsemble で実行し、
  **観測された decision をそのままアサート**（accept なら「Tier2 でも非劣性」の実証、
  ensemble-hold なら「アンサンブルが実際に守った」の実証。どちらも価値がある。緩めない）。
- **自己比較**: evaluateEnsemble(BASE, BASE) → passed=true・delta=0（CRN の牙）。
- **破滅的候補**: goblin.speed×3 の candidate → evaluateEnsemble 単体で passed=false。
- KiterBot: §1 のテスト（接線運動・決定論・強圧 content での Tier1 超え）。
- 決定論: evaluateEnsemble を同一入力で 2 回 → 深い等価。

## 厳守事項

- **sim-core・renderer・content の BASE 値・eval・rubric・score-cycle・hypotheses/sensitivity/driver 変更禁止**
  （balance は experiment.ts と constants.ts と types.ts への追加のみ。bots は追加のみ
  — GreedySurvivalBot・IdleBot に触らない）。
- M6a の判定式・δ_min・ε_g・ガードレール・ホールドアウトしきい値・ブロック構成は凍結のまま。
- `Math.random` 禁止・壁時計禁止（bots・balance 純関数部）。
- 既存テストの変更禁止。テストを弱めない。テスト名と実態を一致させる（「保留する」テストは
  decision と reason を具体的にアサート）。
- テストから実リポジトリの state ファイルを書き換えない。
- 完了前に `pnpm run gate` exit 0。コミットしない（検証者が行う）。
- 報告書: 変更ファイル一覧／新テスト一覧／KiterBot vs GreedySurvival の強圧 content 実測値
  （両ボットの平均生存 tick）／wave3 実験のアンサンブル実測（decision・tier2 delta の生値）／
  gate exit code／逸脱点／不自然にきれいな数値は生データつきで明記。
