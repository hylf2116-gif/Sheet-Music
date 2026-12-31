'use client';

import { useEffect, useRef, useState } from 'react';
import { useT } from '../lib/i18n';
import LanguagePicker from './LanguagePicker';
import AccentPicker from './AccentPicker';
import InstrumentPicker from './InstrumentPicker';
import CleanScoreToggle from './CleanScoreToggle';

// Settings for visitors who are not signed in (signed-in users use Account → Settings).
export default function GuestSettings() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); }
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(o => !o)} title={t('Settings')} aria-label={t('Settings')} aria-expanded={open}
        className="w-9 h-9 rounded-full flex items-center justify-center transition-colors hover:bg-black/[0.04]"
        style={{ color: 'var(--t3)' }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" style={{ width: 17, height: 17 }}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>
      {open && (
        <div className="fixed right-4 top-[72px] sm:absolute sm:right-0 sm:top-full sm:mt-2 z-50 rounded-2xl shadow-xl p-3 text-left"
          style={{ width: 'min(320px, calc(100vw - 32px))', maxHeight: 'calc(100dvh - 90px)', overflowY: 'auto', overscrollBehavior: 'contain', background: 'var(--modal-bg)', border: '1px solid var(--border-md)' }}>
          <p className="text-sm font-semibold mb-3" style={{ color: 'var(--t)' }}>{t('Settings')}</p>
          <p className="text-xs font-medium mb-2" style={{ color: 'var(--t3)' }}>{t('Language')}</p>
          <LanguagePicker />
          <p className="text-xs font-medium mt-4 mb-2" style={{ color: 'var(--t3)' }}>{t('My instrument')}</p>
          <InstrumentPicker />
          <p className="text-xs font-medium mt-4 mb-2" style={{ color: 'var(--t3)' }}>{t('Theme colour')}</p>
          <AccentPicker />
          <div className="mt-4"><CleanScoreToggle /></div>
          <div className="mt-4 pt-3 flex gap-3 text-xs" style={{ borderTop: '1px solid var(--divider)', color: 'var(--t3)' }}>
            <a href="/privacy" className="hover:underline">{t('Privacy')}</a>
            <a href="/terms" className="hover:underline">{t('Terms')}</a>
          </div>
        </div>
      )}
    </div>
  );
}
