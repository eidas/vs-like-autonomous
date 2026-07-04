# VS-like 自律開発プロジェクト — Claude Code 運用メモ

## これは何
ヴァンパイアサバイバーライクを「24時間以上、自律的に開発・品質改善し続ける」ためのリポジトリ。
**完全な仕様は `design.md`（ソース・オブ・トゥルース）。** 本ファイルには不変の運用ルールだけを置く。
深い仕様・数式・しきい値は design.md を参照すること（ここに複製しない）。

## アーキテクチャ不変条件（YOU MUST 厳守）
- **sim-core は決定論的・ヘッドレス・描画非依存の純粋モジュール。** 乱数は必ず `Rng` 経由、
  `Math.random` 禁止、sim 内で壁時計（`Date.now`/`performance.now`）を読まない、固定タイムステップのみ、
  反復は順序の安定した配列で行う（design.md §4, §4.4）。
- **renderer は状態を持たないダム層。** sim に入力を渡し、スナップショットを描くだけ。
  ゲーム状態を renderer 側に持たない。
- **決定論の定義は「同一(seed + 入力列) → 同一テレメトリ」。** `packages/sim-core/test` を常に緑に保つ。
  テストは弱めず拡張する。

## ワークフロー（YOU MUST）
- design.md §13 のマイルストーンを順に実装する。**今指示されたマイルストーン以外に手を広げない。**
- **動かないコミット（gate 失敗）の上に積み上げない。** 各コミット後に `pnpm run gate` を通す。
- 評価ルーブリックの重み・多様性距離の `β_f` は凍結（design.md §15）。勝手に変えない。
- 判断・スコア・差分は構造化ログに残す（design.md §15）。

## コマンド（pnpm 管理）
- `pnpm test` — sim-core テスト（ルート script 経由）
- `pnpm -F @game/sim-core test` — sim-core 決定論＋スモークテスト
- `pnpm dev` — renderer 開発サーバ（M1 以降、http://localhost:5173）
- `pnpm run gate` — ビルド/起動ハードゲート（typecheck + build + 決定論 + スモーク）
