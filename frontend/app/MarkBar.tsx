'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useT } from '../lib/i18n';

const COLORS = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#007aff', '#af52de', '#1c1c1e'];
const SVG = { viewBox: '0 0 24 24', width: 17, height: 17, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

interface Props {
  ann: any;                                              // eslint-disable-line @typescript-eslint/no-explicit-any -- marks are loose objects everywhere
  box: { x: number; y: number; w: number; h: number };   // in page units, 0 to 1
  colorLocked?: boolean;
  onChange: (changes: Record<string, unknown>) => void;
  onEdit: () => void;
  onCopy: () => void;
  onDelete: () => void;
}

/** The small bar beside a selected mark. It stands above the mark, or below when there is no room. */
export default function MarkBar({ ann, box, colorLocked, onChange, onEdit, onCopy, onDelete }: Props) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current, page = el?.offsetParent as HTMLElement | null;
    if (!el || !page) return;
    const place = () => {
      const W = page.clientWidth, H = page.clientHeight, w = el.offsetWidth, h = el.offsetHeight;
      const r = page.getBoundingClientRect();
      // stay on the part of the page that can be seen (zoomed in, it is wider than the screen)
      const lo = Math.max(6, 8 - r.left), hi = Math.min(W - 6, window.innerWidth - 8 - r.left) - w;
      const left = Math.max(lo, Math.min(hi, (box.x + box.w / 2) * W - w / 2));
      const above = box.y * H - h - 14, below = (box.y + box.h) * H + 14;
      const top = above < 4 || r.top + above < 70 ? Math.min(below, H - h - 4) : above;
      setPos({ left, top });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(page);
    return () => ro.disconnect();
  }, [box.x, box.y, box.w, box.h]);

  function resize(k: number) {
    if (ann.type === 'text') onChange({ fontSize: Math.max(0.008, Math.min(0.12, (ann.fontSize || 0.03) * k)) });
    else if (ann.type === 'symbol') onChange({ x: ann.x + ann.w * (1 - k) / 2, y: ann.y + ann.h * (1 - k) / 2, w: ann.w * k, h: ann.h * k });
    else onChange({ strokeWidth: Math.max(1, Math.min(40, (ann.strokeWidth || 2) * (k > 1 ? 1.4 : 1 / 1.4))) });
  }

  const btn = 'cp-btn w-9 h-9 shrink-0';
  return (
    <div ref={ref} role="toolbar" className="cp-glass cp-solid cp-pop absolute z-30 flex items-center flex-wrap justify-center gap-0.5 p-1 rounded-[16px] select-none"
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden', width: 'max-content', maxWidth: 'min(calc(100% - 12px), calc(100vw - 16px))' }}
      onPointerDown={e => e.stopPropagation()}>
      {!colorLocked && COLORS.map(c => (
        <button key={c} onClick={() => onChange({ color: c })} aria-label={t('Color')} aria-pressed={ann.color === c} className="w-8 h-9 grid place-items-center shrink-0">
          <span className="block w-[20px] h-[20px] rounded-full transition-transform active:scale-90"
            style={{ background: c, boxShadow: ann.color === c ? '0 0 0 2px var(--cp-glass-strong), 0 0 0 4px var(--cp-ink)' : '0 0 0 1px var(--cp-hair)' }} />
        </button>
      ))}
      {!colorLocked && <span className="cp-sep w-px h-5 mx-1" />}
      {ann.type !== 'highlight' && (
        <>
          <button onClick={() => resize(1 / 1.15)} title={t('Smaller')} aria-label={t('Smaller')} className={btn}><svg {...SVG}><path d="M5 12h14" /></svg></button>
          <button onClick={() => resize(1.15)} title={t('Bigger')} aria-label={t('Bigger')} className={btn}><svg {...SVG}><path d="M5 12h14M12 5v14" /></svg></button>
        </>
      )}
      {ann.type === 'text' && (
        <button onClick={onEdit} title={t('Edit text')} aria-label={t('Edit text')} className={btn}><svg {...SVG}><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" /></svg></button>
      )}
      <button onClick={onCopy} title={t('Copy mark')} aria-label={t('Copy mark')} className={btn}><svg {...SVG}><rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15" /></svg></button>
      <button onClick={onDelete} title={t('Delete')} aria-label={t('Delete')} className={`${btn} !text-red-500`}><svg {...SVG}><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 7l.8 11.5A2 2 0 0 0 9.3 20h5.4a2 2 0 0 0 2-1.5L17.5 7" /></svg></button>
    </div>
  );
}
