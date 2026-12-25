// src/utils/ai/searchStats.ts
// 統計情報の生成・集計・ログ出力を担うモジュール。
//
// 設計方針:
//   - 統計値は探索の意思決定に使わない。
//   - 探索中の文字列生成・JSON 生成は行わず、思考終了後だけログ出力する。
//   - Worker / UI には送信せず、Worker 内 console への出力に留める。
//
// 内部構成:
//   1. 1手ごとの統計: 生成 / マージ / 派生指標の確定 / ログ出力
//   2. 対局セッション: 型定義 / 状態 / ライフサイクル / 積算 / 派生指標 / ログ出力

import type { Player, Position, AiLevel } from '@/types/game';
import type { SearchStats } from '@/types/ai';
import { BOARD_SIZE } from '@/utils/gameLogic';
import type { LeafCache } from './leafCache';
import type { TTStats } from './transpositionTable';
import { DIAGNOSTICS_CONFIG } from './diagnosticsFlags';

// ============================================================
// 1手ごとの統計: 生成
// ============================================================

/**
 * 空の統計オブジェクトを生成する。
 * 1回の calculateNextMove 呼び出しごとに新規生成する。
 */
export const createSearchStats = (
  turn: Player | null,
  searchMode: 'center' | 'fixed' | 'iterative',
  maxDepth: number,
  timeLimitMs: number | null,
  lastMove: Position | null,
  aiLevel: AiLevel | null = null
): SearchStats => ({
  schemaVersion: 12,
  turn,
  searchMode,
  aiLevel,
  selectedMove: null,
  selectedScore: null,
  lastMove,
  maxDepth,
  completedDepth: 0,
  time: {
    elapsedMs: 0,
    limitMs: timeLimitMs,
    aborted: false,
    lastIterationMs: 0,
    predictedSkips: 0,
    remainingAtSkipMs: 0,
    adaptivePredictionUsed: false,
    adaptiveEstimateMs: 0,
    adaptiveRatioSamples: 0,
    adaptiveMedianRatio: 0,
  },
  nodes: {
    total: 0,
    internal: 0,
    leaf: 0,
    leafEvals: 0,
    immediateWin: 0,
    immediateLoss: 0,
  },
  tt: {
    lookups: 0,
    hits: 0,
    hitRate: 0,
    stores: 0,
    storesRejectedShallow: 0,
    evictions: 0,
    finalSize: 0,
  },
  pvs: {
    nullSearches: 0,
    fullResearches: 0,
  },
  lmr: {
    reduced: 0,
    researches: 0,
  },
  aspiration: {
    attempts: 0,
    failHigh: 0,
    failLow: 0,
    fullResearches: 0,
    windowSum: 0,
    windowMax: 0,
    adaptiveExpansions: 0,
    disabledNearWin: 0,
  },
  candidates: {
    genCalls: 0,
    selectedTotal: 0,
    avgPerNode: 0,
    rootForcedMissing: 0,
    rootForcedIncluded: 0,
  },
  leafCache: {
    lookups: 0,
    hits: 0,
    hitRate: 0,
  },
  forbidden: {
    rootMoveRejectedByForbidden: 0,
    forbiddenRuleEnabled: false,
  },
  vcf: {
    rootCalls: 0,
    rootDisabled: 0,
    rootSkippedEarlyGame: 0,
    rootSkippedLowTime: 0,
    rootSkippedLowDepth: 0,
    rootSkippedByOption: 0,
    rootFound: 0,
    rootFail: 0,
    rootAborted: 0,
    rootUsedAsFinalMove: 0,
    rootNodes: 0,
    rootMaxPlyReached: 0,
    rootTimeMs: 0,
    rootBudgetMs: 0,
  },
  qsearch: {
    calls: 0,
    disabled: 0,
    skippedEarlyGame: 0,
    skippedLowTime: 0,
    skippedLowDepth: 0,
    skippedByOption: 0,
    budgetExhausted: 0,
    nodes: 0,
    budgetMs: 0,
    win: 0,
    loss: 0,
    unknown: 0,
    abort: 0,
    maxPlyReached: 0,
  },
});

// ============================================================
// 1手ごとの統計: 外部統計のマージ
// ============================================================

/**
 * 置換表と葉評価キャッシュの統計を SearchStats へ反映する。
 */
export const mergeCacheStats = (
  stats: SearchStats,
  ttStats: TTStats,
  leafCache: LeafCache
): void => {
  stats.tt.lookups = ttStats.lookups;
  stats.tt.hits = ttStats.hits;
  stats.tt.stores = ttStats.stores;
  stats.tt.storesRejectedShallow = ttStats.storesRejectedShallow;
  stats.tt.evictions = ttStats.evictions;
  stats.tt.finalSize = ttStats.size;
  stats.leafCache.lookups = leafCache.lookups;
  stats.leafCache.hits = leafCache.hits;
};

// ============================================================
// 1手ごとの統計: 派生指標の確定
// ============================================================

/**
 * 派生指標の確定と JSON 安全化を行う。
 * 思考終了後、ログ出力前に呼び出す。
 */
export const finalizeSearchStats = (stats: SearchStats): void => {
  stats.time.elapsedMs = Math.round(stats.time.elapsedMs);
  stats.time.adaptiveEstimateMs = Number.isFinite(stats.time.adaptiveEstimateMs)
    ? Math.round(stats.time.adaptiveEstimateMs)
    : 0;
  stats.time.adaptiveMedianRatio = Number.isFinite(stats.time.adaptiveMedianRatio)
    ? Math.round(stats.time.adaptiveMedianRatio * 100) / 100
    : 0;

  stats.tt.hitRate =
    stats.tt.lookups > 0 ? stats.tt.hits / stats.tt.lookups : 0;

  stats.candidates.avgPerNode =
    stats.candidates.genCalls > 0
      ? stats.candidates.selectedTotal / stats.candidates.genCalls
      : 0;

  stats.leafCache.hitRate =
    stats.leafCache.lookups > 0
      ? stats.leafCache.hits / stats.leafCache.lookups
      : 0;

  if (
    stats.selectedScore !== null &&
    !Number.isFinite(stats.selectedScore)
  ) {
    stats.selectedScore = null;
  }
  if (!Number.isFinite(stats.tt.hitRate)) {
    stats.tt.hitRate = 0;
  }
  if (!Number.isFinite(stats.candidates.avgPerNode)) {
    stats.candidates.avgPerNode = 0;
  }
  if (!Number.isFinite(stats.leafCache.hitRate)) {
    stats.leafCache.hitRate = 0;
  }
  if (!Number.isFinite(stats.vcf.rootTimeMs)) {
    stats.vcf.rootTimeMs = 0;
  }
  if (!Number.isFinite(stats.vcf.rootBudgetMs)) {
    stats.vcf.rootBudgetMs = 0;
  }
  stats.vcf.rootTimeMs = Math.round(stats.vcf.rootTimeMs);
  stats.vcf.rootBudgetMs = Math.round(stats.vcf.rootBudgetMs);

  stats.qsearch.budgetMs = Math.round(stats.qsearch.budgetMs);
};

// ============================================================
// 1手ごとの統計: ログ出力補助関数
// ============================================================

/**
 * 既存の [Minimax] / [Search] 系ログを出力するかどうか。
 */
export const shouldLogVerboseSearch = (): boolean =>
  DIAGNOSTICS_CONFIG.ENABLE_STATS &&
  DIAGNOSTICS_CONFIG.ENABLE_VERBOSE_SEARCH_LOGS;

const formatMove = (move: Position | null): string =>
  move ? `(${move.row},${move.col})` : 'none';

const formatScore = (score: number | null): string =>
  score === null ? 'none' : String(score);

const formatLimit = (limitMs: number | null): string =>
  limitMs === null ? 'none' : `${Math.round(limitMs)}ms`;

const formatLevel = (level: AiLevel | null | undefined): string =>
  level === null || level === undefined ? 'none' : String(level);

/**
 * 安全な割合計算。
 */
const safeRate = (
  numerator: number,
  denominator: number,
  digits: number
): string => {
  if (denominator <= 0) {
    return (0).toFixed(digits);
  }
  const value = (100 * numerator) / denominator;
  return Number.isFinite(value) ? value.toFixed(digits) : (0).toFixed(digits);
};

// ============================================================
// 1手ごとの統計: ログ出力
// ============================================================

/**
 * 思考終了後に 1 回だけログ出力する。
 *
 * - LOG_LEVEL = 'none'     : 出力しない
 * - LOG_LEVEL = 'summary'  : 1 行サマリのみ
 * - LOG_LEVEL = 'detailed' : サマリ + JSON
 * - ENABLE_DETAILED_JSON   : summary でも JSON を併記
 */
export const logSearchSummary = (stats: SearchStats): void => {
  if (!DIAGNOSTICS_CONFIG.ENABLE_STATS) return;
  if (DIAGNOSTICS_CONFIG.LOG_LEVEL === 'none') return;

  const aspirationFail =
    stats.aspiration.failHigh + stats.aspiration.failLow;
  const aspFailRate = safeRate(
    aspirationFail,
    stats.aspiration.attempts,
    1
  );

  const summary =
    `[AI:Summary] v=${stats.schemaVersion} ` +
    `mode=${stats.searchMode} ` +
    `turn=${stats.turn ?? 'none'} ` +
    `level=${formatLevel(stats.aiLevel)} ` +
    `move=${formatMove(stats.selectedMove)} ` +
    `depth=${stats.completedDepth}/${stats.maxDepth} ` +
    `time=${Math.round(stats.time.elapsedMs)}ms ` +
    `limit=${formatLimit(stats.time.limitMs)} ` +
    `score=${formatScore(stats.selectedScore)} ` +
    `aborted=${stats.time.aborted} ` +
    `nodes=${stats.nodes.total} ` +
    `leaf=${stats.nodes.leaf} ` +
    `ttHit=${(stats.tt.hitRate * 100).toFixed(1)}% ` +
    `pvsRS=${stats.pvs.fullResearches} ` +
    `lmrRed=${stats.lmr.reduced} ` +
    `candAvg=${stats.candidates.avgPerNode.toFixed(1)} ` +
    `secHit=${(stats.leafCache.hitRate * 100).toFixed(1)}% ` +
    `pvsNull=${stats.pvs.nullSearches} ` +
    `lmrRS=${stats.lmr.researches} ` +
    `ttFinal=${stats.tt.finalSize} ` +
    `leafEval=${stats.nodes.leafEvals} ` +
    `timeSkip=${stats.time.predictedSkips} ` +
    `adpUsed=${stats.time.adaptivePredictionUsed ? 1 : 0} ` +
    `adpEst=${stats.time.adaptiveEstimateMs}ms ` +
    `adpSamples=${stats.time.adaptiveRatioSamples} ` +
    `adpRatio=${stats.time.adaptiveMedianRatio.toFixed(2)} ` +
    `aspFailRate=${aspFailRate}% ` +
    `rfInc=${stats.candidates.rootForcedIncluded} ` +
    `rfMiss=${stats.candidates.rootForcedMissing} ` +
    `fbRule=${stats.forbidden.forbiddenRuleEnabled ? 1 : 0} ` +
    `fbRej=${stats.forbidden.rootMoveRejectedByForbidden} ` +
    `vcfRoot=${stats.vcf.rootCalls} ` +
    `vcfFound=${stats.vcf.rootFound} ` +
    `vcfFail=${stats.vcf.rootFail} ` +
    `vcfAbort=${stats.vcf.rootAborted} ` +
    `vcfTime=${Math.round(stats.vcf.rootTimeMs)}ms ` +
    `vcfBudget=${Math.round(stats.vcf.rootBudgetMs)}ms ` +
    `vcfNodes=${stats.vcf.rootNodes} ` +
    `vcfPly=${stats.vcf.rootMaxPlyReached} ` +
    `vcfUsed=${stats.vcf.rootUsedAsFinalMove} ` +
    `vcfDis=${stats.vcf.rootDisabled} ` +
    `vcfSkipEarly=${stats.vcf.rootSkippedEarlyGame} ` +
    `vcfSkipTime=${stats.vcf.rootSkippedLowTime} ` +
    `vcfSkipDepth=${stats.vcf.rootSkippedLowDepth} ` +
    `vcfSkipOpt=${stats.vcf.rootSkippedByOption} ` +
    `qsCalls=${stats.qsearch.calls} ` +
    `qsWin=${stats.qsearch.win} ` +
    `qsLoss=${stats.qsearch.loss} ` +
    `qsUnk=${stats.qsearch.unknown} ` +
    `qsAbort=${stats.qsearch.abort} ` +
    `qsNodes=${stats.qsearch.nodes} ` +
    `qsPly=${stats.qsearch.maxPlyReached} ` +
    `qsDis=${stats.qsearch.disabled} ` +
    `qsBudget=${stats.qsearch.budgetExhausted}`;

  console.log(summary);

  const shouldOutputJson =
    DIAGNOSTICS_CONFIG.LOG_LEVEL === 'detailed' ||
    DIAGNOSTICS_CONFIG.ENABLE_DETAILED_JSON;

  if (shouldOutputJson) {
    console.log(JSON.stringify(stats));
  }
};

// ============================================================
// 対局セッション: 型定義
// ============================================================

export type GameSessionResult =
  | 'Win'
  | 'Loss'
  | 'Draw'
  | 'Unknown'
  | 'Reset';

export interface GameSessionStats {
  schemaVersion: number;
  /** AI から見た勝敗 */
  result: GameSessionResult | null;
  /** AI プレイヤー色 */
  aiPlayer: Player | null;
  /** AI レベル（診断用。1 対局内では不変） */
  aiLevel: AiLevel | null;
  /** セッション開始時刻（performance.now 基準） */
  startedAtMs: number;
  /** セッション終了時刻（performance.now 基準） */
  finishedAtMs: number;
  /** 対局経過時間（参考値。人間の手番待ちを含む） */
  durationMs: number;
  /** AI が実際に着手した回数 */
  aiMoves: number;
  /** 推定総手数（盤上の石数ベース） */
  totalMoves: number;
  /** 最後に観測した盤面手数（AI 着手後） */
  lastObservedPlies: number;
  /** 完了深度合計 */
  completedDepthSum: number;
  /** 最大完了深度 */
  completedDepthMax: number;
  /** 平均完了深度 */
  avgDepth: number;
  /** AI 思考時間合計 [ms] */
  elapsedSumMs: number;
  /** AI 最大思考時間 [ms] */
  elapsedMaxMs: number;
  /** AI 平均思考時間 [ms] */
  avgTimeMs: number;
  /** 時間切れ中断が発生した AI 手数 */
  abortCount: number;
  /** 即時勝利検出回数 */
  immediateWinCount: number;
  /** 即時負け検出回数 */
  immediateLossCount: number;
  /** TT 参照回数合計 */
  ttLookups: number;
  /** TT ヒット回数合計 */
  ttHits: number;
  /** TT ヒット率合計 */
  ttHitRate: number;
  /** TT 保存回数合計 */
  ttStores: number;
  /** TT eviction 回数合計 */
  ttEvictions: number;
  /** 最終 TT サイズ（直近 AI 手のもの） */
  ttFinalSize: number;
  /** Aspiration fail-high 回数 */
  aspirationFailHigh: number;
  /** Aspiration fail-low 回数 */
  aspirationFailLow: number;
  /** Aspiration fail 合計 */
  aspirationFailTotal: number;
  /** Aspiration full re-search 回数 */
  aspirationFullResearches: number;
  /** PVS full re-search 回数 */
  pvsFullResearches: number;
  /** LMR 適用回数 */
  lmrReduced: number;
  /** LMR 再探索回数 */
  lmrResearches: number;
  /** 候補手生成回数 */
  candidateGenCalls: number;
  /** 葉評価キャッシュの参照回数 */
  leafCacheLookups: number;
  /** 葉評価キャッシュのヒット回数 */
  leafCacheHits: number;
  /** 葉評価キャッシュのヒット率 */
  leafCacheHitRate: number;
  /** 葉評価実行回数 */
  leafEvalCalls: number;
  /** PVS null-window 回数 */
  pvsNullSearches: number;
  /** 直近 AI 手の TT 最終サイズ（生の値） */
  ttActualFinalSize: number;
  /** 直近の非ゼロ TT 最終サイズ（ttSize=0 問題の補正用） */
  ttLastNonZeroSize: number;
  /** Aspiration 適用回数 */
  aspirationAttempts: number;
  /** Aspiration 窓幅合計 */
  aspirationWindowSum: number;
  /** Aspiration 窓幅最大 */
  aspirationWindowMax: number;
  /** Aspiration adaptive 拡張回数 */
  aspirationAdaptiveExpansions: number;
  /** Aspiration WIN/LOSS 付近無効化回数 */
  aspirationDisabledNearWin: number;
  /** 時間予測による打ち切り回数 */
  timePredictedSkips: number;
  /** root で既存候補に不足していた必須 forced move を追加した件数 */
  rootForcedIncluded: number;
  /** root で既存候補に不足していた必須 forced move の件数 */
  rootForcedMissing: number;
  /** root 最終着手が禁手と判定され、フォールバックした回数 */
  rootMoveRejectedByForbidden: number;
  /** Root VCF 呼び出し回数 */
  vcfRootCalls: number;
  /** Root VCF 勝ち証明回数 */
  vcfRootFound: number;
  /** Root VCF 証明失敗回数 */
  vcfRootFail: number;
  /** Root VCF 中断回数 */
  vcfRootAborted: number;
  /** Root VCF が最終手として採用された回数 */
  vcfRootUsedAsFinalMove: number;
  /** Root VCF 時間合計 [ms] */
  vcfRootTimeMs: number;
  /** Root VCF ノード数合計 */
  vcfRootNodes: number;
  /** Root VCF 最大到達 ply */
  vcfRootMaxPlyReached: number;
  /** Root VCF が flag により無効化された回数 */
  vcfRootDisabled: number;
  /** Root VCF が序盤石数不足で skip された回数 */
  vcfRootSkippedEarlyGame: number;
  /** Root VCF が時間制限不足で skip された回数 */
  vcfRootSkippedLowTime: number;
  /** Root VCF が低深度で skip された回数 */
  vcfRootSkippedLowDepth: number;
  /** Root VCF が option / budget により skip された回数 */
  vcfRootSkippedByOption: number;
  /** qsearch 葉呼び出し回数 */
  qsearchCalls: number;
  /** qsearch 勝ち証明回数 */
  qsearchWin: number;
  /** qsearch 負け証明回数 */
  qsearchLoss: number;
  /** qsearch 不明回数 */
  qsearchUnknown: number;
  /** qsearch 中断回数 */
  qsearchAbort: number;
  /** qsearch ノード数合計 */
  qsearchNodes: number;
  /** qsearch 最大到達 ply */
  qsearchMaxPlyReached: number;
  /** qsearch 予算切れ回数 */
  qsearchBudgetExhausted: number;
  /** qsearch 無効化回数 */
  qsearchDisabled: number;
  /** qsearch 序盤 skip 回数 */
  qsearchSkippedEarlyGame: number;
  /** qsearch 時間不足 skip 回数 */
  qsearchSkippedLowTime: number;
  /** qsearch 低深度 skip 回数 */
  qsearchSkippedLowDepth: number;
  /** qsearch option skip 回数 */
  qsearchSkippedByOption: number;
  /** adaptive 時間予測が使用された手数 */
  adaptivePredictionUsedCount: number;
  /** adaptive 時間予測の推定比率合計（平均計算用） */
  adaptiveMedianRatioSum: number;
  /** adaptive 時間予測の推定比率平均 */
  adaptiveMedianRatioAvg: number;
}

// ============================================================
// 対局セッション: 状態 / 生成
// ============================================================

let activeGameSession: GameSessionStats | null = null;

const createGameSessionStats = (
  aiPlayer: Player | null,
  aiLevel: AiLevel | null
): GameSessionStats => ({
  schemaVersion: 12,
  result: null,
  aiPlayer,
  aiLevel,
  startedAtMs: performance.now(),
  finishedAtMs: 0,
  durationMs: 0,
  aiMoves: 0,
  totalMoves: 0,
  lastObservedPlies: 0,
  completedDepthSum: 0,
  completedDepthMax: 0,
  avgDepth: 0,
  elapsedSumMs: 0,
  elapsedMaxMs: 0,
  avgTimeMs: 0,
  abortCount: 0,
  immediateWinCount: 0,
  immediateLossCount: 0,
  ttLookups: 0,
  ttHits: 0,
  ttHitRate: 0,
  ttStores: 0,
  ttEvictions: 0,
  ttFinalSize: 0,
  aspirationFailHigh: 0,
  aspirationFailLow: 0,
  aspirationFailTotal: 0,
  aspirationFullResearches: 0,
  pvsFullResearches: 0,
  lmrReduced: 0,
  lmrResearches: 0,
  candidateGenCalls: 0,
  leafCacheLookups: 0,
  leafCacheHits: 0,
  leafCacheHitRate: 0,
  leafEvalCalls: 0,
  pvsNullSearches: 0,
  ttActualFinalSize: 0,
  ttLastNonZeroSize: 0,
  aspirationAttempts: 0,
  aspirationWindowSum: 0,
  aspirationWindowMax: 0,
  aspirationAdaptiveExpansions: 0,
  aspirationDisabledNearWin: 0,
  timePredictedSkips: 0,
  rootForcedIncluded: 0,
  rootForcedMissing: 0,
  rootMoveRejectedByForbidden: 0,
  vcfRootCalls: 0,
  vcfRootFound: 0,
  vcfRootFail: 0,
  vcfRootAborted: 0,
  vcfRootUsedAsFinalMove: 0,
  vcfRootTimeMs: 0,
  vcfRootNodes: 0,
  vcfRootMaxPlyReached: 0,
  vcfRootDisabled: 0,
  vcfRootSkippedEarlyGame: 0,
  vcfRootSkippedLowTime: 0,
  vcfRootSkippedLowDepth: 0,
  vcfRootSkippedByOption: 0,
  qsearchCalls: 0,
  qsearchWin: 0,
  qsearchLoss: 0,
  qsearchUnknown: 0,
  qsearchAbort: 0,
  qsearchNodes: 0,
  qsearchMaxPlyReached: 0,
  qsearchBudgetExhausted: 0,
  qsearchDisabled: 0,
  qsearchSkippedEarlyGame: 0,
  qsearchSkippedLowTime: 0,
  qsearchSkippedLowDepth: 0,
  qsearchSkippedByOption: 0,
  adaptivePredictionUsedCount: 0,
  adaptiveMedianRatioSum: 0,
  adaptiveMedianRatioAvg: 0,
});

// ============================================================
// 対局セッション: ライフサイクル
// ============================================================

export const isGameSessionActive = (): boolean =>
  activeGameSession !== null;

export const getActiveGameSession = (): GameSessionStats | null =>
  activeGameSession;

/**
 * 対局セッションを確保する。
 * 既にアクティブなセッションがあれば何もしない。
 *
 * aiLevel はセッション開始時のレベルを記録する。
 * 1 対局内ではレベル不変（変更時はリセットされる）のため、
 * 初期設定以降の更新は recordMoveToSession 側で補完する。
 */
export const ensureGameSession = (
  aiPlayer: Player | null,
  aiLevel: AiLevel | null = null
): void => {
  if (!DIAGNOSTICS_CONFIG.ENABLE_STATS) return;
  if (!activeGameSession) {
    activeGameSession = createGameSessionStats(aiPlayer, aiLevel);
  }
};

// ============================================================
// 対局セッション: 1手ごとの積算
// ============================================================

/**
 * 1手分の SearchStats を対局セッションへ積算する。
 *
 * stats.aiLevel が設定されている場合、セッションの aiLevel を更新する。
 * これにより、セッション開始時にレベル未設定だった場合でも
 * 最初の AI 着手時点で正しいレベルが記録される。
 */
export const recordMoveToSession = (
  stats: SearchStats,
  observedPliesAfter: number,
  movePlayed: boolean
): void => {
  if (!activeGameSession) return;
  const s = activeGameSession;

  // aiLevel の伝搬（未設定 → 設定済みの場合のみ上書き）
  if (stats.aiLevel !== undefined && stats.aiLevel !== null) {
    s.aiLevel = stats.aiLevel;
  }

  if (movePlayed) {
    s.aiMoves += 1;
    s.lastObservedPlies = Math.max(s.lastObservedPlies, observedPliesAfter);
  }

  s.completedDepthSum += stats.completedDepth;
  s.completedDepthMax = Math.max(s.completedDepthMax, stats.completedDepth);

  s.elapsedSumMs += stats.time.elapsedMs;
  s.elapsedMaxMs = Math.max(s.elapsedMaxMs, stats.time.elapsedMs);

  if (stats.time.aborted) {
    s.abortCount += 1;
  }

  s.immediateWinCount += stats.nodes.immediateWin;
  s.immediateLossCount += stats.nodes.immediateLoss;

  s.ttLookups += stats.tt.lookups;
  s.ttHits += stats.tt.hits;
  s.ttStores += stats.tt.stores;
  s.ttEvictions += stats.tt.evictions;
  s.ttFinalSize = stats.tt.finalSize;
  s.ttActualFinalSize = stats.tt.finalSize;
  if (stats.tt.finalSize > 0) {
    s.ttLastNonZeroSize = stats.tt.finalSize;
  }

  s.aspirationFailHigh += stats.aspiration.failHigh;
  s.aspirationFailLow += stats.aspiration.failLow;
  s.aspirationFullResearches += stats.aspiration.fullResearches;

  s.pvsFullResearches += stats.pvs.fullResearches;

  s.lmrReduced += stats.lmr.reduced;
  s.lmrResearches += stats.lmr.researches;

  s.candidateGenCalls += stats.candidates.genCalls;

  s.leafEvalCalls += stats.nodes.leafEvals;

  s.pvsNullSearches += stats.pvs.nullSearches;

  s.aspirationAttempts += stats.aspiration.attempts;
  s.aspirationWindowSum += stats.aspiration.windowSum;
  s.aspirationWindowMax = Math.max(
    s.aspirationWindowMax,
    stats.aspiration.windowMax
  );
  s.aspirationAdaptiveExpansions += stats.aspiration.adaptiveExpansions;
  s.aspirationDisabledNearWin += stats.aspiration.disabledNearWin;

  s.leafCacheLookups += stats.leafCache.lookups;
  s.leafCacheHits += stats.leafCache.hits;

  s.timePredictedSkips += stats.time.predictedSkips;

  if (stats.time.adaptivePredictionUsed) {
    s.adaptivePredictionUsedCount += 1;
    s.adaptiveMedianRatioSum += stats.time.adaptiveMedianRatio;
  }

  s.rootForcedIncluded += stats.candidates.rootForcedIncluded;
  s.rootForcedMissing += stats.candidates.rootForcedMissing;

  s.rootMoveRejectedByForbidden +=
    stats.forbidden.rootMoveRejectedByForbidden;

  s.vcfRootCalls += stats.vcf.rootCalls;
  s.vcfRootFound += stats.vcf.rootFound;
  s.vcfRootFail += stats.vcf.rootFail;
  s.vcfRootAborted += stats.vcf.rootAborted;
  s.vcfRootUsedAsFinalMove += stats.vcf.rootUsedAsFinalMove;
  s.vcfRootTimeMs += stats.vcf.rootTimeMs;
  s.vcfRootNodes += stats.vcf.rootNodes;
  s.vcfRootMaxPlyReached = Math.max(
    s.vcfRootMaxPlyReached,
    stats.vcf.rootMaxPlyReached
  );
  s.vcfRootDisabled += stats.vcf.rootDisabled;
  s.vcfRootSkippedEarlyGame += stats.vcf.rootSkippedEarlyGame;
  s.vcfRootSkippedLowTime += stats.vcf.rootSkippedLowTime;
  s.vcfRootSkippedLowDepth += stats.vcf.rootSkippedLowDepth;
  s.vcfRootSkippedByOption += stats.vcf.rootSkippedByOption;

  s.qsearchCalls += stats.qsearch.calls;
  s.qsearchWin += stats.qsearch.win;
  s.qsearchLoss += stats.qsearch.loss;
  s.qsearchUnknown += stats.qsearch.unknown;
  s.qsearchAbort += stats.qsearch.abort;
  s.qsearchNodes += stats.qsearch.nodes;
  s.qsearchMaxPlyReached = Math.max(
    s.qsearchMaxPlyReached,
    stats.qsearch.maxPlyReached
  );
  s.qsearchBudgetExhausted += stats.qsearch.budgetExhausted;
  s.qsearchDisabled += stats.qsearch.disabled;
  s.qsearchSkippedEarlyGame += stats.qsearch.skippedEarlyGame;
  s.qsearchSkippedLowTime += stats.qsearch.skippedLowTime;
  s.qsearchSkippedLowDepth += stats.qsearch.skippedLowDepth;
  s.qsearchSkippedByOption += stats.qsearch.skippedByOption;
};

// ============================================================
// 対局セッション: 派生指標
// ============================================================

/**
 * 対局終了時の推定総手数を計算する。
 *
 * 基本は最後に観測した AI 着手後の石数。
 * 人間の手で終わった場合は +1 して推定する。
 */
const estimateGameSessionTotalMoves = (s: GameSessionStats): number => {
  let totalMoves = s.lastObservedPlies;
  if (s.result === 'Loss') {
    totalMoves += 1;
  }
  if (s.result === 'Draw' && totalMoves < BOARD_SIZE * BOARD_SIZE) {
    totalMoves += 1;
  }
  return totalMoves;
};

/**
 * 対局セッションの派生指標を確定する。
 */
const finalizeGameSessionDerivedStats = (s: GameSessionStats): void => {
  s.totalMoves = estimateGameSessionTotalMoves(s);
  s.avgDepth = s.aiMoves > 0 ? s.completedDepthSum / s.aiMoves : 0;
  s.avgTimeMs = s.aiMoves > 0 ? s.elapsedSumMs / s.aiMoves : 0;
  s.ttHitRate = s.ttLookups > 0 ? s.ttHits / s.ttLookups : 0;
  s.aspirationFailTotal = s.aspirationFailHigh + s.aspirationFailLow;
  s.leafCacheHitRate =
    s.leafCacheLookups > 0
      ? s.leafCacheHits / s.leafCacheLookups
      : 0;
  s.adaptiveMedianRatioAvg =
    s.adaptivePredictionUsedCount > 0
      ? s.adaptiveMedianRatioSum / s.adaptivePredictionUsedCount
      : 0;

  if (!Number.isFinite(s.ttHitRate)) {
    s.ttHitRate = 0;
  }
  if (!Number.isFinite(s.leafCacheHitRate)) {
    s.leafCacheHitRate = 0;
  }
  if (!Number.isFinite(s.adaptiveMedianRatioAvg)) {
    s.adaptiveMedianRatioAvg = 0;
  }
};

// ============================================================
// 対局セッション: ログ出力
// ============================================================

/**
 * 対局セッション終了ログを出力する。
 *
 * - LOG_LEVEL = 'none'     : 出力しない
 * - LOG_LEVEL = 'summary'  : 1 行サマリのみ
 * - LOG_LEVEL = 'detailed' : サマリ + JSON
 * - ENABLE_DETAILED_JSON   : summary でも JSON を併記
 */
const logGameSessionSummary = (s: GameSessionStats): void => {
  if (!DIAGNOSTICS_CONFIG.ENABLE_STATS) return;
  if (DIAGNOSTICS_CONFIG.LOG_LEVEL === 'none') return;

  const aspWinAvg =
    s.aspirationAttempts > 0
      ? s.aspirationWindowSum / s.aspirationAttempts
      : 0;

  const abortRate = safeRate(s.abortCount, s.aiMoves, 1);
  const aspFailRate = safeRate(
    s.aspirationFailTotal,
    s.aspirationAttempts,
    1
  );

  const summary =
    `[AI:GameSummary] v=${s.schemaVersion} ` +
    `result=${s.result} ` +
    `ai=${s.aiPlayer ?? 'none'} ` +
    `level=${formatLevel(s.aiLevel)} ` +
    `totalMoves=${s.totalMoves} ` +
    `aiMoves=${s.aiMoves} ` +
    `depthAvg=${s.avgDepth.toFixed(1)} ` +
    `depthMax=${s.completedDepthMax} ` +
    `timeAvg=${Math.round(s.avgTimeMs)}ms ` +
    `timeTotal=${Math.round(s.elapsedSumMs)}ms ` +
    `aborts=${s.abortCount} ` +
    `immWin=${s.immediateWinCount} ` +
    `ttLookups=${s.ttLookups} ` +
    `ttHit=${(s.ttHitRate * 100).toFixed(1)}% ` +
    `ttStores=${s.ttStores} ` +
    `ttEvictions=${s.ttEvictions} ` +
    `ttSize=${s.ttLastNonZeroSize} ` +
    `aspFail=${s.aspirationFailTotal} ` +
    `pvsRS=${s.pvsFullResearches} ` +
    `lmrRed=${s.lmrReduced} ` +
    `candGenCalls=${s.candidateGenCalls} ` +
    `secLookups=${s.leafCacheLookups} ` +
    `secHit=${(s.leafCacheHitRate * 100).toFixed(1)}% ` +
    `ttFinal=${s.ttActualFinalSize} ` +
    `pvsNull=${s.pvsNullSearches} ` +
    `lmrRS=${s.lmrResearches} ` +
    `aspAttempts=${s.aspirationAttempts} ` +
    `aspWinAvg=${aspWinAvg.toFixed(1)} ` +
    `aspWinMax=${s.aspirationWindowMax} ` +
    `aspAdapt=${s.aspirationAdaptiveExpansions} ` +
    `aspNearOff=${s.aspirationDisabledNearWin} ` +
    `leafEval=${s.leafEvalCalls} ` +
    `timeSkip=${s.timePredictedSkips} ` +
    `adpUsedMoves=${s.adaptivePredictionUsedCount} ` +
    `adpRatioAvg=${s.adaptiveMedianRatioAvg.toFixed(2)} ` +
    `abortRate=${abortRate}% ` +
    `aspFailRate=${aspFailRate}% ` +
    `secHits=${s.leafCacheHits} ` +
    `rfInc=${s.rootForcedIncluded} ` +
    `rfMiss=${s.rootForcedMissing} ` +
    `fbRej=${s.rootMoveRejectedByForbidden} ` +
    `vcfCalls=${s.vcfRootCalls} ` +
    `vcfFound=${s.vcfRootFound} ` +
    `vcfFail=${s.vcfRootFail} ` +
    `vcfAbort=${s.vcfRootAborted} ` +
    `vcfUsed=${s.vcfRootUsedAsFinalMove} ` +
    `vcfTime=${Math.round(s.vcfRootTimeMs)}ms ` +
    `vcfNodes=${s.vcfRootNodes} ` +
    `vcfPly=${s.vcfRootMaxPlyReached} ` +
    `vcfDis=${s.vcfRootDisabled} ` +
    `vcfSkipEarly=${s.vcfRootSkippedEarlyGame} ` +
    `vcfSkipTime=${s.vcfRootSkippedLowTime} ` +
    `vcfSkipDepth=${s.vcfRootSkippedLowDepth} ` +
    `vcfSkipOpt=${s.vcfRootSkippedByOption} ` +
    `qsCalls=${s.qsearchCalls} ` +
    `qsWin=${s.qsearchWin} ` +
    `qsLoss=${s.qsearchLoss} ` +
    `qsUnk=${s.qsearchUnknown} ` +
    `qsAbort=${s.qsearchAbort} ` +
    `qsNodes=${s.qsearchNodes} ` +
    `qsPly=${s.qsearchMaxPlyReached} ` +
    `qsDis=${s.qsearchDisabled} ` +
    `qsBudget=${s.qsearchBudgetExhausted}`;

  console.log(summary);

  const shouldOutputJson =
    DIAGNOSTICS_CONFIG.LOG_LEVEL === 'detailed' ||
    DIAGNOSTICS_CONFIG.ENABLE_DETAILED_JSON;

  if (shouldOutputJson) {
    console.log(JSON.stringify(s));
  }
};

/**
 * 対局セッションを終了し、要約ログを出力する。
 * 既にセッションがなければ何もしない。
 */
export const finalizeGameSession = (
  result: GameSessionResult = 'Unknown'
): void => {
  if (!activeGameSession) return;

  const s = activeGameSession;
  activeGameSession = null;

  s.result = result;
  s.finishedAtMs = performance.now();
  s.durationMs = Math.round(s.finishedAtMs - s.startedAtMs);

  finalizeGameSessionDerivedStats(s);
  logGameSessionSummary(s);
};