// arena/worker.ts
// 対局を実行する worker_threads のエントリー。
//
// 責務:
//   - 2 つの版のエンジンを読み込み、依頼されたペアを対局させて結果を返す
//
// 注意:
//   - 1 つの Worker では 1 局ずつ進めるため、両エンジンが同時に CPU を使うことはない。

import { parentPort, workerData } from 'node:worker_threads';
import { playPair, type GameConfig } from './referee.ts';
import { generateOpenings } from './openings.ts';
import type { CalculateNextMove, PairRequest, WorkerInit } from './types.ts';

if (!parentPort) throw new Error('worker.ts は Worker として起動する必要があります');
const port = parentPort;

const { candidateUrl, baseUrl, limit, baseDepth, useForbiddenRule } =
  workerData as WorkerInit;

// 1 手ごとの探索ログは対局数に比例して膨大になるため出力しない。
// 警告とエラーはそのまま標準エラーへ流す。
console.log = () => {};

// 同じ版同士でもモジュール内の状態を共有しないよう、別 URL として読み込む。
const loadEngine = async (url: string, tag: string): Promise<CalculateNextMove> => {
  const module = (await import(`${url}?engine=${tag}`)) as {
    calculateNextMove: CalculateNextMove;
  };
  return module.calculateNextMove;
};

/** 深さの上限だけを差し替えたエンジンを返す。版ごとに上限が違う条件を再現する */
const withDepth =
  (engine: CalculateNextMove, depth: number): CalculateNextMove =>
  (board, forbiddenMoves, currentTurn, options) =>
    engine(board, forbiddenMoves, currentTurn, { ...options, depth });

const base = await loadEngine(baseUrl, 'base');
const config: GameConfig = {
  engines: {
    candidate: await loadEngine(candidateUrl, 'candidate'),
    base: baseDepth === null ? base : withDepth(base, baseDepth),
  },
  limit,
  useForbiddenRule,
};

// JIT コンパイル前の遅さが最初の対局へ影響しないよう、計測外で 1 ペア対局する。
const WARMUP_LIMIT = { depth: 4, timeLimitMs: 50 };
playPair(
  { ...config, limit: WARMUP_LIMIT },
  { index: -1, opening: generateOpenings(0, 1)[0] }
);

port.on('message', (request: PairRequest) => {
  port.postMessage(playPair(config, request));
});
port.postMessage('ready');
