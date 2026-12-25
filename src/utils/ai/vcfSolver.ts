// src/utils/ai/vcfSolver.ts
// 連続四による勝ち（VCF）を証明するモジュール。
//
// 責務:
//   - root での連続四限定 VCF 探索
//   - 勝ちが証明された場合のみ root 着手を返す
//   - 探索途中の局面での勝ちの証明
//   - 時間予算 / node limit / max ply による安全制御
//   - 黒の禁じ手の考慮（五連は禁じ手より優先）
//   - VCF 統計の更新
//
// 注意:
//   - VCF の失敗は負けや最善を意味しない。
//   - VCF の中断は不明を意味し、通常探索へ委譲する。
//   - 盤面は place / undo で必ず復元する。

import type { SearchOptions, SearchStats } from '@/types/ai';
import { VCF_CONFIG, VCF_FEATURES } from './constants';
import { DIAGNOSTICS_DEBUG_FLAGS } from './diagnosticsFlags';
import type { SearchBoard } from './searchBoard';
import { NO_SQUARE, opponentSide, toPosition, type Side } from './square';
import {
  findWinningSquares,
  findWinningSquaresAfter,
  generateFourMoves,
  isLegalMove,
} from './threatModel';

// ============================================================
// 型
// ============================================================

export interface RootVcfRequest {
  board: SearchBoard;
  side: Side;
  /** root で打てないマス（添字は square、打てないなら 1） */
  rootForbidden: Uint8Array;
  ruleEnabled: boolean;
  maxDepth: number;
  timeLimitMs: number | null;
  stones: number;
  options?: SearchOptions;
}

type VcfOutcome = 'WIN' | 'FAIL' | 'ABORTED';

interface VcfContext {
  readonly board: SearchBoard;
  readonly attacker: Side;
  readonly rootForbidden: Uint8Array | null;
  readonly ruleEnabled: boolean;
  readonly deadline: number;
  readonly nodeLimit: number;
  /** 勝ちが証明された root の着手。なければ NO_SQUARE */
  rootMove: number;
  /**
   * 勝てないと分かった、攻撃側の手番の局面。
   * 上限で打ち切った局面も含むため勝ちを見落とすことはあるが、誤って勝ちとすることはない。
   */
  readonly failed: Set<number>;
  /** 読んだノード数 */
  nodes: number;
  /** 読んだ最大の手数 */
  maxPlyReached: number;
  /** 勝ちが証明されたとき、五ができるまでの手数 */
  winPly: number;
}

// ============================================================
// 予算の解決
// ============================================================

const resolveRootBudgetMs = (
  options: SearchOptions | undefined,
  timeLimitMs: number | null
): number => {
  if (options?.vcfTimeBudgetMs !== undefined) {
    return Number.isFinite(options.vcfTimeBudgetMs)
      ? options.vcfTimeBudgetMs
      : 0;
  }
  if (timeLimitMs === null) {
    return VCF_CONFIG.ROOT_VCF_FIXED_TIME_BUDGET_MS;
  }
  if (!Number.isFinite(timeLimitMs)) {
    return 0;
  }
  const raw = timeLimitMs * VCF_CONFIG.ROOT_VCF_TIME_BUDGET_RATIO;
  return Math.max(
    VCF_CONFIG.ROOT_VCF_TIME_BUDGET_MIN_MS,
    Math.min(VCF_CONFIG.ROOT_VCF_TIME_BUDGET_MAX_MS, raw)
  );
};

const resolveRootNodeLimit = (
  options: SearchOptions | undefined
): number => {
  if (options?.vcfNodeLimit !== undefined) {
    return Number.isFinite(options.vcfNodeLimit)
      ? options.vcfNodeLimit
      : 0;
  }
  return VCF_CONFIG.ROOT_VCF_NODE_LIMIT;
};

// ============================================================
// VCF 探索
// ============================================================

/** 局面の識別番号を、Set の鍵にする 1 つの整数（53 bit）にまとめる */
const positionKey = (board: SearchBoard): number =>
  (board.hashHigh & 0x1f_ffff) * 0x1_0000_0000 + (board.hashLow >>> 0);

/**
 * 攻撃側の手番から、四を打ち続けて勝てるかを読む。
 */
const searchAttacker = (ctx: VcfContext, ply: number): VcfOutcome => {
  const { board, attacker } = ctx;
  const isRoot = ply === 0;

  ctx.nodes++;
  if (
    ctx.nodes > ctx.nodeLimit ||
    (ctx.deadline !== Infinity && performance.now() >= ctx.deadline)
  ) {
    return 'ABORTED';
  }
  if (ply > ctx.maxPlyReached) ctx.maxPlyReached = ply;

  // 1. 次の手で五が完成する。
  const immediate = findWinningSquares(board, attacker);
  if (immediate.count > 0) {
    if (isRoot) ctx.rootMove = immediate.square;
    ctx.winPly = ply + 1;
    return 'WIN';
  }

  if (ply >= VCF_CONFIG.ROOT_VCF_MAX_PLY) return 'FAIL';
  const key = positionKey(board);
  if (ctx.failed.has(key)) return 'FAIL';

  // 2. 相手に五があるなら、四を作っても間に合わない。
  //    以降の手は相手の五を増やさないため、四を作った後に改めて確かめる必要はない。
  const defender = opponentSide(attacker);
  const mustBlock = findWinningSquares(board, defender);
  if (mustBlock.count >= 2) return 'FAIL';

  // 3. 四を作り、相手に受けを強制する。
  for (const square of generateFourMoves(board, attacker, ctx.ruleEnabled)) {
    if (isRoot && ctx.rootForbidden?.[square] === 1) continue;
    if (mustBlock.count === 1 && square !== mustBlock.square) continue;

    board.place(square, attacker);
    const outcome = searchAfterFour(ctx, square, ply);
    board.undo(square, attacker);

    if (outcome === 'WIN' && isRoot) ctx.rootMove = square;
    if (outcome !== 'FAIL') return outcome;
  }
  ctx.failed.add(key);
  return 'FAIL';
};

/** 攻撃側が fourSquare へ打って四を作った直後の局面を読む */
const searchAfterFour = (
  ctx: VcfContext,
  fourSquare: number,
  ply: number
): VcfOutcome => {
  const { board, attacker } = ctx;
  const wins = findWinningSquaresAfter(board, fourSquare, attacker);
  if (wins.count === 0) return 'FAIL';

  // 受けが 2 か所必要か、受けるマスが禁じ手なら防げない。
  const defender = opponentSide(attacker);
  if (
    wins.count >= 2 ||
    !isLegalMove(board, wins.square, defender, ctx.ruleEnabled)
  ) {
    ctx.winPly = ply + 3;
    return 'WIN';
  }

  board.place(wins.square, defender);
  const outcome = searchAttacker(ctx, ply + 2);
  board.undo(wins.square, defender);
  return outcome;
};

// ============================================================
// 公開 API
// ============================================================

/** 思考条件から、探索途中の VCF を使うかを返す。Root VCF を使わない条件では使わない */
export const isInnerVcfEnabled = (
  req: Pick<RootVcfRequest, 'maxDepth' | 'timeLimitMs' | 'options'>
): boolean =>
  VCF_FEATURES.ENABLE_ROOT_VCF &&
  req.options?.vcfEnabled !== false &&
  req.maxDepth >= VCF_CONFIG.ROOT_VCF_MIN_MAX_DEPTH &&
  (req.timeLimitMs === null ||
    req.timeLimitMs >= VCF_CONFIG.ROOT_VCF_MIN_TIME_LIMIT_MS);

/**
 * root で連続四による勝ちを探し、証明できた着手のマスを返す。
 * 証明できない・条件を満たさない場合は NO_SQUARE を返す。
 */
export const runRootVcf = (
  req: RootVcfRequest,
  searchStats: SearchStats
): number => {
  const stats = searchStats.vcf;
  const { options, timeLimitMs } = req;
  stats.rootCalls++;

  if (!VCF_FEATURES.ENABLE_ROOT_VCF) {
    stats.rootDisabled++;
    return NO_SQUARE;
  }
  if (options?.vcfEnabled === false) {
    stats.rootSkippedByOption++;
    return NO_SQUARE;
  }
  if (req.stones < VCF_CONFIG.ROOT_VCF_MIN_STONES) {
    stats.rootSkippedEarlyGame++;
    return NO_SQUARE;
  }
  if (req.maxDepth < VCF_CONFIG.ROOT_VCF_MIN_MAX_DEPTH) {
    stats.rootSkippedLowDepth++;
    return NO_SQUARE;
  }
  if (
    timeLimitMs !== null &&
    timeLimitMs < VCF_CONFIG.ROOT_VCF_MIN_TIME_LIMIT_MS
  ) {
    stats.rootSkippedLowTime++;
    return NO_SQUARE;
  }

  const budgetMs = resolveRootBudgetMs(options, timeLimitMs);
  const nodeLimit = resolveRootNodeLimit(options);
  if (budgetMs <= 0 || nodeLimit <= 0) {
    stats.rootSkippedByOption++;
    return NO_SQUARE;
  }

  const start = performance.now();
  const ctx: VcfContext = {
    board: req.board,
    attacker: req.side,
    rootForbidden: req.rootForbidden,
    ruleEnabled: req.ruleEnabled,
    deadline: start + budgetMs,
    nodeLimit,
    rootMove: NO_SQUARE,
    failed: new Set(),
    nodes: 0,
    maxPlyReached: 0,
    winPly: 0,
  };
  const outcome = searchAttacker(ctx, 0);

  stats.rootNodes = ctx.nodes;
  stats.rootMaxPlyReached = ctx.maxPlyReached;
  stats.rootBudgetMs = budgetMs;
  stats.rootTimeMs = performance.now() - start;
  if (outcome === 'WIN') stats.rootFound++;
  else if (outcome === 'ABORTED') stats.rootAborted++;
  else stats.rootFail++;

  if (DIAGNOSTICS_DEBUG_FLAGS.ENABLE_VCF_VERBOSE_LOG) {
    const { row, col } = toPosition(ctx.rootMove);
    const moveText = ctx.rootMove === NO_SQUARE ? 'none' : `(${row},${col})`;
    console.log(
      `[VCF] root ${outcome} ` +
        `move=${moveText} ` +
        `nodes=${stats.rootNodes} ` +
        `plyReached=${stats.rootMaxPlyReached} ` +
        `time=${stats.rootTimeMs.toFixed(1)}ms ` +
        `budget=${Math.round(budgetMs)}ms ` +
        `nodeLimit=${nodeLimit}`
    );
  }
  return ctx.rootMove;
};

/**
 * 探索途中の局面で、attacker の手番から連続四で勝てるかを読む。
 * 勝ちを証明できれば五ができるまでの手数を、できなければ 0 を返す。
 *
 * failed は 1 回の思考を通して共有し、勝てないと分かった局面の読み直しを省く。
 */
export const findVcfWinPly = (
  board: SearchBoard,
  attacker: Side,
  ruleEnabled: boolean,
  failed: Set<number>
): number => {
  if (failed.has(positionKey(board))) return 0;
  const ctx: VcfContext = {
    board,
    attacker,
    rootForbidden: null,
    ruleEnabled,
    deadline: Infinity,
    nodeLimit: VCF_CONFIG.INNER_VCF_NODE_LIMIT,
    rootMove: NO_SQUARE,
    failed,
    nodes: 0,
    maxPlyReached: 0,
    winPly: 0,
  };
  const outcome = searchAttacker(ctx, 0);
  if (outcome === 'WIN') return ctx.winPly;
  // 上限まで読んでも証明できない局面を、反復のたびに読み直さない。
  failed.add(positionKey(board));
  return 0;
};
