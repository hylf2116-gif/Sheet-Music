'use client';

// Small animated pieces shared by the home page and the room. The movement itself is in globals.css ("Motion").

/** Three notes hopping on a staff: used wherever something is loading. */
export function NotesLoader({ size = 64, still = false }: { size?: number; /** off screen: don't spend power on moving */ still?: boolean }) {
  return (
    <svg className={still ? undefined : 'mo-loader'} width={size} height={size * 0.6} viewBox="0 0 80 48" aria-hidden fill="currentColor">
      {[14, 21, 28, 35, 42].map(y => <rect key={y} x="0" y={y} width="80" height="0.8" opacity="0.35" />)}
      {[14, 36, 58].map((x, i) => (
        <g key={x} style={{ animationDelay: `${i * 0.16}s` }}>
          <ellipse cx={x} cy="35" rx="5" ry="3.7" transform={`rotate(-20 ${x} 35)`} />
          <rect x={x + 3.6} y="13" width="1.4" height="21" />
        </g>
      ))}
    </svg>
  );
}

/** A red pen stroke that draws itself under a word, like a teacher's mark. */
export function PenStroke() {
  return (
    <svg className="mo-pen" viewBox="0 0 300 22" preserveAspectRatio="none" aria-hidden>
      <path pathLength={1} d="M6 13C60 5 110 6 150 10C200 15 250 12 294 6" />
    </svg>
  );
}

const NOTES = [
  { left: '8%', size: 30, time: 19, delay: 0, glyph: '♪' },
  { left: '22%', size: 20, time: 25, delay: -9, glyph: '♩' },
  { left: '38%', size: 26, time: 22, delay: -15, glyph: '♫' },
  { left: '61%', size: 22, time: 27, delay: -4, glyph: '♪' },
  { left: '78%', size: 32, time: 21, delay: -12, glyph: '♩' },
  { left: '91%', size: 22, time: 24, delay: -18, glyph: '♫' },
];

/** Faint notes drifting up behind the home page. */
export function DriftingNotes() {
  return (
    <div className="mo-drift" aria-hidden>
      {NOTES.map(n => (
        <span key={n.left} style={{ left: n.left, fontSize: n.size, animationDuration: `${n.time}s`, animationDelay: `${n.delay}s` }}>
          {n.glyph + '\uFE0E'}
        </span>
      ))}
    </div>
  );
}
