// src/components/Players.tsx
// 対局者の表示。どちらの石を誰が持ち、いまどちらの番かを示す。結果は GameMessage が示す。

import type { AiLevel, GameMode, GameStatus, Player } from '@/types/game';
import { AI_LEVEL_TABLE } from '@/utils/ai/constants';

interface PlayersProps {
  gameMode: GameMode;
  /** AI 戦で人が持つ石 */
  playerColor: Player;
  aiLevel: AiLevel;
  useForbiddenRule: boolean;
  currentPlayer: Player;
  gameStatus: GameStatus;
}

const Players = ({
  gameMode,
  playerColor,
  aiLevel,
  useForbiddenRule,
  currentPlayer,
  gameStatus,
}: PlayersProps) => (
  <ul className="players" aria-label="対局者">
    {(['Black', 'White'] as const).map((color) => {
      const isAi = gameMode === 'PvE' && color !== playerColor;
      const isTurn = gameStatus === 'Playing' && currentPlayer === color;
      const name =
        gameMode === 'PvP' ? null : isAi ? `AI ${AI_LEVEL_TABLE[aiLevel].label}` : 'あなた';

      return (
        <li key={color} data-active={isTurn || undefined}>
          <span
            className={`stone ${color === 'Black' ? 'stone-black' : 'stone-white'}`}
            aria-hidden="true"
          />
          <span className="player-name">
            {/* 名前があるときは、石の色を隣の石の絵で示す */}
            <span className={name ? 'sr-only' : undefined}>{color === 'Black' ? '黒' : '白'}</span>
            {name}
          </span>
          <span className="player-state">{isTurn && (isAi ? '考慮中' : '手番')}</span>
          <span className="player-note">
            {color === 'White'
              ? '後手'
              : useForbiddenRule
                ? '先手・禁じ手あり'
                : '先手・禁じ手なし'}
          </span>
        </li>
      );
    })}
  </ul>
);

export default Players;
