'use client';

import { useId } from 'react';

// The Unino mark: a U, a ribbon flying around it, a note growing out of its right arm, and a star.
// Each part is its own shape so it can move on its own (see "Logo" in globals.css).
// app/icon.svg and scripts/make-icons.cjs use the same paths.
export const MARK = {
  note: 'M114.5 55V33.6C114.5 21 125 13.4 147 6.4Q149 5.9 149 7.8V41.2C149 48 144 53.2 138.2 53.2C134.6 53.2 132.4 51.2 132.4 48C132.4 43 137 39.7 143 39.6Q144.3 39.5 144.3 38.2V24.8C131 28.2 118.8 35 118.8 45V55Z',
  u: 'M44.5 44.9A15.25 15.25 0 0 1 75 44.9V68C75 72 75.4 75.4 76.5 78.5C78 83.5 81.5 87.6 85.8 90.4C101.5 91.4 114.4 79 114.4 63.5V58.4A10.6 10.6 0 0 1 135.6 58.4V68C135.6 93 113 112.4 88.5 112.4C63 112.4 44.5 93 44.5 68Z',
  fold: 'M76.5 78.5C79 92 90 105.3 107 105.3C109.5 105.3 111.5 105.1 113.5 104.5C121 100 127.5 93 131 85C124 92.5 116 96.2 106 96.2C98.5 96.2 91.5 94.5 85.8 90.4C81 86.8 78 82.8 76.5 78.5Z',
  ribbon: 'M44.6 52.3C25.5 61.5 5.6 76.5 5.6 89.3C5.6 96.5 12 100.5 21 100.5C38 100.5 56 91 76.5 78.6C90 70.5 101 62.5 113.7 56.3C98 60.3 88 65.6 75 71.2C63 76 54.5 79.4 47 81.9C40 84 34 85.4 28.5 85.4C22.5 85.4 18.7 83 18.7 79.3C18.7 72.6 31 61.6 44.6 54.1Z',
  star: 'M31.5 23.8C33 30.4 35.6 33.4 41.4 35.1C35.6 36.8 33 39.2 31.5 45.8C30 39.2 27.4 36.8 21.6 35.1C27.4 33.4 30 30.4 31.5 23.8Z',
};
// The middle of the ribbon, from its tail to its tip
const RIBBON_LINE = 'M45 53C25 62 12 76 12 88C12 96 28 94 48 86C70 78 95 65 114 56';

export function LogoMark({ size = 28, draw = false, alive = false, onDark = false }: {
  /** width in px */
  size?: number;
  /** the parts arrive one by one */
  draw?: boolean;
  /** keeps moving gently afterwards */
  alive?: boolean;
  /** white U for dark backgrounds; otherwise it follows the light/dark theme */
  onDark?: boolean;
}) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={`lm${onDark ? ' lm-dark' : ''}${draw ? ' lm-draw' : ''}${alive ? ' lm-alive' : ''}`}
      width={size} viewBox="0 0 156 118" aria-hidden style={{ height: 'auto', aspectRatio: '156 / 118' }}>
      <defs>
        <linearGradient id={`u${id}`} x1="0.3" y1="0" x2="0.55" y2="1">
          <stop offset="0.25" className="lm-u1" /><stop offset="1" className="lm-u2" />
        </linearGradient>
        {draw && (
          <mask id={`m${id}`} maskUnits="userSpaceOnUse" x="0" y="0" width="156" height="118">
            <path className="lm-pen" d={RIBBON_LINE} pathLength={1} fill="none" stroke="#fff" strokeWidth="27" />
          </mask>
        )}
      </defs>
      <g className="lm-note"><path d={MARK.note} fill="var(--lm-gold)" /></g>
      <g className="lm-u">
        <path d={MARK.u} fill={`url(#u${id})`} />
        <path d={MARK.fold} className="lm-fold" />
      </g>
      <g mask={draw ? `url(#m${id})` : undefined}><path d={MARK.ribbon} fill="var(--lm-gold)" /></g>
      {alive && <circle className="lm-spark" r="2.1" fill="#fff" />}
      <path className="lm-star" d={MARK.star} fill="var(--lm-gold)" />
    </svg>
  );
}
