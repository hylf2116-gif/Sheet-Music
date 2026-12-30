'use client';

import { useEffect, useRef, useState } from 'react';
import { useT } from '../lib/i18n';
import ColorModePicker, { PERSON_PALETTE, type ColorMode } from './ColorModePicker';

export interface LayerOwner {
  ownerId: string;
  label: string;
  color: string;
  isMe: boolean;
}

interface Props {
  owners: LayerOwner[];
  hiddenOwners: Set<string>;
  rightOffset: number;
  onToggle: (ownerId: string) => void;
  onShowAll: () => void;
  onOnlyMine: () => void;
  onClose: () => void;
  // Color by person
  colorMode: ColorMode;
  isHost: boolean;
  people: { clientId: string; label: string; color: string; isMe: boolean }[];
  onSetPersonColor: (clientId: string, color: string) => void;
  onSetColorMode: (mode: ColorMode) => void;
}

export default function LayersPopover({
  owners, hiddenOwners, rightOffset,
  onToggle, onShowAll, onOnlyMine, onClose,
  colorMode, isHost, people, onSetPersonColor, onSetColorMode,
}: Props) {
  const t = useT();
  // Whose color swatches are open for picking (clientId)
  const [picking, setPicking] = useState<string | null>(null);
  const byPerson = colorMode !== 'free';
  const canEdit = (cid: string, isMe: boolean) => isHost || (colorMode === 'self' && isMe);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="phone-sheet" style={{
        position: 'fixed',
        right: rightOffset + 56,
        top: '50%',
        transform: 'translateY(-50%)',
        zIndex: 40,
        width: 260,
        backgroundColor: 'var(--modal-bg)',
        border: '1px solid var(--border-md)',
        borderRadius: 14,
        boxShadow: '0 8px 32px rgba(0,0,0,0.32)',
        backdropFilter: 'blur(18px) saturate(1.6)',
        overflowX: 'hidden', maxHeight: 'calc(100dvh - 24px)', overflowY: 'auto', overscrollBehavior: 'contain',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 10px 6px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
            strokeLinecap="round" strokeLinejoin="round"
            style={{ width: 14, height: 14, color: 'var(--t2)', flexShrink: 0 }}>
            <polygon points="12 2 2 7 12 12 22 7 12 2" />
            <polyline points="2 17 12 22 22 17" />
            <polyline points="2 12 12 17 22 12" />
          </svg>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--t)', letterSpacing: 0.1 }}>{t('Layers')}</span>
        </div>
        <button
          onClick={onClose}
          style={{ width: 20, height: 20, border: 'none', background: 'transparent', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--t3)',
            borderRadius: 5, padding: 0 }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
            strokeLinecap="round" strokeLinejoin="round" style={{ width: 11, height: 11 }}>
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Quick actions */}
      <div style={{ display: 'flex', gap: 5, padding: '0 10px 7px' }}>
        {(['Show all', 'Only mine'] as const).map(label => (
          <button
            key={label}
            onClick={label === 'Show all' ? onShowAll : onOnlyMine}
            style={{
              flex: 1, fontSize: 11, fontWeight: 500, padding: '4px 0', borderRadius: 7,
              border: '1px solid var(--border)', background: 'transparent', color: 'var(--t2)',
              cursor: 'pointer',
            }}
            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'var(--surface)'; (e.currentTarget as HTMLButtonElement).style.color = 'var(--t)'; }}
            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; (e.currentTarget as HTMLButtonElement).style.color = 'var(--t2)'; }}
          >
            {t(label)}
          </button>
        ))}
      </div>

      <div style={{ height: 1, background: 'var(--divider)', margin: '0 10px 4px' }} />

      {/* Colors by person */}
      {(isHost || byPerson) && (
        <div style={{ padding: '2px 12px 10px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {isHost && <ColorModePicker value={colorMode} onChange={onSetColorMode} compact />}
          {byPerson && people.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {people.map(person => {
                const editable = canEdit(person.clientId, person.isMe);
                const open = picking === person.clientId && editable;
                const initial = (person.label.trim()[0] || '?').toUpperCase();
                return (
                  <div key={person.clientId} style={{ borderRadius: 10, background: open ? 'var(--surface)' : 'transparent', padding: open ? '4px 6px 8px' : '0 6px' }}>
                    <button type="button" disabled={!editable}
                      onClick={() => setPicking(p => (p === person.clientId ? null : person.clientId))}
                      title={editable ? t('Change color') : undefined}
                      style={{ display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '4px 0', background: 'transparent',
                        border: 'none', cursor: editable ? 'pointer' : 'default', color: 'var(--t)', fontSize: 13, textAlign: 'left' }}>
                      <span style={{ width: 24, height: 24, borderRadius: 12, background: person.color, flexShrink: 0, color: 'white',
                        fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{initial}</span>
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {person.label}{person.isMe && <span style={{ marginLeft: 5, fontSize: 10, color: 'var(--t3)' }}>{t('you')}</span>}
                      </span>
                      {editable && (
                        <span style={{ fontSize: 11, color: open ? 'var(--color-indigo-500)' : 'var(--t3)', flexShrink: 0 }}>{open ? t('Done') : t('Change')}</span>
                      )}
                    </button>
                    {open && (
                      <div role="radiogroup" aria-label={t('Change color')}
                        style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6, padding: '6px 0 0 33px' }}>
                        {PERSON_PALETTE.map(c => {
                          const on = c === person.color.toLowerCase();
                          const takenBy = people.find(o => o.clientId !== person.clientId && o.color.toLowerCase() === c);
                          return (
                            <button key={c} type="button" role="radio" aria-checked={on}
                              aria-label={takenBy ? t('Also used by {name}', { name: takenBy.label }) : t('Change color')}
                              title={takenBy ? t('Also used by {name}', { name: takenBy.label }) : undefined}
                              onClick={() => { onSetPersonColor(person.clientId, c); setPicking(null); }}
                              style={{ width: 24, height: 24, borderRadius: 12, background: c, border: 'none', cursor: 'pointer', position: 'relative',
                                boxShadow: on ? `0 0 0 2px var(--modal-bg), 0 0 0 4px ${c}` : 'none', opacity: takenBy && !on ? 0.45 : 1 }}>
                              {on && <svg viewBox="0 0 24 24" style={{ width: 13, height: 13, position: 'absolute', inset: 0, margin: 'auto' }} fill="none" stroke="white" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <div style={{ height: 1, background: 'var(--divider)' }} />
        </div>
      )}

      {/* Owner rows */}
      {owners.length === 0 ? (
        <p style={{ padding: '8px 12px 12px', fontSize: 12, color: 'var(--t3)', textAlign: 'center' }}>
          {t('No annotations yet')}
        </p>
      ) : (
        <div style={{ maxHeight: 260, overflowY: 'auto', paddingBottom: 6 }}>
          {owners.map(o => {
            const hidden = hiddenOwners.has(o.ownerId);
            return (
              <div
                key={o.ownerId}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8, padding: '5px 10px',
                  opacity: hidden ? 0.45 : 1, transition: 'opacity 0.15s',
                }}
              >
                {/* Color dot */}
                <div style={{ width: 8, height: 8, borderRadius: 4, background: o.color, flexShrink: 0 }} />

                {/* Label */}
                <span style={{
                  flex: 1, fontSize: 13, color: 'var(--t)', overflow: 'hidden',
                  textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                  {o.label}
                  {o.isMe && (
                    <span style={{ marginLeft: 5, fontSize: 10, color: 'var(--t3)', fontWeight: 400 }}>{t('you')}</span>
                  )}
                </span>

                {/* Eye toggle */}
                <button
                  onClick={() => onToggle(o.ownerId)}
                  title={hidden ? t('Show layer') : t('Hide layer')}
                  style={{
                    width: 24, height: 24, borderRadius: 6, border: 'none',
                    background: 'transparent', cursor: 'pointer', display: 'flex',
                    alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                    color: hidden ? 'var(--t3)' : 'var(--t2)', padding: 0,
                  }}
                  onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'var(--surface)'; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
                >
                  {hidden ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
      strokeLinecap="round" strokeLinejoin="round" style={{ width: 14, height: 14 }}>
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
      strokeLinecap="round" strokeLinejoin="round" style={{ width: 14, height: 14 }}>
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}
