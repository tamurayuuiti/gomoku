// src/components/Intersection.tsx
// 盤の交点 1 つ。石・直前の手の印・禁じ手の印を描き、押せる範囲とキーボードの移動先を兼ねる。
// 1 手ごとの再描画を数か所に抑えるため、値が変わった交点だけが描き直される。

import { memo } from 'react';
import type { Player } from '@/types/game';
import { formatPosition } from '@/utils/boardView';

interface IntersectionProps {
  row: number;
  col: number;
  value: Player | null;
  isLastMove: boolean;
  /** いまの手番にとって禁じ手の点か（表示専用） */
  isForbidden: boolean;
  /** 直前に打とうとして止められた点か。ホバーのない端末でも印を残す */
  isRefused: boolean;
  /** Tab で盤に入ったときに止まる点か */
  isTabStop: boolean;
  onPlay: (row: number, col: number) => void;
  onFocusPoint: (row: number, col: number) => void;
}

const Intersection = memo(
  ({
    row,
    col,
    value,
    isLastMove,
    isForbidden,
    isRefused,
    isTabStop,
    onPlay,
    onFocusPoint,
  }: IntersectionProps) => {
    const content =
      value === null
        ? isForbidden
          ? '空き、黒の禁じ手'
          : '空き'
        : `${value === 'Black' ? '黒' : '白'}${isLastMove ? '、直前の手' : ''}`;

    return (
      <div
        role="gridcell"
        className="point"
        data-point={`${row}-${col}`}
        data-forbidden={(isForbidden && value === null) || undefined}
        data-refused={isRefused || undefined}
        aria-label={`${formatPosition({ row, col })} ${content}`}
        tabIndex={isTabStop ? 0 : -1}
        onClick={() => onPlay(row, col)}
        onFocus={() => onFocusPoint(row, col)}
      >
        {value ? (
          <span className={value === 'Black' ? 'stone stone-black' : 'stone stone-white'}>
            {isLastMove && <span className="last-move" />}
          </span>
        ) : isForbidden || isRefused ? (
          <svg className="forbidden-mark" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" />
          </svg>
        ) : (
          <span className="stone stone-preview" />
        )}
      </div>
    );
  }
);

Intersection.displayName = 'Intersection';

export default Intersection;
