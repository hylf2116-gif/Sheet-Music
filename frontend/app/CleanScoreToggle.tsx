'use client';

import { useEffect, useState } from 'react';
import { useT } from '../lib/i18n';
import { cleanScoreOn, setCleanScore } from '../lib/cleanScan';

// Settings switch for the "clean score" look (scans shown as crisp ink on the app's paper).
export default function CleanScoreToggle() {
  const t = useT();
  const [on, setOn] = useState(true);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- read the saved choice after mount
  useEffect(() => { setOn(cleanScoreOn()); }, []);
  return (
    <button onClick={() => { setCleanScore(!on); setOn(!on); }} aria-pressed={on}
      className="w-full flex items-center justify-between gap-3 text-left">
      <span>
        <span className="block text-sm font-medium" style={{ color: 'var(--t)' }}>{t('Clean score look')}</span>
        <span className="block text-xs mt-0.5" style={{ color: 'var(--t3)' }}>{t('Removes the scan tint and grey, and blends the page with the app')}</span>
      </span>
      <span className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${on ? 'bg-indigo-600' : 'bg-black/15'}`}>
        <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-4' : 'translate-x-0.5'}`} />
      </span>
    </button>
  );
}
