// src/utils/ai/constants.ts
// AI 探索・評価・キャッシュ・チューニングに関する定数と Feature Flag を定義する。
//
// 方針:
//   - 探索強度・評価関数・Worker 通信の意味を変えず、設定の責務を明確化する。
//   - 本番機能 / 実験機能 / inactive 設定をコメントで区別する。
//   - 診断・デバッグ専用設定は diagnosticsFlags.ts に移動済み。
//   - constants.ts からは診断設定を参照・再 export しない。

import type { AiLevel } from '@/types/game';

// ============================================================
// 評価スコア
// ============================================================

/**
 * 戦術評価の基準スコア。
 * この値は探索の強さに直結するため、v2.0.0 では凍結扱い。
 */
export const AI_SCORES = {
  // 最優先事項
  WIN: 1_000_000,
  DEFEND_WIN: 500_000,

  // 必勝パターン
  OPEN_FOUR: 100_000,
  DOUBLE_FOUR: 90_000,
  FOUR_THREE: 90_000,

  // 強い脅威
  DOUBLE_THREE: 50_000,

  // 通常評価
  CLOSED_FOUR: 10_000,
  OPEN_THREE: 5_000,
  CLOSED_THREE: 500,
  OPEN_TWO: 100,
  CLOSED_TWO: 10,
  SINGLE: 1,
} as const;

// ============================================================
// 探索基本設定
// ============================================================

/**
 * 探索の中核パラメータ。
 * depth / time / search range / fallback candidate limit など。
 */
export const AI_CONFIG = {
  ATTACK_WEIGHT: 1.1,
  /** 候補手生成時の周辺探索距離 */
  SEARCH_RANGE: 2,
  /**
   * ミニマックス探索の基本深さ。
   * - timeLimitMs 未指定: 固定深度探索
   * - timeLimitMs 指定: 反復深化の上限深度
   */
  MINIMAX_DEPTH: 12,
  /**
   * 反復深化の既定時間制限 [ms]。
   * UI から difficulty / timeLimitMs を渡す場合の既定値として使う。
   */
  DEFAULT_TIME_LIMIT_MS: 1200,
} as const;

// ============================================================
// AI レベル設定
// ============================================================

/**
 * AI レベル選択 UI の表示順に並べたレベル一覧。
 */
export const AI_LEVELS: readonly AiLevel[] = [1, 2, 3, 4];

/**
 * 1 レベルあたりの探索パラメータ。
 */
export interface AiLevelParams {
  /** UI 表示名 */
  label: string;
  /** 最大探索深度 */
  depth: number;
  /** 思考時間上限 [ms] */
  timeLimitMs: number;
  /** 着手までの最低演出遅延 [ms] */
  minThinkDisplayMs: number;
}

export const AI_LEVEL_TABLE: Record<AiLevel, AiLevelParams> = {
  1: { label: '初級', depth: 3,  timeLimitMs: 250,  minThinkDisplayMs: 300 },
  2: { label: '中級', depth: 6,  timeLimitMs: 600,  minThinkDisplayMs: 450 },
  3: { label: '上級', depth: 9,  timeLimitMs: 1000, minThinkDisplayMs: 550 },
  4: { label: '最強', depth: 12, timeLimitMs: 1500, minThinkDisplayMs: 650 },
};

/** 既定の AI レベル（初回ロード時のデフォルト） */
export const DEFAULT_AI_LEVEL: AiLevel = 3;

// ============================================================
// 評価設定
// ============================================================

/**
 * 着手順を決める 1 手単位の評価（scoreMove）の補助項の設定。
 */
export const EVAL_CONFIG = {
  /**
   * 形状ボーナス: 近接自石 1 個あたりのボーナス。
   * 通常評価分支でのみ使用し、即時戦術スコアには影響しない。
   */
  SHAPE_BONUS_PER_STONE: 0.02,
  /** 形状ボーナスの絶対上限 */
  SHAPE_MAX_BONUS: 0.3,
  /**
   * 中央近接ボーナスの最大値。
   * 二次減衰（(1 - d/D)^2）で盤中心に最大、盤端で 0 となる。
   * SINGLE（1）の 1/20 に抑え、素点が異なる候補の順位を逆転させない。
   */
  POSITION_BONUS_MAX: 0.05,
} as const;

/**
 * 葉ノードの全盤評価（evaluateBoard）の設定。
 *
 * 値は、次の大小関係を保つ必要がある。
 *   実際の勝敗（AI_SCORES.WIN） > WINNING > OPEN_FOUR_NEXT > FOUR_THREE_NEXT > 通常の攻撃力
 */
export const LEAF_EVAL_CONFIG = {
  /**
   * 1 方向の形ごとの価値。並びは evaluator.ts の PATTERN_INDEX と対応する。
   * 五・活四は個別に判定するため 0 とする。
   */
  PATTERN_VALUES: [0, 0, 1200, 1000, 150, 100, 10, 1],
  /** 活四・四四ができるマスの加算値 */
  OPEN_FOUR_BONUS: 3000,
  /** 四三ができるマスの加算値 */
  FOUR_THREE_BONUS: 2000,
  /** 三三ができるマスの加算値（黒の禁じ手を除く） */
  DOUBLE_THREE_BONUS: 1500,
  /** 価値が 2 番目・3 番目のマスに掛ける重み */
  SECOND_WEIGHT: 0.4,
  THIRD_WEIGHT: 0.2,
  /** 全マスの価値の合計に掛ける重み */
  TOTAL_WEIGHT: 0.05,
  /** 手番側の攻撃力に掛ける重み */
  SIDE_TO_MOVE_WEIGHT: 1.2,
  /** 次の手で五が完成する、または相手の五を防げない局面 */
  WINNING: 900_000,
  /** 手番側が次に活四・四四を作れる局面の加算値 */
  OPEN_FOUR_NEXT: 400_000,
  /** 手番側が次に四三を作れる局面の加算値 */
  FOUR_THREE_NEXT: 60_000,
  /** 相手の活四点がこの数以上なら、複数の活三があるとみなす */
  MULTIPLE_THREAT_CELLS: 3,
  /** 相手に複数の活三がある局面の減点 */
  MULTIPLE_THREAT_PENALTY: 40_000,
  /** 相手の四・活三を防ぐために手番を使う局面の減点 */
  FORCED_REPLY_PENALTY: 2500,
} as const;

// ============================================================
// Transposition Table / Aspiration 基本設定
// ============================================================

export const TT_CONFIG = {
  /**
   * Aspiration Window の初期幅。
   * 現在、Aspiration Window 自体が master OFF のため、実運用では inactive。
   */
  ASPIRATION_WINDOW: 100,
} as const;

/**
 * TranspositionTable の固定テーブルサイズ（2^18 = 262,144）。
 * 最大 200,000 エントリを保持できる 2 の累乗として設定している。
 * 直接マッピング方式のハッシュテーブルとして使用するため、
 * 2 の累乗であることでインデックス計算をビット AND に限定できる。
 */
export const TT_TABLE_SIZE = 262_144;

// ============================================================
// 本番 Feature Flags
// ============================================================

/**
 * 探索の中核機能群。
 * 原則として本番機能として安定化済みの Flag を置く。
 * v2.0.0 では以下の値を固定扱いとする。
 */
export const AI_FEATURES = {
  /**
   * Aspiration Window の master flag。
   * 現在 OFF（inactive / v2.0.0 固定）。
   * 有効化すると SEARCH_TUNING_FEATURES 側の Aspiration 関連設定が active になる。
   */
  ENABLE_ASPIRATION_WINDOW: false,
} as const;

// ============================================================
// 候補手生成設定
// ============================================================

export const CANDIDATE_CONFIG = {
  /** ルートノードの候補手上限 */
  ROOT_MAX_CANDIDATES: 16,
  /** 静かな局面での通常ノード候補手上限 */
  DEFAULT_MAX_CANDIDATES: 12,
  /**
   * CRITICAL 手が存在する局面での候補手上限。
   * ただし CRITICAL 手自体はこの上限で切り捨てない。
   */
  TACTICAL_MAX_CANDIDATES: 10,
  /** 静かな手のうち、最善のものからこのスコア差以内だけを残す */
  QUIET_SCORE_MARGIN: AI_SCORES.OPEN_THREE,
} as const;

/** 候補手の絞り込みで外れた必須の手（五・活四とその受け）を、root で補う上限 */
export const ROOT_FORCED_EXTRA_CAPACITY = 2;

// ============================================================
// LMR / PVS 設定
// ============================================================

export const LMR_CONFIG = {
  MIN_DEPTH: 3,
  MIN_MOVE_INDEX: 3,
  DEEP_REDUCTION_DEPTH: 6,
  DEEP_REDUCTION_MOVE_INDEX: 6,
} as const;

export const PVS_CONFIG = {
  /**
   * ルートノードでの PVS を許可するか。
   * 既定では最善手安定性を重視して OFF（v2.0.0 固定）。
   */
  ENABLE_ROOT_PVS: false,
} as const;

// ============================================================
// 探索チューニング Flags
// ============================================================

/**
 * 探索効率・時間制御・Aspiration / PVS 調整などのチューニング群。
 *
 * 分類:
 * - Production: time prediction（v2.0.0 固定）
 * - Inactive: Aspiration 関連（master flag AI_FEATURES.ENABLE_ASPIRATION_WINDOW = false に依存）
 * - Experimental: conditional root PVS（OFF / v2.0.0 固定）
 */
export const SEARCH_TUNING_FEATURES = {
  /** 時間予測による反復深化の打ち切り */
  ENABLE_TIME_PREDICTION: true,
  /**
   * 反復深化の時間予測を depth 間比率ベースに適応化。
   * OFF の場合は現行の固定倍率方式（TIME_PREDICTION_SAFETY）にフォールバックする。
   */
  ENABLE_ADAPTIVE_TIME_PREDICTION: true,

  // --- Inactive: Aspiration related ---
  // master flag AI_FEATURES.ENABLE_ASPIRATION_WINDOW = false のため、以下は現在 inactive。
  // v2.0.0 では固定扱い。
  /** Aspiration Window 幅の再調整（inactive / master flag 依存） */
  ENABLE_ASPIRATION_WINDOW_TUNING: true,
  /** Aspiration Window の adaptive 拡張（inactive / master flag 依存） */
  ENABLE_ASPIRATION_ADAPTIVE_EXPANSION: true,
  /** Aspiration Window を静かな局面でのみ使う（inactive / master flag 依存） */
  ENABLE_ASPIRATION_QUIET_ONLY: true,

  // --- Experimental: root PVS ---
  /**
   * 条件付き root PVS。
   * 現在 OFF の実験機能（experimental / OFF / v2.0.0 固定）。
   */
  ENABLE_CONDITIONAL_ROOT_PVS: false,
} as const;

/**
 * Search tuning 用の詳細設定。
 * inactive / experimental flag に依存する項目はコメントで明示する。
 */
export const SEARCH_TUNING_CONFIG: {
  /** inactive when ENABLE_ASPIRATION_WINDOW = false */
  ASPIRATION_WINDOW_OVERRIDE: number;
  /** inactive when ENABLE_ASPIRATION_WINDOW = false */
  ASPIRATION_ADAPTIVE_MAX_WINDOW: number;
  /** inactive when ENABLE_ASPIRATION_WINDOW = false */
  ASPIRATION_QUIET_THRESHOLD: number;
  TIME_PREDICTION_SAFETY: number;
  TIME_PREDICTION_MIN_DEPTH: number;
  /** adaptive 予測で中央値比率を計算するために必要な最小サンプル数 */
  TIME_PREDICTION_RATIO_MIN_SAMPLES: number;
  /** adaptive 予測の比率上限（異常値による過剰スキップを防止） */
  TIME_PREDICTION_RATIO_CAP: number;
  /** adaptive 予測の比率下限 */
  TIME_PREDICTION_RATIO_FLOOR: number;
  /** adaptive 予測の推定時間に加算する固定安全マージン [ms] */
  TIME_PREDICTION_FIXED_MARGIN_MS: number;
  /** adaptive 予測で採用する比率のパーセンタイル（0.0〜1.0） */
  TIME_PREDICTION_PERCENTILE: number;
  /** used only when ENABLE_CONDITIONAL_ROOT_PVS = true */
  ROOT_PVS_MIN_DEPTH: number;
} = {
  // Aspiration 関連は master flag OFF のため inactive。
  ASPIRATION_WINDOW_OVERRIDE: 200,
  ASPIRATION_ADAPTIVE_MAX_WINDOW: 800,
  ASPIRATION_QUIET_THRESHOLD: AI_SCORES.CLOSED_FOUR,

  TIME_PREDICTION_SAFETY: 1.3,
  TIME_PREDICTION_MIN_DEPTH: 3,
  TIME_PREDICTION_RATIO_MIN_SAMPLES: 2,
  TIME_PREDICTION_RATIO_CAP: 3.0,
  TIME_PREDICTION_RATIO_FLOOR: 1.0,
  TIME_PREDICTION_FIXED_MARGIN_MS: 50,
  TIME_PREDICTION_PERCENTILE: 0.75,

  // Conditional root PVS が有効な場合のみ使用（experimental / 既定 OFF）。
  ROOT_PVS_MIN_DEPTH: 3,
};

/**
 * 葉評価キャッシュ（LeafCache）の固定テーブルサイズ（2^16 = 65,536）。
 * 直接マッピング方式のハッシュテーブルとして使うため、2 の累乗とする。
 */
export const LEAF_CACHE_SIZE = 65_536;

// ============================================================
// VCF Flags
// ============================================================

/**
 * Root VCF 専用。
 * Production flag は v2.0.0 固定。
 * 詳細ログの Flag は diagnosticsFlags.ts にある。
 */
export const VCF_FEATURES = {
  /** Root VCF を有効化 */
  ENABLE_ROOT_VCF: true,
} as const;

export const VCF_CONFIG = {
  /** timeLimitMs に対する Root VCF 時間予算比率 */
  ROOT_VCF_TIME_BUDGET_RATIO: 0.05,
  /** Root VCF 時間予算の最小値 [ms] */
  ROOT_VCF_TIME_BUDGET_MIN_MS: 20,
  /** Root VCF 時間予算の最大値 [ms] */
  ROOT_VCF_TIME_BUDGET_MAX_MS: 80,
  /** timeLimitMs 未指定時の Root VCF 時間予算 [ms] */
  ROOT_VCF_FIXED_TIME_BUDGET_MS: 30,
  /** Root VCF のノード上限 */
  ROOT_VCF_NODE_LIMIT: 2000,
  /** Root VCF の最大 ply */
  ROOT_VCF_MAX_PLY: 20,
  /** timeLimitMs がこの値未満なら Root VCF を skip */
  ROOT_VCF_MIN_TIME_LIMIT_MS: 300,
  /** maxDepth がこの値未満なら Root VCF を skip */
  ROOT_VCF_MIN_MAX_DEPTH: 4,
  /** 盤面石数がこの値未満なら Root VCF を skip */
  ROOT_VCF_MIN_STONES: 5,
} as const;

// ============================================================
// Quiescence Flags
// ============================================================

/**
 * 戦術 Quiescence 専用。
 * Production flag は v2.0.0 固定。
 */
export const QSEARCH_FEATURES = {
  /** Quiescence 全体 master */
  ENABLE_QSEARCH: true,
} as const;

export const QSEARCH_CONFIG = {
  /** qsearch 最大 ply */
  QSEARCH_MAX_PLY: 4,
  /** qsearch 1葉あたりノード上限 */
  QSEARCH_NODE_LIMIT_PER_LEAF: 32,
  /** qsearch 総ノード上限 */
  QSEARCH_TOTAL_NODE_LIMIT: 8000,
  /** timeLimitMs に対する qsearch 時間予算比率 */
  QSEARCH_TOTAL_TIME_RATIO: 0.05,
  /** qsearch 時間予算の最小値 [ms] */
  QSEARCH_TOTAL_TIME_MIN_MS: 20,
  /** qsearch 時間予算の最大値 [ms] */
  QSEARCH_TOTAL_TIME_MAX_MS: 80,
  /** timeLimitMs 未指定時の qsearch 時間予算 [ms] */
  QSEARCH_FIXED_TIME_BUDGET_MS: 30,
  /** timeLimitMs がこの値未満なら qsearch を skip */
  QSEARCH_MIN_TIME_LIMIT_MS: 300,
  /** 現在の反復深化深度がこの値未満なら qsearch を使わない */
  QSEARCH_MIN_ROOT_DEPTH: 4,
  /** 盤面石数がこの値未満なら qsearch を skip */
  QSEARCH_MIN_STONES: 5,
  /** 全体 deadline に対する安全マージン [ms] */
  QSEARCH_DEADLINE_SAFETY_MS: 5,
} as const;