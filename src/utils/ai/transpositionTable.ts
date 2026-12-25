// src/utils/ai/transpositionTable.ts
// Transposition Table（置換表）の管理モジュール。
//
// 責務:
//   - 探索済み局面の検索・保存
//   - 置換戦略（Depth Preferred）
//   - 最善手の提供（着手順の決定用）
//   - 探索診断用の統計情報提供
//
// 注意:
//   - 思考単位（calculateNextMove 呼び出し単位）で新規インスタンスを生成する。
//   - 反復深化の各深さで同じインスタンスを共有し、浅い探索結果を深い探索で活用する。
//   - スコアは、その局面で次に打つ側から見た値で保存する。
//   - 勝敗が証明されたスコアは root からの手数を含む。同じ局面は石の数が同じで、
//     root からの手数も必ず同じになるため、換算せずに再利用できる。

import { PROVEN_SCORE, TT_TABLE_SIZE } from './constants';

/** テーブルインデックス算出用のビットマスク（TT_TABLE_SIZE が 2 の累乗であることを利用） */
const INDEX_MASK = TT_TABLE_SIZE - 1;

/** 保存したスコアの種別。0 は空きスロットを表す */
export const TT_EXACT = 1;
export const TT_LOWERBOUND = 2;
export const TT_UPPERBOUND = 3;

export type TTFlag =
  | typeof TT_EXACT
  | typeof TT_LOWERBOUND
  | typeof TT_UPPERBOUND;

/** 該当する局面が保存されていないことを表す */
export const TT_MISS = -1;

/** 探索性能の切り分け・計測に使う統計情報 */
export interface TTStats {
  /** 検索した回数 */
  lookups: number;
  /** 保存したスコアで探索を打ち切れた回数 */
  hits: number;
  /** 保存した回数 */
  stores: number;
  /** 既存の結果の方が深いため、保存を見送った回数 */
  storesRejectedShallow: number;
  /** 異なる局面による上書きが発生した回数 */
  evictions: number;
  /** 現在のエントリ数 */
  size: number;
}

/**
 * 置換表。
 *
 * 局面の識別番号の下位ビットを添字とし、1 スロットに 1 局面を持つ。
 * 同じ局面では深い結果を残し、異なる局面どうしでは常に新しい方で上書きする。
 */
export class TranspositionTable {
  readonly stats: TTStats = {
    lookups: 0,
    hits: 0,
    stores: 0,
    storesRejectedShallow: 0,
    evictions: 0,
    size: 0,
  };

  private readonly keyHigh = new Int32Array(TT_TABLE_SIZE);
  private readonly keyLow = new Int32Array(TT_TABLE_SIZE);
  private readonly depths = new Int16Array(TT_TABLE_SIZE);
  private readonly scores = new Float64Array(TT_TABLE_SIZE);
  private readonly flags = new Uint8Array(TT_TABLE_SIZE);
  private readonly bestMoves = new Int16Array(TT_TABLE_SIZE);

  /** 局面のスロット番号を返す。保存されていなければ TT_MISS を返す */
  find(high: number, low: number): number {
    this.stats.lookups++;
    const slot = low & INDEX_MASK;
    return this.flags[slot] !== 0 &&
      this.keyLow[slot] === low &&
      this.keyHigh[slot] === high
      ? slot
      : TT_MISS;
  }

  /**
   * スロットのスコアで探索を打ち切れるかを返す。
   * 必要な深さに満たない結果は、勝敗が証明されたものだけを使う。
   */
  canCutoff(slot: number, depth: number, alpha: number, beta: number): boolean {
    const score = this.scores[slot];
    if (this.depths[slot] < depth && Math.abs(score) < PROVEN_SCORE) {
      return false;
    }
    const flag = this.flags[slot];
    const usable =
      flag === TT_EXACT ||
      (flag === TT_LOWERBOUND && score >= beta) ||
      (flag === TT_UPPERBOUND && score <= alpha);
    if (usable) this.stats.hits++;
    return usable;
  }

  scoreAt(slot: number): number {
    return this.scores[slot];
  }

  /** スロットの最善手のマス。なければ NO_SQUARE */
  bestMoveAt(slot: number): number {
    return this.bestMoves[slot];
  }

  store(
    high: number,
    low: number,
    depth: number,
    score: number,
    flag: TTFlag,
    bestMove: number
  ): void {
    const slot = low & INDEX_MASK;

    if (this.flags[slot] === 0) {
      this.stats.size++;
    } else if (this.keyLow[slot] !== low || this.keyHigh[slot] !== high) {
      this.stats.evictions++;
    } else if (this.depths[slot] > depth) {
      this.stats.storesRejectedShallow++;
      return;
    }

    this.stats.stores++;
    this.keyHigh[slot] = high;
    this.keyLow[slot] = low;
    this.depths[slot] = depth;
    this.scores[slot] = score;
    this.flags[slot] = flag;
    this.bestMoves[slot] = bestMove;
  }
}