// arena/referee.ts
// 1 局の進行と勝敗判定を担うモジュール。
//
// 責務:
//   - 2 つのエンジンへ交互に着手を求め、終局まで進行する
//   - 反則・例外を敗北として記録する
//   - エンジンごとの思考時間を集計する
//
// 注意:
//   - 勝敗と禁じ手は、どの版の対局でも作業ツリーの gameLogic.ts で判定する。

import {
  BOARD_SIZE,
  checkWin,
  computeForbiddenMatrix,
  createEmptyBoard,
} from '../src/utils/gameLogic.ts';
import type { Player, Position } from '@/types/game';
import { colorAt } from './openings.ts';
import type {
  CalculateNextMove,
  GameEndReason,
  GameResult,
  Opening,
  PairRequest,
  PairResult,
  Side,
  ThinkLimit,
  ThinkTime,
} from './types.ts';

/** 制限時間の超過とみなすまでの許容幅 [ms] */
const OVERRUN_TOLERANCE_MS = 100;

export interface GameConfig {
  engines: Record<Side, CalculateNextMove>;
  limit: ThinkLimit;
  useForbiddenRule: boolean;
}

const createThinkTime = (): ThinkTime => ({
  moves: 0,
  totalMs: 0,
  maxMs: 0,
  overruns: 0,
});

const opponentOf = (side: Side): Side =>
  side === 'candidate' ? 'base' : 'candidate';

export const playGame = (
  config: GameConfig,
  opening: Opening,
  candidateColor: Player
): GameResult => {
  const { engines, limit, useForbiddenRule } = config;
  const board = createEmptyBoard();
  const moves: Position[] = [...opening];
  const thinkTime = {
    candidate: createThinkTime(),
    base: createThinkTime(),
  };

  opening.forEach(({ row, col }, i) => {
    board[row][col] = colorAt(i);
  });

  const finish = (
    winner: Side | null,
    reason: GameEndReason,
    detail: string | null = null
  ): GameResult => ({ candidateColor, winner, reason, detail, moves, thinkTime });

  while (moves.length < BOARD_SIZE * BOARD_SIZE) {
    const player = colorAt(moves.length);
    const side: Side = player === candidateColor ? 'candidate' : 'base';
    const forbidden = computeForbiddenMatrix(
      board,
      player,
      'Playing',
      useForbiddenRule
    );
    const hasLegalMove = board.some((cells, r) =>
      cells.some((cell, c) => cell === null && !forbidden[r][c])
    );
    if (!hasLegalMove) return finish(null, 'draw');

    // エンジンによる書き換えが審判側の盤面へ波及しないよう、複製を渡す。
    const start = performance.now();
    let move: Position | null;
    try {
      move = engines[side](
        board.map((cells) => [...cells]),
        forbidden.map((cells) => [...cells]),
        player,
        { forbiddenRuleEnabled: useForbiddenRule, ...limit }
      );
    } catch (err) {
      const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
      return finish(opponentOf(side), 'exception', detail);
    }
    const elapsed = performance.now() - start;

    const time = thinkTime[side];
    time.moves++;
    time.totalMs += elapsed;
    time.maxMs = Math.max(time.maxMs, elapsed);
    if (elapsed > limit.timeLimitMs + OVERRUN_TOLERANCE_MS) time.overruns++;

    if (!move) return finish(opponentOf(side), 'no-move');

    const { row, col } = move;
    if (board[row]?.[col] !== null || forbidden[row][col]) {
      return finish(opponentOf(side), 'illegal-move', `${player} (${row}, ${col})`);
    }

    board[row][col] = player;
    moves.push({ row, col });
    if (checkWin(board, { row, col }, player, useForbiddenRule)) return finish(side, 'five');
  }

  return finish(null, 'draw');
};

/** 同じ開局を、candidate の先後を入れ替えて 2 局行う */
export const playPair = (
  config: GameConfig,
  { index, opening }: PairRequest
): PairResult => ({
  index,
  opening,
  games: [
    playGame(config, opening, 'Black'),
    playGame(config, opening, 'White'),
  ],
});
