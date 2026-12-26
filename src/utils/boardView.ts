// src/utils/boardView.ts
// 盤面を見せるための補助関数。勝敗や禁じ手の判定は gameLogic.ts が担い、ここでは判定しない。

import type { BoardState, Position } from '@/types/game';
import { BOARD_SIZE } from '@/utils/gameLogic';

/** 左から右への列名（A〜O） */
export const COLUMN_LABELS = Array.from({ length: BOARD_SIZE }, (_, i) =>
  String.fromCharCode('A'.charCodeAt(0) + i)
);

/** 行番号。棋譜と同じく、手前（下端）を 1 とする */
export const rowLabel = (row: number): number => BOARD_SIZE - row;

/** 交点の呼び名。例: 盤の中央は H8 */
export const formatPosition = ({ row, col }: Position): string =>
  `${COLUMN_LABELS[col]}${rowLabel(row)}`;

const LINE_DIRECTIONS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
] as const;

/**
 * 勝ちを決めた手を通る連の石を、端から順に返す。勝ちが確定した盤面に対して使う。
 * 黒はちょうど五連、白は五連以上の並びを対象とする（checkWin と同じ条件）。
 */
export const findWinningStones = (board: BoardState, lastMove: Position): Position[] | null => {
  const player = board[lastMove.row][lastMove.col];
  if (player === null) return null;

  for (const [dRow, dCol] of LINE_DIRECTIONS) {
    const walk = (sign: 1 | -1): Position => {
      let { row, col } = lastMove;
      while (board[row + dRow * sign]?.[col + dCol * sign] === player) {
        row += dRow * sign;
        col += dCol * sign;
      }
      return { row, col };
    };
    const start = walk(-1);
    const end = walk(1);
    const length =
      Math.max(Math.abs(end.row - start.row), Math.abs(end.col - start.col)) + 1;
    if (player === 'Black' ? length === 5 : length >= 5) {
      return Array.from({ length }, (_, i) => ({
        row: start.row + dRow * i,
        col: start.col + dCol * i,
      }));
    }
  }
  return null;
};
