'use client';

import { useEffect, useRef, useState } from 'react';
import Glyph from './Glyph';
import { useT } from '../lib/i18n';

// One detected measure, in normalized page coordinates (0..1).
export interface OmrMeasure { n: number; x: number; y: number; w: number; h: number }

export interface OmrState {
  status: 'none' | 'running' | 'done' | 'error' | 'unavailable';
  // staffHeight: one 5-line staff height as a fraction of page height (absent in older results).
  pages?: { page: number; measures: OmrMeasure[]; staffHeight?: number }[];
  measureCount?: number;
  hasMusicXml?: boolean;
  // Still recognizing, but the pages finished so far (pages/measureCount) can already be used
  partial?: boolean;
  // MusicXML/MIDI file the teacher added for playback
  imported?: { name: string; kind: string } | null;
  // The teacher has checked and confirmed the bars
  confirmed?: boolean;
  progress?: { page: number; total: number | null } | null;
  startedAt?: number;
  error?: string;
  reason?: string;
  highlightedMeasure: number | null;
}

// Per-viewer display preferences; every OMR feature is optional.
export interface OmrPrefs {
  showNumbers: boolean;
  showHighlight: boolean;
  clickToHighlight: boolean;
}
export const DEFAULT_OMR_PREFS: OmrPrefs = { showNumbers: false, showHighlight: true, clickToHighlight: false };

interface Props {
  state: OmrState | null;
  isHost: boolean;
  prefs: OmrPrefs;
  musicXmlUrl: string;
  rightOffset: number;
  onPrefsChange: (p: OmrPrefs) => void;
  onDetect: () => void;
  onJump: (n: number) => boolean;
  onClearHighlight: () => void;
  onClose: () => void;
  onCheckBars?: () => void;
}

function Toggle({ label, hint, checked, onChange }: {
  label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void;
}) {
  const t = useT();
  return (
    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '6px 0', cursor: 'pointer' }}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)}
        style={{ marginTop: 2, accentColor: 'var(--color-indigo-500)' }} />
      <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <span style={{ fontSize: 12.5, color: 'var(--t)' }}>{t(label)}</span>
        {hint && <span style={{ fontSize: 11, color: 'var(--t3)' }}>{t(hint)}</span>}
      </span>
    </label>
  );
}

const btn: React.CSSProperties = {
  border: 'none', borderRadius: 8, padding: '7px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer',
};

export default function OMRPanel({
  state, isHost, prefs, musicXmlUrl, rightOffset,
  onPrefsChange, onDetect, onJump, onClearHighlight, onClose, onCheckBars,
}: Props) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [jumpText, setJumpText] = useState('');
  const [jumpError, setJumpError] = useState('');

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose]);

  const status = state?.status ?? 'none';
  // Bars can be used once recognized, also while later pages are still being recognized.
  const done = status === 'done' || (status === 'running' && !!state?.partial);
  const set = (k: keyof OmrPrefs) => (v: boolean) => onPrefsChange({ ...prefs, [k]: v });

  function submitJump(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(jumpText);
    if (!Number.isInteger(n) || n < 1) { setJumpError(t('Enter a bar number')); return; }
    if (!onJump(n)) { setJumpError(t('Bar {n} not found (1–{max})', { n, max: state?.measureCount ?? 0 })); return; }
    setJumpError('');
  }

  let statusText = '';
  if (status === 'running') {
    const p = state?.progress;
    statusText = p?.total ? t('Detecting measures… page {page} of {total}', { page: p.page, total: p.total }) : t('Detecting measures…');
    if (state?.partial) statusText += ' · ' + t('{n} bars ready to use', { n: state?.measureCount ?? 0 });
  } else if (status === 'done') statusText = state?.confirmed
    ? t('{n} bars, confirmed by the teacher', { n: state?.measureCount ?? 0 })
    : t('{n} bars detected', { n: state?.measureCount ?? 0 }) + ' · ' + t('suggested, not checked yet');
  else if (status === 'error') statusText = t(state?.error || 'Detection failed');
  else if (status === 'unavailable') statusText = t(state?.reason || 'Measure detection is not available');
  else statusText = isHost ? t('Bars have not been detected for this score yet.') : t('The host has not detected bars for this score yet.');

  return (
    <div ref={ref} className="phone-sheet" style={{
      position: 'fixed', right: rightOffset + 56, top: '50%', transform: 'translateY(-50%)', zIndex: 40,
      maxHeight: 'calc(100dvh - 24px)', overflowY: 'auto', overscrollBehavior: 'contain',
      width: 260, backgroundColor: 'var(--modal-bg)', border: '1px solid var(--border-md)', borderRadius: 14,
      boxShadow: '0 8px 32px rgba(0,0,0,0.32)', backdropFilter: 'blur(18px) saturate(1.6)', padding: 12,
      display: 'flex', flexDirection: 'column', gap: 8,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t)' }}>{t('Measures')}</span>
        <button onClick={onClose} title={t('Close')} style={{ ...btn, padding: '2px 6px', background: 'transparent', color: 'var(--t3)' }}><Glyph name="close" size={13} /></button>
      </div>

      <div style={{ fontSize: 12, color: status === 'error' ? '#ef4444' : 'var(--t2)', display: 'flex', alignItems: 'center', gap: 6 }}>
        {status === 'running' && (
          <span style={{ width: 10, height: 10, borderRadius: 5, border: '2px solid var(--color-indigo-400)', borderTopColor: 'transparent', display: 'inline-block', animation: 'spin 1s linear infinite', flexShrink: 0 }} />
        )}
        <span>{statusText}</span>
      </div>
      {status === 'running' && (
        <div style={{ fontSize: 11, color: 'var(--t3)' }}>{t('Takes about 1 minute per page. You can keep teaching meanwhile.')}</div>
      )}

      {isHost && status === 'done' && onCheckBars && (
        <button onClick={() => { onCheckBars(); onClose(); }} style={{
          ...btn, background: state?.confirmed ? 'transparent' : 'var(--color-indigo-500)', color: state?.confirmed ? 'var(--t2)' : 'white',
          border: state?.confirmed ? '1px solid var(--border-md)' : 'none',
        }}>
          {state?.confirmed ? t('Check bars again') : t('Check and confirm bars')}
        </button>
      )}

      {isHost && (status === 'none' || status === 'error' || status === 'done') && (
        <button onClick={onDetect} style={{
          ...btn, background: done ? 'transparent' : 'var(--color-indigo-500)', color: done ? 'var(--t3)' : 'white',
          border: done ? '1px solid var(--border-md)' : 'none',
        }}>
          {done ? t('Detect again') : t('Detect measures')}
        </button>
      )}

      {done && (
        <>
          <div style={{ height: 1, background: 'var(--divider)', margin: '2px 0' }} />
          <Toggle label="Show bar numbers" checked={prefs.showNumbers} onChange={set('showNumbers')} />
          <Toggle label="Show highlighted bar" hint="Highlights are shared with everyone in the room."
            checked={prefs.showHighlight} onChange={set('showHighlight')} />
          <Toggle label="Click a bar to highlight it" hint="While on, clicking inside a bar highlights it instead of drawing."
            checked={prefs.clickToHighlight} onChange={set('clickToHighlight')} />
          {state?.highlightedMeasure != null && (
            <button onClick={onClearHighlight} style={{ ...btn, background: 'transparent', color: 'var(--t2)', border: '1px solid var(--border-md)' }}>
              {t('Clear highlight (bar {n})', { n: state.highlightedMeasure })}
            </button>
          )}

          <div style={{ height: 1, background: 'var(--divider)', margin: '2px 0' }} />
          <form onSubmit={submitJump} style={{ display: 'flex', gap: 6 }}>
            <input value={jumpText} onChange={e => { setJumpText(e.target.value); setJumpError(''); }}
              inputMode="numeric" placeholder={t('Go to bar…')} aria-label={t('Bar number')}
              style={{ flex: 1, minWidth: 0, fontSize: 12, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border-md)', background: 'transparent', color: 'var(--t)' }} />
            <button type="submit" style={{ ...btn, background: 'var(--color-indigo-500)', color: 'white' }}>{t('Go')}</button>
          </form>
          {jumpError && <div style={{ fontSize: 11, color: '#ef4444' }}>{jumpError}</div>}
          {isHost && <div style={{ fontSize: 11, color: 'var(--t3)' }}>{t('When you jump, everyone in the room jumps too.')}</div>}

          {state?.hasMusicXml && (
            <>
              <div style={{ height: 1, background: 'var(--divider)', margin: '2px 0' }} />
              <a href={musicXmlUrl} download style={{ ...btn, textAlign: 'center', textDecoration: 'none', background: 'transparent', color: 'var(--t2)', border: '1px solid var(--border-md)' }}>
                {t('Export MusicXML')}
              </a>
              <div style={{ fontSize: 11, color: 'var(--t3)' }}>{t('Automatic recognition — notes may contain mistakes.')}</div>
            </>
          )}
        </>
      )}
    </div>
  );
}
