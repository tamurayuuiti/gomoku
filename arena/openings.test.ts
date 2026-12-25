// arena/openings.test.ts
// 開局生成のテスト。

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkForbiddenMove,
  createEmptyBoard,
} from '../src/utils/gameLogic.ts';
import { canonicalKey, colorAt, generateOpenings } from './openings.ts';

test('同じシードから同じ開局列を生成する', () => {
  assert.deepEqual(generateOpenings(7, 50), generateOpenings(7, 50));
  assert.notDeepEqual(generateOpenings(7, 50), generateOpenings(8, 50));
});

test('ペア数を増やしても、先頭の開局は変わらない', () => {
  assert.deepEqual(generateOpenings(1, 200).slice(0, 50), generateOpenings(1, 50));
});

test('対称形を含めて重複がなく、どの着手も合法である', () => {
  const openings = generateOpenings(1, 500);
  assert.equal(new Set(openings.map(canonicalKey)).size, 500);

  for (const opening of openings) {
    const board = createEmptyBoard();
    opening.forEach((pos, i) => {
      assert.equal(board[pos.row][pos.col], null);
      assert.equal(checkForbiddenMove(board, pos, colorAt(i)).isForbidden, false);
      board[pos.row][pos.col] = colorAt(i);
    });
  }
});

test('回転・反転した開局を同じものとみなす', () => {
  const opening = [{ row: 7, col: 7 }, { row: 6, col: 8 }, { row: 5, col: 7 }];
  const rotated = opening.map(({ row, col }) => ({ row: col, col: 14 - row }));
  const mirrored = opening.map(({ row, col }) => ({ row, col: 14 - col }));
  assert.equal(canonicalKey(rotated), canonicalKey(opening));
  assert.equal(canonicalKey(mirrored), canonicalKey(opening));
});
