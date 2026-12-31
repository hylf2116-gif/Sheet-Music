'use client';

import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { cleanScan, cleanScoreOn, isPhotoPage } from '../lib/cleanScan';
import { useT } from '../lib/i18n';

interface Props {
  pdfUrl: string;
  currentPage: number;
  bookmarks: number[];
  onPageClick: (page: number) => void;
  onClose: () => void;
}

const PANEL_WIDTH = 184;

/** One page picture, drawn at the screen's real pixels, and only when it comes near the visible part of the list. */
function PageThumb({ doc, page, ratio }: { doc: PDFDocumentProxy; page: number; ratio: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [photo, setPhoto] = useState(false);
  const [size, setSize] = useState<number | null>(null); // height / width once drawn

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    async function draw() {
      try {
        const pg = await doc.getPage(page + 1);
        if (cancelled || !el) return;
        const base = pg.getViewport({ scale: 1 });
        // At least 2x, so thin staff lines stay clear on ordinary screens too
        const px = el.clientWidth * Math.min(3, Math.max(2, window.devicePixelRatio || 1));
        const viewport = pg.getViewport({ scale: px / base.width });
        const off = document.createElement('canvas'); // cleaned out of sight, then shown in one go
        off.width = Math.round(viewport.width);
        off.height = Math.round(viewport.height);
        task = pg.render({ canvas: off, viewport });
        await task.promise;
        if (cancelled) return;
        if (cleanScoreOn()) cleanScan(off);
        el.width = off.width;
        el.height = off.height;
        el.getContext('2d')!.drawImage(off, 0, 0);
        setPhoto(isPhotoPage(off));
        setSize(base.height / base.width);
      } catch { /* cancelled, or a page that cannot be drawn: it stays blank */ }
    }
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { io.disconnect(); draw(); }
    }, { rootMargin: '400px 0px' });
    io.observe(el);
    return () => { cancelled = true; io.disconnect(); task?.cancel(); };
  }, [doc, page]);

  return (
    <canvas ref={ref} aria-hidden="true" className={`${photo ? 'score-photo' : 'score-ink'} block w-full transition-opacity duration-300`}
      style={{ aspectRatio: `1 / ${size ?? ratio}`, opacity: size ? 1 : 0 }} />
  );
}

export default function ThumbnailPanel({
  pdfUrl, currentPage, bookmarks, onPageClick, onClose,
}: Props) {
  const t = useT();
  const [pdf, setPdf] = useState<{ doc: PDFDocumentProxy; ratio: number } | null>(null);
  const [showBookmarksOnly, setShowBookmarksOnly] = useState(false);
  const activeRef = useRef<HTMLButtonElement>(null);
  const numPages = pdf?.doc.numPages ?? 0;

  useEffect(() => {
    let cancelled = false;
    let loading: PDFDocumentLoadingTask | null = null;
    (async () => {
      const pdfjsLib = await import('pdfjs-dist');
      if (cancelled) return;
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
      loading = pdfjsLib.getDocument({ url: pdfUrl, wasmUrl: '/' });
      const doc = await loading.promise;
      const vp = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (!cancelled) setPdf({ doc, ratio: vp.height / vp.width });
    })().catch(err => { if (!cancelled) console.warn('Thumbnail error:', err); });
    return () => { cancelled = true; loading?.destroy(); };
  }, [pdfUrl]);

  // Scroll active thumbnail into view when page changes
  useEffect(() => {
    activeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [currentPage, pdf]);

  const allPages = Array.from({ length: numPages }, (_, i) => i);
  const visiblePages = showBookmarksOnly
    ? allPages.filter(i => bookmarks.includes(i))
    : allPages;

  return (
    <div
      className="unino-panel phone-drawer room-side flex flex-col shrink-0"
      style={{ width: PANEL_WIDTH }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between shrink-0 px-3"
        style={{ height: 48, borderBottom: '1px solid var(--divider)' }}
      >
        <div className="flex items-center gap-1.5">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
            strokeLinecap="round" strokeLinejoin="round"
            style={{ width: 14, height: 14, color: 'var(--color-indigo-400)', flexShrink: 0 }}>
            <rect x="3" y="3" width="7" height="7" rx="1" />
            <rect x="14" y="3" width="7" height="7" rx="1" />
            <rect x="3" y="14" width="7" height="7" rx="1" />
            <rect x="14" y="14" width="7" height="7" rx="1" />
          </svg>
          <span className="text-[13px] font-semibold text-gray-200">{t('Pages')}</span>
          {numPages > 0 && (
            <span className="text-[11px] tabular-nums" style={{ color: 'var(--t3)' }}>{numPages}</span>
          )}
        </div>
        <button
          onClick={onClose}
          title={t('Close')} aria-label={t('Close')}
          className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-200 hover:bg-white/5 transition-colors"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
            strokeLinecap="round" strokeLinejoin="round" style={{ width: 14, height: 14 }}>
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Bookmark filter pill — only shown when there are bookmarks */}
      {bookmarks.length > 0 && (
        <div className="shrink-0 px-2 pt-2">
          <button
            onClick={() => setShowBookmarksOnly(v => !v)}
            className={`w-full flex items-center justify-center gap-1.5 h-7 rounded-lg text-[11px] font-medium transition-colors ${
              showBookmarksOnly
                ? 'bg-amber-500/20 text-amber-400'
                : 'bg-white/5 text-gray-500 hover:bg-white/10 hover:text-gray-300'
            }`}
          >
            <svg viewBox="0 0 24 24"
              fill={showBookmarksOnly ? 'currentColor' : 'none'}
              stroke="currentColor" strokeWidth={2}
              strokeLinecap="round" strokeLinejoin="round"
              style={{ width: 10, height: 10 }}>
              <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
            </svg>
            {showBookmarksOnly ? t('All pages') : t('Bookmarks ({n})', { n: bookmarks.length })}
          </button>
        </div>
      )}

      {/* Thumbnail list */}
      <div className="flex-1 overflow-y-auto px-4 pt-3 pb-4 flex flex-col gap-3">
        {visiblePages.length === 0 && showBookmarksOnly && (
          <p className="text-[11px] text-gray-600 text-center pt-6">{t('No bookmarks yet')}</p>
        )}

        {pdf && visiblePages.map(i => {
          const isActive = i === currentPage;
          return (
            <button
              key={i}
              ref={isActive ? activeRef : undefined}
              onClick={() => onPageClick(i)}
              aria-label={t('Page {n}', { n: i + 1 })}
              aria-current={isActive ? 'page' : undefined}
              className="page-thumb"
            >
              <span className="page-thumb-img">
                <PageThumb doc={pdf.doc} page={i} ratio={pdf.ratio} />
                {bookmarks.includes(i) && (
                  <svg viewBox="0 0 24 24" fill="#f59e0b" className="absolute -top-px right-2 w-[14px] h-[18px]" preserveAspectRatio="none" aria-hidden="true">
                    <path d="M19 21l-7-5-7 5V1h14z" />
                  </svg>
                )}
              </span>
              <span className="page-thumb-no">{i + 1}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
