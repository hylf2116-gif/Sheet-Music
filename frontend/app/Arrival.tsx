'use client';

// What a new person meets on the way into a room: the "opening" screen behind an invitation link,
// the notice while the connection is down, and the tip for things WeChat's own browser can't do.

import { useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { useT } from '../lib/i18n';
import { LogoMark } from './Logo';
import { MovingBackground } from './HomeHero';
import { NotesLoader } from './Motion';

export type Opening = { rid: string; atPage?: number; status: 'loading' | 'slow' | 'missing' | 'failed' };

/** WeChat opens links in its own small browser. */
export const inWeChat = () => typeof navigator !== 'undefined' && /MicroMessenger/i.test(navigator.userAgent);

const button: React.CSSProperties = {
  height: 44, padding: '0 22px', borderRadius: 12, border: 'none', cursor: 'pointer',
  fontSize: 15, fontWeight: 600, color: '#fff', background: 'var(--color-indigo-500)',
};
const quietButton: React.CSSProperties = { ...button, background: 'transparent', color: 'var(--t2)', border: '1px solid var(--border-md)' };

export function OpeningScreen({ opening, onRetry, onHome }: { opening: Opening; onRetry: () => void; onHome: () => void }) {
  const t = useT();
  const { status } = opening;
  const waiting = status === 'loading' || status === 'slow';
  return (
    <div role="status" style={{
      minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      gap: 18, padding: 24, textAlign: 'center', position: 'relative', isolation: 'isolate', color: 'var(--page-ink)',
    }}>
      <MovingBackground />
      <LogoMark size={150} draw alive />
      {waiting ? (
        <>
          <NotesLoader size={84} />
          <div style={{ fontSize: 15, color: 'var(--t2)' }}>{status === 'slow' ? t('The connection is slow…') : t('Opening the score…')}</div>
        </>
      ) : (
        <>
          <div style={{ fontSize: 17, fontWeight: 600 }}>
            {status === 'missing' ? t('This score could not be found') : t('Could not reach Unino')}
          </div>
          <p style={{ fontSize: 14, color: 'var(--t2)', maxWidth: 320, lineHeight: 1.6 }}>
            {status === 'missing'
              ? t('Ask for a new link.')
              : t('Check your internet connection.')}
          </p>
          <div style={{ display: 'flex', gap: 10 }}>
            <button onClick={onHome} style={quietButton}>{t('Back to home')}</button>
            {status === 'failed' && <button onClick={onRetry} style={{ ...button, background: 'var(--pop)', color: 'var(--pop-ink)' }}>{t('Try again')}</button>}
          </div>
        </>
      )}
    </div>
  );
}

/** Shown in a room while the live connection is down. Short drops (under 1.5 s) stay silent. */
export function ConnectionNotice({ socket }: { socket: Socket }) {
  const t = useT();
  const [state, setState] = useState<'ok' | 'down' | 'back'>('ok');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown = false;
    const down = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (!socket.connected) { shown = true; setState('down'); } }, 1500);
    };
    const up = () => {
      clearTimeout(timer);
      if (!shown) return;
      shown = false;
      setState('back');
      timer = setTimeout(() => setState('ok'), 2000);
    };
    socket.on('disconnect', down);
    socket.on('connect', up);
    if (!socket.connected) down();
    return () => { clearTimeout(timer); socket.off('disconnect', down); socket.off('connect', up); };
  }, [socket]);
  if (state === 'ok') return null;
  return (
    <div role="status" key={state} className="mo-notice" style={{
      position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 68px)', left: '50%', transform: 'translateX(-50%)',
      zIndex: 60, pointerEvents: 'none', width: 'max-content', maxWidth: 'calc(100vw - 24px)',
      display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderRadius: 12,
      fontSize: 13, lineHeight: 1.45, color: '#fff', boxShadow: '0 8px 24px rgba(0,0,0,.25)',
      background: state === 'down' ? '#8a5a12' : '#2f7d4f',
    }}>
      {state === 'down' && <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" style={{ flex: 'none' }} />}
      <span>{state === 'down'
        ? t('Reconnecting…')
        : t('Connected again')}</span>
    </div>
  );
}

/** In WeChat, on the way to the phone's own browser. WeChat only lets people out through its ··· menu. */
export function MoveScreen({ onStay }: { onStay: () => void }) {
  const t = useT();
  return (
    <div style={{ minHeight: '100dvh', position: 'relative', isolation: 'isolate', color: 'var(--page-ink)', padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18, textAlign: 'center' }}>
      <MovingBackground />
      <svg aria-hidden viewBox="0 0 90 120" width="90" height="120" fill="none" stroke="var(--pop)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"
        className="animate-bounce" style={{ position: 'absolute', top: 14, right: 22, zIndex: 1 }}>
        <path d="M12 112C54 98 74 62 74 12M58 28 74 10l12 20" />
      </svg>
      <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18 }}>
      <LogoMark size={110} alive />
      <h1 style={{ fontSize: 21, fontWeight: 700 }}>{t('Continue in your browser')}</h1>
      <ol style={{ fontSize: 17, lineHeight: 2, textAlign: 'left', paddingLeft: 22, listStyle: 'decimal' }}>
        <li>{t('Tap ··· at the top right of WeChat')}</li>
        <li>{t('Choose “Open in browser”')}</li>
      </ol>
      <p style={{ fontSize: 14, color: 'var(--t2)' }}>{t('Your lesson opens there by itself.')}</p>
      <button onClick={onStay} style={quietButton}>{t('Stay in WeChat')}</button>
      </div>
    </div>
  );
}

/** How to leave WeChat's browser for the phone's own one. */
export function BrowserTip({ reason, isHost, onClose }: { reason: 'export' | 'mic' | 'upload'; isHost: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" className="unino-modal w-full max-w-sm rounded-2xl p-6 shadow-2xl"
        style={{ backgroundColor: 'var(--modal-bg)', border: '1px solid var(--border-md)', color: 'var(--t)' }}>
        <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 8 }}>
          {reason === 'upload' ? t('Open Unino in your browser') : reason === 'export' ? t('WeChat can’t save this file') : t('WeChat can’t use the microphone here')}
        </h2>
        <ol style={{ fontSize: 15, lineHeight: 1.9, paddingLeft: 20, listStyle: 'decimal', marginBottom: 12 }}>
          <li>{t('Tap ··· at the top right of WeChat')}</li>
          <li>{t('Choose “Open in browser”')}</li>
          {reason === 'upload' && <li>{t('Tap “Upload Score” there')}</li>}
        </ol>
        {reason === 'upload' && (
          <p style={{ fontSize: 13, color: 'var(--t3)', marginBottom: 14 }}>{t('Is the PDF in a WeChat chat? Open it there, tap ··· and save it to your phone first.')}</p>
        )}
        {isHost && (
          <p style={{ fontSize: 13, color: 'var(--t3)', marginBottom: 14 }}>{t('Sign in there to stay the host.')}</p>
        )}
        <button onClick={onClose} style={{ ...button, width: '100%' }}>{t('Got it')}</button>
      </div>
    </div>
  );
}
