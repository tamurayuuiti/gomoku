// src/utils/ai/evaluator.ts
// 1 方向の形の判定と、着手順を決めるための 1 手単位の評価を担うモジュール。
//
// 責務:
//   - 3 進整数で表したラインの形の判定（テーブル参照）
//   - 着手の価値の算出（scoreMove）
//
// 注意:
//   - 盤面全体の評価は boardEvaluator.ts が担い、スコア体系は異なる。

import { BOARD_SIZE } from '@/utils/gameLogic';
import { AI_CONFIG, AI_SCORES, EVAL_CONFIG } from './constants';
import { SQUARE_COUNT, toSquare } from './square';

// ============================================================
// ラインの符号化
// ============================================================

/**
 * 各ライン位置の 3 進重み。POSITION_WEIGHT[i] = 3^i。
 * ラインコードは code = d[0]*3^0 + d[1]*3^1 + ... + d[8]*3^8 で構成される。
 * d[i] の取りうる値: 0 = 空マス, 1 = 視点プレイヤーの石, 2 = 相手石または盤外。
 */
export const POSITION_WEIGHT: readonly number[] = [
  1, 3, 9, 27, 81, 243, 729, 2187, 6561,
];

/** ラインコードの全パターン数（= 3^9） */
export const LINE_CODE_SPACE = 19683;

/** 中心セル（index 4）の 3 進重み */
export const CENTER_WEIGHT = POSITION_WEIGHT[4];

// ============================================================
// 形の判定
// ============================================================

/** 1 方向の形の種別 */
export const PATTERN_INDEX = {
  WIN: 0,
  OPEN_FOUR: 1,
  CLOSED_FOUR: 2,
  OPEN_THREE: 3,
  CLOSED_THREE: 4,
  OPEN_TWO: 5,
  CLOSED_TWO: 6,
  SINGLE: 7,
} as const;

/**
 * テーブル生成専用のパターン判定。
 * 9 文字ライン文字列を受け取り、PATTERN_INDEX のインデックス値（0〜7）を返す。
 * 判定ロジック・優先順位は従来のパターン検出と完全に一致する。
 */
const detectPatternForTable = (s: string): number => {
  if (s.includes('11111')) return PATTERN_INDEX.WIN;
  if (s.includes('011110')) return PATTERN_INDEX.OPEN_FOUR;
  if (
    s.includes('011112') ||
    s.includes('211110') ||
    s.includes('10111') ||
    s.includes('11011') ||
    s.includes('11101')
  ) {
    return PATTERN_INDEX.CLOSED_FOUR;
  }
  if (
    s.includes('011100') ||
    s.includes('001110') ||
    s.includes('010110') ||
    s.includes('011010')
  ) {
    return PATTERN_INDEX.OPEN_THREE;
  }
  if (
    s.includes('001112') ||
    s.includes('211100') ||
    s.includes('010112') ||
    s.includes('211010') ||
    s.includes('011012') ||
    s.includes('210110') ||
    s.includes('10011') ||
    s.includes('11001') ||
    s.includes('10101')
  ) {
    return PATTERN_INDEX.CLOSED_THREE;
  }
  if (
    s.includes('001100') ||
    s.includes('011000') ||
    s.includes('000110') ||
    s.includes('010100') ||
    s.includes('001010') ||
    s.includes('010010')
  ) {
    return PATTERN_INDEX.OPEN_TWO;
  }
  if (
    s.includes('000112') ||
    s.includes('211000') ||
    s.includes('001012') ||
    s.includes('210100') ||
    s.includes('010012') ||
    s.includes('210010') ||
    s.includes('10001')
  ) {
    return PATTERN_INDEX.CLOSED_TWO;
  }
  return PATTERN_INDEX.SINGLE;
};

/**
 * 3 進エンコードされた 9 セルライン → パターン種別インデックスの変換テーブル。
 * 19,683 エントリ。モジュールロード時に 1 回だけ生成される。
 *
 * PATTERN_TABLE[code] でパターン種別インデックス（0〜7）を直接取得できる。
 */
export const PATTERN_TABLE: Uint8Array = (() => {
  const table = new Uint8Array(LINE_CODE_SPACE);
  for (let code = 0; code < LINE_CODE_SPACE; code++) {
    let temp = code;
    let s = '';
    for (let i = 0; i < 9; i++) {
      s += String(temp % 3);
      temp = Math.floor(temp / 3);
    }
    table[code] = detectPatternForTable(s);
  }
  return table;
})();

// ============================================================
// 形の個数
// ============================================================

/**
 * 形の個数を種別ごとに 3 bit ずつ詰めた整数（packed）の、下位 12 bit を取り出すマスク。
 *
 * 下位 12 bit には五・活四・四・活三、上位 12 bit には三・活二・二・単独の個数が入る。
 * 4096 要素の表を上位と下位で 1 回ずつ引けば、形の個数だけで決まる値が得られる。
 */
export const PACKED_LOW_MASK = 0xfff;
export const PACKED_HIGH_SHIFT = 12;
export const PACKED_HALF_SPACE = 4096;

/** packed から、指定した種別の個数を取り出す */
export const countInPacked = (packed: number, pattern: number): number =>
  (packed >> (pattern * 3)) & 0x7;

/**
 * packed の下位・上位それぞれについて、種別ごとの値と個数の積和を表にする。
 * values の並びは PATTERN_INDEX と対応する。
 */
export const buildPackedSumTables = (
  values: readonly number[]
): { low: Int32Array; high: Int32Array } => {
  const low = new Int32Array(PACKED_HALF_SPACE);
  const high = new Int32Array(PACKED_HALF_SPACE);
  for (let half = 0; half < PACKED_HALF_SPACE; half++) {
    for (let i = 0; i < 4; i++) {
      low[half] += countInPacked(half, i) * values[i];
      high[half] += countInPacked(half, i) * values[i + 4];
    }
  }
  return { low, high };
};

// ============================================================
// 着手の価値
// ============================================================

/**
 * 即時評価の対象になる形のスコア。該当しなければ 0。
 * 五のスコアは、自分の形なら WIN、相手の形を防ぐ手なら DEFEND_WIN になる。
 */
const buildUrgentTable = (fiveScore: number): Int32Array => {
  const table = new Int32Array(PACKED_HALF_SPACE);
  for (let low = 0; low < PACKED_HALF_SPACE; low++) {
    const closedFour = countInPacked(low, PATTERN_INDEX.CLOSED_FOUR);
    const openThree = countInPacked(low, PATTERN_INDEX.OPEN_THREE);
    if (countInPacked(low, PATTERN_INDEX.WIN) > 0) {
      table[low] = fiveScore;
    } else if (countInPacked(low, PATTERN_INDEX.OPEN_FOUR) > 0) {
      table[low] = AI_SCORES.OPEN_FOUR;
    } else if (closedFour >= 2) {
      table[low] = AI_SCORES.DOUBLE_FOUR;
    } else if (closedFour >= 1 && openThree >= 1) {
      table[low] = AI_SCORES.FOUR_THREE;
    } else if (openThree >= 2) {
      table[low] = AI_SCORES.DOUBLE_THREE;
    }
  }
  return table;
};

const ATTACK_URGENT = buildUrgentTable(AI_SCORES.WIN);
const DEFENSE_URGENT = buildUrgentTable(AI_SCORES.DEFEND_WIN);

/** 通常評価での形ごとの価値。五・活四は即時評価で扱うため 0 とする */
const PATTERN_SCORES = [
  0,
  0,
  AI_SCORES.CLOSED_FOUR,
  AI_SCORES.OPEN_THREE,
  AI_SCORES.CLOSED_THREE,
  AI_SCORES.OPEN_TWO,
  AI_SCORES.CLOSED_TWO,
];
const ATTACK_SUMS = buildPackedSumTables([...PATTERN_SCORES, AI_SCORES.SINGLE]);
const DEFENSE_SUMS = buildPackedSumTables([...PATTERN_SCORES, 0]);

/**
 * 中央近接ボーナス。二次減衰で盤の中心に最大、隅で 0 になる。
 * 素点が異なる候補どうしの順位は逆転させない。
 */
const POSITION_BONUS = new Float64Array(SQUARE_COUNT);
{
  const center = (BOARD_SIZE - 1) / 2;
  const maxDistance = Math.sqrt(2) * center;
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      const distance = Math.sqrt((row - center) ** 2 + (col - center) ** 2);
      POSITION_BONUS[toSquare(row, col)] =
        (1 - distance / maxDistance) ** 2 * EVAL_CONFIG.POSITION_BONUS_MAX;
    }
  }
}

/** 近くにある自石の数（0〜16）→ 形状ボーナス */
const SHAPE_BONUS = new Float64Array(17);
{
  let bonus = 0;
  for (let count = 1; count < SHAPE_BONUS.length; count++) {
    bonus += EVAL_CONFIG.SHAPE_BONUS_PER_STONE;
    SHAPE_BONUS[count] = Math.min(bonus, EVAL_CONFIG.SHAPE_MAX_BONUS);
  }
}

/**
 * 空マス square へ打つ手の価値を返す。
 *
 * ownPacked / oppPacked は、そのマスへ自分・相手が打ったときにできる形の個数。
 * 自分が打つと相手の形はすべて消えるため、相手の形の価値をそのまま守りの価値とする。
 * nearOwnStones は、4 方向の距離 2 以内にある自石の数。
 */
export const scoreMove = (
  ownPacked: number,
  oppPacked: number,
  square: number,
  nearOwnStones: number
): number => {
  const ownLow = ownPacked & PACKED_LOW_MASK;
  const oppLow = oppPacked & PACKED_LOW_MASK;
  const attack = ATTACK_URGENT[ownLow];
  const defense = DEFENSE_URGENT[oppLow];

  if ((attack | defense) !== 0) {
    let urgent: number = AI_SCORES.DOUBLE_THREE;
    if (attack === AI_SCORES.WIN || defense === AI_SCORES.DEFEND_WIN) {
      urgent = Math.max(attack, defense);
    } else if (attack > AI_SCORES.DOUBLE_THREE) {
      urgent = attack;
    } else if (defense > AI_SCORES.DOUBLE_THREE) {
      urgent = defense;
    }
    return urgent + POSITION_BONUS[square];
  }

  const attackSum =
    ATTACK_SUMS.low[ownLow] + ATTACK_SUMS.high[ownPacked >> PACKED_HIGH_SHIFT];
  const defenseSum =
    DEFENSE_SUMS.low[oppLow] + DEFENSE_SUMS.high[oppPacked >> PACKED_HIGH_SHIFT];
  return (
    attackSum * AI_CONFIG.ATTACK_WEIGHT +
    defenseSum +
    POSITION_BONUS[square] +
    SHAPE_BONUS[nearOwnStones]
  );
};