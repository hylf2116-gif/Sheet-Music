'use client';

import { useEffect, useMemo, useState } from 'react';
import { useT } from '../lib/i18n';
import { SYMBOL_LABELS, type SymbolId } from './symbols';
import Glyph from './Glyph';

// After-lesson summary: every note, technique mark and highlighted bar on the score, in page and
// bar order, as a list the teacher can copy into a message or print for the student.
interface Measure { n: number; x: number; y: number; w: number; h: number }

const TECHNIQUE = new Set(['vibrato', 'slideUp', 'slideDown']);

// Centre of a mark (0–1 page coordinates).
function centre(a: any): { x: number; y: number } | null {
  if (typeof a.cx === 'number') return { x: a.cx, y: a.cy };
  if (typeof a.x1 === 'number') return { x: (a.x1 + a.x2) / 2, y: (a.y1 + a.y2) / 2 };
  if (typeof a.x === 'number') return { x: a.x + (a.w || 0) / 2, y: a.y + (a.h || 0) / 2 };
  if (Array.isArray(a.points) && a.points.length) {
    const p = a.points[Math.floor(a.points.length / 2)];
    return Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y };
  }
  return null;
}

// The bar a point is in (marks are often just above or below the staff, so allow some room).
function barAt(measures: Measure[] | undefined, pt: { x: number; y: number } | null): number | null {
  if (!measures?.length || !pt) return null;
  let best: Measure | null = null, bestD = Infinity;
  for (const m of measures) {
    if (pt.x < m.x || pt.x > m.x + m.w) continue;
    const d = pt.y < m.y ? m.y - pt.y : pt.y > m.y + m.h ? pt.y - (m.y + m.h) : 0;
    if (d < bestD) { bestD = d; best = m; }
  }
  return best && bestD < 0.06 ? best.n : null;
}

interface Row { page: number; bar: number | null; y: number; kind: 'note' | 'technique' | 'symbol' | 'highlight' | 'drawing'; text: string }

export default function LessonSummary({ annotations, omrPages, scoreName, onClose, onJump }: {
  annotations: any[];
  omrPages?: { page: number; measures: Measure[] }[];
  scoreName: string;
  onClose: () => void;
  onJump: (page: number) => void;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    const drawings = new Map<string, Row>();
    for (const a of annotations) {
      const page = a.page ?? 0;
      const pt = centre(a);
      const bar = barAt(omrPages?.find(p => p.page === page)?.measures, pt);
      const y = pt?.y ?? 0;
      if (a.type === 'text' && String(a.text || '').trim()) out.push({ page, bar, y, kind: 'note', text: String(a.text).trim() });
      else if (a.type === 'symbol') {
        const label = SYMBOL_LABELS[a.symbolId as SymbolId] ?? a.symbolId;
        out.push({ page, bar, y, kind: TECHNIQUE.has(a.symbolId) ? 'technique' : 'symbol', text: t(label) });
      } else if (a.type === 'highlight') out.push({ page, bar, y, kind: 'highlight', text: t('Practice this spot') });
      else if (['pen', 'line', 'ellipse', 'rect', 'freehand', 'arrow'].includes(a.type)) {
        // Drawings: one line per bar, not one per stroke.
        const k = `${page}:${bar ?? Math.round(y * 20)}`;
        if (!drawings.has(k)) drawings.set(k, { page, bar, y, kind: 'drawing', text: t('Marked on the score') });
      }
    }
    // A drawing in a bar that already has a note or mark adds nothing to the list.
    for (const d of drawings.values()) {
      if (!out.some(r => r.page === d.page && r.bar !== null && r.bar === d.bar)) out.push(d);
    }
    return out.sort((a, b) => a.page - b.page || (a.bar ?? 1e9) - (b.bar ?? 1e9) || a.y - b.y);
  }, [annotations, omrPages, t]);

  const pages = useMemo(() => {
    const m = new Map<number, Row[]>();
    for (const r of rows) { if (!m.has(r.page)) m.set(r.page, []); m.get(r.page)!.push(r); }
    return [...m.entries()];
  }, [rows]);

  const where = (r: Row) => (r.bar !== null ? t('Bar {n}', { n: r.bar }) : '');
  const asText = useMemo(() => {
    const lines = [`${scoreName} — ${t('Lesson summary')} (${new Date().toLocaleDateString()})`, ''];
    for (const [page, list] of pages) {
      lines.push(t('Page {n}', { n: page + 1 }));
      for (const r of list) lines.push(`  • ${where(r) ? where(r) + ': ' : ''}${r.text}`);
      lines.push('');
    }
    return lines.join('\n').trim();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, scoreName, t]);

  async function copy() {
    try { await navigator.clipboard.writeText(asText); }
    catch {
      const ta = document.createElement('textarea'); ta.value = asText; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch {}
      ta.remove();
    }
    setCopied(true); setTimeout(() => setCopied(false), 1800);
  }

  function print() {
    const w = window.open('', '_blank');
    if (!w) return;
    const esc = (s: string) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));
    w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(scoreName)}</title>
      <body style="font:15px/1.6 -apple-system,Helvetica,Arial,sans-serif;max-width:640px;margin:40px auto;padding:0 20px">
      <pre style="font:inherit;white-space:pre-wrap">${esc(asText)}</pre></body>`);
    w.document.close(); w.focus(); w.print();
  }

  const dot: Record<Row['kind'], string> = {
    note: 'var(--color-indigo-500)', technique: '#f97316', symbol: '#64748b', highlight: '#eab308', drawing: '#94a3b8',
  };

  return (
    <div className="fixed inset-0 z-[60] flex" role="dialog" aria-label={t('Lesson summary')}>
      <div className="flex-1 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="unino-modal w-full max-w-lg flex flex-col shadow-2xl overflow-hidden"
        style={{ animation: 'slideInRight 0.45s var(--cp-ease)', backgroundColor: 'var(--panel-bg)', borderLeft: '1px solid var(--panel-border)' }}>
        <div className="flex items-center justify-between px-5 py-4 shrink-0" style={{ borderBottom: '1px solid var(--divider)' }}>
          <div className="min-w-0">
            <h2 className="text-base font-semibold" style={{ color: 'var(--t)' }}>{t('Lesson summary')}</h2>
            <p className="text-xs mt-0.5 truncate" style={{ color: 'var(--t3)' }}>{scoreName} · {t('{n} things to practise', { n: rows.length })}</p>
          </div>
          <button onClick={onClose} aria-label={t('Close')} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-black/[0.05]" style={{ color: 'var(--t3)' }}>
            <Glyph name="close" size={14} />
          </button>
        </div>

        <div className="flex gap-2 px-5 py-3 shrink-0">
          <button onClick={copy} disabled={!rows.length} className="px-3 py-1.5 text-xs rounded-lg bg-indigo-600 text-white font-medium disabled:opacity-40">
            {copied ? <><Glyph name="check" size={12} /> {t('Copied')}</> : t('Copy to send to the student')}
          </button>
          <button onClick={print} disabled={!rows.length} className="cp-chip px-3 py-1.5 text-xs rounded-lg disabled:opacity-40" style={{ color: 'var(--t)' }}>{t('Print')}</button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 pb-5">
          {!rows.length && <p className="text-sm" style={{ color: 'var(--t3)' }}>{t('Nothing marked yet. Notes, technique marks and highlighted bars show up here.')}</p>}
          {pages.map(([page, list]) => (
            <div key={page} className="mt-3">
              <button onClick={() => onJump(page)} className="text-xs font-semibold uppercase tracking-wider mb-1.5 hover:underline" style={{ color: 'var(--t3)' }}>
                {t('Page {n}', { n: page + 1 })} →
              </button>
              <div className="flex flex-col gap-1">
                {list.map((r, i) => (
                  <div key={i} className="flex items-start gap-2.5 text-sm py-1">
                    <span className="mt-[7px] w-2 h-2 rounded-full shrink-0" style={{ background: dot[r.kind] }} />
                    {r.bar !== null && <span className="text-xs tabular-nums mt-[2px] w-14 shrink-0" style={{ color: 'var(--t3)' }}>{where(r)}</span>}
                    <span style={{ color: 'var(--t)' }}>{r.text}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
