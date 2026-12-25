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
//   - 着手順の評価（scoreMove）は evaluator.ts が担い、スコア体系は異なる。
//   - 黒の五以上・四・三の複合は、禁じ手や長連なら脅威として数えない。

import { LEAF_EVAL_CONFIG } from './constants';
import {
  PACKED_HALF_SPACE,
  PACKED_HIGH_SHIFT,
  PACKED_LOW_MASK,
  PATTERN_INDEX,
  buildPackedSumTables,
  countInPacked,
} from './evaluator';
import { EMPTY, type SearchBoard } from './searchBoard';
import { BLACK, opponentSide, type Side } from './square';

// ============================================================
// マスの価値
// ============================================================

/** そのマスでできる脅威の種類 */
const THREAT_NONE = 0;
const THREAT_FIVE = 1;
const THREAT_OPEN_FOUR = 2;
const THREAT_FOUR_THREE = 3;
const THREAT_DOUBLE_THREE = 4;

/** 形の個数（packed）の下位 → 脅威の種類 */
const THREAT_KINDS = new Uint8Array(PACKED_HALF_SPACE);

/** 形の個数（packed）の下位・上位 → マスの価値。複合の加算値を含む */
const CELL_VALUES = buildPackedSumTables(LEAF_EVAL_CONFIG.PATTERN_VALUES);

for (let low = 0; low < PACKED_HALF_SPACE; low++) {
  const closedFour = countInPacked(low, PATTERN_INDEX.CLOSED_FOUR);
  const openThree = countInPacked(low, PATTERN_INDEX.OPEN_THREE);
  if (countInPacked(low, PATTERN_INDEX.WIN) > 0) {
    THREAT_KINDS[low] = THREAT_FIVE;
  } else if (
    countInPacked(low, PATTERN_INDEX.OPEN_FOUR) > 0 ||
    closedFour >= 2
  ) {
    THREAT_KINDS[low] = THREAT_OPEN_FOUR;
    CELL_VALUES.low[low] += LEAF_EVAL_CONFIG.OPEN_FOUR_BONUS;
  } else if (closedFour >= 1 && openThree >= 1) {
    THREAT_KINDS[low] = THREAT_FOUR_THREE;
    CELL_VALUES.low[low] += LEAF_EVAL_CONFIG.FOUR_THREE_BONUS;
  } else if (openThree >= 2) {
    THREAT_KINDS[low] = THREAT_DOUBLE_THREE;
    CELL_VALUES.low[low] += LEAF_EVAL_CONFIG.DOUBLE_THREE_BONUS;
  }
}

// ============================================================
// 片側の脅威集計
// ============================================================

/** 一方が次に作れる脅威の集計 */
interface ThreatSummary {
  /** 五が完成するマスの数 */
  fiveCells: number;
  /** 活四または四四ができるマスの数 */
  openFourCells: number;
  /** 四三ができるマスの数 */
  fourThreeCells: number;
  /** 価値の高い手から順に減衰させ、盤面全体の厚みを加えた攻撃力 */
  potential: number;
}

const createThreatSummary = (): ThreatSummary => ({
  fiveCells: 0,
  openFourCells: 0,
  fourThreeCells: 0,
  potential: 0,
});

// 葉評価のたびに使い回す集計先。
const ownSummary = createThreatSummary();
const oppSummary = createThreatSummary();

/** side が次に打てる全マスの脅威を集計し、summary へ書き込む */
const summarizeThreats = (
  summary: ThreatSummary,
  board: SearchBoard,
  side: Side,
  forbiddenRuleEnabled: boolean
): void => {
  const { cells, candidates, candidateCount } = board;
  const patterns = board.patterns[side];
  const lowValues = CELL_VALUES.low;
  const highValues = CELL_VALUES.high;

  let fiveCells = 0;
  let openFourCells = 0;
  let fourThreeCells = 0;
  let top1 = 0;
  let top2 = 0;
  let top3 = 0;
  let total = 0;

  for (let i = 0; i < candidateCount; i++) {
    const square = candidates[i];
    if (cells[square] !== EMPTY) continue;

    const packed = patterns[square];
    const low = packed & PACKED_LOW_MASK;
    const kind = THREAT_KINDS[low];

    if (kind !== THREAT_NONE) {
      // 黒が実際には打てない・勝ちにならないマスを除く。
      // 禁じ手と長連は、必ず THREAT_NONE 以外の形として検出される。
      if (side === BLACK) {
        if (forbiddenRuleEnabled) {
          if (board.isForbidden(square)) continue;
        } else if (kind === THREAT_FIVE && !board.isWinningMove(square, side)) {
          continue;
        }
      }
      if (kind === THREAT_FIVE) {
        fiveCells++;
        continue;
      }
      if (kind === THREAT_OPEN_FOUR) openFourCells++;
      else if (kind === THREAT_FOUR_THREE) fourThreeCells++;
    }

    const value = lowValues[low] + highValues[packed >> PACKED_HIGH_SHIFT];
    total += value;
    if (value > top3) {
      if (value > top1) {
        top3 = top2;
        top2 = top1;
        top1 = value;
      } else if (value > top2) {
        top3 = top2;
        top2 = value;
      } else {
        top3 = value;
      }
    }
  }

  summary.fiveCells = fiveCells;
  summary.openFourCells = openFourCells;
  summary.fourThreeCells = fourThreeCells;
  summary.potential =
    top1 +
    top2 * LEAF_EVAL_CONFIG.SECOND_WEIGHT +
    top3 * LEAF_EVAL_CONFIG.THIRD_WEIGHT +
    total * LEAF_EVAL_CONFIG.TOTAL_WEIGHT;
};

// ============================================================
// 全盤評価（葉ノード向け）
// ============================================================

/**
 * 盤面全体を、次に打つ sideToMove の視点で評価する。
 * 先に完成する脅威から順に判定する。
 */
export const evaluateBoard = (
  board: SearchBoard,
  sideToMove: Side,
  forbiddenRuleEnabled: boolean
): number => {
  const own = ownSummary;
  const opp = oppSummary;
  summarizeThreats(own, board, sideToMove, forbiddenRuleEnabled);
  summarizeThreats(opp, board, opponentSide(sideToMove), forbiddenRuleEnabled);

  // 次の手で五が完成する。
  if (own.fiveCells > 0) return LEAF_EVAL_CONFIG.WINNING;
  // 相手の五を同時には防げない。
  if (opp.fiveCells >= 2) return -LEAF_EVAL_CONFIG.WINNING;

  const score =
    own.potential * LEAF_EVAL_CONFIG.SIDE_TO_MOVE_WEIGHT - opp.potential;

  if (opp.fiveCells === 1) {
    // 相手の五を防ぐために手番を使う。
    return score - LEAF_EVAL_CONFIG.FORCED_REPLY_PENALTY;
  }
  if (own.openFourCells > 0) {
    // 相手に四がなければ、活四・四四で勝ちが確定する。
    return score + LEAF_EVAL_CONFIG.OPEN_FOUR_NEXT;
  }
  if (own.fourThreeCells > 0) {
    return score + LEAF_EVAL_CONFIG.FOUR_THREE_NEXT;
  }
  if (opp.openFourCells >= LEAF_EVAL_CONFIG.MULTIPLE_THREAT_CELLS) {
    // 相手の活三が複数あり、1 手では防ぎきれない可能性が高い。
    return score - LEAF_EVAL_CONFIG.MULTIPLE_THREAT_PENALTY;
  }
  if (opp.openFourCells > 0) {
    // 相手の活四を防ぐために手番を使う。
    return score - LEAF_EVAL_CONFIG.FORCED_REPLY_PENALTY;
  }
  return score;
};
