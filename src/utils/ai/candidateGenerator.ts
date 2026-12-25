// src/utils/ai/candidateGenerator.ts
// 候補手の生成と着手順の決定を担うモジュール。
//
// 責務:
//   - Killer / History / Countermove の記録
//   - 候補手の生成・順位付け・絞り込み
//
// 注意:
//   - 着手は、マスの添字（下位 10 bit）と性質を表すビットを詰めた整数で表す。
//     性質は MOVE_CRITICAL / MOVE_REDUCIBLE、マスは moveSquare で取り出す。

import { AI_SCORES, CANDIDATE_CONFIG } from './constants';
import { scoreMove } from './evaluator';
import { EMPTY, type SearchBoard } from './searchBoard';
import {
  BLACK,
  NO_SQUARE,
  SQUARE_COUNT,
  opponentSide,
  type Side,
} from './square';

// ============================================================
// 着手の表現
// ============================================================

const SQUARE_MASK = 0x3ff;

/** 五・活四・四四・四三・三三を作るか防ぐ手 */
export const MOVE_CRITICAL = 1 << 10;

/** 静かな手のうち、優先して読む理由のないもの。深さを減らして読んでよい */
export const MOVE_REDUCIBLE = 1 << 11;

export const moveSquare = (move: number): number => move & SQUARE_MASK;

/** このスコア以上の手を MOVE_CRITICAL とする */
const CRITICAL_SCORE = AI_SCORES.DOUBLE_THREE;

// ============================================================
// 着手順の手がかり
// ============================================================

/**
 * 枝刈りを起こした手の記録。1 回の反復の間だけ使う。
 */
export class MoveHistory {
  /** killers[depth * 2] が最新、killers[depth * 2 + 1] が次点 */
  private readonly killers: Int16Array;
  /** scores[side][square]: 枝刈りへの貢献度 */
  private readonly scores = [
    new Int32Array(0),
    new Int32Array(SQUARE_COUNT),
    new Int32Array(SQUARE_COUNT),
  ] as const;
  /** counters[side][直前の相手の手]: それに対して枝刈りを起こした応手 */
  private readonly counters = [
    new Int16Array(0),
    new Int16Array(SQUARE_COUNT),
    new Int16Array(SQUARE_COUNT),
  ] as const;

  constructor(maxDepth: number) {
    this.killers = new Int16Array((maxDepth + 1) * 2);
  }

  /**
   * 枝刈りを起こした手を記録する。
   * 深い局面での枝刈りほど多くの読みを省くため、history は depth^2 で加点する。
   */
  recordCutoff(
    side: Side,
    depth: number,
    square: number,
    lastSquare: number
  ): void {
    const slot = depth * 2;
    if (this.killers[slot] !== square) {
      this.killers[slot + 1] = this.killers[slot];
      this.killers[slot] = square;
    }
    this.scores[side][square] += depth * depth;
    if (lastSquare !== NO_SQUARE) {
      this.counters[side][lastSquare] = square;
    }
  }

  killerAt(depth: number, index: 0 | 1): number {
    return this.killers[depth * 2 + index];
  }

  scoresOf(side: Side): Int32Array {
    return this.scores[side];
  }

  counterOf(side: Side, lastSquare: number): number {
    return this.counters[side][lastSquare];
  }
}

// ============================================================
// 順位付きの一覧
// ============================================================

/**
 * スコアの降順で並ぶ、上限つきの一覧。
 * 同点なら tieScores（渡された場合）の降順、さらにマスの昇順で並べる。
 */
class RankedSquares {
  count = 0;
  readonly squares: Int16Array;
  readonly scores: Float64Array;

  constructor(capacity: number) {
    this.squares = new Int16Array(capacity);
    this.scores = new Float64Array(capacity);
  }

  insert(
    square: number,
    score: number,
    limit: number,
    tieScores: Int32Array | null
  ): void {
    const { squares, scores } = this;
    let i = this.count;
    if (i === limit) {
      if (!this.precedes(square, score, i - 1, tieScores)) return;
      i--;
    } else {
      this.count++;
    }
    while (i > 0 && this.precedes(square, score, i - 1, tieScores)) {
      squares[i] = squares[i - 1];
      scores[i] = scores[i - 1];
      i--;
    }
    squares[i] = square;
    scores[i] = score;
  }

  private precedes(
    square: number,
    score: number,
    index: number,
    tieScores: Int32Array | null
  ): boolean {
    const other = this.scores[index];
    if (score !== other) return score > other;
    const otherSquare = this.squares[index];
    if (tieScores !== null && tieScores[square] !== tieScores[otherSquare]) {
      return tieScores[square] > tieScores[otherSquare];
    }
    return square < otherSquare;
  }
}

// 生成のたびに使い回す作業領域。結果は out へ書き出すため、再帰をまたいで参照しない。
const critical = new RankedSquares(SQUARE_COUNT);
const killers = new RankedSquares(2);
const quiet = new RankedSquares(CANDIDATE_CONFIG.ROOT_MAX_CANDIDATES);

// ============================================================
// 候補手の生成
// ============================================================

/**
 * 候補手を有望な順に out へ書き込み、その数を返す。
 *
 * 並びは、置換表の手 → 五・四・三の複合に関わる手 → countermove → killer → 静かな手。
 * rootForbidden は root だけで渡し、打てないマス（値が 1）を除く。
 */
export const generateMoves = (
  board: SearchBoard,
  side: Side,
  history: MoveHistory,
  forbiddenRuleEnabled: boolean,
  depth: number,
  lastSquare: number,
  ttSquare: number,
  out: Int32Array,
  rootForbidden: Uint8Array | null = null
): number => {
  const { cells, candidates, candidateCount } = board;
  const opponent = opponentSide(side);
  const ownPatterns = board.patterns[side];
  const oppPatterns = board.patterns[opponent];
  const nearStones = board.nearStones[side];
  const historyScores = history.scoresOf(side);
  const counterSquare = history.counterOf(side, lastSquare);
  const killer0 = history.killerAt(depth, 0);
  const killer1 = history.killerAt(depth, 1);
  const filterForbidden = side === BLACK && forbiddenRuleEnabled;
  const quietLimit =
    rootForbidden !== null
      ? CANDIDATE_CONFIG.ROOT_MAX_CANDIDATES
      : CANDIDATE_CONFIG.DEFAULT_MAX_CANDIDATES;

  critical.count = 0;
  killers.count = 0;
  quiet.count = 0;
  let ttScore = -1;
  let hasCounter = false;

  for (let i = 0; i < candidateCount; i++) {
    const square = candidates[i];
    if (cells[square] !== EMPTY) continue;
    if (rootForbidden !== null && rootForbidden[square] !== 0) continue;

    const score = scoreMove(
      ownPatterns[square],
      oppPatterns[square],
      square,
      nearStones[square]
    );
    const isCritical = score >= CRITICAL_SCORE;
    // 三三・四四・長連の形は必ず CRITICAL になるため、それ以外の手は判定を省く。
    if (isCritical && filterForbidden && board.isForbidden(square)) continue;

    if (square === ttSquare) {
      ttScore = score;
    } else if (isCritical) {
      critical.insert(square, score, SQUARE_COUNT, null);
    } else if (square === counterSquare) {
      hasCounter = true;
    } else if (square === killer0 || square === killer1) {
      killers.insert(square, score, 2, null);
    } else if (
      quiet.count === 0 ||
      score >= quiet.scores[0] - CANDIDATE_CONFIG.QUIET_SCORE_MARGIN
    ) {
      quiet.insert(square, score, quietLimit, historyScores);
    }
  }

  // 五を作れる手、なければ相手の五を防ぐ手があるなら、他の手は読まない。
  const topScore = Math.max(
    ttScore,
    critical.count > 0 ? critical.scores[0] : -1
  );
  if (topScore >= AI_SCORES.DEFEND_WIN) {
    const count =
      collectFiveMoves(board, side, AI_SCORES.WIN, ttSquare, ttScore, out) ||
      collectFiveMoves(
        board,
        opponent,
        AI_SCORES.DEFEND_WIN,
        ttSquare,
        ttScore,
        out
      );
    if (count > 0) return count;
  }

  const hasCritical = critical.count > 0;
  const limit =
    rootForbidden !== null
      ? CANDIDATE_CONFIG.ROOT_MAX_CANDIDATES
      : hasCritical
        ? CANDIDATE_CONFIG.TACTICAL_MAX_CANDIDATES
        : CANDIDATE_CONFIG.DEFAULT_MAX_CANDIDATES;

  // 置換表の手と CRITICAL の手は、上限を超えても残す。
  let count = 0;
  if (ttScore >= 0) {
    out[count++] = ttSquare | (ttScore >= CRITICAL_SCORE ? MOVE_CRITICAL : 0);
  }
  for (let i = 0; i < critical.count; i++) {
    out[count++] = critical.squares[i] | MOVE_CRITICAL;
  }
  if (hasCounter && count < limit) {
    out[count++] = counterSquare;
  }
  for (let i = 0; i < killers.count && count < limit; i++) {
    out[count++] = killers.squares[i];
  }
  const quietFloor =
    quiet.scores[0] - CANDIDATE_CONFIG.QUIET_SCORE_MARGIN;
  for (let i = 0; i < quiet.count && count < limit; i++) {
    const score = quiet.scores[i];
    if (score < quietFloor) break;
    out[count++] =
      quiet.squares[i] | (score < AI_SCORES.CLOSED_FOUR ? MOVE_REDUCIBLE : 0);
  }
  return count;
};

/**
 * 置換表の手と CRITICAL の手のうち、winner が打てば勝ちになるマスを out へ書き込む。
 *
 * スコアは黒の長連も五として扱うため、実際に勝ちになるかを盤面で確かめる。
 */
const collectFiveMoves = (
  board: SearchBoard,
  winner: Side,
  minScore: number,
  ttSquare: number,
  ttScore: number,
  out: Int32Array
): number => {
  let count = 0;
  if (ttScore >= minScore && board.isWinningMove(ttSquare, winner)) {
    out[count++] = ttSquare | MOVE_CRITICAL;
  }
  for (let i = 0; i < critical.count; i++) {
    if (critical.scores[i] < minScore) break;
    const square = critical.squares[i];
    if (board.isWinningMove(square, winner)) {
      out[count++] = square | MOVE_CRITICAL;
    }
  }
  return count;
};