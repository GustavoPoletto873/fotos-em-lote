'use client';

import { useState } from 'react';
import { Ring } from './icons';

/* Cenas simples que fazem o papel de negativos na tela inicial. */
const scenes = [
  ['#f7b267', '#f4845f', '#7a3b69', '#2d1e4a', 70, 48],
  ['#a9d6e5', '#e8f3f5', '#4f8a6b', '#1f4d3a', 28, 26],
  ['#22314f', '#5a6fa0', '#1b2438', '#0d1220', 66, 24],
  ['#ffd6c9', '#f6a5a5', '#b5546b', '#5e2a48', 40, 44],
  ['#8fd3c8', '#f4efc9', '#e0a458', '#a3582f', 74, 34],
  ['#cfd9df', '#eef1f3', '#8595a1', '#46545f', 24, 36],
  ['#3a86a8', '#a8dadc', '#e9c46a', '#c98a3d', 58, 22],
] as const;

const paths = [
  ['M0 62Q22 44 46 60T100 52V100H0Z', 'M0 80Q30 62 58 78T100 72V100H0Z'],
  ['M0 66 26 38 44 60 66 32 100 68V100H0Z', 'M0 84 34 66 62 82 100 70V100H0Z'],
  ['M0 60H100V100H0Z', 'M0 76Q26 70 50 76T100 76V100H0Z'],
];

function Frame({ i }: { i: number }) {
  const [marked, setMarked] = useState(false);
  const [a, b, c, d, x, y] = scenes[(i * 5) % scenes.length];
  const [far, near] = paths[(i * 2 + (i >> 2)) % paths.length];
  return (
    <button type="button" className="neg" data-marked={marked || undefined} tabIndex={-1} onClick={() => setMarked(!marked)} style={{ '--i': i } as React.CSSProperties}>
      <span className="neg-img">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id={`sky${i}`} x2="0" y2="1">
              <stop stopColor={a} />
              <stop offset=".65" stopColor={b} />
            </linearGradient>
          </defs>
          <rect width="100" height="100" fill={`url(#sky${i})`} />
          <ellipse cx={x} cy={y} rx="7" ry="10.500" fill="#fff6e0" />
          <path d={far} fill={c} />
          <path d={near} fill={d} />
        </svg>
        <Ring seed={i} />
      </span>
      <span className="neg-n">{i + 1}</span>
      <span className="neg-n neg-na">{i + 1}A</span>
    </button>
  );
}

/** Tiras de filme decorativas. Clicar revela o negativo; não muda nada no aplicativo. */
export function Film({ scanning }: { scanning: boolean }) {
  return (
    <div className="film" data-scanning={scanning || undefined} aria-hidden="true">
      {[0, 1].map((row) => (
        <div className="strip" key={row}>
          {Array.from({ length: 9 }, (_, i) => (
            <Frame key={i} i={row * 9 + i} />
          ))}
        </div>
      ))}
      <div className="beam" />
    </div>
  );
}
