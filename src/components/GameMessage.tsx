// src/components/GameMessage.tsx
// 盤のすぐ上に置く 1 行の通知。直前の手・打てない理由・結果を示し、読み上げの通知も兼ねる。
// 高さは CSS で固定し、文が変わっても盤が動かないようにする。

import type { GameMode, GameStatus, Player, Position } from '@/types/game';
import { formatPosition } from '@/utils/boardView';

interface GameMessageProps {
  gameMode: GameMode;
  playerColor: Player;
  currentPlayer: Player;
  gameStatus: GameStatus;
  lastMove: Position | null;
  stoneCount: number;
  /** 打とうとした点が禁じ手だったときの、点の呼び名と理由 */
  refusal: string | null;
}

const colorName = (player: Player): string => (player === 'Black' ? '黒' : '白');

const GameMessage = ({
  gameMode,
  playerColor,
  currentPlayer,
  gameStatus,
  lastMove,
  stoneCount,
  refusal,
}: GameMessageProps) => {
  const isPvE = gameMode === 'PvE';
  const isAiTurn = isPvE && currentPlayer !== playerColor;

  if (gameStatus !== 'Playing') {
    const winner: Player | null =
      gameStatus === 'BlackWins' ? 'Black' : gameStatus === 'WhiteWins' ? 'White' : null;
    const result =
      winner === null
        ? '引き分け'
        : isPvE
          ? winner === playerColor
            ? 'あなたの勝ち'
            : 'AI の勝ち'
          : `${colorName(winner)}の勝ち`;
    return (
      <p className="message" role="status">
        <strong className="message-result">{result}</strong> 全 {stoneCount} 手
      </p>
    );
  }

  if (refusal) {
    return (
      <p className="message message-refusal" role="status">
        {refusal}
      </p>
    );
  }

  if (!lastMove) {
    return (
      <p className="message" role="status">
        {isAiTurn
          ? 'AI が先に打ちます'
          : isPvE
            ? 'あなたの先手です。交点に打ちます'
            : '黒の先手です。交点に打ちます'}
      </p>
    );
  }

  const mover: Player = currentPlayer === 'Black' ? 'White' : 'Black';
  return (
    <p className="message" role="status">
      {stoneCount} 手目 {colorName(mover)} {formatPosition(lastMove)}
      {!isAiTurn && (
        <span className="sr-only">。{isPvE ? 'あなた' : colorName(currentPlayer)}の番です</span>
      )}
    </p>
  );
};

export default GameMessage;
