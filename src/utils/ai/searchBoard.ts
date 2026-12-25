// src/utils/ai/searchBoard.ts
// 探索専用の盤面を管理するモジュール。
//
// 責務:
//   - 石の配置、各マスにできる形、候補マス、局面の識別番号の一括管理
//   - 着手（place）と復元（undo）に伴う差分更新
//   - 盤面だけで決まる判定（五の完成・禁じ手）
//
// 注意:
//   - マスは square.ts の添字で表し、盤の外側の余白には OFF を入れておく。
//   - 形の情報は空マスについてだけ更新する。石のあるマスの情報は着手時の値のまま残り、
//     undo は必ず着手と逆の順に呼ぶため、空マスへ戻った時点で正しい値になる。
//   - 評価値の計算は evaluator.ts / boardEvaluator.ts が担う。

import type { BoardState, Player } from '@/types/game';
import {
  BOARD_SIZE,
  DIRECTIONS,
  LINE_PATTERN_LENGTH,
  countFoursInLine,
  countOpenThreesInLine,
} from '@/utils/gameLogic';
import { AI_CONFIG } from './constants';
import {
  CENTER_WEIGHT,
  LINE_CODE_SPACE,
  PATTERN_TABLE,
  POSITION_WEIGHT,
} from './evaluator';
import {
  BLACK,
  SQUARE_COUNT,
  STRIDE,
  WHITE,
  opponentSide,
  toSide,
  toSquare,
  type Side,
} from './square';
import { ZOBRIST_HIGH, ZOBRIST_LOW } from './zobrist';

// ============================================================
// マスの状態と隣接関係
// ============================================================

/** 空マス。石のあるマスは BLACK / WHITE の値を持つ */
export const EMPTY = 0;

/** 盤外 */
const OFF = 3;

/** 4 方向の隣のマスへの差。並びは DIRECTIONS と対応する */
export const STEPS = DIRECTIONS.map(([dRow, dCol]) => dRow * STRIDE + dCol);

/** 候補マスとする範囲（SEARCH_RANGE 以内）への差 */
const NEIGHBOR_OFFSETS: readonly number[] = (() => {
  const range = AI_CONFIG.SEARCH_RANGE;
  const offsets: number[] = [];
  for (let dr = -range; dr <= range; dr++) {
    for (let dc = -range; dc <= range; dc++) {
      if (dr !== 0 || dc !== 0) offsets.push(dr * STRIDE + dc);
    }
  }
  return offsets;
})();

// ============================================================
// 形の集計
// ============================================================

/**
 * 空マスを中心とするラインコード → そこへ自石を置いてできる形。
 *
 * 形の種別ごとに 3 bit を割り当て、該当する位置に 1 を立てた整数で表す。
 * 4 方向ぶんを足すと、種別ごとの個数（0〜4）になる。
 */
const PATTERN_BITS: Int32Array = (() => {
  const bits = new Int32Array(LINE_CODE_SPACE);
  for (let code = 0; code + CENTER_WEIGHT < LINE_CODE_SPACE; code++) {
    bits[code] = 1 << (PATTERN_TABLE[code + CENTER_WEIGHT] * 3);
  }
  return bits;
})();

/** 石のない盤面の、各マス・各方向のラインコード。盤外だけが 2 になる */
const EMPTY_BOARD_CODES: Uint16Array = (() => {
  const codes = new Uint16Array(SQUARE_COUNT * 4);
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      DIRECTIONS.forEach(([dRow, dCol], d) => {
        let code = 0;
        for (let i = -4; i <= 4; i++) {
          const r = row + dRow * i;
          const c = col + dCol * i;
          const inside = r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE;
          if (!inside) code += 2 * POSITION_WEIGHT[i + 4];
        }
        codes[toSquare(row, col) * 4 + d] = code;
      });
    }
  }
  return codes;
})();

// ============================================================
// 黒の 1 方向の判定
// ============================================================

/** 判定済みを表す。0 は未計算 */
const LINE_KNOWN = 1;
const LINE_OVERLINE = 2;
const LINE_FIVE = 4;
const LINE_FOUR = 8;
const LINE_OPEN_THREE = 16;

/** 両端のマスの重み。1 番目は 3^0、11 番目は 3^10 */
const FAR_END_WEIGHT = 59049;

/**
 * 中心へ黒石を置いたときの 11 マスの並び → 長連・五・四・活三の有無。
 * 使われた並びから順に計算して保存する。
 */
const blackLineTable = new Uint8Array(FAR_END_WEIGHT * 3);

const computeBlackLine = (code: number): number => {
  const center = (LINE_PATTERN_LENGTH - 1) / 2;
  const line: (Player | null | undefined)[] = [];
  let rest = code;
  for (let i = 0; i < LINE_PATTERN_LENGTH; i++) {
    const digit = rest % 3;
    rest = Math.floor(rest / 3);
    line.push(
      i === center || digit === 1 ? 'Black' : digit === 0 ? null : 'White'
    );
  }

  let run = 1;
  for (let i = center - 1; line[i] === 'Black'; i--) run++;
  for (let i = center + 1; line[i] === 'Black'; i++) run++;

  let flags = LINE_KNOWN;
  if (run > 5) flags |= LINE_OVERLINE;
  if (run === 5) flags |= LINE_FIVE;
  if (countFoursInLine(line, 'Black') > 0) flags |= LINE_FOUR;
  if (countOpenThreesInLine(line, 'Black') > 0) flags |= LINE_OPEN_THREE;
  return flags;
};

// ============================================================
// 探索用の盤面
// ============================================================

export class SearchBoard {
  /** 各マスの状態（EMPTY / BLACK / WHITE / OFF） */
  readonly cells = new Uint8Array(SQUARE_COUNT).fill(OFF);

  /**
   * patterns[side][square]: 空マスへ side が打ったときにできる形の個数。
   * 種別ごとに 3 bit で、並びは evaluator.ts の PATTERN_INDEX と対応する。
   */
  readonly patterns: readonly [Int32Array, Int32Array, Int32Array];

  /** nearStones[side][square]: 4 方向の距離 2 以内にある side の石の数 */
  readonly nearStones: readonly [Uint8Array, Uint8Array, Uint8Array];

  /**
   * 候補マス（石から SEARCH_RANGE 以内）の一覧。先頭 candidateCount 個が有効。
   * 石が置かれたマスも残るため、使う側で cells が EMPTY かを確かめる。
   */
  readonly candidates = new Int16Array(BOARD_SIZE * BOARD_SIZE);
  candidateCount = 0;

  /** 局面の識別番号（64 bit を上位と下位に分けて持つ） */
  hashHigh = 0;
  hashLow = 0;

  /** codes[side][square * 4 + 方向]: side から見たラインコード */
  private readonly codes: readonly [Uint16Array, Uint16Array, Uint16Array];

  /** SEARCH_RANGE 以内にある石の数 */
  private readonly neighborCount = new Uint8Array(SQUARE_COUNT);

  /** 黒の禁じ手ルールが有効か */
  private readonly forbiddenRuleEnabled: boolean;

  constructor(board: BoardState, forbiddenRuleEnabled: boolean) {
    this.forbiddenRuleEnabled = forbiddenRuleEnabled;
    const none16 = new Uint16Array(0);
    this.codes = [none16, EMPTY_BOARD_CODES.slice(), EMPTY_BOARD_CODES.slice()];
    this.patterns = [
      new Int32Array(0),
      new Int32Array(SQUARE_COUNT),
      new Int32Array(SQUARE_COUNT),
    ];
    this.nearStones = [
      new Uint8Array(0),
      new Uint8Array(SQUARE_COUNT),
      new Uint8Array(SQUARE_COUNT),
    ];

    for (let row = 0; row < BOARD_SIZE; row++) {
      for (let col = 0; col < BOARD_SIZE; col++) {
        const square = toSquare(row, col);
        this.cells[square] = EMPTY;
        let packed = 0;
        for (let d = 0; d < 4; d++) {
          packed += PATTERN_BITS[EMPTY_BOARD_CODES[square * 4 + d]];
        }
        this.patterns[BLACK][square] = packed;
        this.patterns[WHITE][square] = packed;
      }
    }

    for (let row = 0; row < BOARD_SIZE; row++) {
      for (let col = 0; col < BOARD_SIZE; col++) {
        const cell = board[row][col];
        if (cell !== null) this.place(toSquare(row, col), toSide(cell));
      }
    }
  }

  // ----------------------------------------------------------
  // 着手・復元
  // ----------------------------------------------------------

  /** 空マス square へ side の石を置く */
  place(square: number, side: Side): void {
    const { cells, neighborCount, candidates } = this;

    this.updateLines(square, side, 1);
    cells[square] = side;

    let count = this.candidateCount;
    for (let i = 0; i < NEIGHBOR_OFFSETS.length; i++) {
      const target = square + NEIGHBOR_OFFSETS[i];
      if (cells[target] === OFF) continue;
      if (neighborCount[target]++ === 0) candidates[count++] = target;
    }
    this.candidateCount = count;

    this.toggleHash(square, side);
  }

  /** 直前に place した square の石を取り除く */
  undo(square: number, side: Side): void {
    const { cells, neighborCount } = this;

    this.toggleHash(square, side);

    // 直前の place で加わった候補は一覧の末尾に並んでいるため、個数を減らせば外れる。
    let count = this.candidateCount;
    for (let i = 0; i < NEIGHBOR_OFFSETS.length; i++) {
      const target = square + NEIGHBOR_OFFSETS[i];
      if (cells[target] === OFF) continue;
      if (--neighborCount[target] === 0) count--;
    }
    this.candidateCount = count;

    cells[square] = EMPTY;
    this.updateLines(square, side, -1);
  }

  /**
   * square の石の増減（sign = 1 / -1）を、同じ直線上の距離 4 以内の空マスへ反映する。
   */
  private updateLines(square: number, side: Side, sign: 1 | -1): void {
    const opponent = opponentSide(side);
    const cells = this.cells;
    const ownCodes = this.codes[side];
    const oppCodes = this.codes[opponent];
    const ownPatterns = this.patterns[side];
    const oppPatterns = this.patterns[opponent];
    const ownNear = this.nearStones[side];

    for (let d = 0; d < 4; d++) {
      const step = STEPS[d];
      for (let offset = -4; offset <= 4; offset++) {
        const target = square + offset * step;
        if (offset === 0 || cells[target] !== EMPTY) continue;

        // target から見て、石は反対側の -offset の位置にある。
        const weight = POSITION_WEIGHT[4 - offset] * sign;
        const index = target * 4 + d;

        const ownBefore = ownCodes[index];
        const ownAfter = ownBefore + weight;
        ownCodes[index] = ownAfter;
        ownPatterns[target] += PATTERN_BITS[ownAfter] - PATTERN_BITS[ownBefore];

        const oppBefore = oppCodes[index];
        const oppAfter = oppBefore + 2 * weight;
        oppCodes[index] = oppAfter;
        oppPatterns[target] += PATTERN_BITS[oppAfter] - PATTERN_BITS[oppBefore];

        if (offset >= -2 && offset <= 2) ownNear[target] += sign;
      }
    }
  }

  private toggleHash(square: number, side: Side): void {
    const index = square * 2 + side - 1;
    this.hashHigh ^= ZOBRIST_HIGH[index];
    this.hashLow ^= ZOBRIST_LOW[index];
  }

  // ----------------------------------------------------------
  // 判定
  // ----------------------------------------------------------

  /**
   * 空マス square へ side が打つと勝ちになるかを返す。
   * 禁じ手ルールが有効なら、黒は五と長連が同時にできる手を打てない（checkForbiddenMove と一致）。
   */
  isWinningMove(square: number, side: Side): boolean {
    // PATTERN_INDEX.WIN の個数。黒は長連を除く必要がある。
    if ((this.patterns[side][square] & 0x7) === 0) return false;
    if (side === WHITE) return true;
    let all = 0;
    for (let d = 0; d < 4; d++) all |= this.blackLineAt(square, d);
    if (this.forbiddenRuleEnabled && (all & LINE_OVERLINE) !== 0) return false;
    return (all & LINE_FIVE) !== 0;
  }

  /** 空マス square が黒の禁じ手になるかを返す。結果は checkForbiddenMove と一致する */
  isForbidden(square: number): boolean {
    let all = 0;
    let fours = 0;
    let openThrees = 0;
    for (let d = 0; d < 4; d++) {
      const line = this.blackLineAt(square, d);
      all |= line;
      if ((line & LINE_FOUR) !== 0) fours++;
      if ((line & LINE_OPEN_THREE) !== 0) openThrees++;
    }
    if ((all & LINE_OVERLINE) !== 0) return true;
    if ((all & LINE_FIVE) !== 0) return false;
    return fours >= 2 || openThrees >= 2;
  }

  private blackLineAt(square: number, d: number): number {
    const step = STEPS[d];
    const code =
      this.blackDigit(square - 5 * step) +
      this.codes[BLACK][square * 4 + d] * 3 +
      this.blackDigit(square + 5 * step) * FAR_END_WEIGHT;
    let line = blackLineTable[code];
    if (line === 0) {
      line = computeBlackLine(code);
      blackLineTable[code] = line;
    }
    return line;
  }

  private blackDigit(square: number): number {
    const cell = this.cells[square];
    return cell === EMPTY ? 0 : cell === BLACK ? 1 : 2;
  }
}
