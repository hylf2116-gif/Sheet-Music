'use client';

import { useEffect, useState } from 'react';
import { useT } from '../lib/i18n';
import { ACCENTS, savedAccent, setAccent } from '../lib/accent';

// Theme choice: each tile is a tiny preview of the main colour with its highlight.
export default function AccentPicker({ columns = 4 }: { columns?: number }) {
  const t = useT();
  const [cur, setCur] = useState(ACCENTS[0].id);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the saved choice is only known in the browser
  useEffect(() => { setCur(savedAccent()); }, []);
  const chosen = ACCENTS.find(a => a.id === cur) ?? ACCENTS[0];
  return (
    <div>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {ACCENTS.map(a => (
          <button key={a.id} onClick={() => { setAccent(a.id); setCur(a.id); }} title={t(a.name)} aria-label={t(a.name)}
            aria-pressed={cur === a.id} className="ac-tile"
            style={{ background: `linear-gradient(150deg, ${a.main} 30%, ${a.bright})`, boxShadow: cur === a.id ? `0 0 0 2px var(--modal-bg, #fff), 0 0 0 4px ${a.bright}` : undefined }}>
            <svg viewBox="0 0 48 34" aria-hidden><path d="M8 13C16 8 26 17 38 10" fill="none" stroke={a.pop} strokeWidth="3.4" strokeLinecap="round" /><rect x="8" y="21" width="17" height="6" rx="3" fill={a.pop} /></svg>
          </button>
        ))}
      </div>
      <p className="text-xs mt-2" style={{ color: 'var(--t3)' }}>{t(chosen.name)}</p>
    </div>
  );
}
