// src/utils/ai/boardEvaluator.ts
// 葉ノード盤面評価を担うモジュール。
//
// 責務:
//   - evaluateBoard: 手番を考慮した全盤面のスコア算出
//
// 注意:
//   - 各空マスについて「そこへ打つと何ができるか」だけを両者ぶん集計し、
//     相手の手を防ぐ価値は加算しない。攻めと守りを同じマスに加算すると、
//     両者の差を取ったときに脅威が相殺される。
//   - 着手順の評価（evaluatePosition）は evaluator.ts が担い、スコア体系は異なる。
//   - 黒の五以上・四・三の複合は、禁じ手や長連なら脅威として数えない。

import type { BoardState, Player } from '@/types/game';
import type { LineCacheState, CandidateSetState } from '@/types/ai';
import { BOARD_SIZE, DIRECTIONS, checkForbiddenMove } from '@/utils/gameLogic';
import { LEAF_EVAL_CONFIG } from './constants';
import {
  hasStoneNearby,
  opponentOf,
  PATTERN_TABLE,
  CENTER_WEIGHT,
} from './evaluator';
import { wouldWin } from './threatModel';

// ============================================================
// 片側の脅威集計
// ============================================================

/**
 * 一方のプレイヤーが次に作れる脅威の集計。
 */
interface ThreatSummary {
  /** 五が完成するマスの数 */
  fiveCells: number;
  /** 活四または四四ができるマスの数 */
  openFourCells: number;
  /** 四三ができるマスの数 */
  fourThreeCells: number;
  /** マスの価値の上位 3 つ */
  top1: number;
  top2: number;
  top3: number;
  /** 全マスの価値の合計 */
  total: number;
}

const createThreatSummary = (): ThreatSummary => ({
  fiveCells: 0,
  openFourCells: 0,
  fourThreeCells: 0,
  top1: 0,
  top2: 0,
  top3: 0,
  total: 0,
});

/**
 * player が (row, col) へ打ったときにできる形を集計へ加える。
 *
 * パターンは PATTERN_INDEX ごとに 3 bit ずつ詰めた整数で数える。
 */
const addCell = (
  summary: ThreatSummary,
  board: BoardState,
  lineCaches: number[][][],
  row: number,
  col: number,
  player: Player,
  forbiddenRuleEnabled: boolean
): void => {
  let packed = 0;
  let value = 0;
  for (let d = 0; d < DIRECTIONS.length; d++) {
    const pattern = PATTERN_TABLE[lineCaches[d][row][col] + CENTER_WEIGHT];
    packed += 1 << (pattern * 3);
    value += LEAF_EVAL_CONFIG.PATTERN_VALUES[pattern];
  }

  const five = packed & 0x7;
  const openFour = (packed >> 3) & 0x7;
  const closedFour = (packed >> 6) & 0x7;
  const openThree = (packed >> 9) & 0x7;

  const makesOpenFour = openFour > 0 || closedFour >= 2;
  const makesFourThree = closedFour >= 1 && openThree >= 1;
  const makesDoubleThree = openThree >= 2;

  // 黒が実際には打てない・勝ちにならないマスを除く。
  // 禁じ手と長連は、必ず以下のいずれかの形として検出される。
  if (
    player === 'Black' &&
    (five > 0 || makesOpenFour || makesFourThree || makesDoubleThree)
  ) {
    const pos = { row, col };
    if (forbiddenRuleEnabled) {
      if (checkForbiddenMove(board, pos, player).isForbidden) return;
    } else if (five > 0 && !wouldWin(board, pos, player)) {
      return;
    }
  }

  if (five > 0) {
    summary.fiveCells++;
    return;
  }

  if (makesOpenFour) {
    summary.openFourCells++;
    value += LEAF_EVAL_CONFIG.OPEN_FOUR_BONUS;
  } else if (makesFourThree) {
    summary.fourThreeCells++;
    value += LEAF_EVAL_CONFIG.FOUR_THREE_BONUS;
  } else if (makesDoubleThree) {
    value += LEAF_EVAL_CONFIG.DOUBLE_THREE_BONUS;
  }

  summary.total += value;
  if (value > summary.top1) {
    summary.top3 = summary.top2;
    summary.top2 = summary.top1;
    summary.top1 = value;
  } else if (value > summary.top2) {
    summary.top3 = summary.top2;
    summary.top2 = value;
  } else if (value > summary.top3) {
    summary.top3 = value;
  }
};

/** 価値の高い手から順に減衰させ、盤面全体の厚みを加えた攻撃力 */
const potentialOf = (summary: ThreatSummary): number =>
  summary.top1 +
  summary.top2 * LEAF_EVAL_CONFIG.SECOND_WEIGHT +
  summary.top3 * LEAF_EVAL_CONFIG.THIRD_WEIGHT +
  summary.total * LEAF_EVAL_CONFIG.TOTAL_WEIGHT;

// ============================================================
// 全盤評価（葉ノード向け）
// ============================================================

/**
 * 盤面全体を aiPlayer 視点で評価し、スカラースコアを返す。
 *
 * sideToMove が次に打つ前提で、先に完成する脅威から順に判定する。
 * CandidateSet が渡された場合は候補集合のみを走査し、
 * null の場合は石の周辺の空マスを走査する。
 */
export const evaluateBoard = (
  board: BoardState,
  lineCache: LineCacheState,
  aiPlayer: Player,
  sideToMove: Player,
  forbiddenRuleEnabled: boolean,
  candidateSet: CandidateSetState | null = null
): number => {
  const opponent = opponentOf(sideToMove);
  const ownCaches = lineCache.caches[sideToMove];
  const oppCaches = lineCache.caches[opponent];
  const own = createThreatSummary();
  const opp = createThreatSummary();

  const scanCell = (r: number, c: number): void => {
    addCell(own, board, ownCaches, r, c, sideToMove, forbiddenRuleEnabled);
    addCell(opp, board, oppCaches, r, c, opponent, forbiddenRuleEnabled);
  };

  if (candidateSet) {
    for (const idx of candidateSet.candidates) {
      scanCell(Math.floor(idx / BOARD_SIZE), idx % BOARD_SIZE);
    }
  } else {
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (board[r][c] !== null || !hasStoneNearby(board, r, c)) continue;
        scanCell(r, c);
      }
    }
  }

  let score =
    potentialOf(own) * LEAF_EVAL_CONFIG.SIDE_TO_MOVE_WEIGHT - potentialOf(opp);

  if (own.fiveCells > 0) {
    // 次の手で五が完成する。
    score = LEAF_EVAL_CONFIG.WINNING;
  } else if (opp.fiveCells >= 2) {
    // 相手の五を同時には防げない。
    score = -LEAF_EVAL_CONFIG.WINNING;
  } else if (opp.fiveCells === 1) {
    // 相手の五を防ぐために手番を使う。
    score -= LEAF_EVAL_CONFIG.FORCED_REPLY_PENALTY;
  } else if (own.openFourCells > 0) {
    // 相手に四がなければ、活四・四四で勝ちが確定する。
    score += LEAF_EVAL_CONFIG.OPEN_FOUR_NEXT;
  } else if (own.fourThreeCells > 0) {
    score += LEAF_EVAL_CONFIG.FOUR_THREE_NEXT;
  } else if (opp.openFourCells >= LEAF_EVAL_CONFIG.MULTIPLE_THREAT_CELLS) {
    // 相手の活三が複数あり、1 手では防ぎきれない可能性が高い。
    score -= LEAF_EVAL_CONFIG.MULTIPLE_THREAT_PENALTY;
  } else if (opp.openFourCells > 0) {
    // 相手の活四を防ぐために手番を使う。
    score -= LEAF_EVAL_CONFIG.FORCED_REPLY_PENALTY;
  }

  return sideToMove === aiPlayer ? score : -score;
};
