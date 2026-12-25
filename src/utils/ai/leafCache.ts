// src/utils/ai/leafCache.ts
// 葉ノードの評価値を保存するキャッシュ。
//
// 注意:
//   - 思考単位（calculateNextMove 呼び出し単位）で新規インスタンスを生成する。
//   - 評価値は、次に打つ側から見た値で保存する。手番は盤上の石で決まるため鍵に含めない。
//   - 異なる局面が同じスロットに当たったときは、常に新しい方で上書きする。

import { LEAF_CACHE_SIZE } from './constants';

/** テーブルインデックス算出用のビットマスク（LEAF_CACHE_SIZE が 2 の累乗であることを利用） */
const INDEX_MASK = LEAF_CACHE_SIZE - 1;

/** 該当する局面が保存されていないことを表す */
export const LEAF_CACHE_MISS = -1;

export class LeafCache {
  lookups = 0;
  hits = 0;

  private readonly keyHigh = new Int32Array(LEAF_CACHE_SIZE);
  private readonly keyLow = new Int32Array(LEAF_CACHE_SIZE);
  private readonly occupied = new Uint8Array(LEAF_CACHE_SIZE);
  private readonly scores = new Float64Array(LEAF_CACHE_SIZE);

  /** 局面のスロット番号を返す。保存されていなければ LEAF_CACHE_MISS を返す */
  find(high: number, low: number): number {
    this.lookups++;
    const slot = low & INDEX_MASK;
    if (
      this.occupied[slot] === 0 ||
      this.keyLow[slot] !== low ||
      this.keyHigh[slot] !== high
    ) {
      return LEAF_CACHE_MISS;
    }
    this.hits++;
    return slot;
  }

  scoreAt(slot: number): number {
    return this.scores[slot];
  }

  store(high: number, low: number, score: number): void {
    const slot = low & INDEX_MASK;
    this.occupied[slot] = 1;
    this.keyHigh[slot] = high;
    this.keyLow[slot] = low;
    this.scores[slot] = score;
  }
}
