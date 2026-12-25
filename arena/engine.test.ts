// arena/engine.test.ts
// 作業ツリーのエンジンが、ルール上打てる手を返すことのテスト。

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkWin, computeForbiddenMatrix } from '../src/utils/gameLogic.ts';
import type { BoardState } from '../src/types/game.ts';
import { WORK_SPEC, prepareEngine } from './engines.ts';
import type { CalculateNextMove } from './types.ts';

/** (7, 6) へ黒が打つと、横にちょうど五、縦に長連が同時にできる局面。黒番 */
const FIVE_WITH_OVERLINE = [
  '...............',
  '.........X.....',
  '.....OO.O......',
  '...O..XX.......',
  '....X.XO.......',
  '...XOXXXO......',
  '....OXXXOOO....',
  '.....O.XXXXO...',
  '....XOXOOOXO...',
  '...............',
  '.......O.......',
  '...............',
  '...............',
  '...............',
  '...............',
];

const parseBoard = (rows: string[]): BoardState =>
  rows.map((row) =>
    [...row].map((c) => (c === 'X' ? 'Black' : c === 'O' ? 'White' : null))
  );

const loadWorkEngine = async (): Promise<CalculateNextMove> => {
  const { url } = await prepareEngine(WORK_SPEC);
  const module = (await import(url)) as { calculateNextMove: CalculateNextMove };
  return module.calculateNextMove;
};

const think = async (forbiddenRuleEnabled: boolean) => {
  const board = parseBoard(FIVE_WITH_OVERLINE);
  const forbidden = computeForbiddenMatrix(board, 'Black', 'Playing', forbiddenRuleEnabled);
  const calculateNextMove = await loadWorkEngine();
  const move = calculateNextMove(parseBoard(FIVE_WITH_OVERLINE), forbidden, 'Black', {
    depth: 4,
    timeLimitMs: 300,
    forbiddenRuleEnabled,
  });
  assert.ok(move);
  return { board, forbidden, move };
};

test('禁じ手ありでは、五と長連が同時にできる手を打たない', async () => {
  const { forbidden, move } = await think(true);
  assert.equal(forbidden[7][6], true);
  assert.equal(forbidden[move.row][move.col], false);
});

test('禁じ手なしでは、五と長連が同時にできる手を勝ちとして打つ', async () => {
  const { board, move } = await think(false);
  board[move.row][move.col] = 'Black';
  assert.equal(checkWin(board, move, 'Black'), true);
});
