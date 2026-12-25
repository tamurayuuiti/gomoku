// arena/cli.ts
// 対局基盤のコマンドラインエントリー。
//
// 責務:
//   - 引数の解釈、エンジンの準備、Worker への対局の割り当て
//   - 逐次判定による打ち切りと、結果の表示・保存
//
// 使い方は arena/README.md を参照。

import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { AI_LEVELS, AI_LEVEL_TABLE } from '../src/utils/ai/constants.ts';
import { ARENA_DIR, prepareEngine, WORK_SPEC, type Engine } from './engines.ts';
import { generateOpenings } from './openings.ts';
import {
  estimate,
  judge,
  logLikelihoodRatio,
  MIN_PAIRS,
  pairScore,
  scoreToElo,
  SPRT_THRESHOLD,
  type SprtBounds,
  type Verdict,
} from './stats.ts';
import type {
  GameResult,
  Opening,
  PairResult,
  Side,
  ThinkLimit,
  WorkerInit,
} from './types.ts';

// ============================================================
// 設定
// ============================================================

/** 検定の種類ごとの仮説。null は判定せず全ペアを対局する */
const TESTS: Record<string, SprtBounds | null> = {
  gain: { elo0: 0, elo1: 50 },
  nonreg: { elo0: -50, elo1: 0 },
  fixed: null,
};

/** 既定の思考条件。300ms 未満ではエンジンが連続四の探索を省略する */
const DEFAULT_LIMIT: ThinkLimit = { depth: 12, timeLimitMs: 300 };

/** 途中経過を表示する間隔 */
const PROGRESS_INTERVAL_MS = 15_000;

/** 思考時間の超過を警告する割合 */
const OVERRUN_WARNING_RATE = 0.01;

const EXIT_CODE: Record<Verdict, number> = {
  accept: 0,
  reject: 1,
  continue: 2,
};
const EXIT_ERROR = 3;

const HELP = `使い方: npm run arena -- [オプション]

  --candidate <版>   改良版（既定: ${WORK_SPEC} = 作業ツリー）
  --base <版>        比較対象（既定: main）。複数指定すると順に対局する
                     版 = ${WORK_SPEC} / git のブランチ・タグ・コミット / src 相当のディレクトリ
  --test <種類>      gain   = 強くなったか（既定。Elo 差 0 対 +50）
                     nonreg = 弱くなっていないか（Elo 差 -50 対 0）
                     fixed  = 判定せず --pairs の全ペアを対局し、差を測る
  --bounds <a,b>     判定する Elo 差を直接指定する（例: --bounds=0,20）
  --time <ms>        1 手の制限時間（既定: ${DEFAULT_LIMIT.timeLimitMs}）
  --level <1-4>      アプリの AI レベルと同じ条件で対局する（--time と併用不可）
  --base-depth <数>  比較対象の深さの上限（既定: 改良版と同じ）
  --pairs <数>       最大ペア数。1 ペア = 先後入れ替えの 2 局（既定: 300）
  --seed <数>        開局のシード（既定: 1）
  --jobs <数>        並列数（既定: 論理 CPU 数の半分から 1 を引いた数）
  --no-forbidden     禁じ手ルールなしで対局する
  --help             このヘルプを表示する

終了コード: 0 = 採用 / 1 = 不採用 / 2 = 判定不能 / 3 = エラー（fixed は完走すれば 0）`;

interface Settings {
  candidate: string;
  bases: string[];
  test: string;
  bounds: SprtBounds | null;
  limit: ThinkLimit;
  baseDepth: number | null;
  maxPairs: number;
  seed: number;
  jobs: number;
  useForbiddenRule: boolean;
}

const parseInteger = (name: string, value: string, min: number): number => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min) {
    throw new Error(`--${name} には ${min} 以上の整数を指定してください: ${value}`);
  }
  return parsed;
};

const parseBounds = (value: string): SprtBounds => {
  const [elo0, elo1, ...rest] = value.split(',').map((v) => Number(v || NaN));
  if (rest.length > 0 || !Number.isFinite(elo0) || !Number.isFinite(elo1) || elo0 >= elo1) {
    throw new Error(`--bounds には「小さい Elo 差,大きい Elo 差」を指定してください: ${value}`);
  }
  return { elo0, elo1 };
};

const parseSettings = (): Settings | null => {
  const { values } = parseArgs({
    options: {
      candidate: { type: 'string', default: WORK_SPEC },
      base: { type: 'string', multiple: true, default: ['main'] },
      test: { type: 'string', default: 'gain' },
      bounds: { type: 'string' },
      time: { type: 'string' },
      level: { type: 'string' },
      'base-depth': { type: 'string' },
      pairs: { type: 'string', default: '300' },
      seed: { type: 'string', default: '1' },
      jobs: { type: 'string' },
      'no-forbidden': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) return null;

  if (!Object.hasOwn(TESTS, values.test)) {
    throw new Error(`--test には ${Object.keys(TESTS).join(' / ')} を指定してください: ${values.test}`);
  }
  if (values.test === 'fixed' && values.bounds !== undefined) {
    throw new Error('--test fixed と --bounds は併用できません。');
  }
  if (values.time !== undefined && values.level !== undefined) {
    throw new Error('--time と --level は併用できません。');
  }

  let limit = DEFAULT_LIMIT;
  if (values.time !== undefined) {
    limit = { ...DEFAULT_LIMIT, timeLimitMs: parseInteger('time', values.time, 1) };
  } else if (values.level !== undefined) {
    const level = AI_LEVELS.find((l) => String(l) === values.level);
    if (level === undefined) {
      throw new Error(`--level には ${AI_LEVELS.join(' / ')} を指定してください: ${values.level}`);
    }
    const { depth, timeLimitMs } = AI_LEVEL_TABLE[level];
    limit = { depth, timeLimitMs };
  }

  const defaultJobs = Math.max(1, Math.floor(availableParallelism() / 2) - 1);
  return {
    candidate: values.candidate,
    bases: values.base,
    test: values.test,
    bounds: values.bounds !== undefined ? parseBounds(values.bounds) : TESTS[values.test],
    limit,
    baseDepth:
      values['base-depth'] !== undefined
        ? parseInteger('base-depth', values['base-depth'], 1)
        : null,
    maxPairs: parseInteger('pairs', values.pairs, 1),
    seed: parseInteger('seed', values.seed, 0),
    jobs: values.jobs !== undefined ? parseInteger('jobs', values.jobs, 1) : defaultJobs,
    useForbiddenRule: !values['no-forbidden'],
  };
};

// ============================================================
// 対局の実行
// ============================================================

interface MatchOutcome {
  /** 開局番号の順に並んだ、判定に使うペア */
  pairs: PairResult[];
  verdict: Verdict;
}

/**
 * Worker へペアを割り当て、判定が出るか最大ペア数に達するまで対局する。
 *
 * 判定には、開局番号の先頭から途切れなく完了しているペアだけを使う。
 * 完了順に数えると、短手数で終わる対局に偏った標本で打ち切ることになる。
 */
const runMatch = (
  init: WorkerInit,
  openings: Opening[],
  bounds: SprtBounds | null,
  jobs: number,
  onProgress: (pairs: PairResult[]) => void
): Promise<MatchOutcome> =>
  new Promise((resolve, reject) => {
    const finished = new Map<number, PairResult>();
    const pairs: PairResult[] = [];
    const scores: number[] = [];
    const workers: Worker[] = [];
    let nextIndex = 0;
    let settled = false;

    let reportedPairs = 0;
    const timer = setInterval(() => {
      if (pairs.length === reportedPairs) return;
      reportedPairs = pairs.length;
      onProgress(pairs);
    }, PROGRESS_INTERVAL_MS);

    const settle = (action: () => void): void => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      void Promise.all(workers.map((worker) => worker.terminate())).then(action);
    };

    const assign = (worker: Worker): void => {
      if (nextIndex >= openings.length) return;
      worker.postMessage({ index: nextIndex, opening: openings[nextIndex] });
      nextIndex++;
    };

    const accept = (result: PairResult): void => {
      finished.set(result.index, result);
      let next = finished.get(pairs.length);
      while (next) {
        pairs.push(next);
        scores.push(pairScore(next));
        const verdict = bounds ? judge(estimate(scores), bounds) : 'continue';
        if (verdict !== 'continue' || pairs.length === openings.length) {
          settle(() => resolve({ pairs, verdict }));
          return;
        }
        next = finished.get(pairs.length);
      }
    };

    for (let i = 0; i < Math.min(jobs, openings.length); i++) {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), {
        workerData: init,
      });
      workers.push(worker);
      worker.on('message', (message: PairResult | 'ready') => {
        if (settled) return;
        if (message !== 'ready') accept(message);
        if (!settled) assign(worker);
      });
      worker.on('error', (err) => settle(() => reject(err)));
      worker.on('exit', (code) => {
        settle(() => reject(new Error(`Worker が異常終了しました（code=${code}）`)));
      });
    }
  });

// ============================================================
// 表示
// ============================================================

const formatElo = (score: number): string => {
  const elo = scoreToElo(score);
  if (!Number.isFinite(elo)) return elo > 0 ? '+∞' : '-∞';
  return `${elo >= 0 ? '+' : ''}${elo.toFixed(0)}`;
};

const formatRate = (value: number): string => `${(value * 100).toFixed(1)}%`;

const isFault = (game: GameResult): boolean =>
  game.reason === 'illegal-move' ||
  game.reason === 'no-move' ||
  game.reason === 'exception';

const describeRecord = (games: GameResult[]): string => {
  const wins = games.filter((g) => g.winner === 'candidate').length;
  const draws = games.filter((g) => g.winner === null).length;
  return `${wins} 勝 ${draws} 分 ${games.length - wins - draws} 敗`;
};

const formatProgress = (pairs: PairResult[], bounds: SprtBounds | null): string => {
  const est = estimate(pairs.map(pairScore));
  const llr = bounds
    ? `  LLR ${logLikelihoodRatio(est, bounds).toFixed(2)}（±${SPRT_THRESHOLD.toFixed(2)} で判定）`
    : '';
  return `  ${pairs.length} ペア  ${describeRecord(pairs.flatMap((p) => p.games))}  Elo ${formatElo(est.score)}${llr}`;
};

const printReport = (
  pairs: PairResult[],
  bounds: SprtBounds | null,
  limit: ThinkLimit
): void => {
  const games = pairs.flatMap((pair) => pair.games);
  const scores = pairs.map(pairScore);
  const est = estimate(scores);
  const black = games.filter((g) => g.candidateColor === 'Black');
  const white = games.filter((g) => g.candidateColor === 'White');
  const count = (score: number): number => scores.filter((s) => s === score).length;

  console.log('');
  console.log(`対局数      ${games.length} 局（${pairs.length} ペア）`);
  console.log(`改良版の成績 ${describeRecord(games)}`);
  console.log(`  黒番      ${describeRecord(black)}`);
  console.log(`  白番      ${describeRecord(white)}`);
  console.log(`ペア内訳    2 勝 ${count(1)} / 1.5 点 ${count(0.75)} / 1 勝 1 敗など ${count(0.5)} / 0.5 点 ${count(0.25)} / 2 敗 ${count(0)}`);
  console.log(`得点率      ${formatRate(est.score)}（95% 区間 ${formatRate(est.scoreLow)}〜${formatRate(est.scoreHigh)}）`);
  console.log(`Elo 差      ${formatElo(est.score)}（95% 区間 ${formatElo(est.scoreLow)}〜${formatElo(est.scoreHigh)}）`);
  if (bounds) {
    console.log(`LLR         ${logLikelihoodRatio(est, bounds).toFixed(2)}（±${SPRT_THRESHOLD.toFixed(2)} で判定、Elo ${bounds.elo0} 対 ${bounds.elo1}）`);
  }

  for (const [side, name] of [['candidate', '改良版'], ['base', '比較対象']] as [Side, string][]) {
    const times = games.map((g) => g.thinkTime[side]);
    const moves = times.reduce((sum, t) => sum + t.moves, 0);
    const total = times.reduce((sum, t) => sum + t.totalMs, 0);
    const overruns = times.reduce((sum, t) => sum + t.overruns, 0);
    const max = times.reduce((m, t) => Math.max(m, t.maxMs), 0);
    console.log(`思考時間    ${name}: 平均 ${(total / Math.max(1, moves)).toFixed(0)}ms / 最大 ${max.toFixed(0)}ms / 制限 ${limit.timeLimitMs}ms の超過 ${overruns} 手`);
    if (overruns > moves * OVERRUN_WARNING_RATE) {
      console.warn(`警告: ${name}の時間超過が多く、公平な比較になっていない可能性があります。--jobs を減らすか、時間制御を確認してください。`);
    }

    const faults = games.filter((g) => isFault(g) && g.winner !== side);
    for (const game of faults.slice(0, 3)) {
      console.warn(`警告: ${name}の不具合による敗北（${game.reason}）${game.detail ?? ''}`);
    }
    if (faults.length > 3) console.warn(`警告: ${name}の不具合による敗北は全部で ${faults.length} 局あります。`);
  }
};

const describeVerdict = (
  verdict: Verdict,
  bounds: SprtBounds,
  pairs: PairResult[]
): string => {
  if (verdict === 'accept') {
    return `採用: Elo 差は ${bounds.elo0} より大きいと判定しました。`;
  }
  if (verdict === 'reject') {
    return `不採用: Elo 差は ${bounds.elo1} に届かないと判定しました。`;
  }
  const hint = pairs.length < MIN_PAIRS
    ? `判定には最低 ${MIN_PAIRS} ペアが必要です。`
    : '採用とは扱わず、--pairs を増やすか変更内容を見直してください。';
  return `判定不能: ${pairs.length} ペアでは結論が出ませんでした。${hint}`;
};

// ============================================================
// 保存
// ============================================================

const saveResult = (
  settings: Settings,
  candidate: Engine,
  base: Engine,
  verdict: Verdict | null,
  pairs: PairResult[]
): string => {
  const directory = path.join(ARENA_DIR, 'results');
  mkdirSync(directory, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(directory, `${timestamp}_${candidate.hash}_vs_${base.hash}.json`);
  const { test, bounds, limit, baseDepth, seed, jobs, useForbiddenRule } = settings;
  const estimated = estimate(pairs.map(pairScore));
  writeFileSync(
    file,
    JSON.stringify({
      candidate: { label: candidate.label, hash: candidate.hash },
      base: { label: base.label, hash: base.hash },
      settings: { test, bounds, limit, baseDepth, seed, jobs, useForbiddenRule },
      verdict,
      estimate: estimated,
      pairs,
    }),
    'utf-8'
  );
  return file;
};

// ============================================================
// エントリー
// ============================================================

const compare = async (
  settings: Settings,
  candidate: Engine,
  baseSpec: string
): Promise<number> => {
  const { bounds, limit, baseDepth, maxPairs, seed, jobs, useForbiddenRule } = settings;
  const base = await prepareEngine(baseSpec);

  console.log(`\n${candidate.label}（改良版） 対 ${base.label}（比較対象）`);
  console.log(`条件: ${limit.timeLimitMs}ms・深さ ${limit.depth}${baseDepth === null ? '' : `（比較対象は ${baseDepth}）`} / 禁じ手${useForbiddenRule ? 'あり' : 'なし'} / 最大 ${maxPairs} ペア / ${jobs} 並列 / シード ${seed}`);
  if (candidate.hash === base.hash) {
    console.warn('警告: 両方のソースが同一です。変更が反映されているか確認してください。');
  }

  const { pairs, verdict } = await runMatch(
    { candidateUrl: candidate.url, baseUrl: base.url, limit, baseDepth, useForbiddenRule },
    generateOpenings(seed, maxPairs),
    bounds,
    jobs,
    (current) => console.log(formatProgress(current, bounds))
  );

  const faulty = pairs
    .flatMap((pair) => pair.games)
    .some((game) => isFault(game) && game.winner === 'base');

  printReport(pairs, bounds, limit);
  const file = saveResult(settings, candidate, base, bounds ? verdict : null, pairs);
  console.log(`棋譜        ${path.relative(process.cwd(), file)}`);

  if (faulty) {
    console.log('不採用: 改良版に反則・例外による敗北があります。成績にかかわらず修正が必要です。');
    return EXIT_CODE.reject;
  }
  if (!bounds) return 0;
  console.log(describeVerdict(verdict, bounds, pairs));
  return EXIT_CODE[verdict];
};

const main = async (): Promise<number> => {
  const settings = parseSettings();
  if (!settings) {
    console.log(HELP);
    return 0;
  }

  const candidate = await prepareEngine(settings.candidate);
  let exitCode = 0;
  for (const base of settings.bases) {
    exitCode = Math.max(exitCode, await compare(settings, candidate, base));
  }
  return exitCode;
};

try {
  process.exitCode = await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = EXIT_ERROR;
}
