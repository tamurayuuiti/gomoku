// arena/openings.ts
// 対局の開局を生成するモジュール。
//
// 責務:
//   - シードから再現可能な開局列を生成する
//   - 一方が最初から決定的に有利な開局と、対称形を含む重複を除く
//
// 注意:
//   - エンジンはほぼ決定論的に着手するため、開局を変えないと同じ対局の繰り返しになる。

import { BOARD_SIZE, DIRECTIONS } from '../src/utils/gameLogic.ts';
import type { Player, Position } from '@/types/game';
import type { Opening } from './types.ts';

/** 開局の石数の範囲。奇数・偶数の両方を含み、開始時の手番も変化させる */
const MIN_STONES = 4;
const MAX_STONES = 6;

/** 天元からの最大距離。序盤の石は狭く、以降は広く置く */
const INNER_RANGE = 2;
const OUTER_RANGE = 3;
const INNER_STONES = 3;

/** 開局に三を含めないため、5 マスの窓に許す同色の石数 */
const MAX_STONES_IN_WINDOW = 2;

const CENTER = (BOARD_SIZE - 1) / 2;

export const colorAt = (moveIndex: number): Player =>
  moveIndex % 2 === 0 ? 'Black' : 'White';

/** シード付き疑似乱数（mulberry32）。0 以上 1 未満を返す */
export const createRandom = (seed: number): (() => number) => {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** 回転・反転の 8 通りのうち辞書順で最小の表現を返す。同色の着手順は区別しない */
export const canonicalKey = (opening: Opening): string => {
  const transforms: ((r: number, c: number) => [number, number])[] = [
    (r, c) => [r, c],
    (r, c) => [c, -r],
    (r, c) => [-r, -c],
    (r, c) => [-c, r],
    (r, c) => [r, -c],
    (r, c) => [-r, c],
    (r, c) => [c, r],
    (r, c) => [-c, -r],
  ];
  const keys = transforms.map((transform) =>
    opening
      .map(({ row, col }, i) => {
        const [r, c] = transform(row - CENTER, col - CENTER);
        return `${colorAt(i)}${r},${c}`;
      })
      .sort()
      .join('|')
  );
  return keys.sort()[0];
};

/** 相手に止められていない三以上が、いずれかの 5 マスの窓にあるか */
const hasThreat = (opening: Opening): boolean => {
  const cells = new Map<number, Player>();
  opening.forEach(({ row, col }, i) => {
    cells.set(row * BOARD_SIZE + col, colorAt(i));
  });

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      for (const [dr, dc] of DIRECTIONS) {
        const endRow = r + dr * 4;
        const endCol = c + dc * 4;
        if (endRow >= BOARD_SIZE || endCol < 0 || endCol >= BOARD_SIZE) continue;

        let black = 0;
        let white = 0;
        for (let i = 0; i < 5; i++) {
          const cell = cells.get((r + dr * i) * BOARD_SIZE + c + dc * i);
          if (cell === 'Black') black++;
          else if (cell === 'White') white++;
        }
        if (white === 0 && black > MAX_STONES_IN_WINDOW) return true;
        if (black === 0 && white > MAX_STONES_IN_WINDOW) return true;
      }
    }
  }
  return false;
};

const generateOne = (random: () => number): Opening => {
  const count =
    MIN_STONES + Math.floor(random() * (MAX_STONES - MIN_STONES + 1));
  const opening: Position[] = [{ row: CENTER, col: CENTER }];

  while (opening.length < count) {
    const range = opening.length < INNER_STONES ? INNER_RANGE : OUTER_RANGE;
    const row = CENTER - range + Math.floor(random() * (2 * range + 1));
    const col = CENTER - range + Math.floor(random() * (2 * range + 1));
    if (opening.some((p) => p.row === row && p.col === col)) continue;
    opening.push({ row, col });
  }
  return opening;
};

/** 重複のない開局を count 個生成する。同じ seed なら同じ列になる */
export const generateOpenings = (seed: number, count: number): Opening[] => {
  const random = createRandom(seed);
  const seen = new Set<string>();
  const openings: Opening[] = [];

  while (openings.length < count) {
    const opening = generateOne(random);
    if (hasThreat(opening)) continue;
    const key = canonicalKey(opening);
    if (seen.has(key)) continue;
    seen.add(key);
    openings.push(opening);
  }
  return openings;
};
