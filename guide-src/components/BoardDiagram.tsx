// guide-src/components/BoardDiagram.tsx
// ガイド用 SVG 盤面図コンポーネント。
// 責務:
//   - 部分盤面(BoardDiagram)と 1 行ライン図(StripDiagram)の描画
//   - 石・着手候補(◎)・禁じ手ポイント(赤×)・星の描画
//
// 注意:
//   - 色と太さは guide.css の .diagram が持ち、本体と共有する src/tokens.css に従う。
//     石の照りの位置と禁じ手の印の形は、本体(src/index.css, Intersection.tsx)に合わせる。
//   - 盤の一部だけの図は、罫線を図の端まで伸ばして、盤が続いていることを示す。
//   - グラデーション ID はモジュールカウンタで一意化し、1 ページ複数インスタンスで衝突させない。
//   - 純粋描画のみ。判定ロジックを持たない(判定の正典は src/utils/gameLogic.ts)。

import type { ReactElement } from 'react';

export type StoneColor = 'B' | 'W';

/** 盤面セル位置 [row, col] */
export type CellPos = [number, number];

/** stones のキーは "row,col" 形式 */
export type StoneMap = Record<string, StoneColor>;

/** 盤全体の一辺の線の数。これより小さい図は盤の一部として描く */
const FULL_SIZE = 15;

let uidCounter = 0;
const nextUid = (prefix: string): string => {
  uidCounter += 1;
  return `${prefix}${uidCounter}`;
};

const Defs = ({ uid }: { uid: string }): ReactElement => (
  <defs>
    <radialGradient id={`${uid}black`} cx="0.34" cy="0.28" r="0.98">
      <stop offset="0" className="black-lit" />
      <stop offset="0.38" className="black-mid" />
      <stop offset="0.78" className="black-deep" />
    </radialGradient>
    <radialGradient id={`${uid}white`} cx="0.36" cy="0.3" r="0.95">
      <stop offset="0" className="white-lit" />
      <stop offset="0.45" className="white-mid" />
      <stop offset="1" className="white-deep" />
    </radialGradient>
  </defs>
);

interface MarkProps {
  x: number;
  y: number;
  r: number;
}

const Stone = ({ uid, x, y, r, color }: MarkProps & { uid: string; color: StoneColor }): ReactElement =>
  color === 'B' ? (
    <circle cx={x} cy={y} r={r} fill={`url(#${uid}black)`} />
  ) : (
    <circle className="stone-white" cx={x} cy={y} r={r - 0.4} fill={`url(#${uid}white)`} />
  );

/** 着手候補: 本文の「◎」と同じ二重丸 */
const CandidateMark = ({ x, y, r }: MarkProps): ReactElement => (
  <g className="candidate">
    <circle cx={x} cy={y} r={r * 0.72} />
    <circle cx={x} cy={y} r={r * 0.34} />
  </g>
);

/** 禁じ手ポイント: 本体で禁じ手の点を指したときと同じ赤い× */
const ForbiddenMark = ({ x, y, r }: MarkProps): ReactElement => {
  const k = r * 0.48;
  return (
    <path
      className="forbidden"
      strokeWidth={r * 0.27}
      d={`M${x - k} ${y - k}L${x + k} ${y + k}M${x + k} ${y - k}L${x - k} ${y + k}`}
    />
  );
};

export interface BoardDiagramProps {
  size?: number;
  stones?: StoneMap;
  star?: CellPos | null;
  forbidden?: CellPos[];
  hoshi?: CellPos[];
  cell?: number;
  pad?: number;
  stoneScale?: number;
}

export const BoardDiagram = ({
  size = 9,
  stones = {},
  star = null,
  forbidden = [],
  hoshi = [],
  cell = 34,
  pad = 20,
  stoneScale = 0.92,
}: BoardDiagramProps): ReactElement => {
  const uid = nextUid('g');
  const w = pad * 2 + cell * (size - 1);
  const rStone = (cell * stoneScale) / 2;
  const at = (r: number, c: number): [number, number] => [pad + c * cell, pad + r * cell];
  const isFull = size === FULL_SIZE;
  const [from, to] = isFull ? [pad, w - pad] : [0, w];
  const lines = Array.from({ length: size }, (_, i) => pad + i * cell)
    .map((p) => `M${from} ${p}H${to}M${p} ${from}V${to}`)
    .join('');

  return (
    <svg className="diagram" viewBox={`0 0 ${w} ${w}`} xmlns="http://www.w3.org/2000/svg" role="img">
      <Defs uid={uid} />
      <path className="lines" d={lines} />
      {isFull && <rect className="lines frame" x={pad} y={pad} width={w - pad * 2} height={w - pad * 2} />}
      {hoshi.map(([r, c]) => {
        const [x, y] = at(r, c);
        return <circle key={`hs${r}-${c}`} className="hoshi" cx={x} cy={y} r={cell * 0.1} />;
      })}
      <g className="stones">
        {Object.entries(stones).map(([key, color]) => {
          const [r, c] = key.split(',').map(Number);
          const [x, y] = at(r, c);
          return <Stone key={key} uid={uid} x={x} y={y} r={rStone} color={color} />;
        })}
      </g>
      {star
        ? (() => {
            const [x, y] = at(star[0], star[1]);
            return <CandidateMark x={x} y={y} r={rStone} />;
          })()
        : null}
      {forbidden.map(([r, c]) => {
        const [x, y] = at(r, c);
        return <ForbiddenMark key={`f${r}-${c}`} x={x} y={y} r={rStone} />;
      })}
    </svg>
  );
};

/** 1 行ライン図のセル種別: null=空 / B / W / S=注目石 / T=急所マーカー / X=禁点 */
export type StripCell = null | 'B' | 'W' | 'S' | 'T' | 'X';

export interface StripDiagramProps {
  cells: StripCell[];
  cell?: number;
  pad?: number;
  stoneScale?: number;
}

export const StripDiagram = ({
  cells,
  cell = 34,
  pad = 20,
  stoneScale = 0.92,
}: StripDiagramProps): ReactElement => {
  const uid = nextUid('s');
  const n = cells.length;
  const w = pad * 2 + cell * (n - 1);
  const h = cell * 1.5;
  const rStone = (cell * stoneScale) / 2;
  const mid = h / 2;
  const lines = `M0 ${mid}H${w}${cells.map((_, i) => `M${pad + i * cell} 0V${h}`).join('')}`;

  return (
    <svg
      className="diagram"
      style={{ width: `${w}px` }}
      viewBox={`0 0 ${w} ${h}`}
      xmlns="http://www.w3.org/2000/svg"
      role="img"
    >
      <Defs uid={uid} />
      <path className="lines" d={lines} />
      {cells.map((c, i) => {
        const x = pad + i * cell;
        if (c === 'B' || c === 'W' || c === 'S')
          return (
            <g key={i} className="stones">
              <Stone uid={uid} x={x} y={mid} r={rStone} color={c === 'W' ? 'W' : 'B'} />
              {c === 'S' && <circle className="stone-ring" cx={x} cy={mid} r={rStone * 0.6} />}
            </g>
          );
        if (c === 'T') return <CandidateMark key={i} x={x} y={mid} r={rStone} />;
        if (c === 'X') return <ForbiddenMark key={i} x={x} y={mid} r={rStone} />;
        return null;
      })}
    </svg>
  );
};
