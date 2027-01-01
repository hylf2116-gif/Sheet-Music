'use client';

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cleanScanGently, cleanScoreOn, isPhotoPage } from '../lib/cleanScan';
import type { SymbolId } from './symbols';
import { SymbolShape, makeSymbolAnnotation, isSymbolId } from './SymbolPalette';
import { useT } from '../lib/i18n';
import MarkBar from './MarkBar';
import { fontCss, estimateEms, arrowHead, arrowHeadLength, DEFAULT_TEXT_STYLE, type TextStyle } from '../lib/annotationStyle';
import { uid } from '../lib/uid';
import { NotesLoader } from './Motion';
import type { PDFDocumentLoadingTask } from 'pdfjs-dist';

interface Props {
  pdfUrl: string;
  annotations: any[];
  activeTool: string;
  eraserMode: 'stroke' | 'pixel';
  color: string;
  strokeWidth: number;
  // Opacity (0..1) used when the highlighter tool draws a stroke.
  highlighterOpacity?: number;
  isHost: boolean;
  mySocketId: string;
  myClientId?: string;
  remoteLasers: { socketId: string; x: number; y: number; page: number }[];
  currentPage: number;
  onPageChange: (page: number, fromScroll?: boolean) => void;
  onNumPagesLoaded: (n: number) => void;
  onAnnotationAdd: (annotation: any) => void;
  onAnnotationDelete: (id: string) => void;
  onAnnotationUpdate: (id: string, changes: any, final: boolean, prevAnnotation?: any) => void;
  hiddenOwners?: Set<string>;
  onLaserMove: (x: number, y: number, page: number) => void;
  onLaserStop: () => void;
  scrollSyncEnabled: boolean;
  remoteScrollPosition: number | null;
  onScrollPositionChange: (ratio: number) => void;
  // OMR measure overlay (all optional)
  measuresByPage?: Record<number, { n: number; x: number; y: number; w: number; h: number }[]> | null;
  showMeasureNumbers?: boolean;
  highlightedMeasure?: number | null;
  measureClickMode?: boolean;
  onMeasureClick?: (n: number, shift?: boolean) => void;
  loopBars?: { from: number; to: number } | null;   // bars being looped by playback (shaded)
  showPlayhead?: boolean;                            // a line inside the playing bar (moved by PlaybackBar)
  // Music symbols: the symbol the Symbols tool stamps, its em size per page (fraction of page
  // height), the right-click / long-press menu, and leaving the tool with Esc.
  activeSymbol?: SymbolId | null;
  symbolEmForPage?: (page: number) => number;
  onSymbolPlaced?: (symbolId: SymbolId) => void;
  onSymbolMenu?: (req: { page: number; x: number; y: number; asp: number; clientX: number; clientY: number }) => void;
  onExitSymbolTool?: () => void;
  // Called when an eraser swipe starts/ends, so the whole swipe becomes one undo step.
  onEraseStart?: () => void;
  onEraseEnd?: () => void;
  // The viewer scrolled the score themselves (wheel / touch), not the app.
  onUserScroll?: () => void;
  // Page arrows: step along the play order when one is set (otherwise ±1 page)
  onStepPage?: (dir: 1 | -1) => void;
  navLabel?: string;
  // Scroll precisely to a measure; nonce changes on every request.
  measureJump?: { page: number; y: number; n: number; nonce: number } | null;
  // Arrow tool: one head at the end, or heads at both ends
  arrowStyle?: 'end' | 'both';
  // Style for new text (bold, italic, font, size)
  textStyle?: TextStyle;
  // Templates tool: stamp the chosen template where the page is clicked
  onStampTemplate?: (page: number, x: number, y: number) => void;
  // The marks the template would place at (x, y), shown faded under the cursor before clicking
  templatePreview?: (x: number, y: number) => any[];
  // Tells the toolbar which mark is selected (so text style buttons can change it)
  onSelectionChange?: (ann: any | null) => void;
  colorLocked?: boolean; // the host gives each person a color: marks keep it
  // Checking bars (teacher): editable bar boxes instead of drawing
  barEdit?: BarEditProps | null;
}

export interface BarBox { x: number; y: number; w: number; h: number }
export interface BarEditProps {
  pages: { page: number; measures: BarBox[] }[];
  selected: { page: number; i: number } | null;
  splitMode: boolean;
  onSelect: (sel: { page: number; i: number } | null) => void;
  onSplit: (page: number, i: number, x: number) => void;
  onResize: (page: number, i: number, box: BarBox) => void;
}

const ZOOM_MIN = 0.5, ZOOM_MAX = 4;
const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

// ── Geometry helpers (pure, outside component) ────────────────────────────

const MIN_DIM = 0.005; // minimum normalized bbox dimension

type BBox = { x: number; y: number; w: number; h: number };
type DragHandle = 'body' | 'tl' | 't' | 'tr' | 'r' | 'br' | 'b' | 'bl' | 'l';

interface DragInfo {
  id: string;
  pageIndex: number;
  handle: DragHandle;
  startPos: { x: number; y: number };
  prevAnnotation: any;
  origBox: BBox;
}

function isGoodNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

// Returns false if any numeric leaf in the geometry object is NaN, Infinity or null.
function isFiniteGeometry(obj: any): boolean {
  if (obj == null || typeof obj !== 'object') return false;
  function check(v: unknown): boolean {
    if (typeof v === 'number') return Number.isFinite(v);
    if (v === null) return false; // JSON-serialised NaN becomes null
    if (Array.isArray(v)) return v.every(item =>
      (item == null || typeof item !== 'object') || Object.values(item as object).every(check),
    );
    return true; // strings, booleans, etc. are fine
  }
  return Object.values(obj).every(check);
}

// asp = page height / width. The overlay's 0–1 units are stretched to the page, so text is drawn
// widened by asp to keep normal letter shapes (see renderAnnotation); its box is that much wider too.
function annBBox(a: any, asp = 1): BBox {
  if (a.type === 'pen') {
    const xs: number[] = a.points.map((p: any) => p.x);
    const ys: number[] = a.points.map((p: any) => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    return { x: minX, y: minY, w: Math.max(maxX - minX, MIN_DIM), h: Math.max(maxY - minY, MIN_DIM) };
  }
  if (a.type === 'highlight' || a.type === 'symbol') {
    // Coerce null/undefined (JSON-serialised NaN) to safe minimums
    return { x: a.x, y: a.y, w: Math.max(Number(a.w) || MIN_DIM, MIN_DIM), h: Math.max(Number(a.h) || MIN_DIM, MIN_DIM) };
  }
  if (a.type === 'ellipse') {
    // Null-safe coercions — null falls through ?? to undefined, Number(undefined)=NaN, NaN||fallback=fallback
    const cx = Number(a.cx ?? a.x) || 0.5;
    const cy = Number(a.cy ?? a.y) || 0.5;
    const rx = Math.max(Number(a.rx ?? a.r) || MIN_DIM / 2, MIN_DIM / 2);
    const ry = Math.max(Number(a.ry ?? a.r) || MIN_DIM / 2, MIN_DIM / 2);
    return { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 };
  }
  if (a.type === 'line') {
    const x = Math.min(a.x1, a.x2), y = Math.min(a.y1, a.y2);
    return { x, y, w: Math.max(Math.abs(a.x2 - a.x1), MIN_DIM), h: Math.max(Math.abs(a.y2 - a.y1), MIN_DIM) };
  }
  if (a.type === 'text') {
    const fs = a.fontSize || 0.03;
    return { x: a.x, y: a.y - fs, w: Math.max(estimateEms(a.text || '', a.bold) * fs * asp, fs), h: fs * 1.3 };
  }
  return { x: 0, y: 0, w: MIN_DIM, h: MIN_DIM };
}

function annApplyMove(a: any, dx: number, dy: number): any {
  if (a.type === 'pen') return { points: a.points.map((p: any) => ({ x: p.x + dx, y: p.y + dy })) };
  // Include w,h so annClamp always receives defined values and never reads undefined as NaN.
  if (a.type === 'highlight' || a.type === 'symbol') return { x: a.x + dx, y: a.y + dy, w: a.w, h: a.h };
  if (a.type === 'ellipse') return { cx: (a.cx ?? a.x) + dx, cy: (a.cy ?? a.y) + dy };
  if (a.type === 'line') return { x1: a.x1 + dx, y1: a.y1 + dy, x2: a.x2 + dx, y2: a.y2 + dy };
  if (a.type === 'text') return { x: a.x + dx, y: a.y + dy };
  return {};
}

function annApplyResize(a: any, orig: BBox, next: BBox): any {
  // orig dimensions are guaranteed >= MIN_DIM by annBBox, so sx/sy are always finite.
  const sx = orig.w > 1e-9 ? next.w / orig.w : 1;
  const sy = orig.h > 1e-9 ? next.h / orig.h : 1;
  const tx = (v: number) => next.x + (v - orig.x) * sx;
  const ty = (v: number) => next.y + (v - orig.y) * sy;
  if (a.type === 'pen') return { points: a.points.map((p: any) => ({ x: tx(p.x), y: ty(p.y) })) };
  // Include w,h with floor so annClamp always has finite values.
  if (a.type === 'highlight' || a.type === 'symbol') return { x: tx(a.x), y: ty(a.y), w: Math.max((a.w || 0) * sx, 0.001), h: Math.max((a.h || 0) * sy, 0.001) };
  if (a.type === 'ellipse') {
    const cx = Number(a.cx ?? a.x) || 0, cy = Number(a.cy ?? a.y) || 0;
    const rx = Math.max(Number(a.rx ?? a.r) || 0.002, 0.002);
    const ry = Math.max(Number(a.ry ?? a.r) || 0.002, 0.002);
    return { cx: tx(cx), cy: ty(cy), rx: Math.max(rx * sx, 0.002), ry: Math.max(ry * sy, 0.002) };
  }
  if (a.type === 'line') return { x1: tx(a.x1), y1: ty(a.y1), x2: tx(a.x2), y2: ty(a.y2) };
  if (a.type === 'text') return { x: tx(a.x), y: ty(a.y), fontSize: Math.max((a.fontSize || 0.03) * sy, 0.008) };
  return {};
}

function annComputeNewBox(orig: BBox, handle: string, dx: number, dy: number, free: boolean): BBox {
  const MIN = 0.01;
  // Guard both dimensions: orig.h=0 → asp=Infinity → nw/asp=0, which is then fixed by Math.max(MIN,…)
  const asp = orig.w > 1e-9 && orig.h > 1e-9 ? orig.w / orig.h : 1;
  const { x, y, w, h } = orig;
  let nb: BBox;
  switch (handle) {
    // Corner handles: aspect-ratio locked unless Shift (free). Math.max(MIN,…) prevents zero from nw/Infinity.
    case 'br': { const nw = Math.max(MIN, w + dx); nb = { x, y, w: nw, h: free ? Math.max(MIN, h + dy) : Math.max(MIN, nw / asp) }; break; }
    case 'bl': { const nw = Math.max(MIN, w - dx); nb = { x: x + w - nw, y, w: nw, h: free ? Math.max(MIN, h + dy) : Math.max(MIN, nw / asp) }; break; }
    case 'tr': { const nw = Math.max(MIN, w + dx); const nh = free ? Math.max(MIN, h - dy) : Math.max(MIN, nw / asp); nb = { x, y: y + h - nh, w: nw, h: nh }; break; }
    case 'tl': { const nw = Math.max(MIN, w - dx); const nh = free ? Math.max(MIN, h - dy) : Math.max(MIN, nw / asp); nb = { x: x + w - nw, y: y + h - nh, w: nw, h: nh }; break; }
    case 'r':  nb = { x, y, w: Math.max(MIN, w + dx), h }; break;
    case 'l':  { const nw = Math.max(MIN, w - dx); nb = { x: x + w - nw, y, w: nw, h }; break; }
    case 'b':  nb = { x, y, w, h: Math.max(MIN, h + dy) }; break;
    case 't':  { const nh = Math.max(MIN, h - dy); nb = { x, y: y + h - nh, w, h: nh }; break; }
    default:   nb = orig;
  }
  // Final sanity: ensure no Infinity slips through (e.g. asp=0 producing nw/0=Infinity)
  return {
    x: Number.isFinite(nb.x) ? nb.x : orig.x,
    y: Number.isFinite(nb.y) ? nb.y : orig.y,
    w: Number.isFinite(nb.w) && nb.w > 0 ? nb.w : MIN,
    h: Number.isFinite(nb.h) && nb.h > 0 ? nb.h : MIN,
  };
}

function annClamp(changes: any, type: string): any {
  const c = (v: number) => Math.max(0, Math.min(1, v));
  const MIN_S = 0.001;
  if (type === 'pen') return { points: changes.points.map((p: any) => ({ x: c(p.x), y: c(p.y) })) };
  if (type === 'highlight' || type === 'symbol') {
    // changes.w / changes.h are always present (annApplyMove and annApplyResize both include them).
    // Fallback to MIN_S guards against any unexpected undefined/null.
    const x = c(changes.x ?? 0);
    const y = c(changes.y ?? 0);
    const w = Math.max(MIN_S, Math.min(changes.w ?? MIN_S, 1 - x));
    const h = Math.max(MIN_S, Math.min(changes.h ?? MIN_S, 1 - y));
    return { x, y, w, h };
  }
  if (type === 'ellipse') {
    const MIN_R = 0.002;
    return {
      ...changes,
      cx: c(changes.cx ?? 0.5),
      cy: c(changes.cy ?? 0.5),
      // Only present for resize; clamp to minimum radius.
      ...(changes.rx !== undefined ? { rx: Math.max(MIN_R, changes.rx) } : {}),
      ...(changes.ry !== undefined ? { ry: Math.max(MIN_R, changes.ry) } : {}),
    };
  }
  if (type === 'line') return { x1: c(changes.x1 ?? 0), y1: c(changes.y1 ?? 0), x2: c(changes.x2 ?? 0), y2: c(changes.y2 ?? 0) };
  if (type === 'text') return { ...changes, x: c(changes.x ?? 0), y: c(changes.y ?? 0) };
  return changes;
}

const emptySet = new Set<string>();

function handleCursor(h: string): string {
  if (h === 'tl' || h === 'br') return 'nwse-resize';
  if (h === 'tr' || h === 'bl') return 'nesw-resize';
  if (h === 't'  || h === 'b')  return 'ns-resize';
  return 'ew-resize';
}

// ── Chevrons ──────────────────────────────────────────────────────────────

function ChevronLeft() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}
function ChevronRight() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

/** Carries a drag on after the fingers let go, slowing down like a page on a table. */
function makeGlide() {
  let raf = 0;
  let seen: { x: number; y: number; t: number }[] = [];
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  return {
    stop,
    track(x: number, y: number, fresh = false) {
      const t = performance.now();
      seen = fresh ? [] : seen.filter(s => t - s.t < 100);
      seen.push({ x, y, t });
    },
    go(el: HTMLElement) {
      const now = performance.now(), a = seen[0], b = seen[seen.length - 1];
      seen = [];
      if (!a || !b || now - b.t > 80 || b.t - a.t < 15) return;   // the fingers rested before lifting
      stop();
      const cap = (v: number) => Math.max(-3.5, Math.min(3.5, v));
      let vx = cap((b.x - a.x) / (b.t - a.t)), vy = cap((b.y - a.y) / (b.t - a.t));   // pixels per ms
      let x = el.scrollLeft, y = el.scrollTop, last = now;
      const step = (t: number) => {
        const dt = Math.max(0, Math.min(40, t - last)); last = t;
        x += vx * dt; y += vy * dt;
        el.scrollLeft = x; el.scrollTop = y;
        const k = Math.exp(-dt / 320); vx *= k; vy *= k;
        raf = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(step) : 0;
      };
      raf = requestAnimationFrame(step);
    },
  };
}

export default function PDFViewer({
  pdfUrl, annotations, activeTool, eraserMode, color, strokeWidth, highlighterOpacity = 0.4,
  isHost, mySocketId, myClientId, remoteLasers,
  currentPage, onPageChange, onNumPagesLoaded,
  onAnnotationAdd, onAnnotationDelete, onAnnotationUpdate,
  onLaserMove, onLaserStop,
  scrollSyncEnabled, remoteScrollPosition, onScrollPositionChange,
  hiddenOwners,
  measuresByPage, showMeasureNumbers, highlightedMeasure, measureClickMode, onMeasureClick, measureJump, loopBars, showPlayhead,
  activeSymbol, symbolEmForPage, onSymbolPlaced, onSymbolMenu, onExitSymbolTool,
  onEraseStart, onEraseEnd, onUserScroll, onStepPage, navLabel,
  arrowStyle = 'end', textStyle = DEFAULT_TEXT_STYLE, onStampTemplate, templatePreview, onSelectionChange, colorLocked, barEdit,
}: Props) {
  const t = useT();
  // Use stable clientId for ownership checks; fall back to socketId for legacy callers.
  const myId = myClientId || mySocketId;
  // Stable empty set so callers that don't pass hiddenOwners get correct filtering.
  const hidden = hiddenOwners ?? (emptySet as Set<string>);
  const containerRef = useRef<HTMLDivElement>(null);
  // Pen and highlighter both draw freehand strokes.
  const isFreehand = activeTool === 'pen' || activeTool === 'highlight';
  const pdfDocRef = useRef<any>(null);

  const [pageMetas, setPageMetas] = useState<{ width: number; height: number }[]>([]);
  const [pageCanvases, setPageCanvases] = useState<(HTMLCanvasElement | null)[]>([]);

  // ── Score zoom ───────────────────────────────────────────────────────────
  // Only the score zooms (the toolbar stays put), and each person zooms on their own.
  // 100% = page fits the width. The live value is a CSS variable (--z) so pinching stays smooth;
  // React state follows a moment later (controls, sharp re-render, saved per device).
  const [zoom, setZoomState] = useState(1);
  const zoomRef = useRef(1);
  const pagesRef = useRef<HTMLDivElement>(null);
  const glideRef = useRef(makeGlide());   // the score keeps gliding a moment after the fingers let go
  const [availW, setAvailW] = useState(0);
  const zoomCommitRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Sharper canvases for the pages in view when zoomed in (or on Retina screens).
  const [hiCanvases, setHiCanvases] = useState<Record<number, HTMLCanvasElement>>({});
  useEffect(() => {
    try {
      const z = Number(localStorage.getItem('unino_zoom'));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore this device's saved zoom after mount
      if (z >= ZOOM_MIN && z <= ZOOM_MAX) { zoomRef.current = z; setZoomState(z); }
    } catch {}
  }, []);

  const [drawing, setDrawing] = useState(false);
  const [start, setStart] = useState<{ x: number; y: number; page: number } | null>(null);
  const [currentPoints, setCurrentPoints] = useState<{ x: number; y: number }[]>([]);
  const [preview, setPreview] = useState<any>(null);
  const [selected, setSelected] = useState<string | null>(null);

  // Tell the toolbar what is selected (text style buttons then restyle that text).
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  // Clean score look (see lib/cleanScan.ts); re-render pages when it is switched.
  const [clean, setClean] = useState(true);
  const [cleanTick, setCleanTick] = useState(0);
  useEffect(() => {
    const sync = () => { setClean(cleanScoreOn()); setCleanTick(n => n + 1); canvasRefs.current.forEach(c => { if (c) c.dataset.src = ''; }); };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the saved choice after mount
    setClean(cleanScoreOn());
    window.addEventListener('unino-clean-score', sync);
    return () => window.removeEventListener('unino-clean-score', sync);
  }, []);
  const selectedAnn = selected ? annotations.find(a => a.id === selected) ?? null : null;
  useEffect(() => { onSelectionChangeRef.current?.(selectedAnn); }, [selectedAnn]);

  // ── Inline text editor (new text, or double-click a text to change it) ──
  // New text uses the toolbar's text style; an existing text shows its own (live) style.
  const [textEdit, setTextEdit] = useState<{
    page: number; x: number; y: number; value: string; id?: string; pageH: number;
  } | null>(null);
  function openTextEditor(o: { page: number; x: number; y: number; value: string; id?: string }) {
    const pageH = svgRefs.current[o.page]?.getBoundingClientRect().height ?? 1000;
    setTextEdit({ ...o, pageH });
  }
  function editorStyle(): { style: TextStyle; color: string } {
    const live = textEdit?.id ? annotations.find(a => a.id === textEdit.id) : null;
    if (!live) return { style: textStyle, color };
    return { style: { bold: !!live.bold, italic: !!live.italic, font: live.font || 'sans', fontSize: live.fontSize || 0.03 }, color: live.color };
  }
  function commitTextEdit() {
    const te = textEdit;
    setTextEdit(null);
    if (!te) return;
    const text = te.value.trim();
    if (te.id) {
      const prev = annotations.find(a => a.id === te.id);
      if (!prev) return;
      if (!text) { onAnnotationDelete(te.id); return; }
      if (text !== prev.text) onAnnotationUpdate(te.id, { text }, true, prev);
      return;
    }
    if (!text) return;
    onAnnotationAdd({
      id: uid(), type: 'text', page: te.page, x: te.x, y: te.y, text, color,
      fontSize: textStyle.fontSize, ...(textStyle.bold ? { bold: true } : {}), ...(textStyle.italic ? { italic: true } : {}),
      ...(textStyle.font !== 'sans' ? { font: textStyle.font } : {}),
    });
  }
  // Leaving the text tool finishes the text being typed.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- finishing the edit is a reaction to the tool change
    if (activeTool !== 'text' && activeTool !== 'select' && textEdit) commitTextEdit();
  }, [activeTool]); // eslint-disable-line react-hooks/exhaustive-deps
  const [eraserCursor, setEraserCursor] = useState<{ x: number; y: number; page: number } | null>(null);
  // Symbols tool: ghost preview position (also where 0–4 keys stamp fingerings).
  const [symbolCursor, setSymbolCursor] = useState<{ x: number; y: number; page: number } | null>(null);
  const symbolCursorRef = useRef(symbolCursor);
  symbolCursorRef.current = symbolCursor;
  // Long-press (touch) opens the symbol menu.
  const longPressRef = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  // Touch scrolling while a drawing tool is active:
  // - once an Apple Pencil has been used, the pencil draws and fingers scroll (palm rejection);
  // - otherwise two fingers scroll and one finger draws.
  const pencilSeenRef = useRef(false);
  const panTouchesRef = useRef(new Map<number, { x: number; y: number }>());
  const panningRef = useRef(false);
  const twoRef = useRef(false);   // this drag used two fingers
  const [laserCursor, setLaserCursor] = useState<{ x: number; y: number; page: number } | null>(null);

  // ── Drag / resize state ───────────────────────────────────────────────
  const [dragInfo, setDragInfo] = useState<DragInfo | null>(null);
  const [dragChanges, setDragChanges] = useState<{ id: string; changes: any } | null>(null);
  const dragInfoRef  = useRef<DragInfo | null>(null);
  const rafIdRef     = useRef<number | null>(null);
  const pendingEmitRef = useRef<{ id: string; changes: any } | null>(null);

  const pageContainerRefs = useRef<(HTMLDivElement | null)[]>([]);
  const svgRefs = useRef<(SVGSVGElement | null)[]>([]);
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const lastEraseRef = useRef<{ x: number; y: number } | null>(null);
  // Working copy of annotations during one erase gesture (see eraseList).
  const eraseWorkingRef = useRef<any[] | null>(null);
  const laserTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onLaserStopRef = useRef(onLaserStop);
  const onAnnotationDeleteRef = useRef(onAnnotationDelete);
  const onAnnotationUpdateRef = useRef(onAnnotationUpdate);
  const onScrollPositionChangeRef = useRef(onScrollPositionChange);
  const scrollSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const renderedSetRef = useRef(new Set<number>());
  const renderSessionRef = useRef(0);
  const lastReportedPageRef = useRef(-1);
  const isProgrammaticScrollRef = useRef(false);
  // Our own smooth scrolls can take longer than any fixed delay (long scores, far jumps), so the
  // flag stays on until scrolling has been quiet for a moment (with a safety limit).
  const programmaticEndRef = useRef<(() => void) | null>(null);
  function startProgrammaticScroll(maxMs = 3000) {
    programmaticEndRef.current?.();
    const container = containerRef.current;
    isProgrammaticScrollRef.current = true;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      clearTimeout(quiet); clearTimeout(limit);
      container?.removeEventListener('scroll', onScroll);
      if (programmaticEndRef.current === end) programmaticEndRef.current = null;
      isProgrammaticScrollRef.current = false;
    };
    const onScroll = () => { clearTimeout(quiet); quiet = setTimeout(end, 180); };
    const limit = setTimeout(end, maxMs);
    quiet = setTimeout(end, 400); // in case the page is already there and nothing scrolls
    container?.addEventListener('scroll', onScroll, { passive: true });
    programmaticEndRef.current = end;
  }
  const selfNavigatedRef = useRef(false);
  const onPageChangeRef = useRef(onPageChange);
  const pageRatiosRef = useRef<number[]>([]);
  const pageChangeDebouncerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { onLaserStopRef.current = onLaserStop; }, [onLaserStop]);
  useEffect(() => { onPageChangeRef.current = onPageChange; }, [onPageChange]);
  useEffect(() => { onAnnotationDeleteRef.current = onAnnotationDelete; }, [onAnnotationDelete]);
  useEffect(() => { onAnnotationUpdateRef.current = onAnnotationUpdate; }, [onAnnotationUpdate]);
  useEffect(() => { onScrollPositionChangeRef.current = onScrollPositionChange; }, [onScrollPositionChange]);
  useEffect(() => { dragInfoRef.current = dragInfo; }, [dragInfo]);

  // Deselect if the selected annotation's owner layer gets hidden.
  useEffect(() => {
    if (!selected) return;
    const ann = annotations.find(a => a.id === selected);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- deselect when the selected shape's layer is hidden
    if (ann && hidden.has(ann.ownerId)) setSelected(null);
  }, [hidden, selected, annotations]);

  // Zoom to z, keeping the score point under (clientX, clientY) in the same place on screen.
  function zoomAt(z: number, clientX?: number, clientY?: number) {
    const container = containerRef.current;
    if (!container) return;
    z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
    const cRect = container.getBoundingClientRect();
    const cx = clientX ?? cRect.left + cRect.width / 2;
    const cy = clientY ?? cRect.top + cRect.height / 2;
    // Which page point is under the anchor now?
    let anchor: { i: number; u: number; v: number } | null = null;
    let best = Infinity;
    svgRefs.current.forEach((svg, i) => {
      if (!svg) return;
      const r = svg.getBoundingClientRect();
      const d = cy < r.top ? r.top - cy : cy > r.bottom ? cy - r.bottom : 0;
      if (d < best) { best = d; anchor = { i, u: (cx - r.left) / r.width, v: (cy - r.top) / r.height }; }
    });
    zoomRef.current = z;
    // the end of a pinch: the real layout takes over from the on-screen scaling
    const pages = pagesRef.current;
    if (pages) { pages.style.transform = ''; pages.style.willChange = ''; }
    container.style.setProperty('--z', String(z));
    if (anchor) {
      const { i, u, v } = anchor as { i: number; u: number; v: number };
      const r = svgRefs.current[i]!.getBoundingClientRect(); // forces layout at the new size
      container.scrollLeft += r.left + u * r.width - cx;
      container.scrollTop += r.top + v * r.height - cy;
    }
    onUserScroll?.();
    if (zoomCommitRef.current) clearTimeout(zoomCommitRef.current);
    zoomCommitRef.current = setTimeout(() => {
      setZoomState(zoomRef.current);
      try { localStorage.setItem('unino_zoom', String(zoomRef.current)); } catch {}
    }, 250);
  }
  function zoomStep(dir: 1 | -1) {
    const z = zoomRef.current;
    const next = dir > 0 ? ZOOM_STEPS.find(s => s > z + 0.001) : [...ZOOM_STEPS].reverse().find(s => s < z - 0.001);
    zoomAt(next ?? z);
  }
  const zoomAtRef = useRef(zoomAt);
  zoomAtRef.current = zoomAt;

  // Width available for a page at 100% (container minus its side padding).
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      el.style.setProperty('--avail', `${w}px`);
      setAvailW(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pageMetas.length]);

  // Ctrl/Cmd + scroll wheel and trackpad pinch (Chrome/Edge/Firefox send these as ctrl+wheel),
  // Safari trackpad pinch (gesture events), and two-finger pinch on touch screens.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const glide = glideRef.current;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      // A mouse-wheel notch (~100) zooms about 1.35×; trackpad pinch sends small steps for smooth zoom.
      const d = Math.max(-40, Math.min(40, e.deltaY));
      zoomAtRef.current(zoomRef.current * Math.exp(-d * 0.0075), e.clientX, e.clientY);
    };
    let gestureStart = 1;
    const onGestureStart = (e: Event) => { e.preventDefault(); gestureStart = zoomRef.current; };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as unknown as { scale: number; clientX: number; clientY: number };
      zoomAtRef.current(gestureStart * g.scale, g.clientX, g.clientY);
    };
    // Two fingers: moving them together drags the score (scrolling only, nothing is laid out again);
    // spreading them zooms. While zooming the pages are only scaled on screen, and laid out once
    // at the end. Both follow the screen's own frames, so a slow phone never falls behind.
    let two: { d0: number; x0: number; y0: number; x: number; y: number; d: number; z0: number; left: number; top: number; zooming: boolean; box: DOMRect | null } | null = null;
    let frame = 0;
    const clampZ = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
    const read = (t: TouchList) => ({
      d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1,
      x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2,
    });
    const paint = () => {
      frame = 0;
      if (!two) return;
      const pages = pagesRef.current;
      if (!two.zooming) {
        el.scrollLeft = two.left + two.x0 - two.x;
        el.scrollTop = two.top + two.y0 - two.y;
        glideRef.current.track(el.scrollLeft, el.scrollTop);
      } else if (pages && two.box) {
        const k = clampZ(two.z0 * two.d / two.d0) / two.z0;
        pages.style.transform = `translate(${two.x - two.box.left - (two.x0 - two.box.left) * k}px, ${two.y - two.box.top - (two.y0 - two.box.top) * k}px) scale(${k})`;
      }
    };
    const onTouchStart = (e: TouchEvent) => {
      glideRef.current.stop();
      if (e.touches.length !== 2) return;
      const f = read(e.touches);
      two = { d0: f.d, x0: f.x, y0: f.y, ...f, z0: zoomRef.current, left: el.scrollLeft, top: el.scrollTop, zooming: false, box: null };
      glideRef.current.track(el.scrollLeft, el.scrollTop, true);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!two || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      Object.assign(two, read(e.touches));
      // fingers are never perfectly parallel: only a clear spread is a zoom
      if (!two.zooming && Math.abs(two.d - two.d0) > Math.max(18, two.d0 * 0.1) && pagesRef.current) {
        if (frame) { cancelAnimationFrame(frame); paint(); }
        two.zooming = true;
        Object.assign(two, { d0: two.d, x0: two.x, y0: two.y });
        two.box = pagesRef.current.getBoundingClientRect();
        pagesRef.current.style.transformOrigin = '0 0';
        pagesRef.current.style.willChange = 'transform';
      }
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!two || e.touches.length >= 2) return;
      if (frame) { cancelAnimationFrame(frame); paint(); }
      const done = two; two = null;
      if (done.zooming) zoomAtRef.current(done.z0 * done.d / done.d0, done.x, done.y);
      else if (e.touches.length === 0 || e.type === 'touchend') glideRef.current.go(el);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart as EventListener, { passive: false } as AddEventListenerOptions);
    el.addEventListener('gesturechange', onGestureChange as EventListener, { passive: false } as AddEventListenerOptions);
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart as EventListener);
      el.removeEventListener('gesturechange', onGestureChange as EventListener);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      cancelAnimationFrame(frame); glide.stop();
    };
  }, [pageMetas.length]);

  // Cmd/Ctrl + = / - / 0 zoom the score instead of the whole browser page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      if (e.key === '=' || e.key === '+') { e.preventDefault(); zoomStep(1); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomStep(-1); }
      else if (e.key === '0') { e.preventDefault(); zoomAtRef.current(1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // Sharp rendering for the pages in view: pdf.js draws them again at the displayed size × screen
  // density (capped), shortly after zooming or scrolling stops. Pages out of view drop back to the
  // normal render to save memory.
  const hiRenderRef = useRef(0);
  const movedAtRef = useRef(0);   // when the score last moved
  useEffect(() => {
    const doc = pdfDocRef.current;
    if (!doc || !pageMetas.length || !availW) return;
    const session = ++hiRenderRef.current;
    const timer = setTimeout(async () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const want = new Set<number>();
      pageRatiosRef.current.forEach((r, i) => { if (r > 0) want.add(i); });
      want.add(currentPage); if (currentPage > 0) want.add(currentPage - 1); if (currentPage + 1 < pageMetas.length) want.add(currentPage + 1);
      const next: Record<number, HTMLCanvasElement> = {};
      for (const i of want) {
        const meta = pageMetas[i];
        const shown = Math.min(meta.width, availW) * zoom;
        // Phones hold less: an iPhone shows nothing at all for a picture over about 16 million pixels
        const most = window.matchMedia('(pointer: coarse)').matches ? 9e6 : 36e6;
        const scale = Math.min(1.5 * (shown * dpr) / meta.width, 1.5 * 4096 / meta.width, 1.5 * 4096 / meta.height, 1.5 * Math.sqrt(most / (meta.width * meta.height)));
        if (scale <= 1.5 * 1.08) continue; // the normal render is sharp enough
        const have = hiCanvases[i];
        if (have && Math.abs(have.width / meta.width * 1.5 - scale) / scale < 0.15) { next[i] = have; continue; }
        // drawing a sharp page takes a moment: never in the middle of a drag
        while (performance.now() - movedAtRef.current < 300) { await new Promise(r => setTimeout(r, 120)); if (hiRenderRef.current !== session) return; }
        try {
          const pg = await doc.getPage(i + 1);
          if (hiRenderRef.current !== session) return;
          const vp = pg.getViewport({ scale });
          const c = document.createElement('canvas');
          c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
          await pg.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: vp }).promise;
          if (hiRenderRef.current !== session) return;
          if (cleanScoreOn()) await cleanScanGently(c);
          if (hiRenderRef.current !== session) return;
          next[i] = c;
        } catch {}
      }
      if (hiRenderRef.current === session) setHiCanvases(next);
    }, 350);
    return () => clearTimeout(timer);
  }, [zoom, currentPage, availW, pageMetas, cleanTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const [loadState, setLoadState] = useState({ pct: 0, total: 0, failed: false });
  const [loadTry, setLoadTry] = useState(0);

  // ── Load PDF metadata ─────────────────────────────────────────────────
  useEffect(() => {
    if (!pdfUrl) return;
    let cancelled = false;
    let task: PDFDocumentLoadingTask | undefined;
    async function load() {
      const pdfjsLib = await import('pdfjs-dist');
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
      task = pdfjsLib.getDocument({ url: pdfUrl, wasmUrl: '/' });
      task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => {
        if (cancelled) return;
        const pct = total > 0 ? Math.min(100, Math.floor((loaded / total) * 100)) : 0;
        setLoadState(s => (s.pct === pct && s.total === total ? s : { pct, total: total || 0, failed: false }));
      };
      const doc = await task.promise;
      if (cancelled) return;
      pdfDocRef.current = doc;
      const metas = await Promise.all(
        Array.from({ length: doc.numPages }, async (_, i) => {
          const pg = await doc.getPage(i + 1);
          const vp = pg.getViewport({ scale: 1.5 });
          return { width: vp.width, height: vp.height };
        }),
      );
      if (cancelled) return;
      renderedSetRef.current = new Set();
      setPageMetas(metas);
      setPageCanvases(new Array(doc.numPages).fill(null));
      onNumPagesLoaded(doc.numPages);
    }
    load().catch(() => { if (!cancelled) setLoadState({ pct: 0, total: 0, failed: true }); });
    // Stop a download nobody waits for any more
    return () => { cancelled = true; if (!pdfDocRef.current || pdfDocRef.current.loadingTask !== task) void task?.destroy(); };
  }, [pdfUrl, loadTry]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Eager rendering ───────────────────────────────────────────────────
  useEffect(() => {
    const doc = pdfDocRef.current;
    if (!doc || !pageMetas.length) return;
    const session = ++renderSessionRef.current;
    renderedSetRef.current = new Set();

    async function renderPage(idx: number) {
      if (renderSessionRef.current !== session) return;
      if (renderedSetRef.current.has(idx)) return;
      renderedSetRef.current.add(idx);
      try {
        const pg = await doc.getPage(idx + 1);
        if (renderSessionRef.current !== session) return;
        const vp = pg.getViewport({ scale: 1.5 });
        const c = document.createElement('canvas');
        c.width = vp.width; c.height = vp.height;
        await pg.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
        if (cleanScoreOn()) await cleanScanGently(c);
        if (renderSessionRef.current === session) {
          setPageCanvases(prev => { const n = [...prev]; n[idx] = c; return n; });
        }
      } catch { renderedSetRef.current.delete(idx); }
    }

    const eager = Math.min(3, pageMetas.length);
    for (let i = 0; i < eager; i++) renderPage(i);

    async function renderRemainder() {
      for (let i = eager; i < pageMetas.length; i++) {
        if (renderSessionRef.current !== session) break;
        await renderPage(i);
        if (renderSessionRef.current !== session) break;
        await new Promise<void>(resolve => setTimeout(resolve, 80));
      }
    }
    if (pageMetas.length > eager) renderRemainder();
    return () => { renderSessionRef.current++; };
  }, [pageMetas, cleanTick]);

  // ── Draw offscreen canvas to DOM canvas ───────────────────────────────
  useEffect(() => {
    pageCanvases.forEach((base, i) => {
      const off = hiCanvases[i] ?? base;
      if (!off) return;
      const dom = canvasRefs.current[i];
      if (!dom) return;
      if (dom.width === off.width && dom.height === off.height && dom.dataset.src === (hiCanvases[i] ? 'hi' : 'base')) return;
      dom.width = off.width; dom.height = off.height;
      dom.dataset.src = hiCanvases[i] ? 'hi' : 'base';
      const dc = dom.getContext('2d');
      dc?.clearRect(0, 0, dom.width, dom.height);
      dc?.drawImage(off, 0, 0);
    });
  }, [pageCanvases, hiCanvases]);

  // ── Symbols tool keys: 0–4 stamp a fingering at the cursor, Esc leaves the tool ──
  const placeSymbolRef = useRef<(id: SymbolId, page: number, pos: { x: number; y: number }) => void>(() => {});
  useEffect(() => {
    if (activeTool !== 'symbol') return;
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') { onExitSymbolTool?.(); return; }
      const cur = symbolCursorRef.current;
      if (!cur || !/^[0-4]$/.test(e.key)) return;
      e.preventDefault();
      placeSymbolRef.current(`finger${e.key}` as SymbolId, cur.page, cur);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeTool, onExitSymbolTool]);

  // ── Scroll to a measure (OMR "jump to bar") ───────────────────────────
  useEffect(() => {
    if (!measureJump) return;
    const container = containerRef.current;
    const svg = svgRefs.current[measureJump.page];
    if (!container || !svg) return;
    const sRect = svg.getBoundingClientRect();
    const cRect = container.getBoundingClientRect();
    const top = container.scrollTop + (sRect.top - cRect.top) + measureJump.y * sRect.height - Math.max(120, parseFloat(getComputedStyle(container).paddingTop) + 12);
    startProgrammaticScroll();
    container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    // Keep the page counter in sync (fromScroll=true so it does not re-scroll to the page top).
    if (measureJump.page !== currentPage) {
      selfNavigatedRef.current = true;
      onPageChange(measureJump.page, true);
    }
  }, [measureJump?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Scroll to currentPage ─────────────────────────────────────────────
  useEffect(() => {
    if (!pageMetas.length) return;
    if (selfNavigatedRef.current) { selfNavigatedRef.current = false; return; }
    const el = pageContainerRefs.current[currentPage];
    if (!el) return;
    startProgrammaticScroll();
    lastReportedPageRef.current = currentPage;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [currentPage, pageMetas.length]);

  // ── IntersectionObserver: page sync ──────────────────────────────────
  useEffect(() => {
    if (!pageMetas.length) return;
    pageRatiosRef.current = new Array(pageMetas.length).fill(0);
    const obs = new IntersectionObserver(entries => {
      // Always record what is visible, so the numbers are right once our own scroll ends.
      entries.forEach(e => {
        const idx = Number(e.target.getAttribute('data-page-index'));
        if (!isNaN(idx)) pageRatiosRef.current[idx] = e.intersectionRatio;
      });
      if (isProgrammaticScrollRef.current) return;
      let maxR = 0, best = lastReportedPageRef.current;
      pageRatiosRef.current.forEach((r, i) => { if (r > maxR) { maxR = r; best = i; } });
      if (maxR > 0 && best !== lastReportedPageRef.current) {
        if (pageChangeDebouncerRef.current) clearTimeout(pageChangeDebouncerRef.current);
        const captured = best;
        pageChangeDebouncerRef.current = setTimeout(() => {
          if (captured !== lastReportedPageRef.current) {
            lastReportedPageRef.current = captured;
            selfNavigatedRef.current = true;
            onPageChangeRef.current(captured, true);
          }
        }, 250);
      }
    }, { root: containerRef.current, threshold: [0, 0.1, 0.25, 0.5, 0.75, 1.0] });
    pageContainerRefs.current.slice(0, pageMetas.length).forEach(el => el && obs.observe(el));
    return () => { obs.disconnect(); if (pageChangeDebouncerRef.current) clearTimeout(pageChangeDebouncerRef.current); };
  }, [pageMetas]);

  // ── Keyboard: delete / deselect / nudge ──────────────────────────────
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!selected) return;
      const ann = annotations.find(a => a.id === selected);

      if (e.key === 'Escape') { setSelected(null); return; }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        if (!ann || !canDelete(ann)) return;
        onAnnotationDeleteRef.current(selected);
        setSelected(null);
        return;
      }

      if (activeTool !== 'select' || !ann || !canDelete(ann)) return;
      const STEP = e.shiftKey ? 0.02 : 0.004;
      let dx = 0, dy = 0;
      if (e.key === 'ArrowLeft')  { dx = -STEP; e.preventDefault(); }
      else if (e.key === 'ArrowRight') { dx = STEP;  e.preventDefault(); }
      else if (e.key === 'ArrowUp')    { dy = -STEP; e.preventDefault(); }
      else if (e.key === 'ArrowDown')  { dy = STEP;  e.preventDefault(); }
      if (dx === 0 && dy === 0) return;

      // Clamp delta so the whole bbox stays within [0,1].
      const m0 = pageMetas[ann.page ?? 0];
      const bb = annBBox(ann, m0 ? m0.height / m0.width : 1);
      const cdx = Math.max(-bb.x, Math.min(1 - bb.x - bb.w, dx));
      const cdy = Math.max(-bb.y, Math.min(1 - bb.y - bb.h, dy));
      const changes = annApplyMove(ann, cdx, cdy);
      if (!isFiniteGeometry(changes)) return;
      onAnnotationUpdateRef.current(ann.id, changes, true, ann);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selected, annotations, activeTool, isHost, myId]);

  // ── Manual scrolling (used to pause "follow the teacher") ───────────────
  const onUserScrollRef = useRef(onUserScroll);
  onUserScrollRef.current = onUserScroll;
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // wheel / touchmove only fire for the user's own input, never for programmatic scrolls.
    const notify = () => onUserScrollRef.current?.();
    const moved = () => { movedAtRef.current = performance.now(); };
    container.addEventListener('scroll', moved, { passive: true });
    container.addEventListener('wheel', notify, { passive: true });
    container.addEventListener('touchmove', notify, { passive: true });
    return () => {
      container.removeEventListener('wheel', notify);
      container.removeEventListener('touchmove', notify);
      container.removeEventListener('scroll', moved);
    };
  }, [pageMetas.length]);

  // ── Scroll sync ───────────────────────────────────────────────────────
  // The teacher's scroll position always goes out; students who follow (or everyone, while the teacher leads) use it.
  useEffect(() => {
    if (!isHost) return;
    const container = containerRef.current;
    if (!container) return;
    let rafId: number | null = null;
    function broadcast() {
      const max = container!.scrollHeight - container!.clientHeight;
      if (max <= 0) return;
      onScrollPositionChangeRef.current(container!.scrollTop / max);
    }
    function handleScroll() {
      if (rafId === null) {
        rafId = requestAnimationFrame(() => { broadcast(); rafId = null; });
      }
      if (scrollSyncTimerRef.current) clearTimeout(scrollSyncTimerRef.current);
      scrollSyncTimerRef.current = setTimeout(broadcast, 100);
    }
    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', handleScroll);
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
      if (scrollSyncTimerRef.current) clearTimeout(scrollSyncTimerRef.current);
    };
  }, [scrollSyncEnabled, isHost]);

  useEffect(() => {
    if (remoteScrollPosition === null || isHost) return;
    const container = containerRef.current;
    if (!container) return;
    isProgrammaticScrollRef.current = true;
    container.scrollTop = remoteScrollPosition * Math.max(0, container.scrollHeight - container.clientHeight);
    const t = setTimeout(() => { isProgrammaticScrollRef.current = false; }, 200);
    return () => clearTimeout(t);
  }, [remoteScrollPosition, isHost]);

  // ── Drawing helpers ───────────────────────────────────────────────────

  function getPagePos(e: { clientX: number; clientY: number }, pageIndex: number) {
    const svg = svgRefs.current[pageIndex];
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height, page: pageIndex };
  }

  function getPositions(e: React.PointerEvent, pageIndex: number) {
    const svg = svgRefs.current[pageIndex];
    if (!svg) return [];
    const rect = svg.getBoundingClientRect();
    const native = e.nativeEvent;
    const raw = typeof native.getCoalescedEvents === 'function' && native.getCoalescedEvents().length
      ? native.getCoalescedEvents() : [native];
    return raw.map(ev => ({ x: (ev.clientX - rect.left) / rect.width, y: (ev.clientY - rect.top) / rect.height }));
  }

  function smoothPath(pts: { x: number; y: number }[]) {
    if (pts.length === 0) return '';
    if (pts.length < 3) return 'M ' + pts.map(p => `${p.x} ${p.y}`).join(' L ');
    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i];
      const p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const c1x = p1.x + (p2.x - p0.x) / 6, c1y = p1.y + (p2.y - p0.y) / 6;
      const c2x = p2.x - (p3.x - p1.x) / 6, c2y = p2.y - (p3.y - p1.y) / 6;
      d += ` C ${c1x} ${c1y} ${c2x} ${c2y} ${p2.x} ${p2.y}`;
    }
    return d;
  }

  // Eraser size is fixed on screen, so it uses the page's displayed width (which changes with zoom).
  function eraserRadius(pageWidth: number) { return (strokeWidth * 4) / (Math.min(pageWidth, availW || pageWidth) * zoom); }

  function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number, aspect = 1) {
    const Py = py * aspect, Ay = ay * aspect, By = by * aspect;
    const dx = bx - ax, dy = By - Ay;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq === 0 ? 0 : ((px - ax) * dx + (Py - Ay) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), Py - (Ay + t * dy));
  }

  function distToPoint(px: number, py: number, ax: number, ay: number, aspect = 1) {
    return Math.hypot(px - ax, (py - ay) * aspect);
  }

  // Insert interpolated points so no gap between neighbours is larger than `step`
  // (straight or fast strokes can have only a few far-apart points).
  function densify(points: { x: number; y: number }[], step: number, aspect: number) {
    if (points.length < 2) return points;
    const out = [points[0]];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const n = Math.ceil(Math.hypot(b.x - a.x, (b.y - a.y) * aspect) / step);
      for (let k = 1; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
      out.push(b);
    }
    return out;
  }

  // Cut the part of a stroke covered by the eraser segment from→to. `reach` = eraser radius plus
  // half the stroke's width. Returns the remaining pieces, or null if the stroke was not touched.
  function splitPenStroke(
    points: { x: number; y: number }[],
    from: { x: number; y: number }, to: { x: number; y: number }, reach: number, aspect: number,
  ): { x: number; y: number }[][] | null {
    const dense = densify(points, Math.max(reach / 3, 0.0005), aspect);
    const out: { x: number; y: number }[][] = [];
    let seg: { x: number; y: number }[] = [];
    let changed = false;
    for (const p of dense) {
      if (distToSegment(p.x, p.y, from.x, from.y, to.x, to.y, aspect) <= reach) {
        changed = true;
        if (seg.length > 1) out.push(seg);
        seg = [];
      } else { seg.push(p); }
    }
    if (seg.length > 1) out.push(seg);
    return changed ? out : null;
  }

  // Half of a stroke's on-screen width, in normalized page-x units.
  function halfStroke(a: any, pageWidth: number) { return ((a.strokeWidth || 2) / 2) / pageWidth; }
  // Lines and ellipses are outlines with a thickness; other shapes are tested by their box.
  function outlineHalf(a: any, pageWidth: number) { return a.type === 'line' || a.type === 'ellipse' || a.type === 'circle' ? halfStroke(a, pageWidth) : 0; }

  function clipHighlight(
    h: any,
    from: { x: number; y: number }, to: { x: number; y: number }, r: number, aspect: number,
  ): any[] | null {
    const ry = r / aspect;
    const ex = Math.min(from.x, to.x) - r, ey = Math.min(from.y, to.y) - ry;
    const ew = Math.abs(to.x - from.x) + 2 * r, eh = Math.abs(to.y - from.y) + 2 * ry;
    if (ex >= h.x + h.w || ex + ew <= h.x || ey >= h.y + h.h || ey + eh <= h.y) return null;
    const MIN = 0.001;
    const pieces: any[] = [];
    const topH = ey - h.y;
    if (topH > MIN) pieces.push({ ...h, y: h.y, h: topH });
    const botY = ey + eh, botH = h.y + h.h - botY;
    if (botH > MIN) pieces.push({ ...h, y: botY, h: botH });
    const midY = Math.max(h.y, ey), midH = Math.min(h.y + h.h, ey + eh) - midY;
    const leftW = ex - h.x;
    if (leftW > MIN && midH > MIN) pieces.push({ ...h, x: h.x, y: midY, w: leftW, h: midH });
    const rightX = ex + ew, rightW = h.x + h.w - rightX;
    if (rightW > MIN && midH > MIN) pieces.push({ ...h, x: rightX, y: midY, w: rightW, h: midH });
    return pieces;
  }

  function shapeTouched(s: any, x: number, y: number, r: number, aspect: number) {
    const ry = r / aspect;
    if (s.type === 'circle' || s.type === 'ellipse') {
      const cx = s.cx ?? s.x, cy = s.cy ?? s.y, rx = s.rx ?? s.r, sry = s.ry ?? s.r;
      if (!(rx > 0 && sry > 0)) return false;
      // Approximate distance to the outline: radial error scaled by the local radius.
      const nx = (x - cx) / rx, ny = (y - cy) / sry;
      const k = Math.hypot(nx, ny);
      if (k === 0) return Math.min(rx, sry * aspect) <= r;
      const ex = cx + nx / k * rx, ey = cy + ny / k * sry; // nearest-ish point on the outline
      return distToPoint(x, y, ex, ey, aspect) <= r;
    }
    if (s.type === 'line') return distToSegment(x, y, s.x1, s.y1, s.x2, s.y2, aspect) <= r;
    if (s.type === 'highlight' || s.type === 'symbol') return x >= s.x - r && x <= s.x + s.w + r && y >= s.y - ry && y <= s.y + s.h + ry;
    if (s.type === 'text') return distToPoint(x, y, s.x, s.y, aspect) <= r + (s.fontSize || 0.03) * aspect;
    return false;
  }

  function canDelete(a: any) { return isHost || a.ownerId === myId; }

  // Points along the eraser movement, so fast movements do not skip shapes in between.
  function samplePath(from: { x: number; y: number }, to: { x: number; y: number }, r: number, aspect: number) {
    const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, (to.y - from.y) * aspect) / Math.max(r / 2, 0.0005)));
    return Array.from({ length: n + 1 }, (_, k) => ({ x: from.x + ((to.x - from.x) * k) / n, y: from.y + ((to.y - from.y) * k) / n }));
  }

  // Annotations as they are during the current erase gesture. Updated immediately on every
  // delete/add, because React state only catches up on the next render and pointer events
  // arrive faster than that.
  function eraseList(): any[] {
    if (!eraseWorkingRef.current) eraseWorkingRef.current = annotations.slice();
    return eraseWorkingRef.current;
  }
  function eraseDelete(id: string) {
    eraseWorkingRef.current = eraseList().filter(a => a.id !== id);
    onAnnotationDelete(id);
  }
  function eraseAdd(ann: any) {
    eraseWorkingRef.current = [...eraseList(), ann];
    onAnnotationAdd(ann);
  }

  // Stroke eraser: delete every whole shape the eraser touches.
  function eraseSegment(pageIndex: number, from: { x: number; y: number }, to: { x: number; y: number }) {
    const meta = pageMetas[pageIndex];
    if (!meta) return;
    const r = eraserRadius(meta.width);
    const aspect = meta.height / meta.width;
    const path = samplePath(from, to, r, aspect);
    for (const a of eraseList()) {
      if (a.page !== pageIndex || hidden.has(a.ownerId) || !canDelete(a)) continue;
      const hit = a.type === 'pen'
        ? splitPenStroke(a.points ?? [], from, to, r + halfStroke(a, meta.width), aspect) !== null
        : path.some(p => shapeTouched(a, p.x, p.y, r + outlineHalf(a, meta.width), aspect));
      if (hit) eraseDelete(a.id);
    }
  }

  // Pixel eraser: cut pen/highlighter strokes and rectangle highlights; shapes that cannot be cut
  // (ellipse, line, text, symbol) are deleted whole when touched.
  function pixelEraseSegment(pageIndex: number, from: { x: number; y: number }, to: { x: number; y: number }) {
    const meta = pageMetas[pageIndex];
    if (!meta) return;
    const r = eraserRadius(meta.width);
    const aspect = meta.height / meta.width;
    const path = samplePath(from, to, r, aspect);
    for (const a of eraseList()) {
      if (a.page !== pageIndex || hidden.has(a.ownerId) || !canDelete(a)) continue;
      if (a.type === 'pen') {
        const segs = splitPenStroke(a.points ?? [], from, to, r + halfStroke(a, meta.width), aspect);
        if (segs === null) continue;
        eraseDelete(a.id);
        segs.forEach(pts => eraseAdd({
          id: uid(), type: 'pen', page: pageIndex,
          points: pts, color: a.color, strokeWidth: a.strokeWidth,
          ...(a.highlighter ? { highlighter: true, opacity: a.opacity } : {}),
          ownerId: a.ownerId, _skipUndo: true,
        }));
      } else if (a.type === 'highlight') {
        const pieces = clipHighlight(a, from, to, r, aspect);
        if (pieces === null) continue;
        eraseDelete(a.id);
        pieces.forEach(piece => eraseAdd({ ...piece, id: uid(), ownerId: a.ownerId, _skipUndo: true }));
      } else if (path.some(p => shapeTouched(a, p.x, p.y, r + outlineHalf(a, meta.width), aspect))) {
        eraseDelete(a.id);
      }
    }
  }

  // ── Drag / resize ─────────────────────────────────────────────────────

  function handleDragStart(e: React.PointerEvent, handle: DragHandle, ann: any, bbox: BBox, pageIndex: number) {
    e.stopPropagation();
    if (!canDelete(ann)) return;
    // Refuse to start a drag if the bbox itself is corrupt (annotation has NaN/null geometry).
    if (!isGoodNum(bbox.x) || !isGoodNum(bbox.y) || !isGoodNum(bbox.w) || !isGoodNum(bbox.h)) return;
    const pos = getPagePos(e, pageIndex);
    if (!pos) return;
    const svg = svgRefs.current[pageIndex];
    if (svg) try { svg.setPointerCapture(e.pointerId); } catch {}
    setDragInfo({
      id: ann.id,
      pageIndex,
      handle,
      startPos: { x: pos.x, y: pos.y },
      prevAnnotation: { ...ann },
      origBox: bbox,
    });
  }

  // ── Pointer handlers ──────────────────────────────────────────────────

  // Stamp a music symbol centered at pos on a page.
  function placeSymbolAt(symbolId: SymbolId, pageIndex: number, pos: { x: number; y: number }) {
    const meta = pageMetas[pageIndex];
    if (!meta) return;
    const em = symbolEmForPage ? symbolEmForPage(pageIndex) : 0.022;
    onAnnotationAdd(makeSymbolAnnotation(symbolId, pageIndex, pos.x, pos.y, em, meta.height / meta.width, color));
    onSymbolPlaced?.(symbolId);
  }

  placeSymbolRef.current = placeSymbolAt;

  function openSymbolMenu(pageIndex: number, clientX: number, clientY: number) {
    const meta = pageMetas[pageIndex];
    const pos = getPagePos({ clientX, clientY }, pageIndex);
    if (!meta || !pos || !onSymbolMenu) return;
    onSymbolMenu({ page: pageIndex, x: pos.x, y: pos.y, asp: meta.height / meta.width, clientX, clientY });
  }

  function cancelLongPress() {
    if (longPressRef.current) { clearTimeout(longPressRef.current.timer); longPressRef.current = null; }
  }

  function abortStroke() {
    if (activeTool === 'eraser' && drawing) onEraseEnd?.();
    setDrawing(false); setStart(null); setCurrentPoints([]); setPreview(null);
  }

  // Returns true when this touch is used for scrolling instead of drawing.
  function handlePanDown(e: React.PointerEvent): boolean {
    if (e.pointerType === 'pen') { pencilSeenRef.current = true; return false; }
    if (e.pointerType !== 'touch' || activeTool === 'select') return false;
    const touches = panTouchesRef.current;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pencilSeenRef.current || touches.size >= 2) {
      if (!panningRef.current) { panningRef.current = true; cancelLongPress(); abortStroke(); }
      try { (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId); } catch {}
      return true;
    }
    return false;
  }

  function handlePanMove(e: React.PointerEvent): boolean {
    const touches = panTouchesRef.current;
    const prev = touches.get(e.pointerId);
    if (!prev) return false;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!panningRef.current) return false;
    const n = touches.size;
    if (n >= 2) { twoRef.current = true; return true; } // two fingers: the pinch-zoom handler moves and zooms the score
    const box = containerRef.current;
    if (box) { box.scrollBy(prev.x - e.clientX, prev.y - e.clientY); glideRef.current.track(box.scrollLeft, box.scrollTop); }
    onUserScroll?.();
    return true;
  }

  function handlePanUp(e: React.PointerEvent): boolean {
    const touches = panTouchesRef.current;
    if (!touches.delete(e.pointerId)) return false;
    const wasPanning = panningRef.current;
    if (touches.size === 0) {
      // one finger dragging while an Apple Pencil draws (two fingers glide in the touch handler)
      if (panningRef.current && !twoRef.current && containerRef.current) glideRef.current.go(containerRef.current);
      panningRef.current = false;
      twoRef.current = false;
    }
    if (wasPanning) { try { (e.currentTarget as SVGSVGElement).releasePointerCapture(e.pointerId); } catch {} }
    return wasPanning;
  }

  function onPointerDown(e: React.PointerEvent, pageIndex: number) {
    if (e.button !== 0) return;
    if (barEdit) {
      // Checking bars: a click on empty paper clears the selection; boxes handle their own clicks.
      if (e.target === e.currentTarget) barEdit.onSelect(null);
      return;
    }
    const panning = handlePanDown(e);
    // Touch long-press (iPad) opens the symbol menu at that spot, from any tool. This also works
    // after the Pencil has been used, when a single finger otherwise only scrolls.
    if (e.pointerType === 'touch' && onSymbolMenu && panTouchesRef.current.size <= 1) {
      cancelLongPress();
      const { clientX, clientY } = e;
      longPressRef.current = {
        x: clientX, y: clientY,
        timer: setTimeout(() => {
          longPressRef.current = null;
          // Abandon whatever the press started drawing.
          setDrawing(false); setStart(null); setCurrentPoints([]); setPreview(null);
          openSymbolMenu(pageIndex, clientX, clientY);
        }, 550),
      };
    }
    if (panning) return;
    if (activeTool === 'laser') return;
    if (activeTool === 'symbol') {
      const pos = getPagePos(e, pageIndex);
      if (pos && activeSymbol) placeSymbolAt(activeSymbol, pageIndex, pos);
      return;
    }
    if (activeTool !== 'select') {
      try { (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId); } catch {}
    }

    if (activeTool === 'eraser') {
      const pos = getPagePos(e, pageIndex);
      if (!pos) return;
      setDrawing(true);
      lastEraseRef.current = pos;
      eraseWorkingRef.current = annotations.slice();
      onEraseStart?.();
      if (eraserMode === 'pixel') pixelEraseSegment(pageIndex, pos, pos);
      else eraseSegment(pageIndex, pos, pos);
      return;
    }
    if (activeTool === 'select') {
      if (e.target === e.currentTarget) setSelected(null);
      return;
    }
    if (activeTool === 'text') {
      const pos = getPagePos(e, pageIndex);
      if (!pos) return;
      e.preventDefault(); // keep focus on the text box that opens
      if (textEdit) { commitTextEdit(); return; }
      openTextEditor({ page: pageIndex, x: pos.x, y: pos.y, value: '' });
      return;
    }
    if (activeTool === 'template') {
      const pos = getPagePos(e, pageIndex);
      if (pos) onStampTemplate?.(pageIndex, pos.x, pos.y);
      return;
    }
    const pos = getPagePos(e, pageIndex);
    if (!pos) return;
    setDrawing(true);
    setStart(pos);
    if (isFreehand) setCurrentPoints([{ x: pos.x, y: pos.y }]);
  }

  function onPointerMove(e: React.PointerEvent, pageIndex: number) {
    // A finger that moves is drawing or scrolling, not long-pressing.
    if (longPressRef.current && Math.hypot(e.clientX - longPressRef.current.x, e.clientY - longPressRef.current.y) > 8) {
      cancelLongPress();
    }
    if (handlePanMove(e)) return;
    if (activeTool === 'symbol' || activeTool === 'template') {
      const pos = getPagePos(e, pageIndex);
      setSymbolCursor(pos ? { x: pos.x, y: pos.y, page: pageIndex } : null);
      return;
    }
    // ── Drag / resize live update ──────────────────────────────────────
    if (dragInfo && dragInfo.pageIndex === pageIndex) {
      const pos = getPagePos(e, pageIndex);
      if (!pos) return;
      const dx = pos.x - dragInfo.startPos.x;
      const dy = pos.y - dragInfo.startPos.y;
      const ann = dragInfo.prevAnnotation;

      let changes: any;
      if (dragInfo.handle === 'body') {
        // Clamp the delta by the ORIGINAL bbox so the whole annotation stays within [0,1].
        const ob = dragInfo.origBox;
        const cdx = Math.max(-ob.x, Math.min(1 - ob.x - ob.w, dx));
        const cdy = Math.max(-ob.y, Math.min(1 - ob.y - ob.h, dy));
        changes = annApplyMove(ann, cdx, cdy);
      } else {
        const newBox = annComputeNewBox(dragInfo.origBox, dragInfo.handle, dx, dy, e.shiftKey);
        changes = annClamp(annApplyResize(ann, dragInfo.origBox, newBox), ann.type);
      }

      // Safety: reject any frame that produced NaN or Infinity (keeps previous valid geometry on screen).
      if (!isFiniteGeometry(changes)) return;

      setDragChanges({ id: dragInfo.id, changes });

      // rAF-throttled live socket emit (no state update on remote; they apply via update-shape listener)
      pendingEmitRef.current = { id: dragInfo.id, changes };
      if (rafIdRef.current === null) {
        rafIdRef.current = requestAnimationFrame(() => {
          const di = dragInfoRef.current;
          if (di && pendingEmitRef.current) {
            onAnnotationUpdateRef.current(pendingEmitRef.current.id, pendingEmitRef.current.changes, false);
          }
          pendingEmitRef.current = null;
          rafIdRef.current = null;
        });
      }
      return;
    }

    if (activeTool === 'laser') {
      const pos = getPagePos(e, pageIndex);
      if (!pos) return;
      setLaserCursor({ x: pos.x, y: pos.y, page: pageIndex });
      onLaserMove(pos.x, pos.y, pageIndex);
      if (laserTimerRef.current) clearTimeout(laserTimerRef.current);
      laserTimerRef.current = setTimeout(() => { setLaserCursor(null); onLaserStopRef.current(); }, 1000);
      return;
    }
    if (activeTool === 'eraser') {
      const pos = getPagePos(e, pageIndex);
      if (!pos) return;
      setEraserCursor({ x: pos.x, y: pos.y, page: pageIndex });
      if (drawing) {
        let last = lastEraseRef.current || pos;
        for (const p of getPositions(e, pageIndex)) {
          if (eraserMode === 'pixel') pixelEraseSegment(pageIndex, last, p);
          else eraseSegment(pageIndex, last, p);
          last = p;
        }
        lastEraseRef.current = last;
      }
      return;
    }
    if (!drawing || !start || start.page !== pageIndex) return;
    if (isFreehand) {
      const pts = getPositions(e, pageIndex);
      if (!pts.length) return;
      const MIN_DIST = 0.0015;
      setCurrentPoints(prev => {
        const out = prev.slice();
        for (const p of pts) {
          const last = out[out.length - 1];
          if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= MIN_DIST) out.push(p);
        }
        return out;
      });
      return;
    }
    const pos = getPagePos(e, pageIndex);
    if (!pos) return;
    if (activeTool === 'ellipse') {
      setPreview({ type: 'ellipse', page: pageIndex, cx: (start.x + pos.x) / 2, cy: (start.y + pos.y) / 2, rx: Math.abs(pos.x - start.x) / 2, ry: Math.abs(pos.y - start.y) / 2, color, strokeWidth });
    } else if (activeTool === 'line' || activeTool === 'arrow') {
      setPreview({
        type: 'line', page: pageIndex, x1: start.x, y1: start.y, x2: pos.x, y2: pos.y, color, strokeWidth,
        ...(activeTool === 'arrow' ? { arrowEnd: true, ...(arrowStyle === 'both' ? { arrowStart: true } : {}) } : {}),
      });
    }
  }

  function onPointerUp(e: React.PointerEvent, pageIndex: number) {
    cancelLongPress();
    if (handlePanUp(e)) return;
    try { (e.currentTarget as SVGSVGElement).releasePointerCapture(e.pointerId); } catch {}

    // ── Finalize drag / resize ─────────────────────────────────────────
    if (dragInfo) {
      if (rafIdRef.current !== null) { cancelAnimationFrame(rafIdRef.current); rafIdRef.current = null; }
      pendingEmitRef.current = null;
      if (dragChanges && isFiniteGeometry(dragChanges.changes)) {
        onAnnotationUpdateRef.current(dragInfo.id, dragChanges.changes, true, dragInfo.prevAnnotation);
      }
      setDragInfo(null);
      setDragChanges(null);
      return;
    }

    if (activeTool === 'eraser') {
      if (eraseWorkingRef.current) onEraseEnd?.();
      setDrawing(false); lastEraseRef.current = null; eraseWorkingRef.current = null; return;
    }
    if (!drawing || !start) return;
    if (isFreehand && currentPoints.length > 1) {
      // A highlighter stroke is a pen stroke with opacity, so move/resize/erase/sync all work unchanged.
      onAnnotationAdd({
        id: uid(), type: 'pen', page: pageIndex, points: currentPoints, color, strokeWidth,
        ...(activeTool === 'highlight' ? { highlighter: true, opacity: highlighterOpacity } : {}),
      });
    } else if (preview) {
      onAnnotationAdd({ ...preview, id: uid() });
    }
    setDrawing(false); setStart(null); setCurrentPoints([]); setPreview(null);
  }

  function onShapeClick(id: string) {
    if (activeTool === 'eraser') {
      if (eraserMode === 'stroke') {
        const ann = annotations.find(a => a.id === id);
        if (ann && canDelete(ann) && !hidden.has(ann.ownerId)) onAnnotationDelete(id);
      }
      return;
    }
    const ann = annotations.find(a => a.id === id);
    if (ann && canDelete(ann) && !hidden.has(ann.ownerId)) setSelected(id);
  }

  function renderAnnotation(s: any, meta: { width: number; height: number }) {
    const isSelected = selected === s.id;
    const glow = isSelected ? { filter: 'drop-shadow(0 0 4px #60a5fa)' } : {};
    const stroke = { strokeWidth: s.strokeWidth || 2, vectorEffect: 'non-scaling-stroke' as const };

    if (s.type === 'circle' || s.type === 'ellipse') {
      const cx = s.cx ?? s.x, cy = s.cy ?? s.y, rx = s.rx ?? s.r, ry = s.ry ?? s.r;
      // Guard: null/NaN geometry (from corrupted sync or legacy data) causes React SVG warnings.
      if (!isGoodNum(cx) || !isGoodNum(cy) || !isGoodNum(rx) || !isGoodNum(ry) || rx <= 0 || ry <= 0) return null;
      return <ellipse key={s.id} cx={cx} cy={cy} rx={rx} ry={ry} fill="none" stroke={s.color} {...stroke} style={glow} onClick={() => onShapeClick(s.id)} />;
    }
    if (s.type === 'line') {
      if (!isGoodNum(s.x1) || !isGoodNum(s.y1) || !isGoodNum(s.x2) || !isGoodNum(s.y2)) return null;
      if (!s.arrowEnd && !s.arrowStart) {
        return <line key={s.id} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={s.color} {...stroke} strokeLinecap="round" style={glow} onClick={() => onShapeClick(s.id)} />;
      }
      // Arrow: heads are built in page pixels so they keep their shape on any page size.
      const W = meta.width, H = meta.height, L = arrowHeadLength(s.strokeWidth || 2);
      const a = [s.x1 * W, s.y1 * H], b = [s.x2 * W, s.y2 * H];
      const end = s.arrowEnd ? arrowHead(a[0], a[1], b[0], b[1], L) : null;
      const startH = s.arrowStart ? arrowHead(b[0], b[1], a[0], a[1], L) : null;
      const p1 = startH ? startH.shaftEnd : a, p2 = end ? end.shaftEnd : b;
      const poly = (h: { points: [number, number][] }) => h.points.map(([x, y]) => `${x / W},${y / H}`).join(' ');
      return (
        <g key={s.id} style={glow} onClick={() => onShapeClick(s.id)}>
          <line x1={p1[0] / W} y1={p1[1] / H} x2={p2[0] / W} y2={p2[1] / H} stroke={s.color} {...stroke} strokeLinecap="round" />
          {/* wide invisible line so the thin arrow is easy to click */}
          <line x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke" />
          {end && <polygon points={poly(end)} fill={s.color} stroke={s.color} strokeWidth={1} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
          {startH && <polygon points={poly(startH)} fill={s.color} stroke={s.color} strokeWidth={1} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
        </g>
      );
    }
    if (s.type === 'highlight') {
      if (!isGoodNum(s.w) || !isGoodNum(s.h) || s.w <= 0 || s.h <= 0) return null;
      return <rect key={s.id} x={s.x} y={s.y} width={s.w} height={s.h} fill={s.color} opacity={0.3} style={glow} onClick={() => onShapeClick(s.id)} />;
    }
    if (s.type === 'symbol') {
      if (!isSymbolId(s.symbolId) || !isGoodNum(s.x) || !isGoodNum(s.y) || !isGoodNum(s.w) || !isGoodNum(s.h) || s.w <= 0 || s.h <= 0) return null;
      return <SymbolShape key={s.id} symbolId={s.symbolId} x={s.x} y={s.y} w={s.w} h={s.h}
        color={s.color || '#1c1c1e'} style={glow} onClick={() => onShapeClick(s.id)} />;
    }
    if (s.type === 'pen') {
      if (!s.points?.length) return null;
      // Highlighter: translucent and multiplied onto the score, so black notes stay readable underneath.
      const hl = s.highlighter ? { strokeOpacity: s.opacity ?? 0.4, mixBlendMode: 'multiply' as const } : {};
      const d = smoothPath(s.points);
      const line = <path key={s.id} d={d} fill="none" stroke={s.color} {...stroke}
        strokeOpacity={hl.strokeOpacity} strokeLinecap="round" strokeLinejoin="round"
        className={s.highlighter ? 'hl-mark' : undefined}
        style={{ ...glow, mixBlendMode: hl.mixBlendMode }} onClick={() => onShapeClick(s.id)} />;
      if (activeTool !== 'select') return line;
      // a wide invisible line, so a thin stroke is easy to pick (most of all with a finger)
      return (
        <Fragment key={s.id}>
          {line}
          <path d={d} fill="none" stroke="transparent" strokeWidth={Math.max(18, s.strokeWidth || 2)} vectorEffect="non-scaling-stroke"
            style={{ pointerEvents: 'stroke', cursor: 'pointer' }} onClick={() => onShapeClick(s.id)} />
        </Fragment>
      );
    }
    if (s.type === 'text') {
      if (textEdit?.id === s.id) return null; // being edited in the text box
      return (
        // Undo the page stretch: without this, letters look squeezed narrow once typing ends.
        <text key={s.id} x={0} y={0} transform={`translate(${s.x} ${s.y}) scale(${meta.height / meta.width} 1)`} fill={s.color} fontSize={s.fontSize || 0.03}
          fontWeight={s.bold ? 700 : 400} fontStyle={s.italic ? 'italic' : 'normal'} fontFamily={fontCss(s.font)}
          style={glow} onClick={() => onShapeClick(s.id)}
          onDoubleClick={() => {
            if (activeTool !== 'select' && activeTool !== 'text') return;
            if (!canDelete(s) || hidden.has(s.ownerId)) return;
            setSelected(s.id); // stays selected, so the toolbar's text style buttons change it
            openTextEditor({ page: s.page, x: s.x, y: s.y, value: s.text || '', id: s.id });
          }}>
          {s.text}
        </text>
      );
    }
    return null;
  }

  // Exclude the currently-dragged annotation from the memoized committed layer
  // so only the live drag layer renders it (avoids double-rendering during drag).
  const draggedId = dragChanges?.id ?? null;

  const committedLayers = useMemo(
    () => pageMetas.map((meta, i) =>
      annotations
        .filter(a => a.page === i && a.id !== draggedId && !hidden.has(a.ownerId))
        .map(a => renderAnnotation(a, meta)),
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pageMetas, annotations, selected, activeTool, eraserMode, isHost, myId, draggedId, hidden, textEdit?.id],
  );

  // ── Render ────────────────────────────────────────────────────────────

  if (pageMetas.length === 0) {
    return (
      <div className="flex items-center justify-center h-full bg-[var(--room-bg)] text-gray-400">
        <div className="flex flex-col items-center gap-3">
          {loadState.failed ? (
            <>
              <div className="text-sm text-gray-600">{t('The score could not be loaded.')}</div>
              <button onClick={() => { setLoadState({ pct: 0, total: 0, failed: false }); setLoadTry(n => n + 1); }}
                className="px-5 h-11 rounded-xl bg-gray-900 text-white text-sm font-medium">{t('Try again')}</button>
            </>
          ) : (
            <>
              <NotesLoader size={84} />
              <div className="text-sm text-gray-500">{t('Loading score…')}{loadState.pct > 0 && ` ${loadState.pct}%`}</div>
              {loadState.total > 0 && (
                <>
                  <div role="progressbar" aria-valuenow={loadState.pct} aria-valuemin={0} aria-valuemax={100}
                    className="w-48 h-1.5 rounded-full bg-gray-200 overflow-hidden">
                    <div className="h-full transition-[width]" style={{ background: 'var(--pop)', width: `${loadState.pct}%` }} />
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="score-scroll overflow-auto h-full bg-[var(--room-bg)] px-2 sm:px-4"
      style={{ ['--z' as string]: zoom, touchAction: 'pan-x pan-y' } as React.CSSProperties}>
      {/* Pages: wider than the screen when zoomed in, and still centered when smaller */}
      {/* the outer box keeps its size while a pinch scales the inner one, so the scroll position holds */}
      <div style={{ width: 'max-content', minWidth: '100%' }}>
      <div ref={pagesRef} className="flex flex-col items-center gap-4 sm:gap-8">
      {pageMetas.map((meta, pageIndex) => {
        const asp = meta.height / meta.width;
        // Handle radius in normalized x-axis units; ry corrects for aspect ratio.
        const HR  = 0.014;
        const HRY = HR / asp;

        // Effective annotation for the selected shape (live override during drag).
        const selAnn = selected
          ? (() => {
              const base = annotations.find(a => a.id === selected && a.page === pageIndex);
              if (!base) return null;
              if (dragChanges && dragChanges.id === selected) return { ...base, ...dragChanges.changes };
              return base;
            })()
          : null;

        const bbox = selAnn ? annBBox(selAnn, meta.height / meta.width) : null;
        // Only render selection handles if bbox is fully finite (guards against corrupted annotations).
        const validBbox = bbox !== null
          && isGoodNum(bbox.x) && isGoodNum(bbox.y)
          && isGoodNum(bbox.w) && isGoodNum(bbox.h)
          && bbox.w > 0 && bbox.h > 0;
        const small = validBbox && (selAnn?.type === 'text' || bbox!.h < HRY * 4);

        return (
          <div
            key={pageIndex}
            ref={el => { pageContainerRefs.current[pageIndex] = el; }}
            data-page-index={String(pageIndex)}
            className="flex flex-col items-center gap-2"
            style={{ width: `calc(min(${meta.width}px, var(--avail, 100%)) * var(--z, 1))` }}
          >
            <div className="text-[10px] font-medium tracking-[0.14em] uppercase tabular-nums" style={{ color: 'var(--t4)' }}>{pageIndex + 1}</div>
            <div className={`score-paper relative overflow-hidden w-full ${clean ? 'is-clean' : 'bg-white'} ${isPhotoPage(pageCanvases[pageIndex]) ? 'is-photo' : ''}`}>
              <div style={{ paddingBottom: `${(meta.height / meta.width) * 100}%` }} />

              {!pageCanvases[pageIndex] && (
                <div className="absolute inset-0 flex items-center justify-center bg-gray-50">
                  <div className="flex flex-col items-center gap-2 text-gray-300">
                    <NotesLoader size={56} still={Math.abs(pageIndex - currentPage) > 1} />
                    <span className="text-xs">{t('Page {n}', { n: pageIndex + 1 })}</span>
                  </div>
                </div>
              )}

              <canvas
                ref={el => { canvasRefs.current[pageIndex] = el; }}
                className={`mo-page absolute inset-0 w-full h-full ${clean ? 'score-ink' : ''}`}
                style={{ display: pageCanvases[pageIndex] ? 'block' : 'none' }}
              />

              <svg
                ref={el => { svgRefs.current[pageIndex] = el; }}
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full"
                style={{
                  cursor: dragInfo
                    ? (dragInfo.handle === 'body' ? 'grabbing' : handleCursor(dragInfo.handle))
                    : activeTool === 'select' ? 'default'
                    : (activeTool === 'eraser' || activeTool === 'laser' || (activeTool === 'symbol' && activeSymbol)) ? 'none'
                    : 'crosshair',
                  touchAction: activeTool === 'select' ? 'auto' : 'none',
                  userSelect: 'none',
                }}
                onPointerDown={e => onPointerDown(e, pageIndex)}
                onPointerMove={e => onPointerMove(e, pageIndex)}
                onPointerUp={e => onPointerUp(e, pageIndex)}
                onPointerCancel={e => { cancelLongPress(); handlePanUp(e); }}
                onContextMenu={e => {
                  // Right-click opens the symbol menu at that spot, from any tool.
                  if (!onSymbolMenu) return;
                  e.preventDefault();
                  cancelLongPress();
                  openSymbolMenu(pageIndex, e.clientX, e.clientY);
                }}
                onPointerLeave={() => {
                  setSymbolCursor(null);
                  setEraserCursor(null);
                  if (activeTool === 'laser') {
                    setLaserCursor(null);
                    if (laserTimerRef.current) { clearTimeout(laserTimerRef.current); laserTimerRef.current = null; }
                    onLaserStopRef.current();
                  }
                }}
              >
                {/* Memoised committed layer (excludes currently-dragged annotation) */}
                {committedLayers[pageIndex]}

                {/* Live drag layer: re-renders at pointer-move rate */}
                {dragChanges && (() => {
                  const base = annotations.find(a => a.id === dragChanges.id && a.page === pageIndex);
                  if (!base || hidden.has(base.ownerId)) return null;
                  const eff = { ...base, ...dragChanges.changes };
                  return renderAnnotation(eff, meta);
                })()}

                {/* In-progress shape preview */}
                {preview && preview.page === pageIndex && renderAnnotation({ ...preview, id: 'preview' }, meta)}

                {/* Selection overlay — only shown for select tool with a valid bbox */}
                {activeTool === 'select' && selAnn && validBbox && bbox && (
                  <g>
                    {/* Dashed bounding box */}
                    <rect
                      x={bbox.x} y={bbox.y} width={bbox.w} height={bbox.h}
                      fill="none" stroke="#3b82f6" strokeWidth={1}
                      strokeDasharray="0.012 0.006"
                      vectorEffect="non-scaling-stroke"
                      style={{ pointerEvents: 'none' }}
                    />
                    {/* Body: invisible hit area for move */}
                    <rect
                      x={bbox.x} y={bbox.y} width={bbox.w} height={bbox.h}
                      fill="transparent"
                      style={{ pointerEvents: 'fill', cursor: dragInfo?.handle === 'body' ? 'grabbing' : 'move' }}
                      onPointerDown={e => handleDragStart(e, 'body', selAnn, bbox, pageIndex)}
                    />
                    {/* resize handles */}
                    {([
                      { key: 'tl' as DragHandle, hx: bbox.x,                hy: bbox.y },
                      { key: 't'  as DragHandle, hx: bbox.x + bbox.w / 2,   hy: bbox.y },
                      { key: 'tr' as DragHandle, hx: bbox.x + bbox.w,       hy: bbox.y },
                      { key: 'r'  as DragHandle, hx: bbox.x + bbox.w,       hy: bbox.y + bbox.h / 2 },
                      { key: 'br' as DragHandle, hx: bbox.x + bbox.w,       hy: bbox.y + bbox.h },
                      { key: 'b'  as DragHandle, hx: bbox.x + bbox.w / 2,   hy: bbox.y + bbox.h },
                      { key: 'bl' as DragHandle, hx: bbox.x,                hy: bbox.y + bbox.h },
                      { key: 'l'  as DragHandle, hx: bbox.x,                hy: bbox.y + bbox.h / 2 },
                    ] as { key: DragHandle; hx: number; hy: number }[])
                      // a small mark (a line of text) would vanish under eight big dots: one corner is enough
                      .filter(h => !small || h.key === 'br')
                      .map(({ key, hx, hy }) => (
                      <ellipse
                        key={key} cx={hx} cy={hy} rx={small ? HR * 0.6 : HR} ry={small ? HRY * 0.6 : HRY}
                        fill="white" stroke="#3b82f6" strokeWidth={1.5}
                        vectorEffect="non-scaling-stroke"
                        style={{ pointerEvents: 'fill', cursor: handleCursor(key) }}
                        onPointerDown={e => handleDragStart(e, key, selAnn, bbox, pageIndex)}
                      />
                    ))}
                  </g>
                )}

                {/* Eraser circle cursor */}
                {activeTool === 'eraser' && eraserCursor?.page === pageIndex && (
                  <ellipse
                    cx={eraserCursor.x} cy={eraserCursor.y}
                    rx={eraserRadius(meta.width)}
                    ry={eraserRadius(meta.width) / asp}
                    fill="rgba(0,0,0,0.05)" stroke="rgba(0,0,0,0.55)" strokeWidth={1}
                    vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'none' }}
                  />
                )}

                {/* Live pen stroke */}
                {isFreehand && currentPoints.length > 1 && start?.page === pageIndex && (
                  <path d={smoothPath(currentPoints)} fill="none" stroke={color}
                    strokeWidth={strokeWidth} vectorEffect="non-scaling-stroke"
                    strokeOpacity={activeTool === 'highlight' ? highlighterOpacity : undefined}
                    className={activeTool === 'highlight' ? 'hl-mark' : undefined}
                    style={activeTool === 'highlight' ? { mixBlendMode: 'multiply' } : undefined}
                    strokeLinecap="round" strokeLinejoin="round" />
                )}

                {/* OMR: shared highlighted bar, jump flash, and click targets */}
                {(() => {
                  const ms = measuresByPage?.[pageIndex];
                  if (!ms?.length) return null;
                  const hl = highlightedMeasure != null ? ms.find(m => m.n === highlightedMeasure) : null;
                  const flash = measureJump?.page === pageIndex ? ms.find(m => m.n === measureJump.n) : null;
                  return (
                    <g>
                      {loopBars && ms.filter(m => m.n >= Math.min(loopBars.from, loopBars.to) && m.n <= Math.max(loopBars.from, loopBars.to)).map(m => (
                        <rect key={`loop${m.n}`} x={m.x} y={m.y} width={m.w} height={m.h}
                          fill="rgba(56,189,248,0.12)" stroke="rgba(56,189,248,0.6)" strokeWidth={1}
                          vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'none' }} />
                      ))}
                      {hl && showPlayhead && (
                        // PlaybackBar moves this line along the bar as the music plays (data-x / data-w)
                        <line data-playhead="" data-bar={hl.n} data-x={hl.x} data-w={hl.w}
                          x1={hl.x} x2={hl.x} y1={hl.y} y2={hl.y + hl.h}
                          stroke="#ea580c" strokeWidth={2.5} vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'none' }} />
                      )}
                      {hl && (
                        <rect x={hl.x} y={hl.y} width={hl.w} height={hl.h}
                          fill="rgba(245,158,11,0.18)" stroke="#f59e0b" strokeWidth={2}
                          vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'none' }} />
                      )}
                      {flash && (
                        <rect key={measureJump!.nonce} x={flash.x} y={flash.y} width={flash.w} height={flash.h}
                          fill="rgba(var(--accent-rgb),0.16)" stroke="var(--color-indigo-500)" strokeWidth={2}
                          vectorEffect="non-scaling-stroke"
                          style={{ pointerEvents: 'none', opacity: 0, animation: 'omrFlash 1.8s ease-in-out' }} />
                      )}
                      {measureClickMode && onMeasureClick && ms.map(m => (
                        <rect key={m.n} className="omr-hit" x={m.x} y={m.y} width={m.w} height={m.h}
                          fill="transparent" style={{ pointerEvents: 'fill', cursor: 'pointer' }}
                          onPointerDown={e => e.stopPropagation()}
                          // click, not pointerdown: on a phone, a finger that starts a scroll does not count as a tap
                          onClick={e => { e.stopPropagation(); onMeasureClick(m.n, e.shiftKey); }}>
                          <title>{`Bar ${m.n}`}</title>
                        </rect>
                      ))}
                    </g>
                  );
                })()}

                {/* Symbols tool: faded preview under the cursor */}
                {activeTool === 'symbol' && activeSymbol && symbolCursor?.page === pageIndex && (() => {
                  const g = makeSymbolAnnotation(activeSymbol, pageIndex, symbolCursor.x, symbolCursor.y,
                    symbolEmForPage ? symbolEmForPage(pageIndex) : 0.022, asp, color);
                  return <SymbolShape symbolId={activeSymbol} x={g.x} y={g.y} w={g.w} h={g.h} color={color}
                    opacity={0.4} style={{ pointerEvents: 'none' }} />;
                })()}

                {/* Checking bars: numbered boxes, select / split / drag edges */}
                {barEdit && (() => {
                  const pg = barEdit.pages.find(pp => pp.page === pageIndex);
                  if (!pg) return null;
                  let before = 0;
                  for (const pp of barEdit.pages) if (pp.page < pageIndex) before += pp.measures.length;
                  return (
                    <g>
                      {pg.measures.map((m, i) => {
                        const sel = barEdit.selected?.page === pageIndex && barEdit.selected.i === i;
                        const startDrag = (e: React.PointerEvent, edge: 'l' | 'r') => {
                          e.stopPropagation();
                          const svg = svgRefs.current[pageIndex];
                          if (!svg) return;
                          const move = (ev: PointerEvent) => {
                            const r = svg.getBoundingClientRect();
                            const x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
                            const right = m.x + m.w;
                            if (edge === 'l') { const nx = Math.min(x, right - 0.01); barEdit.onResize(pageIndex, i, { ...m, x: nx, w: right - nx }); }
                            else { const nr = Math.max(x, m.x + 0.01); barEdit.onResize(pageIndex, i, { ...m, w: nr - m.x }); }
                          };
                          const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
                          window.addEventListener('pointermove', move);
                          window.addEventListener('pointerup', up);
                        };
                        return (
                          <g key={i}>
                            <rect x={m.x} y={m.y} width={m.w} height={m.h}
                              fill={sel ? 'rgba(var(--accent-rgb),0.16)' : 'rgba(var(--accent-rgb),0.05)'}
                              stroke={sel ? 'var(--color-indigo-600)' : 'var(--color-indigo-400)'} strokeWidth={sel ? 2.5 : 1.2}
                              strokeDasharray={sel ? undefined : '4 3'} vectorEffect="non-scaling-stroke"
                              style={{ cursor: barEdit.splitMode ? 'col-resize' : 'pointer' }}
                              onPointerDown={e => {
                                e.stopPropagation();
                                if (barEdit.splitMode) {
                                  const r = svgRefs.current[pageIndex]!.getBoundingClientRect();
                                  barEdit.onSplit(pageIndex, i, (e.clientX - r.left) / r.width);
                                } else barEdit.onSelect({ page: pageIndex, i });
                              }} />
                            <text x={m.x + 0.004} y={m.y + 0.016} fontSize={0.013} fontWeight={700} fill="#4338ca"
                              style={{ pointerEvents: 'none' }}>{before + i + 1}</text>
                            {sel && !barEdit.splitMode && (['l', 'r'] as const).map(edge => (
                              <rect key={edge} x={(edge === 'l' ? m.x : m.x + m.w) - 0.006} y={m.y} width={0.012} height={m.h}
                                fill="var(--color-indigo-600)" opacity={0.85} rx={0.003} style={{ cursor: 'ew-resize' }}
                                onPointerDown={e => startDrag(e, edge)} />
                            ))}
                          </g>
                        );
                      })}
                    </g>
                  );
                })()}

                {/* Templates tool: the marks it will place, faded, following the cursor */}
                {activeTool === 'template' && templatePreview && symbolCursor?.page === pageIndex && (
                  <g opacity={0.45} style={{ pointerEvents: 'none' }}>
                    {templatePreview(symbolCursor.x, symbolCursor.y).map((m, i) =>
                      renderAnnotation({ ...m, id: `tpl-preview-${i}`, page: pageIndex }, meta))}
                  </g>
                )}

                {/* Laser pointers */}
                {[
                  ...remoteLasers.filter(l => l.page === pageIndex),
                  ...(activeTool === 'laser' && laserCursor?.page === pageIndex
                    ? [{ socketId: '__local__', x: laserCursor.x, y: laserCursor.y }]
                    : []),
                ].map(l => (
                  <g key={l.socketId} style={{ pointerEvents: 'none' }}>
                    <ellipse cx={l.x} cy={l.y} rx={0.018} ry={0.018 / asp} fill="rgba(255,30,30,0.22)" />
                    <ellipse cx={l.x} cy={l.y} rx={0.007} ry={0.007 / asp}
                      fill="#ff1a1a" stroke="rgba(255,255,255,0.55)" strokeWidth={0.003}
                      vectorEffect="non-scaling-stroke" />
                  </g>
                ))}
              </svg>

              {/* OMR bar numbers (HTML so text is not stretched by the SVG viewBox) */}
              {showMeasureNumbers && measuresByPage?.[pageIndex]?.map(m => (
                <div key={m.n} style={{
                  position: 'absolute', left: `${m.x * 100}%`, top: `${m.y * 100}%`,
                  transform: 'translate(2px, -100%)', pointerEvents: 'none',
                  fontSize: 10, fontWeight: 700, lineHeight: '12px', padding: '0 3px', borderRadius: 3,
                  color: 'var(--color-indigo-600)', background: 'rgba(255,255,255,0.85)',
                }}>
                  {m.n}
                </div>
              ))}

              {/* Inline text editor */}
              {textEdit && textEdit.page === pageIndex && (() => { const es = editorStyle(); return (
                <input
                  autoFocus
                  value={textEdit.value}
                  onChange={e => setTextEdit(te => te && { ...te, value: e.target.value })}
                  onKeyDown={e => {
                    if (e.key === 'Enter') { e.preventDefault(); commitTextEdit(); }
                    else if (e.key === 'Escape') { e.preventDefault(); setTextEdit(null); }
                    e.stopPropagation();
                  }}
                  onBlur={commitTextEdit}
                  placeholder={t('Type, then Enter')}
                  aria-label={t('Text')}
                  style={{
                    position: 'absolute', zIndex: 30,
                    left: `${textEdit.x * 100}%`, top: `${textEdit.y * 100}%`,
                    transform: 'translateY(-82%)',
                    minWidth: 120, width: `${Math.max(6, textEdit.value.length + 2)}ch`, maxWidth: '90%',
                    fontSize: es.style.fontSize * textEdit.pageH, lineHeight: 1.15, padding: '0 4px',
                    fontWeight: es.style.bold ? 700 : 400, fontStyle: es.style.italic ? 'italic' : 'normal',
                    fontFamily: fontCss(es.style.font), color: es.color,
                    background: 'rgba(255,255,255,0.9)', border: '1.5px solid var(--color-indigo-500)', borderRadius: 6, outline: 'none',
                    boxShadow: '0 4px 14px rgba(var(--accent-rgb),0.25)',
                  }}
                />
              ); })()}

              {/* The selected mark's own small bar: color, size, edit, copy, delete */}
              {selAnn && validBbox && bbox && !dragInfo && !textEdit && canDelete(selAnn) && (
                <MarkBar key={selAnn.id} ann={selAnn} box={bbox} colorLocked={colorLocked}
                  onChange={changes => onAnnotationUpdate(selAnn.id, changes, true, selAnn)}
                  onEdit={() => openTextEditor({ page: selAnn.page, x: selAnn.x, y: selAnn.y, value: selAnn.text || '', id: selAnn.id })}
                  onCopy={() => {
                    const id = uid();
                    const { ownerId: _owner, ...rest } = selAnn;
                    onAnnotationAdd({ ...rest, ...annApplyMove(selAnn, 0.02, 0.02), id });
                    setSelected(id);
                  }}
                  onDelete={() => { onAnnotationDelete(selAnn.id); setSelected(null); }} />
              )}
            </div>
          </div>
        );
      })}

      </div>
      </div>

      {/* Floating bar: page arrows and score zoom */}
      {(
        <div data-tour="nav" className="cp-glass q-fade fixed bottom-5 left-1/2 -translate-x-1/2 z-40 flex items-center gap-0.5 rounded-full px-1.5 py-1">
          {pageMetas.length > 1 && (<>
          <button
            onClick={() => (onStepPage ? onStepPage(-1) : onPageChange(currentPage - 1))}
            disabled={!navLabel && currentPage === 0}
            className="w-8 h-8 flex items-center justify-center rounded-full cp-btn"
            aria-label={t('Previous page')}
          >
            <ChevronLeft />
          </button>
          <span className="cp-serif text-[14px] tabular-nums px-2 select-none whitespace-nowrap">
            {currentPage + 1} <span style={{ color: 'var(--cp-ink-3)' }}>/</span> {pageMetas.length}
            {navLabel && <span className="ml-1.5 text-[10px] text-[var(--cp-live)] whitespace-nowrap">· {navLabel}</span>}
          </span>
          <button
            onClick={() => (onStepPage ? onStepPage(1) : onPageChange(currentPage + 1))}
            disabled={!navLabel && currentPage >= pageMetas.length - 1}
            className="w-8 h-8 flex items-center justify-center rounded-full cp-btn"
            aria-label={t('Next page')}
          >
            <ChevronRight />
          </button>
          <span className="cp-sep w-px h-5 mx-1" />
          </>)}
          <button onClick={() => zoomStep(-1)} disabled={zoom <= ZOOM_MIN + 0.001}
            className="w-8 h-8 flex items-center justify-center rounded-full cp-btn text-lg leading-none"
            aria-label={t('Zoom out')} title={t('Zoom out') + ' (⌘−)'}>−</button>
          <button onClick={() => zoomAt(1)} title={t('Fit width') + ' (⌘0)'} aria-label={t('Fit width')}
            className="cp-btn h-8 min-w-[52px] px-1.5 rounded-full text-[12px] font-medium tabular-nums">
            {Math.round(zoom * 100)}%
          </button>
          <button onClick={() => zoomStep(1)} disabled={zoom >= ZOOM_MAX - 0.001}
            className="w-8 h-8 flex items-center justify-center rounded-full cp-btn text-lg leading-none"
            aria-label={t('Zoom in')} title={t('Zoom in') + ' (⌘+)'}>+</button>
        </div>
      )}
    </div>
  );
}
