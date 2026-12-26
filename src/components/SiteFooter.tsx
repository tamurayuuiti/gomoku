// src/components/SiteFooter.tsx
// ガイドへのリンクとサイトの説明。登録簿（content/registry.ts）から描画する。
// 対局は保存されないため、ガイドは新しいタブで開く。

import { sortedContent } from '@/content/registry';

const SiteFooter = () => (
  <footer className="site-footer">
    <nav aria-label="ガイド">
      <ul>
        {sortedContent()
          .slice(0, 4)
          .map((entry) => (
            <li key={entry.id}>
              <a href={entry.path} target="_blank" rel="noopener noreferrer">
                {entry.title}
                <span className="sr-only">（新しいタブで開く）</span>
              </a>
            </li>
          ))}
        <li>
          <a href="/guide/" target="_blank" rel="noopener noreferrer">
            ガイド一覧
            <span className="sr-only">（新しいタブで開く）</span>
          </a>
        </li>
      </ul>
    </nav>
    <p>
      Gomoku — 無料で遊べるAI対戦のブラウザ五目並べ。対人戦・AI戦（4段階）・連珠ルール（禁じ手）対応
    </p>
  </footer>
);

export default SiteFooter;
