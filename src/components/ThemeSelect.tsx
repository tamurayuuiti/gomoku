// src/components/ThemeSelect.tsx
// 表示テーマの選択。3 つの状態と現在の値を文字で示す（自動は端末の設定に従う）。

import type { ThemePreference } from '@/hooks/useTheme';

interface ThemeSelectProps {
  preference: ThemePreference;
  onChange: (preference: ThemePreference) => void;
}

const OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'テーマ：自動' },
  { value: 'light', label: 'テーマ：ライト' },
  { value: 'dark', label: 'テーマ：ダーク' },
];

const ThemeSelect = ({ preference, onChange }: ThemeSelectProps) => (
  <span className="theme-select">
    <select
      aria-label="表示テーマ"
      value={preference}
      onChange={(event) => {
        const selected = OPTIONS.find((option) => option.value === event.target.value);
        if (selected) onChange(selected.value);
      }}
    >
      {OPTIONS.map(({ value, label }) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  </span>
);

export default ThemeSelect;
