// src/components/NewGameDialog.tsx
// 新しい対局の条件を選ぶダイアログ。
// 相手・石・禁じ手の変更は、すべて次の対局の条件としてここで選ぶ。「始める」を押すまで
// いまの対局には影響しないため、やり直しと設定変更の確認を兼ねる。

import { useLayoutEffect, useRef, useState } from 'react';
import type { GameSettings } from '@/hooks/useGameSettings';
import { AI_LEVELS, AI_LEVEL_TABLE } from '@/utils/ai/constants';

interface NewGameDialogProps {
  settings: GameSettings;
  /** 始めると失われる手数。失う対局がなければ 0 */
  movesToLose: number;
  onStart: (settings: GameSettings) => void;
  onClose: () => void;
}

const NewGameDialog = ({ settings, movesToLose, onStart, onClose }: NewGameDialogProps) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(settings);

  // 閉じるときのフォーカスの復帰は、要素が DOM にあるうちに close() する必要がある。
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>('input:checked')?.focus();
    return () => dialog.close();
  }, []);

  const change = (changes: Partial<GameSettings>) =>
    setDraft((current) => ({ ...current, ...changes }));

  return (
    <dialog
      ref={dialogRef}
      className="dialog"
      aria-labelledby="new-game-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // 背景（dialog 要素そのもの）を押したときだけ閉じる。
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onStart(draft);
        }}
      >
        <h2 id="new-game-title">新しい対局</h2>

        <fieldset>
          <legend>相手</legend>
          <div className="choices">
            <label>
              <input
                type="radio"
                name="opponent"
                checked={draft.gameMode === 'PvE'}
                onChange={() => change({ gameMode: 'PvE' })}
              />
              AI と対局
            </label>
            <label>
              <input
                type="radio"
                name="opponent"
                checked={draft.gameMode === 'PvP'}
                onChange={() => change({ gameMode: 'PvP' })}
              />
              この画面で 2 人
            </label>
          </div>
        </fieldset>

        <fieldset disabled={draft.gameMode === 'PvP'}>
          <legend>AI の強さ</legend>
          <div className="choices">
            {AI_LEVELS.map((level) => (
              <label key={level}>
                <input
                  type="radio"
                  name="level"
                  checked={draft.aiLevel === level}
                  onChange={() => change({ aiLevel: level })}
                />
                {AI_LEVEL_TABLE[level].label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset disabled={draft.gameMode === 'PvP'}>
          <legend>あなたの石</legend>
          <div className="choices">
            <label>
              <input
                type="radio"
                name="color"
                checked={draft.playerColor === 'Black'}
                onChange={() => change({ playerColor: 'Black' })}
              />
              <span className="stone stone-black" aria-hidden="true" />
              黒（先手）
            </label>
            <label>
              <input
                type="radio"
                name="color"
                checked={draft.playerColor === 'White'}
                onChange={() => change({ playerColor: 'White' })}
              />
              <span className="stone stone-white" aria-hidden="true" />
              白（後手）
            </label>
          </div>
        </fieldset>

        <fieldset aria-describedby="forbidden-rule-note">
          <legend>禁じ手</legend>
          <div className="choices">
            <label>
              <input
                type="radio"
                name="forbidden"
                checked={draft.useForbiddenRule}
                onChange={() => change({ useForbiddenRule: true })}
              />
              あり
            </label>
            <label>
              <input
                type="radio"
                name="forbidden"
                checked={!draft.useForbiddenRule}
                onChange={() => change({ useForbiddenRule: false })}
              />
              なし
            </label>
          </div>
          <p id="forbidden-rule-note" className="dialog-note">
            {draft.useForbiddenRule
              ? '黒は三三・四四・長連（6つ以上の並び）に打てません。白に制限はありません。'
              : '黒もどこにでも打てます。ただし、黒の勝ちはちょうど5つ並べたときだけです。'}
          </p>
        </fieldset>

        {movesToLose > 0 && (
          <p className="dialog-warning">始めると、いまの対局（{movesToLose} 手）は消えます。</p>
        )}

        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            やめる
          </button>
          <button type="submit" className="button button-primary">
            始める
          </button>
        </div>
      </form>
    </dialog>
  );
};

export default NewGameDialog;
