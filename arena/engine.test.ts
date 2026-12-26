// arena/engine.test.ts
// 作業ツリーのエンジンが、ルール上打てる手を返すことのテスト。

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkWin, computeForbiddenMatrix } from '../src/utils/gameLogic.ts';
import type { BoardState, Player } from '../src/types/game.ts';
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

/** (7, 6) へ黒が打つと、五にはならず六連になる局面 */
const OVERLINE_ONLY = [
  ...Array<string>(7).fill('...............'),
  '..OXXX.XXO.....',
  ...Array<string>(7).fill('...............'),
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

const think = async (
  forbiddenRuleEnabled: boolean,
  rows = FIVE_WITH_OVERLINE,
  player: Player = 'Black'
) => {
  const board = parseBoard(rows);
  const forbidden = computeForbiddenMatrix(board, player, 'Playing', forbiddenRuleEnabled);
  const calculateNextMove = await loadWorkEngine();
  const move = calculateNextMove(parseBoard(rows), forbidden, player, {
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
  assert.equal(checkWin(board, move, 'Black', false), true);
});

test('禁じ手なしでは、黒の六連を勝ちとし、AI も同じ条件で攻めと受けを読む', async () => {
  const board = parseBoard(OVERLINE_ONLY);
  const gap = { row: 7, col: 6 };
  board[gap.row][gap.col] = 'Black';
  assert.equal(checkWin(board, gap, 'Black', false), true);
  assert.equal(checkWin(board, gap, 'Black', true), false);

  assert.deepEqual((await think(false, OVERLINE_ONLY, 'Black')).move, gap);
  assert.deepEqual((await think(false, OVERLINE_ONLY, 'White')).move, gap);
  assert.notDeepEqual((await think(true, OVERLINE_ONLY, 'Black')).move, gap);
});
