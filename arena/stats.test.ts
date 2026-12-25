// arena/stats.test.ts
// 統計処理と採否判定のテスト。

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRandom } from './openings.ts';
import {
  eloToScore,
  estimate,
  judge,
  MIN_PAIRS,
  scoreToElo,
  type SprtBounds,
  type Verdict,
} from './stats.ts';

const GAIN: SprtBounds = { elo0: 0, elo1: 50 };

/** 真の Elo 差を与えて検定を 1 回模擬する。1 局の勝敗は独立とする */
const simulate = (
  random: () => number,
  elo: number,
  bounds: SprtBounds,
  maxPairs: number
): Verdict => {
  const winRate = eloToScore(elo);
  const scores: number[] = [];
  while (scores.length < maxPairs) {
    const wins = Number(random() < winRate) + Number(random() < winRate);
    scores.push(wins / 2);
    const verdict = judge(estimate(scores), bounds);
    if (verdict !== 'continue') return verdict;
  }
  return 'continue';
};

const rateOf = (target: Verdict, elo: number, bounds: SprtBounds): number => {
  const random = createRandom(12345);
  const trials = 1000;
  let hits = 0;
  for (let i = 0; i < trials; i++) {
    if (simulate(random, elo, bounds, 1000) === target) hits++;
  }
  return hits / trials;
};

test('Elo 差と得点率を相互に変換できる', () => {
  assert.equal(eloToScore(0), 0.5);
  assert.ok(Math.abs(scoreToElo(eloToScore(120)) - 120) < 1e-9);
  assert.equal(scoreToElo(1), Infinity);
  assert.equal(scoreToElo(0), -Infinity);
});

test('最小ペア数に達するまでは全勝でも判定しない', () => {
  const wins = (n: number): number[] => Array<number>(n).fill(1);
  assert.equal(judge(estimate(wins(MIN_PAIRS - 1)), GAIN), 'continue');
  assert.equal(judge(estimate(wins(MIN_PAIRS)), GAIN), 'accept');
});

test('全ペアが 1 勝 1 敗でも、少数のうちは不採用と断定しない', () => {
  const splits = Array<number>(MIN_PAIRS).fill(0.5);
  assert.equal(judge(estimate(splits), GAIN), 'continue');
});

test('互角の版を誤って採用する確率は約 5% に収まる', () => {
  assert.ok(rateOf('accept', 0, GAIN) <= 0.07);
});

test('+50 Elo の版を 9 割以上採用する', () => {
  assert.ok(rateOf('accept', 50, GAIN) >= 0.9);
});

test('-50 Elo の版を nonreg で採用する確率は約 5% に収まる', () => {
  assert.ok(rateOf('accept', -50, { elo0: -50, elo1: 0 }) <= 0.07);
});
