/**
 * 共有型定義 — 実験ログスキーマ（design.md §10.9 + M6a 拡張、§2.7）。
 */

export interface ParamChange {
  path: string;
  from: number;
  to: number;
}

export interface HoldoutResult {
  seedSetId: string;
  passed: boolean;
  /** ペア平均生存差（candidate − baseline、ticks）。 */
  survivalDeltaMean: number;
  gDiffBaseline: number;
  gDiffCandidate: number;
  reason: string;
}

/**
 * ボットアンサンブルガード結果（design.md §10.8、M7-kickoff-prompt.md §2）。
 * 逐次検定 accept ＋ ホールドアウト合格の後、第三の関門として Tier2（KiterBot）でも
 * 非劣性であることを確認する。不合格でも decision の enum は変えず 'reject' に落とす
 * （reason 先頭は 'ensemble-hold: '）。
 */
export interface EnsembleResult {
  seedSetId: string;
  passed: boolean;
  /** ペア平均生存差（candidate − baseline、Tier2/KiterBot、ticks）。 */
  tier2SurvivalDeltaMean: number;
  tier2GDiffBaseline: number;
  tier2GDiffCandidate: number;
  reason: string;
}

export interface ExperimentRecord {
  experimentId: string;
  /** CLI 層でのみ壁時計 new Date().toISOString() を書き込む。balance パッケージ内では ''。 */
  timestamp: string;
  hypothesis: string;
  paramChanges: ParamChange[];
  /** CRN のため同一集合。 */
  seedSetId: string;
  holdoutSeedSetId: string;
  baselineMetrics: Record<string, number>;
  candidateMetrics: Record<string, number>;
  decision: 'accept' | 'reject' | 'rollback';
  reason: string;
  /** 使用したバッチ数（早期終了があれば MAX_BATCHES 未満）。 */
  batchesUsed: number;
  /** 採用条件を満たした場合のみホールドアウト検証を実行する（§2.4）。 */
  holdout: HoldoutResult | null;
  /**
   * 逐次検定 accept ＋ ホールドアウト合格の後にのみ実行するアンサンブルガード結果
   * （design.md §10.8、M7-kickoff-prompt.md §2）。reject の場合は null（accept 経路のみ必須）。
   */
  ensemble: EnsembleResult | null;
  /** 測定エポックの記録（M5-kickoff-prompt.md §5 の流儀を継承）。 */
  botVersion: string;
  gdiffVersion: string;
}
