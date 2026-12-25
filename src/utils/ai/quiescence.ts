// src/utils/ai/quiescence.ts
// 葉ノードでの戦術 Quiescence を担うモジュール。
//
// 責務:
//   - 即時勝ち / 受け不能 / 連続四の proof 型読み伸ばし
//   - 時間予算 / ノード上限 / ply 上限による安全制御
//   - 黒の禁じ手の考慮（五連は禁じ手より優先）
//   - qsearch 統計の更新
//
// 注意:
//   - 証明できない場合は静的評価へフォールバックする。
//   - 任意手では LOSS を証明しない。
//   - 盤面は place / undo で必ず復元する。

import type { SearchOptions, SearchStats } from '@/types/ai';
import { AI_SCORES, QSEARCH_FEATURES, QSEARCH_CONFIG } from './constants';
import type { SearchBoard } from './searchBoard';
import { opponentSide, type Side } from './square';
import {
  findWinningSquares,
  findWinningSquaresAfter,
  generateFourMoves,
  isLegalMove,
} from './threatModel';

// ============================================================
// 型
// ============================================================

type QSearchOutcome = 'WIN' | 'LOSS' | 'UNKNOWN' | 'ABORTED';

/** 1 回の思考を通して使う、予算と設定 */
export interface QSearchController {
  readonly ruleEnabled: boolean;
  readonly minRootDepth: number;
  readonly totalNodeLimit: number;
  readonly nodeLimitPerLeaf: number;
  readonly maxPly: number;
  /** 時間予算を使い切る時刻（performance.now 基準） */
  readonly deadline: number;
  /** これまでに読んだノード数 */
  nodes: number;
  /** 時間または総ノード数の予算を使い切ったか */
  budgetExhausted: boolean;
  readonly stats: SearchStats['qsearch'];
}

// ============================================================
// 予算解決
// ============================================================

const resolveQSearchBudgetMs = (
  options: SearchOptions | undefined,
  timeLimitMs: number | null,
  deadline: number
): number => {
  if (options?.qsearchTimeBudgetMs !== undefined) {
    return Number.isFinite(options.qsearchTimeBudgetMs)
      ? options.qsearchTimeBudgetMs
      : 0;
  }
  if (timeLimitMs === null) {
    return QSEARCH_CONFIG.QSEARCH_FIXED_TIME_BUDGET_MS;
  }
  if (!Number.isFinite(timeLimitMs) || timeLimitMs <= 0) {
    return 0;
  }
  const raw = timeLimitMs * QSEARCH_CONFIG.QSEARCH_TOTAL_TIME_RATIO;
  let budget = Math.max(
    QSEARCH_CONFIG.QSEARCH_TOTAL_TIME_MIN_MS,
    Math.min(QSEARCH_CONFIG.QSEARCH_TOTAL_TIME_MAX_MS, raw)
  );
  // 全体 deadline を超えないようにする。
  if (deadline !== Infinity) {
    const remaining = deadline - performance.now();
    budget = Math.min(
      budget,
      Math.max(0, remaining - QSEARCH_CONFIG.QSEARCH_DEADLINE_SAFETY_MS)
    );
  }
  return budget;
};

const resolveQSearchNodeLimit = (
  options: SearchOptions | undefined
): number => {
  if (options?.qsearchTotalNodeLimit !== undefined) {
    return Number.isFinite(options.qsearchTotalNodeLimit)
      ? options.qsearchTotalNodeLimit
      : 0;
  }
  return QSEARCH_CONFIG.QSEARCH_TOTAL_NODE_LIMIT;
};

const resolveQSearchNodeLimitPerLeaf = (
  options: SearchOptions | undefined
): number => {
  if (options?.qsearchNodeLimitPerLeaf !== undefined) {
    return Number.isFinite(options.qsearchNodeLimitPerLeaf)
      ? options.qsearchNodeLimitPerLeaf
      : 0;
  }
  return QSEARCH_CONFIG.QSEARCH_NODE_LIMIT_PER_LEAF;
};

const resolveQSearchMaxPly = (
  options: SearchOptions | undefined
): number => {
  if (options?.qsearchMaxPly !== undefined) {
    return Number.isFinite(options.qsearchMaxPly)
      ? options.qsearchMaxPly
      : 0;
  }
  return QSEARCH_CONFIG.QSEARCH_MAX_PLY;
};

// ============================================================
// 公開 API: コントローラ生成
// ============================================================

export const createQSearchController = (
  params: {
    forbiddenRuleEnabled: boolean;
    timeLimitMs: number | null;
    deadline: number;
    maxDepth: number;
    stonesBefore: number;
    options?: SearchOptions;
  },
  stats: SearchStats
): QSearchController | null => {
  const qs = stats.qsearch;

  // --- 有効性チェック ---
  if (!QSEARCH_FEATURES.ENABLE_QSEARCH) {
    qs.disabled++;
    return null;
  }
  if (params.options?.qsearchEnabled === false) {
    qs.skippedByOption++;
    return null;
  }
  if (params.stonesBefore < QSEARCH_CONFIG.QSEARCH_MIN_STONES) {
    qs.skippedEarlyGame++;
    return null;
  }
  if (params.maxDepth < QSEARCH_CONFIG.QSEARCH_MIN_ROOT_DEPTH) {
    qs.skippedLowDepth++;
    return null;
  }
  if (
    params.timeLimitMs !== null &&
    params.timeLimitMs < QSEARCH_CONFIG.QSEARCH_MIN_TIME_LIMIT_MS &&
    params.options?.qsearchTimeBudgetMs === undefined
  ) {
    qs.skippedLowTime++;
    return null;
  }

  const budgetMs = resolveQSearchBudgetMs(
    params.options,
    params.timeLimitMs,
    params.deadline
  );
  const totalNodeLimit = resolveQSearchNodeLimit(params.options);
  const nodeLimitPerLeaf = resolveQSearchNodeLimitPerLeaf(params.options);
  const maxPly = resolveQSearchMaxPly(params.options);

  if (
    budgetMs <= 0 ||
    totalNodeLimit <= 0 ||
    nodeLimitPerLeaf <= 0 ||
    maxPly <= 0
  ) {
    qs.skippedByOption++;
    return null;
  }

  qs.budgetMs = budgetMs;

  return {
    ruleEnabled: params.forbiddenRuleEnabled,
    minRootDepth: QSEARCH_CONFIG.QSEARCH_MIN_ROOT_DEPTH,
    totalNodeLimit,
    nodeLimitPerLeaf,
    maxPly,
    deadline: Math.min(
      performance.now() + budgetMs,
      params.deadline - QSEARCH_CONFIG.QSEARCH_DEADLINE_SAFETY_MS
    ),
    nodes: 0,
    budgetExhausted: false,
    stats: qs,
  };
};

// ============================================================
// 静止探索の本体
// ============================================================

/**
 * side の手番から、四と五だけを読んで勝敗を証明する。
 * leafStartNodes は、この葉を読み始めたときのノード数。
 */
const qsearch = (
  board: SearchBoard,
  controller: QSearchController,
  side: Side,
  ply: number,
  leafStartNodes: number
): QSearchOutcome => {
  const { stats: qs, ruleEnabled } = controller;

  controller.nodes++;
  qs.nodes++;

  if (
    controller.nodes > controller.totalNodeLimit ||
    performance.now() >= controller.deadline
  ) {
    controller.budgetExhausted = true;
    return 'ABORTED';
  }
  if (controller.nodes - leafStartNodes > controller.nodeLimitPerLeaf) {
    return 'ABORTED';
  }

  if (ply > qs.maxPlyReached) {
    qs.maxPlyReached = ply;
  }

  // 1. 次の手で五が完成する。
  if (findWinningSquares(board, side).count > 0) return 'WIN';

  // 2. 相手の五を防ぐ。
  const opponent = opponentSide(side);
  const threats = findWinningSquares(board, opponent);
  if (threats.count > 0) {
    if (
      threats.count >= 2 ||
      !isLegalMove(board, threats.square, side, ruleEnabled)
    ) {
      return 'LOSS';
    }
    board.place(threats.square, side);
    const reply = qsearch(board, controller, opponent, ply + 1, leafStartNodes);
    board.undo(threats.square, side);
    if (reply === 'WIN') return 'LOSS';
    if (reply === 'LOSS') return 'WIN';
    return reply;
  }

  if (ply >= controller.maxPly) return 'UNKNOWN';

  // 3. 四を作り、相手に受けを強制する。
  for (const square of generateFourMoves(board, side, ruleEnabled)) {
    board.place(square, side);
    const outcome = qsearchAfterFour(
      board,
      controller,
      side,
      square,
      ply,
      leafStartNodes
    );
    board.undo(square, side);
    if (outcome === 'WIN' || outcome === 'ABORTED') return outcome;
  }

  // 四を作る手だけでは、勝てないことを証明できない。
  return 'UNKNOWN';
};

/** side が fourSquare へ打って四を作った直後の局面を読む */
const qsearchAfterFour = (
  board: SearchBoard,
  controller: QSearchController,
  side: Side,
  fourSquare: number,
  ply: number,
  leafStartNodes: number
): QSearchOutcome => {
  // 四を作る前に相手の五がないことを確かめているため、反撃の五は生じない。
  const wins = findWinningSquaresAfter(board, fourSquare, side);
  if (wins.count === 0) return 'UNKNOWN';

  const opponent = opponentSide(side);
  if (
    wins.count >= 2 ||
    !isLegalMove(board, wins.square, opponent, controller.ruleEnabled)
  ) {
    return 'WIN';
  }

  board.place(wins.square, opponent);
  const outcome = qsearch(board, controller, side, ply + 2, leafStartNodes);
  board.undo(wins.square, opponent);
  return outcome;
};

// ============================================================
// 公開 API: 葉ノードの静止探索
// ============================================================

/**
 * 葉ノードで勝敗を証明できたら、side から見たスコアを返す。
 * 証明できなければ null を返す。
 *
 * ply は root から葉までの手数。静止探索の中での手数は区別せず、
 * 最も長い手順とみなして、通常の探索で見つけた勝ちより控えめな値にする。
 */
export const runQuiescenceAtLeaf = (
  board: SearchBoard,
  side: Side,
  ply: number,
  controller: QSearchController
): number | null => {
  const qs = controller.stats;
  if (controller.budgetExhausted) {
    qs.budgetExhausted++;
    return null;
  }

  qs.calls++;
  const provenScore = AI_SCORES.WIN - (ply + controller.maxPly + 1);
  switch (qsearch(board, controller, side, 0, controller.nodes)) {
    case 'WIN':
      qs.win++;
      return provenScore;
    case 'LOSS':
      qs.loss++;
      return -provenScore;
    case 'ABORTED':
      qs.abort++;
      return null;
    default:
      qs.unknown++;
      return null;
  }
};