// src/types/ai.ts
// AI 探索（utils/ai 配下）で共有される型定義をまとめるファイル。
//
// 配置方針:
//   - 盤面・進行状態とは責務が異なる探索内部の型をここに集約する。
//   - 単一ファイル内でのみ使う型は定義元に残す。
//   - ファクトリ関数・定数・スコア値はロジックのため定義元に残す。

import type { Position, Player, AiLevel } from './game';

// ============================================================
// 探索オプション
// ============================================================

export interface SearchOptions {
  /** 探索深さの上書き。未指定時は AI_CONFIG.MINIMAX_DEPTH */
  depth?: number;
  /**
   * 探索時間上限 [ms]。
   * 指定時は反復深化を行い、制限時間内に完了した最後の深さの結果を採用する。
   */
  timeLimitMs?: number;
  /**
   * 直前手。
   * Countermove Heuristic のルート精度を上げたい場合に渡す。
   */
  lastMove?: Position | null;
  /**
   * 禁手ルールが有効かどうか。
   * false の場合は動的禁手を明示的に無効化する。
   */
  forbiddenRuleEnabled?: boolean;
  /** Root VCF を明示的に有効 / 無効化する */
  vcfEnabled?: boolean;
  /** Root VCF 時間予算 [ms] */
  vcfTimeBudgetMs?: number;
  /** Root VCF ノード上限 */
  vcfNodeLimit?: number;
  /** 戦術 Quiescence を明示的に有効 / 無効化する */
  qsearchEnabled?: boolean;
  /** Quiescence 最大 ply */
  qsearchMaxPly?: number;
  /** Quiescence 1葉あたりノード上限 */
  qsearchNodeLimitPerLeaf?: number;
  /** Quiescence 総ノード上限 */
  qsearchTotalNodeLimit?: number;
  /** Quiescence 時間予算 [ms] */
  qsearchTimeBudgetMs?: number;
  /** AI レベル（診断用）*/
  aiLevel?: AiLevel | null;
}

// ============================================================
// 統計・ログ用型
// ============================================================

/** 診断ログの出力レベル */
export type AiLogLevel = 'none' | 'summary' | 'detailed';

/** 思考モード */
export type SearchMode = 'center' | 'fixed' | 'iterative';

/** 時間関連の統計 */
export interface SearchTimeStats {
  /** 思考時間 [ms] */
  elapsedMs: number;
  /** 時間制限 [ms]。固定深度探索では null */
  limitMs: number | null;
  /** 時間切れ等で探索が中断されたか */
  aborted: boolean;
  /** 直近の反復深化 1 回の所要時間 [ms] */
  lastIterationMs: number;
  /** 時間予測により次の深度をスキップした回数 */
  predictedSkips: number;
  /** 時間予測で打ち切ったときの残り時間 [ms] */
  remainingAtSkipMs: number;
  /** adaptive 時間予測が使用されたか */
  adaptivePredictionUsed: boolean;
  /** adaptive 予測が算出した推定時間（診断用） [ms] */
  adaptiveEstimateMs: number;
  /** 比率計算に使用したサンプル数 */
  adaptiveRatioSamples: number;
  /** 採用された推定比率（診断用） */
  adaptiveMedianRatio: number;
}

/** ノード関連の統計 */
export interface SearchNodeStats {
  /** 探索ノード総数 */
  total: number;
  /** 内部ノード数（TT カットオフを含む） */
  internal: number;
  /** 葉ノード数（静的評価で終了したノード） */
  leaf: number;
  /** 葉のうち、盤面の評価値を計算したノード数 */
  leafEvals: number;
  /** 即時勝利検出回数 */
  immediateWin: number;
  /** 即時負け検出回数 */
  immediateLoss: number;
}

/** TT 関連の統計 */
export interface SearchTTStats {
  /** TT 参照試行回数 */
  lookups: number;
  /** TT hit 回数 */
  hits: number;
  /** hit / lookups */
  hitRate: number;
  /** 保存回数 */
  stores: number;
  /** 既存エントリが深かったため保存を見送った回数 */
  storesRejectedShallow: number;
  /** 異なるキーによる上書きが発生した回数 */
  evictions: number;
  /** 最終サイズ */
  finalSize: number;
}

/** PVS 関連の統計 */
export interface SearchPvsStats {
  /** null-window 探索回数 */
  nullSearches: number;
  /** full window 再探索回数 */
  fullResearches: number;
}

/** LMR 関連の統計 */
export interface SearchLmrStats {
  /** 実際に削減された回数 */
  reduced: number;
  /** 削減後の再探索回数 */
  researches: number;
}

/** Aspiration Window 関連の統計 */
export interface SearchAspirationStats {
  /** Aspiration 適用回数 */
  attempts: number;
  /** fail-high 回数 */
  failHigh: number;
  /** fail-low 回数 */
  failLow: number;
  /** full window 再探索回数 */
  fullResearches: number;
  /** 使用した窓幅の合計 */
  windowSum: number;
  /** 使用した窓幅の最大値 */
  windowMax: number;
  /** adaptive 拡張が発生した回数 */
  adaptiveExpansions: number;
  /** WIN / LOSS 付近のため Aspiration を無効化した回数 */
  disabledNearWin: number;
}

/** 候補手生成関連の統計 */
export interface SearchCandidateStats {
  /** 候補手生成呼び出し回数 */
  genCalls: number;
  /** 実際に探索へ渡した候補手の総数 */
  selectedTotal: number;
  /** 1ノードあたり平均候補手数 */
  avgPerNode: number;
  /** root で、絞り込みにより外れていた必須の手の数 */
  rootForcedMissing: number;
  /** そのうち、候補へ補った手の数 */
  rootForcedIncluded: number;
}

/** 葉評価キャッシュの統計 */
export interface SearchLeafCacheStats {
  /** キャッシュ参照回数 */
  lookups: number;
  /** キャッシュヒット回数 */
  hits: number;
  /** hit / lookups */
  hitRate: number;
}

/** 限定動的禁手統計 */
export interface SearchForbiddenStats {
  /** root 最終着手が禁手と判定され、フォールバックした回数 */
  rootMoveRejectedByForbidden: number;
  /** 動的禁手の前提として禁手ルールが有効と解決されたか */
  forbiddenRuleEnabled: boolean;
}

/** Root VCF 統計 */
export interface SearchVcfStats {
  /** Root VCF 呼び出し回数 */
  rootCalls: number;
  /** flag により無効化された回数 */
  rootDisabled: number;
  /** 序盤のため skip した回数 */
  rootSkippedEarlyGame: number;
  /** 時間制限が短いため skip した回数 */
  rootSkippedLowTime: number;
  /** maxDepth が短いため skip した回数 */
  rootSkippedLowDepth: number;
  /** option / budget により skip した回数 */
  rootSkippedByOption: number;
  /** VCF 勝ち証明に成功した回数 */
  rootFound: number;
  /** VCF が証明不能として失敗した回数 */
  rootFail: number;
  /** VCF が budget / node limit で中断した回数 */
  rootAborted: number;
  /** VCF 結果が最終手として採用された回数 */
  rootUsedAsFinalMove: number;
  /** VCF 探索ノード数 */
  rootNodes: number;
  /** VCF で到達した最大 ply */
  rootMaxPlyReached: number;
  /** VCF 時間合計 [ms] */
  rootTimeMs: number;
  /** VCF 時間予算 [ms] */
  rootBudgetMs: number;
}

/** 戦術 Quiescence 統計 */
export interface SearchQSearchStats {
  /** qsearch 葉呼び出し回数 */
  calls: number;
  /** flag により無効化された回数 */
  disabled: number;
  /** 序盤石数不足で skip した回数 */
  skippedEarlyGame: number;
  /** 時間制限不足で skip した回数 */
  skippedLowTime: number;
  /** 低深度で skip した回数 */
  skippedLowDepth: number;
  /** option / budget により skip した回数 */
  skippedByOption: number;
  /** 予算切れで fallback した回数 */
  budgetExhausted: number;
  /** qsearch 探索ノード数 */
  nodes: number;
  /** qsearch 時間予算 [ms] */
  budgetMs: number;
  /** 勝ち証明回数 */
  win: number;
  /** 負け証明回数 */
  loss: number;
  /** 不明回数 */
  unknown: number;
  /** 中断回数 */
  abort: number;
  /** 最大到達 ply */
  maxPlyReached: number;
}

/**
 * 1回の calculateNextMove 呼び出し単位で集計する統計情報。
 * 統計値は探索の意思決定には使用しない。
 */
export interface SearchStats {
  /** 統計スキーマバージョン */
  schemaVersion: number;
  /** 手番 */
  turn: Player | null;
  /** 思考モード */
  searchMode: SearchMode;
  /** AI レベル（診断用。探索挙動には影響しない） */
  aiLevel: AiLevel | null;
  /** 最終的に選んだ手 */
  selectedMove: Position | null;
  /** 最終スコア */
  selectedScore: number | null;
  /** 入力された直前手 */
  lastMove: Position | null;
  /** 設定上の最大深度 */
  maxDepth: number;
  /** 完了した反復深化深度 */
  completedDepth: number;
  /** 時間統計 */
  time: SearchTimeStats;
  /** ノード統計 */
  nodes: SearchNodeStats;
  /** TT 統計 */
  tt: SearchTTStats;
  /** PVS 統計 */
  pvs: SearchPvsStats;
  /** LMR 統計 */
  lmr: SearchLmrStats;
  /** Aspiration 統計 */
  aspiration: SearchAspirationStats;
  /** 候補手生成統計 */
  candidates: SearchCandidateStats;
  /** 葉評価キャッシュの統計 */
  leafCache: SearchLeafCacheStats;
  /** 限定動的禁手統計 */
  forbidden: SearchForbiddenStats;
  /** Root VCF 統計 */
  vcf: SearchVcfStats;
  /** 戦術 Quiescence 統計 */
  qsearch: SearchQSearchStats;
}