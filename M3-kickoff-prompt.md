# M3 キックオフ — 客観メトリクス ＋ ルーブリック ＋ スコア履歴 ＋ ロールバック

> 実装エージェントへの指示書。仕様の根拠は `design.md` §3.4・§7.2・§9.1・§9.5・§13・§14（M3 行）。
> ルーブリックの構成・重みは検証者（監視役）が事前決定済み。**勝手に変えない**（§15 凍結原則）。

## ゴール

「品質を数値で監視し、下がったら自動で戻す」仕組みの最小版。4 部構成:

### 1. テレメトリ拡張（sim-core、design.md §7.2 の M3 サブセット）

`RunTelemetry` に以下を追加する（既存フィールドは変更禁止）:

- `enemyPressureSeries: number[]` — 時刻ビンごとの敵脅威量（ビン内の平均敵数で可）
- `clearPowerSeries: number[]` — 時刻ビンごとのプレイヤー殲滅力（ビン内キル数で可）
- `damageDealtSeries: number[]` — 時刻ビンごとの与ダメージ
- `crashed: boolean` — sim 側は常に false。harness の `runOne` が例外を捕捉した場合に true を立てる
  （部分テレメトリ + crashed: true を返す。例外は握り潰さず記録する）

ビン幅は `SimConfig.telemetryBinSec`（既定 5）。すべて sim 内で決定論的に計算する
（壁時計禁止・浮動小数の合計は tick 順の固定順序で）。
`buildId`・`levelUpTimes` 等は XP システムが入る M4 以降まで追加しない。

**既存テストの変更は禁止。** 新フィールドの決定論（同一 seed+bot → series まで深く一致）は
**新規テストを追加**して担保する。

### 2. `packages/eval`（`@game/eval`）— 客観メトリクス

`RunTelemetry[]` を入力とする純関数群（design.md §9.1 の M3 範囲）:

- `survivalStats(runs)` → `{ median, p10, p90, mean }`（生存 tick 基準。ソートは安定に）
- `powerRace(runs)` → ビンごとの `enemyPressureSeries` / `clearPowerSeries` の集計
  （中央値カーブ）。M3 では「集計して返す」まで。回廊判定は M5。
- `crashRate(runs)` → crashed の割合
- 統計プリミティブ（median, percentile）は将来 `packages/stats` に移す前提で
  eval 内の `stats.ts` に分離して書く（外部依存を入れない）

### 3. ルーブリック v1 ＋ スコア履歴（design.md §9.5・§3.4）

**ルーブリック v1（RUBRIC_VERSION = 1。構成・重みは凍結。実装後に変更禁止）:**

測定条件: シード集合 `m3-battery-v1`（seeds 1..50）、`maxDurationSec: 60`、
Tier 0 と Tier 1 の両方でバッテリーを回す。

| コンポーネント | 定義（各 0..1） | 重み |
|---|---|---|
| `tier1SurvivalInBand` | Tier1 生存中央値が [0.25, 0.95]×maxDuration 内なら 1、外れたら逸脱量に応じ線形減衰（帯域の半分逸脱で 0） | 0.30 |
| `tier0Baseline` | Tier0 生存中央値 < 0.25×maxDuration なら 1、それ以上は 0.95×maxDuration で 0 になる線形減衰（「無操作で生き残れるのはおかしい」） | 0.15 |
| `botGap` | Tier1 中央値 / Tier0 中央値。比 ≥ 2 で 1、比 1 で 0、間は線形 | 0.20 |
| `crashFree` | crashed ゼロなら 1、1 件でもあれば 0 | 0.20 |
| `headlessSpeed` | runsPerMinute ≥ 100 で 1、50 以下で 0、間は線形 | 0.15 |

`total = Σ weight_i × component_i`。実装は `packages/eval/src/rubric.ts`。
重みとしきい値は定数としてコードに書き、`RUBRIC_VERSION` を必ずスコア記録に含める。

**永続化（`/state`）:**

- `state/seed_sets.json` — `{ "m3-battery-v1": { "seeds": [1..50] } }`（名前つきシード集合、design.md §7.3）
- `state/score_history.json` — 追記型配列:
  ```json
  { "timestamp": "...", "commit": "<git rev-parse HEAD>", "rubricVersion": 1,
    "seedSetId": "m3-battery-v1", "components": { ... }, "total": 0.87 }
  ```

### 4. スコアサイクルスクリプト ＋ ロールバック

`scripts/score-cycle.ts`（ルート `package.json` に `"score": "tsx scripts/score-cycle.ts"` を追加）:

1. `m3-battery-v1` で Tier0/Tier1 バッテリーを実行 → ルーブリック採点
2. 結果を `state/score_history.json` に追記（commit ハッシュ付き）
3. 直前エントリ（同一 rubricVersion + seedSetId）と比較:
   - `total` の低下が 0.01 を超える → **stderr に警告 + exit 1**
   - `--rollback` フラグ付きなら、さらに `git revert --no-edit HEAD` を実行してから exit 1
4. 低下がなければ exit 0

CRN 原則: スコア比較は常に同一シード集合。ボットは決定論的なので、
**コードとデータが同一なら total は完全一致するはず**（これ自体をテストにする）。

## 受け入れ基準（design.md §14 M3 行 + 検証者が追加）

- **意図的な改悪でスコアが下がり検出されること**をテストで示す:
  例として敵の `contactDamage` を 10 倍にした content で採点 → `tier1SurvivalInBand` が落ち、
  total が下がり、score-cycle 相当の比較ロジックが「低下」と判定する（単体テストで可。
  実 git revert の統合検証は検証者が手動で行うのでテスト内で git 操作をしない）。
- 同一コード・同一シード集合の 2 回採点で `total` がビット一致。
- series テレメトリの決定論テスト（同一 seed+bot → 深い一致）。
- 既存テスト（sim-core 10・bots 11・harness 9）を**一切変更せず**全緑。
- ルーブリック v1 の現在値で total ≥ 0.9 になること（現行バランスは全コンポーネントを
  満たすはず。満たさない場合はしきい値を変えるのではなく、原因を報告する）。

## ゲート拡張

`gate.sh` に追加:
- `pnpm -F @game/eval typecheck` / `pnpm -F @game/eval test`
- スコアサイクルのスモーク: `pnpm run score -- --dry-run`（履歴に追記せず採点だけして exit 0。
  `--dry-run` フラグを実装すること。ゲート内で score_history を汚さない・git 操作をしないため）

## 厳守事項

- sim-core の既存フィールド・既存ロジックの変更禁止（テレメトリ追加は新フィールドのみ。
  既存の `traceChecksum` 計算に手を入れない）。renderer・content・bots は変更禁止。
- ルーブリックの重み・しきい値は上表のとおり実装する。判断に迷ったら変えずに報告する。
- `Math.random` 禁止・sim/eval 内で壁時計禁止（score-cycle の timestamp 記録と
  runsPerMinute 計測のみ壁時計可）。
- テストを弱めない。既存テストの変更禁止。
- スコープを M3 に限定（支配検出は M4、多様性・難易度適合は M5）。
- 完了前に `pnpm run gate` を通し exit 0 を確認。コミットはしない（検証者が行う）。

## 環境メモ

- Windows 11 / PowerShell / pnpm。新パッケージは `packages/eval`（`@game/content` 等の流儀に合わせる）。
- `state/` はリポジトリ直下（`packages/` の外）。`.gitignore` に入れない（スコア履歴はコミット対象）。
- スクリプト実行は tsx（harness と同じ）。ルートに devDependency 追加可。
