# M2 キックオフ — ヘッドレスハーネス ＋ Tier 1 ボット ＋ テレメトリ ＋ ランバッテリー

> 実装エージェントへの指示書。仕様の根拠は `HANDOFF.md` §2.3・§5.2（design.md は現在リポジトリに無いため、HANDOFF が事実上の仕様）。

## ゴール

ヘッドレス評価系への最初の接続。新規 2 パッケージを追加する:

1. **`packages/bots`（`@game/bots`）** — プレイ AI
   - 共通インターフェース: `interface Bot { readonly id: string; decide(snapshot: GameSnapshot): FrameInput; }`
   - ボットは **`GameSnapshot` だけを見る**。sim 内部状態への直接アクセス禁止。
   - **Tier 0 `idle`**: 常に `{moveX:0, moveY:0}`。
   - **Tier 1 `greedy-survival`**: 決定論的な生存貪欲。近傍の敵から離れる方向へ移動する
     （例: 一定半径内の敵の逆重心方向へ移動。半径内に敵がいなければ原点方向へ戻る等、
     シンプルで説明可能なルールにする）。**乱数を使わない**（純関数）。使う必要が出たら
     `@game/sim-core` の `Rng` をシード付きで受け取る設計にする（`Math.random` 絶対禁止）。
   - ボットにミュータブルな内部状態を持たせる場合は、コンストラクタで初期化でき、
     同一構築 → 同一挙動が保証されること。

2. **`packages/harness`（`@game/harness`）** — ヘッドレスランバッテリー
   - `runOne(seed, bot, content, config?)`: sim を 1 ラン回して `RunTelemetry` を返す。
     ループは「snapshot → bot.decide → sim.step」。renderer に依存しない（Node で完結）。
   - `runBattery({ seeds, botFactory, content, config })`: シード列を順に実行し、
     `{ telemetries: RunTelemetry[], wallTimeMs, runsPerMinute }` を返す。
   - CLI エントリ（`pnpm -F @game/harness battery` で実行可能に）: 既定で
     `@game/content` の `DEFAULT_CONTENT`、seeds 1..20、Tier 1 ボットでバッテリーを回し、
     JSON サマリ（各ランの生存時間・キル・endedReason、全体の runs/min）を stdout に出す。
     TS 実行は `vite-node` か `tsx` 等、pnpm で完結する方法を選ぶ（Bun 前提にしない。Windows / Node 環境）。

## 受け入れ基準（HANDOFF §5.2、テストで検証すること）

- Tier 1 ボットが 1 ラン完走し、`RunTelemetry` の**全フィールドが埋まる**（undefined/NaN なし）。
- ヘッドレス速度 **100 ラン/分以上**（`maxDurationSec: 60` 相当の設定で測って良いが、
  測定条件をテスト内コメントに明記する。CI флак回避のため閾値は保守的に）。
- **ボット込み決定論**: 同一(seed + bot) → 同一 `traceChecksum`。異なる seed → 分岐。
- **ボットの実効性**: 固定シード集合（10 個以上）で Tier 1 の平均生存 tick が Tier 0 (idle) を
  上回ることをテストで示す（「動いているフリ」防止の挙動テスト）。
- 既存テスト（sim-core 10 件）を**一切変更せず**全緑のまま。

## ゲート拡張

`gate.sh` に以下を追加（既存 4 段の後）:
- `pnpm -F @game/bots typecheck` / `pnpm -F @game/harness typecheck`
- `pnpm -F @game/bots test` / `pnpm -F @game/harness test`
- バッテリースモーク: ハーネス CLI を seeds 数個で実行し exit 0 を確認

## 厳守事項（.claude/CLAUDE.md と同じ）

- sim-core・renderer・content の既存コードは**変更しない**（公開 API の再エクスポート追加のみ可。
  もし sim-core の変更がどうしても必要なら、理由を報告に明記し最小限に留める）。
- `Math.random` 禁止・壁時計は sim/bots 内で禁止（ハーネスの実行時間計測のみ `performance.now` 可）。
- テストを弱めない。既存テストの変更禁止。
- スコープを M2 に限定。M3 以降（ルーブリック・スコア履歴・支配検出等）に手を出さない。
- 完了前に `pnpm run gate` を通し、exit code 0 を確認してから報告する。
- コミットはしない（検証者がレビュー後に行う）。

## 環境メモ

- Windows 11 / PowerShell。パッケージ管理は pnpm（`pnpm-workspace.yaml` に `packages/*` 定義済み）。
- 新パッケージの `package.json`・`tsconfig.json` は `packages/content` / `packages/sim-core` の流儀に合わせる
  （`"type": "module"`、`exports` で src/index.ts、strict tsconfig）。
- テストランナーは vitest（sim-core と同じバージョン系）。
