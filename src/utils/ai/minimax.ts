// src/utils/ai/minimax.ts
// αβ探索エンジン。
//
// 責務:
//   - αβ枝刈り付きの再帰探索（negamax）
//   - 置換表 / PVS / LMR / 着手順の手がかりの連携
//   - 公開 API（findBestMove）
//
// 注意:
//   - 候補手生成は candidateGenerator.ts、葉評価は boardEvaluator.ts に委譲する。
//   - スコアは常に、その局面で次に打つ側から見た値で扱う。

import type { SearchStats } from '@/types/ai';
import { BOARD_SIZE } from '@/utils/gameLogic';
import {
  AI_SCORES,
  LMR_CONFIG,
  ROOT_FORCED_EXTRA_CAPACITY,
  VCF_CONFIG,
} from './constants';
import { evaluateBoard } from './boardEvaluator';
import {
  MOVE_CRITICAL,
  MOVE_REDUCIBLE,
  MoveHistory,
  generateMoves,
  moveSquare,
} from './candidateGenerator';
import { findForcedSquares } from './forcedMoveGenerator';
import { LEAF_CACHE_MISS, type LeafCache } from './leafCache';
import { runQuiescenceAtLeaf, type QSearchController } from './quiescence';
import type { SearchBoard } from './searchBoard';
import { shouldLogVerboseSearch } from './searchStats';
import { NO_SQUARE, opponentSide, toPosition, type Side } from './square';
import {
  TT_EXACT,
  TT_LOWERBOUND,
  TT_MISS,
  TT_UPPERBOUND,
  type TranspositionTable,
  type TTFlag,
} from './transpositionTable';
import { findVcfWinPly } from './vcfSolver';

// ============================================================
// 探索の状態
// ============================================================

/**
 * 1 回の思考（calculateNextMove）を通して共有する状態。
 */
export interface SearchSession {
  readonly board: SearchBoard;
  /** AI の手番 */
  readonly side: Side;
  /** 直前の手。なければ NO_SQUARE */
  readonly lastSquare: number;
  /** root で打てないマス（添字は square、打てないなら 1） */
  readonly rootForbidden: Uint8Array;
  readonly forbiddenRuleEnabled: boolean;
  readonly tt: TranspositionTable;
  readonly leafCache: LeafCache;
  readonly qsearch: QSearchController | null;
  /** 連続四では勝てないと分かった局面。探索途中の VCF を使わないなら null */
  readonly vcfFailed: Set<number> | null;
  readonly stats: SearchStats;
}

/**
 * 1 回の反復（findBestMove）の間だけ使う状態。
 */
interface SearchContext {
  readonly board: SearchBoard;
  readonly rootSide: Side;
  readonly forbiddenRuleEnabled: boolean;
  readonly tt: TranspositionTable;
  readonly leafCache: LeafCache | null;
  readonly qsearch: QSearchController | null;
  readonly vcfFailed: Set<number> | null;
  readonly stats: SearchStats;
  readonly history: MoveHistory;
  /** 残り深さごとの候補手の書き込み先 */
  readonly moveBuffers: readonly Int32Array[];
  readonly deadline: number;
  /** 次に時刻を確かめるまでに読む手の数 */
  movesUntilTimeCheck: number;
  /** 時間切れになったか。以降の探索結果は使わない */
  aborted: boolean;
}

/** 時刻の取得を間引く間隔（読んだ手の数） */
const TIME_CHECK_INTERVAL = 64;

const isTimeUp = (ctx: SearchContext): boolean => {
  if (ctx.aborted) return true;
  if (--ctx.movesUntilTimeCheck > 0) return false;
  ctx.movesUntilTimeCheck = TIME_CHECK_INTERVAL;
  if (performance.now() < ctx.deadline) return false;
  ctx.aborted = true;
  ctx.stats.time.aborted = true;
  return true;
};

// ============================================================
// 葉ノード評価
// ============================================================

/**
 * 葉ノードを side から見た値で評価する。ply は root からの手数。
 * 静止探索で勝敗を証明できればその値を、できなければ盤面の評価値を使う。
 */
const evaluateLeaf = (
  ctx: SearchContext,
  side: Side,
  ply: number
): number => {
  const { board, leafCache, stats } = ctx;
  stats.nodes.leaf++;

  if (leafCache !== null) {
    const slot = leafCache.find(board.hashHigh, board.hashLow);
    if (slot !== LEAF_CACHE_MISS) return leafCache.scoreAt(slot);
  }

  let score =
    ctx.qsearch !== null
      ? runQuiescenceAtLeaf(board, side, ply, ctx.qsearch)
      : null;
  if (score === null) {
    stats.nodes.leafEvals++;
    score = evaluateBoard(board, side, ctx.forbiddenRuleEnabled);
  }

  if (leafCache !== null) {
    leafCache.store(board.hashHigh, board.hashLow, score);
  }
  return score;
};

// ============================================================
// LMR
// ============================================================

/** 後ろの方に並んだ静かな手について、減らす深さを返す */
const getReduction = (
  depth: number,
  moveIndex: number,
  move: number
): number => {
  if (
    depth < LMR_CONFIG.MIN_DEPTH ||
    moveIndex < LMR_CONFIG.MIN_MOVE_INDEX ||
    (move & MOVE_REDUCIBLE) === 0
  ) {
    return 0;
  }
  return depth >= LMR_CONFIG.DEEP_REDUCTION_DEPTH &&
    moveIndex >= LMR_CONFIG.DEEP_REDUCTION_MOVE_INDEX
    ? 2
    : 1;
};

// ============================================================
// 探索本体
// ============================================================

/**
 * 次に打つ side から見た局面の値を返す。ply は root からの手数。
 * 勝ちは手数が短いほど高く、負けは手数が長いほど高い値にする。
 * 時間切れ（ctx.aborted）になった場合の戻り値は使わない。
 */
const negamax = (
  ctx: SearchContext,
  depth: number,
  ply: number,
  side: Side,
  alpha: number,
  beta: number,
  lastSquare: number
): number => {
  const { board, tt, stats } = ctx;
  stats.nodes.total++;

  if (depth === 0) return evaluateLeaf(ctx, side, ply);

  const { hashHigh, hashLow } = board;
  const slot = tt.find(hashHigh, hashLow);
  let ttSquare = NO_SQUARE;
  if (slot !== TT_MISS) {
    if (tt.canCutoff(slot, depth, alpha, beta)) {
      stats.nodes.internal++;
      return tt.scoreAt(slot);
    }
    ttSquare = tt.bestMoveAt(slot);
  }

  if (ctx.vcfFailed !== null && depth >= VCF_CONFIG.INNER_VCF_MIN_DEPTH) {
    const winPly = findVcfWinPly(
      board,
      side,
      ctx.forbiddenRuleEnabled,
      ctx.vcfFailed
    );
    if (winPly > 0) {
      const score = AI_SCORES.WIN - (ply + winPly);
      stats.nodes.internal++;
      tt.store(hashHigh, hashLow, depth, score, TT_LOWERBOUND, NO_SQUARE);
      return score;
    }
  }

  const moves = ctx.moveBuffers[depth];
  const moveCount = generateMoves(
    board,
    side,
    ctx.history,
    ctx.forbiddenRuleEnabled,
    depth,
    lastSquare,
    ttSquare,
    moves
  );
  stats.candidates.genCalls++;
  stats.candidates.selectedTotal += moveCount;

  // 打てる手がない（盤面満杯など）場合は、葉として評価する。
  if (moveCount === 0) return evaluateLeaf(ctx, side, ply);

  stats.nodes.internal++;

  // 五を作れる手があるときは、それだけが候補になる。
  if (board.isWinningMove(moveSquare(moves[0]), side)) {
    if (side === ctx.rootSide) stats.nodes.immediateWin++;
    else stats.nodes.immediateLoss++;
    return AI_SCORES.WIN - (ply + 1);
  }

  const opponent = opponentSide(side);
  const alphaOrig = alpha;
  let bestScore = -Infinity;
  let bestSquare = NO_SQUARE;
  let storeDepth = depth;

  for (let i = 0; i < moveCount; i++) {
    if (isTimeUp(ctx)) return bestScore;

    const move = moves[i];
    const square = moveSquare(move);
    board.place(square, side);

    // 幅のない窓は、alpha が有限でないと作れない。
    const canNarrow = i > 0 && alpha !== -Infinity;
    let score: number;
    if (canNarrow) {
      const reduction = getReduction(depth, i, move);
      if (reduction > 0) stats.lmr.reduced++;
      stats.pvs.nullSearches++;

      score = -negamax(
        ctx,
        depth - 1 - reduction,
        ply + 1,
        opponent,
        -(alpha + 1),
        -alpha,
        square
      );
      if (score > alpha && !ctx.aborted) {
        // 予想より良い手だったため、本来の深さと窓で読み直す。
        stats.pvs.fullResearches++;
        if (reduction > 0) stats.lmr.researches++;
        score = -negamax(
          ctx,
          depth - 1,
          ply + 1,
          opponent,
          -beta,
          -alpha,
          square
        );
      } else if (reduction > 0) {
        // 浅い読みで退けた手があるため、結果の深さを控えめに記録する。
        storeDepth = Math.min(storeDepth, depth - reduction);
      }
    } else {
      score = -negamax(
        ctx,
        depth - 1,
        ply + 1,
        opponent,
        -beta,
        -alpha,
        square
      );
    }

    board.undo(square, side);
    if (ctx.aborted) return bestScore;

    if (score > bestScore) {
      bestScore = score;
      bestSquare = square;
    }
    if (score > alpha) alpha = score;

    if (alpha >= beta) {
      if ((move & MOVE_CRITICAL) === 0) {
        ctx.history.recordCutoff(side, depth, square, lastSquare);
      }
      bestSquare = square;
      break;
    }
  }

  let flag: TTFlag = TT_EXACT;
  if (bestScore <= alphaOrig) flag = TT_UPPERBOUND;
  else if (bestScore >= beta) flag = TT_LOWERBOUND;
  tt.store(hashHigh, hashLow, storeDepth, bestScore, flag, bestSquare);

  return bestScore;
};

// ============================================================
// root の候補手
// ============================================================

/** root の候補手を生成し、絞り込みで外れた必須の手を補う */
const generateRootMoves = (
  session: SearchSession,
  history: MoveHistory,
  depth: number,
  previousBest: number
): number[] => {
  const { board, side, forbiddenRuleEnabled, rootForbidden, stats } = session;
  const buffer = new Int32Array(BOARD_SIZE * BOARD_SIZE);
  const count = generateMoves(
    board,
    side,
    history,
    forbiddenRuleEnabled,
    depth,
    session.lastSquare,
    previousBest,
    buffer,
    rootForbidden
  );
  const squares = Array.from(buffer.subarray(0, count), moveSquare);

  const missing = findForcedSquares(
    board,
    side,
    forbiddenRuleEnabled,
    rootForbidden
  ).filter((square) => !squares.includes(square));
  const added = missing.slice(0, ROOT_FORCED_EXTRA_CAPACITY);
  squares.push(...added);

  stats.candidates.genCalls++;
  stats.candidates.selectedTotal += squares.length;
  stats.candidates.rootForcedMissing += missing.length;
  stats.candidates.rootForcedIncluded += added.length;
  return squares;
};

// ============================================================
// 公開 API
// ============================================================

export interface FindBestMoveResult {
  /** 最善手のマス。候補がない、または 1 手も読み終えていない場合は NO_SQUARE */
  square: number;
  /** AI から見たスコア。square が NO_SQUARE の場合は -Infinity */
  score: number;
  /** すべての候補を読み終えたか */
  completed: boolean;
  /** root の候補手の数 */
  candidateCount: number;
}

const NO_RESULT: FindBestMoveResult = {
  square: NO_SQUARE,
  score: -Infinity,
  completed: false,
  candidateCount: 0,
};

const formatSquare = (square: number): string => {
  const { row, col } = toPosition(square);
  return `(${row}, ${col})`;
};

/**
 * 指定した深さまで読み、最善手を返す。
 * deadline を過ぎたら、それまでに読み終えた候補の中での最善手を返す。
 * previousBest（前の深さの最善手。なければ NO_SQUARE）を最初に読むため、
 * 途中までの結果も前の深さの結果より信頼できる。
 */
export const findBestMove = (
  session: SearchSession,
  depth: number,
  deadline: number,
  alphaOrig: number,
  beta: number,
  previousBest: number
): FindBestMoveResult => {
  const { board, side, tt, stats } = session;
  const usesQSearch =
    session.qsearch !== null && depth >= session.qsearch.minRootDepth;

  const ctx: SearchContext = {
    board,
    rootSide: side,
    forbiddenRuleEnabled: session.forbiddenRuleEnabled,
    tt,
    // 静止探索を使わない浅い反復の評価値を、深い反復へ持ち越さない。
    leafCache:
      session.qsearch === null || usesQSearch ? session.leafCache : null,
    qsearch: usesQSearch ? session.qsearch : null,
    vcfFailed: session.vcfFailed,
    stats,
    history: new MoveHistory(depth),
    moveBuffers: Array.from(
      { length: depth },
      () => new Int32Array(BOARD_SIZE * BOARD_SIZE)
    ),
    deadline,
    movesUntilTimeCheck: 0,
    aborted: false,
  };
  const { hashHigh, hashLow } = board;
  const squares = generateRootMoves(
    session,
    ctx.history,
    depth,
    previousBest
  );

  stats.nodes.total++;
  if (squares.length === 0) {
    stats.nodes.leaf++;
    return NO_RESULT;
  }
  stats.nodes.internal++;

  const verboseLog = shouldLogVerboseSearch();
  if (verboseLog) {
    console.log(
      `[Minimax] depth=${depth}, candidates=${squares.length}, side=${side}, ` +
        `window=[${alphaOrig}, ${beta}], ttSize=${tt.stats.size}`
    );
  }

  if (board.isWinningMove(squares[0], side)) {
    stats.nodes.immediateWin++;
    return {
      square: squares[0],
      score: AI_SCORES.WIN - 1,
      completed: true,
      candidateCount: squares.length,
    };
  }

  const opponent = opponentSide(side);
  let alpha = alphaOrig;
  let bestSquare = squares[0];
  let bestScore = -Infinity;

  for (let i = 0; i < squares.length; i++) {
    const square = squares[i];
    let score = Infinity;
    if (!isTimeUp(ctx)) {
      board.place(square, side);
      if (i > 0 && alpha !== -Infinity) {
        stats.pvs.nullSearches++;
        score = -negamax(ctx, depth - 1, 1, opponent, -(alpha + 1), -alpha, square);
        if (score > alpha && !ctx.aborted) {
          stats.pvs.fullResearches++;
          score = -negamax(ctx, depth - 1, 1, opponent, -beta, -alpha, square);
        }
      } else {
        score = -negamax(ctx, depth - 1, 1, opponent, -beta, -alpha, square);
      }
      board.undo(square, side);
    }

    if (ctx.aborted) {
      if (verboseLog) {
        console.log(`[Minimax] depth=${depth} timed out before completion`);
      }
      if (i === 0) return NO_RESULT;
      return {
        square: bestSquare,
        score: bestScore,
        completed: false,
        candidateCount: squares.length,
      };
    }

    if (score > bestScore) {
      bestScore = score;
      bestSquare = square;
    }
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }

  let flag: TTFlag = TT_EXACT;
  if (bestScore >= beta) flag = TT_LOWERBOUND;
  else if (bestScore <= alphaOrig) flag = TT_UPPERBOUND;
  tt.store(hashHigh, hashLow, depth, bestScore, flag, bestSquare);

  if (verboseLog) {
    console.log(
      `[Minimax] depth=${depth} best=${formatSquare(bestSquare)}, score=${bestScore}`
    );
  }
  return {
    square: bestSquare,
    score: bestScore,
    completed: true,
    candidateCount: squares.length,
  };
};