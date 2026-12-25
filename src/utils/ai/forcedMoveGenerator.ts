// src/utils/ai/forcedMoveGenerator.ts
// root で見落としてはならない手を探すモジュール。
//
// 注意:
//   - 五・活四を作る手と、相手の五・活四を防ぐ手だけを対象とする。
//   - 候補手の絞り込みで外れた手を補うために使い、スコアや既存の順序は変えない。

import { PATTERN_INDEX, countInPacked } from './evaluator';
import { EMPTY, type SearchBoard } from './searchBoard';
import { opponentSide, type Side } from './square';
import { isLegalMove } from './threatModel';

/** 優先度。小さいほど先に扱う */
const OWN_FIVE = 0;
const BLOCK_FIVE = 1;
const OWN_OPEN_FOUR = 2;
const BLOCK_OPEN_FOUR = 3;
const NOT_FORCED = 4;

/** 空マス square の優先度を返す */
const forcedPriority = (
  board: SearchBoard,
  square: number,
  side: Side,
  forbiddenRuleEnabled: boolean
): number => {
  if (board.isWinningMove(square, side)) return OWN_FIVE;

  const opponent = opponentSide(side);
  const blocksFive = board.isWinningMove(square, opponent);
  const makesOpenFour =
    countInPacked(board.patterns[side][square], PATTERN_INDEX.OPEN_FOUR) > 0;
  const blocksOpenFour =
    countInPacked(board.patterns[opponent][square], PATTERN_INDEX.OPEN_FOUR) > 0;
  if (!blocksFive && !makesOpenFour && !blocksOpenFour) return NOT_FORCED;

  if (!isLegalMove(board, square, side, forbiddenRuleEnabled)) return NOT_FORCED;
  if (blocksFive) return BLOCK_FIVE;
  if (makesOpenFour) return OWN_OPEN_FOUR;
  // 相手にとって禁じ手なら、実際の脅威ではない。
  return isLegalMove(board, square, opponent, forbiddenRuleEnabled)
    ? BLOCK_OPEN_FOUR
    : NOT_FORCED;
};

/** root で必ず読むべき手のマスを、優先度の順（同じならマスの順）に返す */
export const findForcedSquares = (
  board: SearchBoard,
  side: Side,
  forbiddenRuleEnabled: boolean,
  rootForbidden: Uint8Array
): number[] => {
  const forced: { square: number; priority: number }[] = [];
  for (let i = 0; i < board.candidateCount; i++) {
    const square = board.candidates[i];
    if (board.cells[square] !== EMPTY || rootForbidden[square] !== 0) continue;
    const priority = forcedPriority(board, square, side, forbiddenRuleEnabled);
    if (priority !== NOT_FORCED) forced.push({ square, priority });
  }
  return forced
    .sort((a, b) => a.priority - b.priority || a.square - b.square)
    .map(({ square }) => square);
};