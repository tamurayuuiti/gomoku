// src/hooks/useGameSettings.ts
// ゲーム設定の状態管理と永続化を担うカスタムフック。
//
// 注意:
//   - 設定は対局の条件であり、対局を始めるときにまとめて適用する（途中では変えない）。
//   - 設定値の検証は settingsStorage.ts が担う。

import { useCallback, useEffect, useState } from 'react';
import type { PersistedSettings } from '@/utils/settingsStorage';
import { loadSettings, saveSettings } from '@/utils/settingsStorage';

/** 対局の条件 */
export type GameSettings = Omit<PersistedSettings, 'version'>;

export const useGameSettings = (): {
  settings: GameSettings;
  applySettings: (settings: GameSettings) => void;
} => {
  const [settings, setSettings] = useState<GameSettings>(loadSettings);

  // 書き込みの失敗は storage.ts が吸収し、対局の進行には影響しない。
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  const applySettings = useCallback((next: GameSettings) => setSettings(next), []);

  return { settings, applySettings };
};
