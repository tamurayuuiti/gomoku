// arena/forbidden.test.ts
// 黒の禁じ手判定のテスト。

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkForbiddenMove } from '../src/utils/gameLogic.ts';
import type { BoardState } from '../src/types/game.ts';

/** 横に活三ができる点（7, 10）の縦の並びだけを変えた局面を作る */
const boardWithColumn = (column: string): BoardState => {
  const board: BoardState = Array.from({ length: 15 }, () => Array(15).fill(null));
  board[7][7] = 'Black';
  board[7][9] = 'Black';
  [...column].forEach((c, row) => {
    if (c === 'X') board[row][10] = 'Black';
    if (c === 'O') board[row][10] = 'White';
  });
  return board;
};

const judge = (column: string) => {
  assert.equal(column.length, 15);
  assert.equal(column[7], '*', '着手点は上から 8 番目に置く');
  return checkForbiddenMove(boardWithColumn(column), { row: 7, col: 10 }, 'Black');
};

test('伸ばすと片側が長連になる三を、活三に数えない', () => {
  // 四連にしても、離れた黒石のある側は六連になり、五にできるのは片側だけ。
  for (const column of ['....X.X*X......', '......X*X.X....']) {
    assert.deepEqual(judge(column), { isForbidden: false, reason: null }, column);
  }
  // 左へ伸ばすと左側が長連になり、右へ伸ばすと白石に止められる。
  assert.equal(judge('...X..X*X.O....').isForbidden, false);
});

test('どちらかへ伸ばして両側とも五にできる三は、活三に数える', () => {
  for (const column of ['......X*X......', '...X..X*X......', '.....X.*X......']) {
    assert.deepEqual(judge(column), { isForbidden: true, reason: 'Three-Three' }, column);
  }
});
