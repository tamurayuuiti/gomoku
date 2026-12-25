// arena/stats.ts
// 対局結果の統計処理と採否判定。
//
// 責務:
//   - ペア単位の得点集計と Elo 差・信頼区間の推定
//   - 逐次確率比検定（SPRT）による採否判定
//
// 注意:
//   - 同じ開局の 2 局は独立ではないため、局ではなくペアを標本単位として分散を求める。

import type { GameResult, PairResult } from './types.ts';

// ============================================================
// 判定条件
// ============================================================

/** 検定の仮説。Elo 差が elo0 以下なら不採用、elo1 以上なら採用と判定したい */
export interface SprtBounds {
  elo0: number;
  elo1: number;
}

/** 誤って採用する確率と、誤って不採用にする確率の上限 */
const SPRT_ERROR_RATE = 0.05;

/** 判定に必要な最小ペア数。少数の偏りだけで打ち切ることを防ぐ */
export const MIN_PAIRS = 10;

/** 対数尤度比の判定境界（± この値） */
export const SPRT_THRESHOLD = Math.log((1 - SPRT_ERROR_RATE) / SPRT_ERROR_RATE);

/**
 * 分散推定に混ぜる仮想ペア数と、その分散。
 * 全ペアが同じ結果のとき分散が 0 になり、判定が発散することを防ぐ。
 * 分散は、互角の 2 局が独立に決着した場合のペア平均得点の値。
 */
const PRIOR_PAIRS = 2;
const PRIOR_VARIANCE = 0.125;

/** 95% 信頼区間の係数 */
const Z_95 = 1.96;

export type Verdict = 'accept' | 'reject' | 'continue';

// ============================================================
// Elo 変換
// ============================================================

export const eloToScore = (elo: number): number =>
  1 / (1 + Math.pow(10, -elo / 400));

/** 得点率を Elo 差へ変換する。0 以下・1 以上は ±Infinity となる */
export const scoreToElo = (score: number): number => {
  if (score <= 0) return -Infinity;
  if (score >= 1) return Infinity;
  return -400 * Math.log10(1 / score - 1);
};

// ============================================================
// 集計
// ============================================================

export interface Estimate {
  pairs: number;
  /** candidate の得点率（勝ち 1・引き分け 0.5） */
  score: number;
  /** ペア平均得点の分散 */
  variance: number;
  scoreLow: number;
  scoreHigh: number;
}

export const gameScore = (game: GameResult): number =>
  game.winner === 'candidate' ? 1 : game.winner === null ? 0.5 : 0;

/** ペアの平均得点（0〜1） */
export const pairScore = (pair: PairResult): number =>
  (gameScore(pair.games[0]) + gameScore(pair.games[1])) / 2;

export const estimate = (scores: readonly number[]): Estimate => {
  const n = scores.length;
  if (n === 0) {
    return { pairs: 0, score: 0.5, variance: PRIOR_VARIANCE, scoreLow: 0, scoreHigh: 1 };
  }

  const mean = scores.reduce((sum, s) => sum + s, 0) / n;
  const squares = scores.reduce((sum, s) => sum + (s - mean) ** 2, 0);
  const variance = (squares + PRIOR_PAIRS * PRIOR_VARIANCE) / (n + PRIOR_PAIRS);
  const margin = Z_95 * Math.sqrt(variance / n);

  return {
    pairs: n,
    score: mean,
    variance,
    scoreLow: Math.max(0, mean - margin),
    scoreHigh: Math.min(1, mean + margin),
  };
};

// ============================================================
// SPRT
// ============================================================

/** 正規近似による対数尤度比。正なら elo1、負なら elo0 を支持する */
export const logLikelihoodRatio = (
  est: Estimate,
  bounds: SprtBounds
): number => {
  const s0 = eloToScore(bounds.elo0);
  const s1 = eloToScore(bounds.elo1);
  return (est.pairs * (s1 - s0) * (2 * est.score - s0 - s1)) / (2 * est.variance);
};

export const judge = (est: Estimate, bounds: SprtBounds): Verdict => {
  if (est.pairs < MIN_PAIRS) return 'continue';
  const llr = logLikelihoodRatio(est, bounds);
  if (llr >= SPRT_THRESHOLD) return 'accept';
  if (llr <= -SPRT_THRESHOLD) return 'reject';
  return 'continue';
};
