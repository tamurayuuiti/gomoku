// src/utils/ai/threatModel.ts
// 四と五に関わるマスを探すモジュール。連続する四の読み（VCF・静止探索）で使う。

import { PATTERN_INDEX, countInPacked } from './evaluator';
import { EMPTY, STEPS, type SearchBoard } from './searchBoard';
import { BLACK, NO_SQUARE, type Side } from './square';

/** 五または四に関わる形の個数だけを残すマスク */
const FIVE_MASK = 0x7 << (PATTERN_INDEX.WIN * 3);
const FOUR_MASK =
  (0x7 << (PATTERN_INDEX.OPEN_FOUR * 3)) |
  (0x7 << (PATTERN_INDEX.CLOSED_FOUR * 3));

/** 勝ちになるマスの検索結果 */
export interface WinningSquares {
  /** 見つかった数。2 以上は防ぎきれないため、2 で数えるのをやめる */
  count: number;
  /** 見つかったマスの 1 つ。なければ NO_SQUARE */
  square: number;
}

/** side が打つと勝ちになるマスを、盤面全体から探す */
export const findWinningSquares = (
  board: SearchBoard,
  side: Side
): WinningSquares => {
  const { cells, candidates, candidateCount } = board;
  const patterns = board.patterns[side];
  let count = 0;
  let found = NO_SQUARE;
  for (let i = 0; i < candidateCount && count < 2; i++) {
    const square = candidates[i];
    if ((patterns[square] & FIVE_MASK) === 0) continue;
    if (cells[square] !== EMPTY || !board.isWinningMove(square, side)) continue;
    found = square;
    count++;
  }
  return { count, square: found };
};

/**
 * side が lastSquare へ打ったことで生じた、勝ちになるマスを探す。
 * 五は必ず lastSquare を含むため、同じ直線上の距離 4 以内だけを調べる。
 */
export const findWinningSquaresAfter = (
  board: SearchBoard,
  lastSquare: number,
  side: Side
): WinningSquares => {
  const { cells } = board;
  let count = 0;
  let found = NO_SQUARE;
  for (const step of STEPS) {
    for (let offset = -4; offset <= 4; offset++) {
      const square = lastSquare + offset * step;
      if (cells[square] !== EMPTY || !board.isWinningMove(square, side)) {
        continue;
      }
      found = square;
      count++;
      if (count >= 2) return { count, square: found };
    }
  }
  return { count, square: found };
};

/** side が square へ打つことがルール上許されるかを返す */
export const isLegalMove = (
  board: SearchBoard,
  square: number,
  side: Side,
  forbiddenRuleEnabled: boolean
): boolean =>
  side !== BLACK || !forbiddenRuleEnabled || !board.isForbidden(square);

/**
 * side が四を作れるマスを、有望な順に返す。
 * 活四を優先し、次に四の数が多い順、同じならマスの順に並べる。
 */
export const generateFourMoves = (
  board: SearchBoard,
  side: Side,
  forbiddenRuleEnabled: boolean
): number[] => {
  const { cells, candidates, candidateCount } = board;
  const patterns = board.patterns[side];
  const moves: number[] = [];
  for (let i = 0; i < candidateCount; i++) {
    const square = candidates[i];
    if ((patterns[square] & FOUR_MASK) === 0) continue;
    if (cells[square] !== EMPTY) continue;
    if (!isLegalMove(board, square, side, forbiddenRuleEnabled)) continue;
    moves.push(square);
  }

  const rank = (square: number): number => {
    const packed = patterns[square];
    const isOpenFour = countInPacked(packed, PATTERN_INDEX.OPEN_FOUR) > 0;
    return (
      (isOpenFour ? 8 : 0) + countInPacked(packed, PATTERN_INDEX.CLOSED_FOUR)
    );
  };
  return moves.sort((a, b) => rank(b) - rank(a) || a - b);
};