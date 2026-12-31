'use client';

import { useEffect, useLayoutEffect, useState } from 'react';
import { useT } from '../lib/i18n';

// A short guide shown the first time someone enters a room on this device. Teachers: draw, share,
// lead, more tools. Students: follow, draw, raise a hand.
// Each step points at a real control (marked with data-tour="…"). Skippable; never shown again.

const STORAGE_KEY = 'unino_guide_done';

interface Step { target: string; title: string; body: string }

function visibleTarget(key: string): HTMLElement | null {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${key}"]`))) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

export default function FirstTimeGuide({ isHost, ready }: { isHost: boolean; ready: boolean }) {
  const t = useT();
  const [step, setStep] = useState(-1); // -1 = not showing
  const [rect, setRect] = useState<DOMRect | null>(null);

  const steps: Step[] = isHost ? [
    { target: 'draw', title: t('Draw right on the score'), body: t('Circle, write or mark anything. Made a mistake? Undo is right there.') },
    { target: 'share', title: t('Send this link to your student'), body: t('They open it in any browser, no app needed. Whatever either of you draws shows up for the other at once.') },
    { target: 'lead', title: t('Keep everyone together'), body: t('Switch this on and every student sees your page, scrolling and playback.') },
    { target: 'more', title: t('Everything else is here'), body: t('Symbols, arrows, tuner, metronome, chat and more. Tap again to put them away.') },
  ] : [
    { target: 'follow', title: t('Go along with your teacher'), body: t('While you follow, your page turns with the teacher’s and you hear what they play.') },
    { target: 'draw', title: t('You can draw too'), body: t('Your teacher sees your marks at once, and you see theirs.') },
    { target: 'hand', title: t('A question?'), body: t('Raise your hand. Your teacher hears a sound and sees your name.') },
  ];

  // Start once the room is ready, for people who haven't seen the guide on this device.
  useEffect(() => {
    if (!ready) return;
    let done = false;
    try { done = localStorage.getItem(STORAGE_KEY) === '1'; } catch {}
    if (done) return;
    const timer = setTimeout(() => setStep(0), 800); // let the toolbar and page settle first
    return () => clearTimeout(timer);
  }, [ready]);

  // Follow the pointed-at control (window resize, toolbar moving).
  useLayoutEffect(() => {
    if (step < 0) return;
    const update = () => setRect(visibleTarget(steps[step].target)?.getBoundingClientRect() ?? null);
    update();
    window.addEventListener('resize', update);
    const iv = setInterval(update, 500);
    return () => { window.removeEventListener('resize', update); clearInterval(iv); };
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  function finish() {
    try { localStorage.setItem(STORAGE_KEY, '1'); } catch {}
    setStep(-1);
  }

  if (step < 0) return null;
  const s = steps[step];
  const last = step === steps.length - 1;

  // Card below the control if there is room, else above; kept inside the screen.
  const W = 300;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1000;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  let left = vw / 2 - W / 2, top = vh / 2 - 90;
  if (rect) {
    left = Math.min(vw - W - 12, Math.max(12, rect.left + rect.width / 2 - W / 2));
    top = rect.bottom + 12 + 170 < vh ? rect.bottom + 12 : Math.max(12, rect.top - 12 - 170);
  }

  return (
    <div role="dialog" data-guide aria-label={t('Quick tour')} style={{ position: 'fixed', inset: 0, zIndex: 70, pointerEvents: 'none' }}>
      {/* soft dim with a hole around the control */}
      {rect && (
        <div style={{
          position: 'fixed', left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12,
          borderRadius: 12, boxShadow: '0 0 0 9999px rgba(15,15,30,0.35), 0 0 0 3px var(--color-indigo-400)', transition: 'all 0.25s ease',
        }} />
      )}
      <div style={{
        position: 'fixed', left, top, width: W, pointerEvents: 'auto', background: 'white', color: '#1c1c1e',
        borderRadius: 16, padding: '16px 16px 12px', boxShadow: '0 18px 50px rgba(0,0,0,0.25)', transition: 'all 0.25s ease',
      }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent-fg)', letterSpacing: '0.06em' }}>
          {t('Step {n} of {total}', { n: step + 1, total: steps.length })}
        </div>
        <div style={{ fontSize: 16, fontWeight: 700, margin: '4px 0 6px' }}>{s.title}</div>
        <div style={{ fontSize: 13, lineHeight: 1.5, color: '#4b5563' }}>{s.body}</div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}>
          <button onClick={finish} style={{ fontSize: 12, color: '#6b7280', background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}>
            {t('Skip')}
          </button>
          <div style={{ display: 'flex', gap: 6 }}>
            {step > 0 && (
              <button onClick={() => setStep(step - 1)} style={{ fontSize: 13, padding: '7px 12px', borderRadius: 10, border: '1px solid #e5e7eb', background: 'white', cursor: 'pointer' }}>
                {t('Back')}
              </button>
            )}
            <button onClick={() => (last ? finish() : setStep(step + 1))} style={{
              fontSize: 13, fontWeight: 600, padding: '7px 14px', borderRadius: 10, border: 'none', background: 'var(--color-indigo-500)', color: 'white', cursor: 'pointer',
            }}>
              {last ? t('Start the lesson') : t('Next')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
