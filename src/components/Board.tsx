// src/components/Board.tsx
// 盤面。罫線・星・座標・勝った石の印を描き、キーボードでの移動と着手を受け持つ。

import { Fragment, useCallback, useMemo, useState } from 'react';
import type { CSSProperties, KeyboardEvent, Ref } from 'react';
import type { BoardState, Player, Position } from '@/types/game';
import { BOARD_SIZE } from '@/utils/gameLogic';
import { COLUMN_LABELS, findWinningStones, rowLabel } from '@/utils/boardView';
import Intersection from './Intersection';

interface BoardProps {
  ref?: Ref<HTMLDivElement>;
  board: BoardState;
  /** 人が打てる手番の色。打てないとき（AI の番・終局後）は null */
  playableColor: Player | null;
  lastMove: Position | null;
  /** 勝敗が決まった盤面か。true のとき勝った石に印を付ける */
  isWon: boolean;
  forbiddenMoves: boolean[][];
  refusedPoint: Position | null;
  onPlay: (row: number, col: number) => void;
}

const LAST = BOARD_SIZE - 1;
const CENTER = (BOARD_SIZE - 1) / 2;
const STAR_POINTS = [
  [3, 3],
  [3, 11],
  [7, 7],
  [11, 3],
  [11, 11],
];

/** 外枠を除いた罫線の番号 */
const INNER_LINES = Array.from({ length: BOARD_SIZE - 2 }, (_, i) => i + 1);

const Board = ({
  ref,
  board,
  playableColor,
  lastMove,
  isWon,
  forbiddenMoves,
  refusedPoint,
  onPlay,
}: BoardProps) => {
  // Tab で入る交点は 1 つだけにし、盤の中は矢印キーで移動する。
  const [cursor, setCursor] = useState<Position>({ row: CENTER, col: CENTER });

  const handleFocusPoint = useCallback((row: number, col: number) => {
    setCursor({ row, col });
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const { row, col } = cursor;
    let next: Position;
    switch (event.key) {
      case 'ArrowUp':
        next = { row: Math.max(0, row - 1), col };
        break;
      case 'ArrowDown':
        next = { row: Math.min(LAST, row + 1), col };
        break;
      case 'ArrowLeft':
        next = { row, col: Math.max(0, col - 1) };
        break;
      case 'ArrowRight':
        next = { row, col: Math.min(LAST, col + 1) };
        break;
      case 'Home':
        next = { row, col: 0 };
        break;
      case 'End':
        next = { row, col: LAST };
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (!event.repeat) onPlay(row, col);
        return;
      default:
        return;
    }
    event.preventDefault();
    event.currentTarget
      .querySelector<HTMLElement>(`[data-point="${next.row}-${next.col}"]`)
      ?.focus();
  };

  const winningStones = useMemo(
    () => (isWon && lastMove ? findWinningStones(board, lastMove) : null),
    [isWon, lastMove, board]
  );
  const winner = winningStones && lastMove ? board[lastMove.row][lastMove.col] : null;

  return (
    <div ref={ref} className="board" data-playable={playableColor ?? undefined}>
      <div className="board-rows" aria-hidden="true">
        {Array.from({ length: BOARD_SIZE }, (_, row) => (
          <span key={row}>{rowLabel(row)}</span>
        ))}
      </div>
      <div className="board-columns" aria-hidden="true">
        {COLUMN_LABELS.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>

      <div
        role="grid"
        aria-label="盤面。矢印キーで移動し、Enter キーで打ちます"
        aria-rowcount={BOARD_SIZE}
        aria-colcount={BOARD_SIZE}
        className="board-grid"
        onKeyDown={handleKeyDown}
      >
        <div className="board-lines" aria-hidden="true">
          {INNER_LINES.map((line) => (
            <Fragment key={line}>
              <span className="line-row" style={{ '--line': line } as CSSProperties} />
              <span className="line-column" style={{ '--line': line } as CSSProperties} />
            </Fragment>
          ))}
        </div>
        <svg
          className="star-points"
          viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`}
          aria-hidden="true"
        >
          {STAR_POINTS.map(([row, col]) => (
            <circle key={`${row}-${col}`} cx={col + 0.5} cy={row + 0.5} r=".1" />
          ))}
        </svg>

        {board.map((cells, row) => (
          <div role="row" className="contents" key={row}>
            {cells.map((value, col) => (
              <Intersection
                key={col}
                row={row}
                col={col}
                value={value}
                isLastMove={lastMove?.row === row && lastMove.col === col}
                isForbidden={playableColor === 'Black' && forbiddenMoves[row][col]}
                isRefused={refusedPoint?.row === row && refusedPoint.col === col}
                isTabStop={cursor.row === row && cursor.col === col}
                onPlay={onPlay}
                onFocusPoint={handleFocusPoint}
              />
            ))}
          </div>
        ))}

        {winningStones && (
          <svg
            className="winning-stones"
            data-winner={winner}
            viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`}
            aria-hidden="true"
          >
            {winningStones.map(({ row, col }, order) => (
              <circle
                key={order}
                cx={col + 0.5}
                cy={row + 0.5}
                r=".31"
                style={{ '--order': order } as CSSProperties}
              />
            ))}
          </svg>
        )}
      </div>
    </div>
  );
};

export default Board;
