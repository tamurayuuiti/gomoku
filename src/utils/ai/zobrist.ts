// src/utils/ai/zobrist.ts
// 局面の識別番号（Zobrist hash）に使う乱数表。
//
// 注意:
//   - シード固定で再現性を担保する。
//   - 差分更新は searchBoard.ts が行い、Transposition Table のキーとして使う。

import { BOARD_SIZE } from '@/utils/gameLogic';
import { SQUARE_COUNT, toSquare } from './square';

// ============================================================
// 擬似乱数生成器
// ============================================================

/**
 * Mulberry32: 高速な 32bit 擬似乱数生成器。
 * シード固定により、実行環境・タイミングに依らず同一の乱数列を生成する。
 */
const mulberry32 = (seed: number): (() => number) => {
  let a = seed;

  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;

    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** 32bit の乱数を生成するヘルパー */
const random32 = (rand: () => number): number =>
  Math.floor(rand() * 0xffffffff);

// ============================================================
// ゾブリストテーブル
// ============================================================

/**
 * 各マス・各手番に対応する 64bit の乱数を、上位と下位に分けて保持する。
 * 添字は square * 2 + (黒なら 0、白なら 1)。
 */
export const ZOBRIST_HIGH = new Int32Array(SQUARE_COUNT * 2);
export const ZOBRIST_LOW = new Int32Array(SQUARE_COUNT * 2);
{
  const rand = mulberry32(0x5eed1234);
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      for (let side = 0; side < 2; side++) {
        const index = toSquare(row, col) * 2 + side;
        ZOBRIST_HIGH[index] = random32(rand);
        ZOBRIST_LOW[index] = random32(rand);
      }
    }
  }
}