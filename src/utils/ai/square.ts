// src/utils/ai/square.ts
// 探索で使うマスと手番の表現を定義するモジュール。
//
// 注意:
//   - 盤外の判定を省くため、盤の外側に余白を持つ 1 次元配列の添字（square）でマスを表す。
//   - square の昇順は、行・列の順（左上から右下）と一致する。

import type { Player, Position } from '@/types/game';
import { BOARD_SIZE } from '@/utils/gameLogic';

// ============================================================
// マス
// ============================================================

/** 盤外の余白の幅。禁じ手判定で参照する最大距離と等しい */
const MARGIN = 5;

/** 1 行下のマスとの添字の差 */
export const STRIDE = BOARD_SIZE + MARGIN * 2;

/** 余白を含むマスの総数。マスを添字とする配列の長さに使う */
export const SQUARE_COUNT = STRIDE * STRIDE;

/** マスがないことを表す値。盤の角の外側にあたるため、実際のマスとは重ならない */
export const NO_SQUARE = 0;

export const toSquare = (row: number, col: number): number =>
  (row + MARGIN) * STRIDE + col + MARGIN;

export const toPosition = (square: number): Position => ({
  row: Math.floor(square / STRIDE) - MARGIN,
  col: (square % STRIDE) - MARGIN,
});

// ============================================================
// 手番
// ============================================================

/** 手番。値は、そのマスに置かれた石の値を兼ねる */
export type Side = 1 | 2;

export const BLACK = 1;
export const WHITE = 2;

export const toSide = (player: Player): Side =>
  player === 'Black' ? BLACK : WHITE;

export const opponentSide = (side: Side): Side => (3 - side) as Side;
