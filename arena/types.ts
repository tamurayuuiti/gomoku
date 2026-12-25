// arena/types.ts
// 対局基盤で共有する型定義。

import type { BoardState, Player, Position } from '@/types/game';
import type { SearchOptions } from '@/types/ai';

/** エンジンの公開関数。全バージョンで共通の src/utils/ai/search.ts の calculateNextMove */
export type CalculateNextMove = (
  board: BoardState,
  forbiddenMoves: boolean[][],
  currentTurn: Player,
  options?: SearchOptions
) => Position | null;

/** 対局の当事者。candidate = 改良版、base = 比較対象の版 */
export type Side = 'candidate' | 'base';

/** 1 手あたりの思考条件 */
export interface ThinkLimit {
  depth: number;
  timeLimitMs: number;
}

/** 開局。黒から交互に置いた着手列 */
export type Opening = Position[];

export type GameEndReason =
  /** 五連の完成 */
  | 'five'
  /** 盤面が埋まった、または手番側に合法手がない */
  | 'draw'
  /** 石のある場所・禁じ手・盤外への着手 */
  | 'illegal-move'
  /** 合法手があるのに着手を返さなかった */
  | 'no-move'
  /** 例外の発生 */
  | 'exception';

/** エンジンごとの思考時間の集計 */
export interface ThinkTime {
  moves: number;
  totalMs: number;
  maxMs: number;
  /** 許容幅を超えて制限時間を超過した手数 */
  overruns: number;
}

export interface GameResult {
  candidateColor: Player;
  /** null = 引き分け */
  winner: Side | null;
  reason: GameEndReason;
  /** 不具合による決着の詳細 */
  detail: string | null;
  /** 開局を含む全着手 */
  moves: Position[];
  thinkTime: Record<Side, ThinkTime>;
}

/** 同じ開局を先後入れ替えて行う 2 局 */
export interface PairResult {
  index: number;
  opening: Opening;
  games: [GameResult, GameResult];
}

export interface WorkerInit {
  candidateUrl: string;
  baseUrl: string;
  limit: ThinkLimit;
  /** 比較対象の版だけに使う深さの上限。null なら limit と同じ */
  baseDepth: number | null;
  useForbiddenRule: boolean;
}

export interface PairRequest {
  index: number;
  opening: Opening;
}
