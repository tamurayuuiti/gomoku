// arena/referee.test.ts
// 1 局の進行と勝敗判定のテスト。

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playGame, playPair, type GameConfig } from './referee.ts';
import type { CalculateNextMove, Opening } from './types.ts';

const OPENING: Opening = [{ row: 7, col: 7 }, { row: 0, col: 0 }];

/** 指定した行の空きマスへ左から順に置くエンジン */
const fillRow = (row: number): CalculateNextMove => (board) => {
  const col = board[row].indexOf(null);
  return col < 0 ? null : { row, col };
};

const configOf = (
  candidate: CalculateNextMove,
  base: CalculateNextMove
): GameConfig => ({
  engines: { candidate, base },
  limit: { depth: 1, timeLimitMs: 1000 },
  useForbiddenRule: true,
});

test('先に五連を作った側の勝ちとし、先後を入れ替えて 2 局行う', () => {
  const pair = playPair(configOf(fillRow(3), fillRow(12)), { index: 0, opening: OPENING });
  const [asBlack, asWhite] = pair.games;
  assert.equal(asBlack.winner, 'candidate');
  assert.equal(asBlack.reason, 'five');
  // 手番は黒からなので、後手の candidate は先に五連を作られる。
  assert.equal(asWhite.candidateColor, 'White');
  assert.equal(asWhite.winner, 'base');
});

test('石のある場所と盤外への着手を敗北にする', () => {
  const occupied = playGame(configOf(() => ({ row: 7, col: 7 }), fillRow(3)), OPENING, 'Black');
  assert.equal(occupied.winner, 'base');
  assert.equal(occupied.reason, 'illegal-move');

  const outside = playGame(configOf(() => ({ row: 15, col: 0 }), fillRow(3)), OPENING, 'Black');
  assert.equal(outside.reason, 'illegal-move');
});

test('黒の禁じ手を敗北にし、ルールなしなら認める', () => {
  // 黒が (7,7) に打つと三三になる配置。
  const opening: Opening = [
    { row: 7, col: 5 }, { row: 2, col: 2 },
    { row: 7, col: 6 }, { row: 12, col: 12 },
    { row: 5, col: 7 }, { row: 2, col: 12 },
    { row: 6, col: 7 }, { row: 12, col: 3 },
  ];
  const doubleThree: CalculateNextMove = (board) =>
    board[7][7] === null ? { row: 7, col: 7 } : null;
  const config = configOf(doubleThree, fillRow(0));

  assert.equal(playGame(config, opening, 'Black').reason, 'illegal-move');
  const free = playGame({ ...config, useForbiddenRule: false }, opening, 'Black');
  assert.equal(free.reason, 'no-move');
});

test('例外と着手なしを、原因の分かる敗北として記録する', () => {
  const broken: CalculateNextMove = () => {
    throw new Error('探索に失敗');
  };
  const failed = playGame(configOf(broken, fillRow(3)), OPENING, 'Black');
  assert.equal(failed.winner, 'base');
  assert.equal(failed.reason, 'exception');
  assert.match(failed.detail ?? '', /探索に失敗/);

  const silent = playGame(configOf(() => null, fillRow(3)), OPENING, 'Black');
  assert.equal(silent.reason, 'no-move');
});

test('エンジンが盤面を書き換えても、審判側の盤面に影響しない', () => {
  const vandal: CalculateNextMove = (board) => {
    const move = fillRow(3)(board, [], 'Black');
    board.forEach((cells) => cells.fill('White'));
    return move;
  };
  assert.equal(playGame(configOf(vandal, fillRow(12)), OPENING, 'Black').winner, 'candidate');
});
