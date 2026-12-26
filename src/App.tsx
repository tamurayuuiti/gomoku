// src/App.tsx
// アプリ全体の構成と主要な状態管理を担当するコンテナコンポーネント。

import { useState, useCallback, useRef, useLayoutEffect } from 'react';
import { getForbiddenReasonMessage, checkForbiddenMove } from '@/utils/gameLogic';
import { AI_LEVEL_TABLE } from '@/utils/ai/constants';
import { formatPosition } from '@/utils/boardView';
import type { Position } from '@/types/game';
import { useAiPlayer } from '@/hooks/useAiPlayer';
import { useForbiddenMoves } from '@/hooks/useForbiddenMoves';
import { useGameLogic } from '@/hooks/useGameLogic';
import { useGameSettings } from '@/hooks/useGameSettings';
import type { GameSettings } from '@/hooks/useGameSettings';
import { useTheme } from '@/hooks/useTheme';
import Board from '@/components/Board';
import GameMessage from '@/components/GameMessage';
import NewGameDialog from '@/components/NewGameDialog';
import Players from '@/components/Players';
import SiteFooter from '@/components/SiteFooter';
import ThemeSelect from '@/components/ThemeSelect';

/** 打とうとして禁じ手で止められた点と、その理由 */
interface Refusal {
  point: Position;
  reason: string;
}

const App = () => {
  const { preference, setPreference } = useTheme();
  const { settings, applySettings } = useGameSettings();
  const { gameMode, playerColor, useForbiddenRule, aiLevel } = settings;

  const {
    board,
    currentPlayer,
    gameStatus,
    lastMove,
    stoneCount,
    canUndoOne,
    executeMove,
    undoOne,
    undoToPlayerTurn,
    canUndoToPlayerTurn,
    resetGameLogic,
  } = useGameLogic(useForbiddenRule);

  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  // 禁じ手の点は表示専用。描画後に計算されるため、着手を受け付けるかの判定には使わない。
  const forbiddenMoves = useForbiddenMoves(board, currentPlayer, gameStatus, useForbiddenRule);

  const { isAiThinking, resetAiTurnState } = useAiPlayer({
    board,
    currentPlayer,
    gameStatus,
    gameMode,
    playerColor,
    aiLevel,
    useForbiddenRule,
    onMove: executeMove,
    minThinkDisplayMs: AI_LEVEL_TABLE[aiLevel].minThinkDisplayMs,
  });

  const isOver = gameStatus !== 'Playing';
  const isHumanTurn =
    !isOver && !isAiThinking && (gameMode === 'PvP' || currentPlayer === playerColor);

  // 人が打った手があるか。AI の初手だけの盤面は、失う対局とみなさない。
  const hasHumanMoved =
    gameMode === 'PvE' && playerColor === 'White' ? stoneCount >= 2 : stoneCount >= 1;

  const resetGame = useCallback(() => {
    resetAiTurnState();
    resetGameLogic();
    setRefusal(null);
  }, [resetAiTurnState, resetGameLogic]);

  const startGame = useCallback(
    (next: GameSettings) => {
      applySettings(next);
      resetGame();
      setIsDialogOpen(false);
    },
    [applySettings, resetGame]
  );

  // 交点は memo 化されているため、handlePlay の参照を固定し、最新の状態は ref から読む。
  const playContextRef = useRef({ board, currentPlayer, isHumanTurn, useForbiddenRule });
  useLayoutEffect(() => {
    playContextRef.current = { board, currentPlayer, isHumanTurn, useForbiddenRule };
  }, [board, currentPlayer, isHumanTurn, useForbiddenRule]);

  const handlePlay = useCallback(
    (row: number, col: number) => {
      const context = playContextRef.current;
      if (!context.isHumanTurn || context.board[row][col] !== null) return;

      if (context.useForbiddenRule && context.currentPlayer === 'Black') {
        const result = checkForbiddenMove(context.board, { row, col }, 'Black');
        if (result.isForbidden) {
          setRefusal({
            point: { row, col },
            reason: getForbiddenReasonMessage(result.reason),
          });
          return;
        }
      }

      setRefusal(null);
      executeMove(row, col);
    },
    [executeMove]
  );

  // 「もう一局」は押すと消えるため、フォーカスを盤に移してキーボードでも続けて打てるようにする。
  const boardRef = useRef<HTMLDivElement>(null);
  const handleRematch = () => {
    resetGame();
    boardRef.current
      ?.querySelector<HTMLElement>('[tabindex="0"]')
      ?.focus({ preventScroll: true });
  };

  // 対人戦は 1 手、AI 戦は自分の手番まで戻す。
  const canUndo =
    !isAiThinking && (gameMode === 'PvE' ? canUndoToPlayerTurn(playerColor) : canUndoOne);

  const handleUndo = () => {
    if (!canUndo) return;
    const undone = gameMode === 'PvE' ? undoToPlayerTurn(playerColor) : undoOne();
    if (!undone) return;
    // 戻した局面で AI が正しく考え直せるよう、AI の手番の状態も初期化する。
    resetAiTurnState();
    setRefusal(null);
  };

  return (
    <div className="page">
      <main className="game">
        <header className="game-header">
          <h1>五目並べ</h1>
          <ThemeSelect preference={preference} onChange={setPreference} />
        </header>

        <div className="game-status">
          <Players
            gameMode={gameMode}
            playerColor={playerColor}
            aiLevel={aiLevel}
            useForbiddenRule={useForbiddenRule}
            currentPlayer={currentPlayer}
            gameStatus={gameStatus}
          />
          <GameMessage
            gameMode={gameMode}
            playerColor={playerColor}
            currentPlayer={currentPlayer}
            gameStatus={gameStatus}
            lastMove={lastMove}
            stoneCount={stoneCount}
            refusal={refusal && `${formatPosition(refusal.point)}：${refusal.reason}`}
          />
        </div>

        <Board
          ref={boardRef}
          board={board}
          playableColor={isHumanTurn ? currentPlayer : null}
          lastMove={lastMove}
          isWon={gameStatus === 'BlackWins' || gameStatus === 'WhiteWins'}
          forbiddenMoves={forbiddenMoves}
          refusedPoint={refusal?.point ?? null}
          onPlay={handlePlay}
        />

        <div className="game-actions">
          <button type="button" className="button" onClick={handleUndo} disabled={!canUndo}>
            待った
          </button>
          <button type="button" className="button" onClick={() => setIsDialogOpen(true)}>
            {isOver ? '条件を変える' : hasHumanMoved ? '新しい対局' : '相手とルールを選ぶ'}
          </button>
          {isOver && (
            <button type="button" className="button button-primary" onClick={handleRematch}>
              もう一局
            </button>
          )}
        </div>

        <SiteFooter />
      </main>

      {isDialogOpen && (
        <NewGameDialog
          settings={settings}
          movesToLose={!isOver && hasHumanMoved ? stoneCount : 0}
          onStart={startGame}
          onClose={() => setIsDialogOpen(false)}
        />
      )}
    </div>
  );
};

export default App;
