'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Glyph from './Glyph';
import type { SymbolId } from './symbols';
import { SYMBOL_LABELS } from './symbols';
import SymbolPopover, { SymbolIcon, type SymbolSize } from './SymbolPalette';
import { useT } from '../lib/i18n';
import { PERSON_PALETTE } from './ColorModePicker';
import { LogoMark } from './Logo';
import { createPortal } from 'react-dom';
import { FONTS, TEXT_SIZES, TEMPLATES, type TextStyle } from '../lib/annotationStyle';


// ─── Types ────────────────────────────────────────────────────────────────────

export type ToolbarPos = 'top' | 'left' | 'right';

export interface ToolbarProps {
  pos: ToolbarPos;
  onPosChange: (p: ToolbarPos) => void;
  activeTool: string;
  setActiveTool: (t: string) => void;
  eraserMode: 'stroke' | 'pixel';
  setEraserMode: (m: 'stroke' | 'pixel') => void;
  color: string;
  setColor: (c: string) => void;
  strokeWidth: number;
  setStrokeWidth: (w: number) => void;
  highlighterOpacity: number;
  setHighlighterOpacity: (o: number) => void;
  // Symbols tool
  activeSymbol: SymbolId;
  onPickSymbol: (id: SymbolId) => void;
  recentSymbols: SymbolId[];
  symbolSize: SymbolSize;
  // Host: give every symbol already on the score the current size
  onResizeAllSymbols?: () => void;
  onSummary?: () => void;
  setSymbolSize: (s: SymbolSize) => void;
  isHost: boolean;
  participantCount: number;
  scrollSyncEnabled: boolean;
  handRaised: boolean;
  raisedHands: string[];
  copied: boolean;
  metronomePanelOpen: boolean;
  currentPage: number;
  numPages: number;
  canUndo: boolean;
  canRedo: boolean;
  onRedo: () => void;
  onGoHome: () => void;
  onUndo: () => void;
  onClearAll: () => void;
  onToggleScrollSync: () => void;
  onToggleHand: () => void;
  onCopyLink: () => void;
  onPageChange: (page: number) => void;
  onToggleMetronome: () => void;
  onExportPDF: () => void;
  chatOpen: boolean;
  chatUnread: number;
  onToggleChat: () => void;
  thumbsOpen: boolean;
  onToggleThumbs: () => void;
  bookmarkActive: boolean;
  onToggleBookmark: () => void;
  nickname?: string;
  onRename?: () => void;
  onOpenHandsPanel?: () => void;
  // Phone layout: two rows (status + tools) with larger touch targets
  compact?: boolean;
  // Simple mode: only the everyday tools; "More" at the end of the dock shows the rest
  simple?: boolean;
  onToggleSimple?: () => void;
  // Color by person: my color (all my marks use it), and whether I may change it
  personColor?: string;
  canPickPersonColor?: boolean;
  onPickPersonColor?: (c: string) => void;
  // Arrow tool: one head or two
  arrowStyle: 'end' | 'both';
  setArrowStyle: (s: 'end' | 'both') => void;
  // Text tool (also restyles a selected text)
  textStyle: TextStyle;
  setTextStyle: (s: TextStyle) => void;
  // Templates tool
  activeTemplate: string;
  onPickTemplate: (id: string) => void;
  // Host: the people in the room right now (names) and which entry is me
  members?: { id: string; name: string; host: boolean; coHost?: boolean; following?: boolean; hand?: boolean }[];
  onDismissHand?: (id: string) => void;
  // Only the real host (not a co-host) can share or hand over the host role.
  canManageHosts?: boolean;
  onSetCoHost?: (id: string, on: boolean) => void;
  onTransferHost?: (id: string, name: string) => void;
  mySocketId?: string;
  // Type of the mark selected with the Select tool (a selected text shows color + text style)
  selectedKind?: string | null;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PRESET_COLORS = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#007aff', '#af52de', '#1c1c1e'];
const STROKE_SIZES = [
  { label: 'Thin',   w: 2, dot: 5  },
  { label: 'Medium', w: 4, dot: 8  },
  { label: 'Thick',  w: 8, dot: 12 },
];
// Highlighter widths are much thicker than pen widths (screen pixels).
export const HIGHLIGHTER_SIZES = [
  { label: 'Thin',   w: 10, dot: 6  },
  { label: 'Medium', w: 18, dot: 10 },
  { label: 'Thick',  w: 30, dot: 14 },
];
const ANNOTATE_TOOLS = [
  { id: 'pen',       label: 'Pen'       },
  { id: 'highlight', label: 'Highlighter' },
  { id: 'ellipse',   label: 'Ellipse'   },
  { id: 'line',      label: 'Line'      },
  { id: 'arrow',     label: 'Arrow'     },
  { id: 'text',      label: 'Text'      },
  { id: 'symbol',    label: 'Symbols'   },
  { id: 'template',  label: 'Templates' },
  { id: 'eraser',    label: 'Eraser'    },
  { id: 'select',    label: 'Select'    },
  { id: 'laser',     label: 'Laser'     },
];
const SIMPLE_TOOLS = ['select', 'pen', 'highlight', 'eraser', 'text'];
const DRAW_TOOLS = new Set(['pen', 'highlight', 'ellipse', 'line', 'arrow', 'text', 'symbol', 'template']);

// ─── Icons ────────────────────────────────────────────────────────────────────

const ICONS: Record<string, React.ReactNode> = {
  select:    <path d="M5 3l14 7-6 2-2 6z" fill="currentColor" stroke="none" />,
  ellipse:   <ellipse cx="12" cy="12" rx="10" ry="6" />,
  pen:       (<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" /></>),
  line:      <path d="M5 19 19 5" />,
  arrow:     (<><path d="M5 19 19 5" /><path d="M10 5h9v9" /></>),
  template:  (<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 9h6" /><path d="M7 13h10" /><path d="M15 7.5l1 1.8 2 .3-1.5 1.4.4 2-1.9-1-1.9 1 .4-2L12 9.6l2-.3z" fill="currentColor" stroke="none" /></>),
  highlight: (<><path d="M9 11l-6 6v3h9l3-3" /><path d="M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" /></>),
  eraser:    (<><path d="m7 21-4.3-4.3a2 2 0 0 1 0-2.8l9.6-9.6a2 2 0 0 1 2.8 0l5.6 5.6a2 2 0 0 1 0 2.8L13 21" /><path d="M22 21H7" /></>),
  symbol:    (<><path d="M4 18c3-9 13-9 16 0" /><circle cx="12" cy="16" r="1.6" fill="currentColor" stroke="none" /></>),
  text:      (<><path d="M4 7V4h16v3" /><path d="M9 20h6" /><path d="M12 4v16" /></>),
  laser:     (<><circle cx="12" cy="12" r="3" /><line x1="12" y1="2" x2="12" y2="7" /><line x1="12" y1="17" x2="12" y2="22" /><line x1="2" y1="12" x2="7" y2="12" /><line x1="17" y1="12" x2="22" y2="12" /></>),
  music:     (<><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></>),
  undo:      (<><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H9" /></>),
  redo:      (<><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H15" /></>),
  trash:     (<><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M10 11v6" /><path d="M14 11v6" /></>),
  link:      (<><path d="M9 17H7A5 5 0 0 1 7 7h2" /><path d="M15 7h2a5 5 0 1 1 0 10h-2" /><path d="M8 12h8" /></>),
  check:     <path d="M20 6 9 17l-5-5" />,
  chevronL:  <path d="M15 18l-6-6 6-6" />,
  chevronR:  <path d="M9 18l6-6-6-6" />,
  chevronD:  <path d="M6 9l6 6 6-6" />,
  sync:      (<><path d="M21 2v6h-6" /><path d="M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="M3 22v-6h6" /><path d="M21 12a9 9 0 0 1-15 6.7L3 16" /></>),
  metronome: (<><path d="M12 22V8" /><path d="M5 22h14" /><path d="M9 8h6" /><path d="M12 4v4" /><path d="M8.5 15.5 12 8l3.5 7.5" /></>),
  layoutT:   (<><rect x="3" y="3" width="18" height="5" rx="1.5" /><rect x="3" y="11" width="18" height="10" rx="1.5" /></>),
  layoutL:   (<><rect x="3" y="3" width="6" height="18" rx="1.5" /><rect x="12" y="3" width="9" height="18" rx="1.5" /></>),
  layoutR:   (<><rect x="15" y="3" width="6" height="18" rx="1.5" /><rect x="3" y="3" width="9" height="18" rx="1.5" /></>),
  gear:      (<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></>),
  summary:   (<><rect x="5" y="3.5" width="14" height="17" rx="2.5" /><path d="M9 8.5h6M9 12h6M9 15.5h3.5" /></>),
  download:  (<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></>),
  chat:         <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  pages:        (<><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>),
  bookmark:     <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />,
  bookmarkFill: <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" fill="currentColor" />,
};

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
      strokeLinecap="round" strokeLinejoin="round" style={{ width: size, height: size, flexShrink: 0 }}>
      {ICONS[name]}
    </svg>
  );
}

// ─── People panel (host) ──────────────────────────────────────────────────────
// Everyone in the room: who follows you, raised hands, and sharing or handing over the host role.
function PeoplePanel({ p, onClose }: { p: ToolbarProps; onClose: () => void }) {
  const t = useT();
  const members = p.members ?? [];
  const students = members.filter(m => m.id !== p.mySocketId);
  const following = students.filter(m => !m.host && (p.scrollSyncEnabled || m.following)).length;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="fixed inset-0 z-[69]" onClick={onClose} />
      <div className="cp-glass cp-solid cp-pop fixed right-3 top-[64px] z-[70] w-[min(340px,calc(100vw-24px))] max-h-[70vh] overflow-y-auto p-3 rounded-[18px]"
        style={{ transformOrigin: 'top right' }}>
        <div className="flex items-center justify-between px-1 pb-2">
          <p className="text-[14px] font-semibold" style={{ color: 'var(--cp-ink)' }}>{t('People in the room')}</p>
          <button onClick={onClose} aria-label={t('Close')} className="cp-btn w-7 h-7 rounded-full"><Glyph name="close" size={12} /></button>
        </div>
        <button onClick={p.onToggleScrollSync} aria-pressed={p.scrollSyncEnabled}
          className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl mb-2 text-left"
          style={{ background: p.scrollSyncEnabled ? 'var(--accent-bg)' : 'var(--cp-wash)' }}>
          <span>
            <span className="block text-[13px] font-semibold" style={{ color: 'var(--cp-ink)' }}>{t('Everyone follows me')}</span>
            <span className="block text-[11px] mt-0.5" style={{ color: 'var(--cp-ink-2)' }}>
              {p.scrollSyncEnabled ? t('Students see your page, scrolling and playback, and cannot wander off.')
                : t('Off: each student chooses whether to follow you. {n} following now.', { n: following })}
            </span>
          </span>
          <span className={`relative w-9 h-5 rounded-full shrink-0 transition-colors ${p.scrollSyncEnabled ? 'bg-indigo-600' : 'bg-black/15'}`}>
            <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${p.scrollSyncEnabled ? 'translate-x-4' : 'translate-x-0.5'}`} />
          </span>
        </button>
        {students.length === 0 && <p className="px-2 py-3 text-[12px]" style={{ color: 'var(--cp-ink-2)' }}>{t('No students yet. Share the link to invite them.')}</p>}
        {members.map(m => {
          const me = m.id === p.mySocketId;
          const follows = !m.host && (p.scrollSyncEnabled || m.following);
          return (
            <div key={m.id} className="px-2 py-2" style={{ borderTop: '1px solid rgba(127,127,127,0.12)' }}>
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-full grid place-items-center text-[12px] font-semibold shrink-0" style={{ background: 'var(--cp-wash)', color: 'var(--cp-ink)' }}>
                  {m.name.trim()[0]?.toUpperCase() || '?'}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[13px] font-medium truncate" style={{ color: 'var(--cp-ink)' }}>
                    {m.name}
                    {m.host && (m.coHost ? <Glyph name="cohost" size={14} title={t('Co-host')} /> : <Glyph name="crown" size={14} title={t('Host')} />)}
                    {me && <span className="text-[11px] font-normal" style={{ color: 'var(--cp-ink-3)' }}>{t('you')}</span>}
                  </span>
                  <span className="flex flex-wrap gap-1.5 mt-1">
                    {m.coHost && <span className="text-[10px] px-1.5 py-0.5 rounded-full" style={{ background: 'var(--accent-bg)', color: 'var(--accent-fg)' }}>{t('Has control')}</span>}
                    {!m.host && <span className="text-[10px] px-1.5 py-0.5 rounded-full"
                      style={follows ? { background: 'rgba(16,185,129,0.14)', color: '#059669' } : { background: 'var(--cp-wash)', color: 'var(--cp-ink-2)' }}>
                      {follows ? t('Following you') : t('On their own')}</span>}
                    {m.hand && <button onClick={() => p.onDismissHand?.(m.id)} title={t('Lower their hand')}
                      className="text-[10px] px-1.5 py-0.5 rounded-full flex items-center gap-1" style={{ background: 'rgba(245,158,11,0.16)', color: 'var(--cp-live)' }}>
                      <Glyph name="hand" size={11} /> {t('Hand raised')}</button>}
                  </span>
                </span>
              </div>
              {p.canManageHosts && !me && (!m.host || m.coHost) && (
                <div className="flex gap-1.5 mt-2 pl-[42px]">
                  <button onClick={() => p.onSetCoHost?.(m.id, !m.coHost)}
                    title={m.coHost ? t('Take back control') : t('Let them control this lesson (page, bars, playback, marks). You stay the host.')}
                    className="flex-1 h-8 rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5"
                    style={{ background: 'var(--accent-bg)', color: 'var(--accent-fg)' }}>
                    <Glyph name="cohost" size={13} />{m.coHost ? t('Take back control') : t('Give control')}
                  </button>
                  <button onClick={() => p.onTransferHost?.(m.id, m.name)} title={t('Hand this room over for good')}
                    className="flex-1 h-8 rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 cp-btn">
                    <Glyph name="crown" size={13} />{t('Make host')}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function Toolbar(p: ToolbarProps) {
  const t = useT();
  const [showPosMenu, setShowPosMenu] = useState(false);
  // Full symbol palette opened from the "All" button (screen position of the popover).
  const [symbolPaletteAt, setSymbolPaletteAt] = useState<{ left: number; top: number } | null>(null);
  const allSymbolsBtnRef = useRef<HTMLButtonElement>(null);
  const fontBtnRef = useRef<HTMLButtonElement>(null);
  const [fontMenuOpen, setFontMenuOpen] = useState(false);
  const tplBtnRef = useRef<HTMLButtonElement>(null);
  const [tplMenuOpen, setTplMenuOpen] = useState(false);
  // Glass dock: the sliding outline under the chosen tool, and the tool's options panel
  const dockRef = useRef<HTMLDivElement>(null);
  const [pillAt, setPillAt] = useState<{ x: number; y: number } | null>(null);
  const [optsOpen, setOptsOpen] = useState(false);
  // Touching the score puts the options away, and that same touch already draws or drags
  useEffect(() => {
    if (!optsOpen) return;
    const away = (e: PointerEvent) => { if ((e.target as HTMLElement | null)?.closest?.('.score-scroll')) setOptsOpen(false); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [optsOpen]);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [optsTop, setOptsTop] = useState(120);
  useLayoutEffect(() => {
    const btn = dockRef.current?.querySelector<HTMLElement>(`[data-tool="${p.activeTool}"]`);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- measured from the laid-out dock
    setPillAt(btn ? { x: btn.offsetLeft, y: btn.offsetTop } : null);
  }, [p.activeTool, p.pos, p.compact, p.simple]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({
    annotate: false, navigate: false, room: false, tools: false,
  });

  const isAnnotate = ANNOTATE_TOOLS.some(t => t.id === p.activeTool);
  // A text selected with the Select tool gets the same color + style row as the Text tool.
  const styleSelected = p.activeTool === 'select' && p.selectedKind === 'text';
  const isDraw     = DRAW_TOOLS.has(p.activeTool) || styleSelected;
  const isCustom   = !PRESET_COLORS.includes(p.color);

  function toggle(k: string) { setCollapsed(prev => ({ ...prev, [k]: !prev[k] })); }

  // Desktop and iPad landscape: the Clear Paper glass room (tool dock left, capsule top).
  // Its tool options open in a panel beside the dock, so they use the stacked (sidebar) rows.
  const glass = p.pos === 'top';            // phones too: a glass capsule + a tool strip
  const rowTop = false;

  // ── Shared atoms ────────────────────────────────────────────────────────────

  function ToolBtn({ id, label: rawLabel }: { id: string; label: string }) {
    const label = t(rawLabel);
    const active = p.activeTool === id;
    const laser  = id === 'laser';
    const base   = 'transition-all duration-150 flex items-center justify-center';

    if (!rowTop) {
      return (
        <button onClick={() => p.setActiveTool(id)} title={label} data-tour={id === 'pen' ? 'draw' : id === 'text' || id === 'select' ? id : undefined}
          className={`flex flex-col items-center gap-0.5 py-1.5 px-0.5 rounded-xl w-full ${base} ${
            laser  ? active ? 'bg-red-50 text-red-500' : 'text-gray-400 hover:bg-red-50 hover:text-red-400'
                   : active ? 'bg-indigo-50 text-indigo-600' : 'text-gray-400 hover:bg-black/[0.04] hover:text-gray-700'
          }`}>
          <Icon name={id} size={16} />
          <span className="text-[9px] font-medium leading-tight select-none">{label}</span>
        </button>
      );
    }
    return (
      <button onClick={() => p.setActiveTool(id)} title={label} aria-label={label} data-tour={id === 'pen' ? 'draw' : id === 'text' || id === 'select' ? id : undefined}
        className={`${p.compact ? 'w-10 h-10' : 'w-9 h-9'} rounded-lg shrink-0 ${base} ${
          laser  ? active ? 'bg-red-50 text-red-500' : 'text-gray-500 hover:bg-red-50 hover:text-red-500'
                 : active ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:bg-black/[0.04] hover:text-gray-800'
        }`}>
        <Icon name={id} />
      </button>
    );
  }

  function colorRow() {
    const dotSize = p.compact ? 26 : rowTop ? 18 : 17;
    // Color by person: one color for all my marks.
    if (p.personColor) {
      if (!p.canPickPersonColor) {
        return (
          <div className={`flex items-center gap-1.5 ${rowTop ? 'shrink-0' : 'px-2 pt-1'}`}
            title={t('Your color is set by the host')}>
            <span className="rounded-full shrink-0" style={{ width: dotSize, height: dotSize, backgroundColor: p.personColor,
              boxShadow: `0 0 0 2px white, 0 0 0 3.5px ${p.personColor}` }} />
            <span className="text-[11px] text-gray-500 whitespace-nowrap select-none">{t('Your color')}</span>
          </div>
        );
      }
      return (
        <div className={`flex items-center ${p.compact ? 'gap-2.5' : 'gap-1.5'} ${rowTop ? 'shrink-0' : 'flex-wrap px-2 pt-1'}`}
          title={t('Your color (used for all your marks)')}>
          {PERSON_PALETTE.map(c => (
            <button key={c} onClick={() => p.onPickPersonColor?.(c)} aria-label={t('Your color')}
              className="rounded-full transition-transform hover:scale-110 shrink-0" style={{ width: dotSize, height: dotSize }}>
              <span className="block w-full h-full rounded-full" style={{
                backgroundColor: c,
                boxShadow: p.personColor === c ? `0 0 0 2px white, 0 0 0 3.5px ${c}` : 'inset 0 0 0 1px rgba(0,0,0,0.12)',
              }} />
            </button>
          ))}
        </div>
      );
    }
    return (
      <div className={`flex ${p.compact ? 'gap-2.5' : 'gap-1.5'} ${rowTop ? 'shrink-0' : 'flex-wrap px-2 pt-1'}`}>
        {PRESET_COLORS.map(c => (
          <button key={c} onClick={() => p.setColor(c)} onMouseDown={keepFocus}
            className="rounded-full transition-transform hover:scale-110 shrink-0"
            style={{ width: dotSize, height: dotSize }}>
            <span className="block w-full h-full rounded-full" style={{
              backgroundColor: c,
              boxShadow: p.color === c ? `0 0 0 2px white, 0 0 0 3.5px ${c}` : 'inset 0 0 0 1px rgba(0,0,0,0.12)',
            }} />
          </button>
        ))}
        <label className="rounded-full cursor-pointer transition-transform hover:scale-110 shrink-0"
          style={{ width: dotSize, height: dotSize }}>
          <span className="block w-full h-full rounded-full" style={{
            background: isCustom ? p.color : 'conic-gradient(#ff3b30,#ff9500,#ffcc00,#34c759,#007aff,#af52de,#ff3b30)',
            boxShadow: isCustom ? `0 0 0 2px white, 0 0 0 3.5px ${p.color}` : 'inset 0 0 0 1px rgba(0,0,0,0.12)',
          }} />
          <input type="color" value={p.color} onChange={e => p.setColor(e.target.value)} className="absolute inset-0 opacity-0 w-0 h-0" />
        </label>
      </div>
    );
  }

  // Toolbar buttons used while typing must not take focus away from the text box.
  function keepFocus(e: React.MouseEvent) { e.preventDefault(); }

  // Arrow: one head (→) or both (↔)
  function arrowRow() {
    return (
      <div className={`flex items-center gap-0.5 ${!rowTop ? 'px-2 pb-1' : 'shrink-0'}`}>
        {(['end', 'both'] as const).map(s => (
          <button key={s} onClick={() => p.setArrowStyle(s)} title={s === 'end' ? t('Single arrow') : t('Double arrow')}
            aria-label={s === 'end' ? t('Single arrow') : t('Double arrow')}
            className={`rounded-lg flex items-center justify-center transition-colors shrink-0 ${p.compact ? 'w-10 h-10' : 'w-8 h-7'} ${
              p.arrowStyle === s ? 'bg-black/[0.08] text-gray-900' : 'text-gray-500 hover:bg-black/[0.04]'}`}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 12h16" /><path d="M15 7l5 5-5 5" />{s === 'both' && <path d="M9 7l-5 5 5 5" />}
            </svg>
          </button>
        ))}
      </div>
    );
  }

  // Text: bold, italic, size and font. Applies to new text and to a selected text.
  function textStyleRow() {
    const s = p.textStyle;
    const set = (patch: Partial<TextStyle>) => p.setTextStyle({ ...s, ...patch });
    const btn = (on: boolean) => `rounded-lg flex items-center justify-center transition-colors shrink-0 ${p.compact ? 'w-10 h-10' : 'w-7 h-7'} ${
      on ? 'bg-black/[0.08] text-gray-900' : 'text-gray-500 hover:bg-black/[0.04]'}`;
    const font = FONTS.find(f => f.id === s.font) ?? FONTS[0];
    return (
      <div className={`flex items-center gap-0.5 ${!rowTop ? 'flex-wrap px-2 pb-1.5' : 'shrink-0'}`}>
        <button onMouseDown={keepFocus} onClick={() => set({ bold: !s.bold })} title={t('Bold')} aria-label={t('Bold')} aria-pressed={s.bold}
          className={btn(s.bold)}><span className="text-sm font-bold">B</span></button>
        <button onMouseDown={keepFocus} onClick={() => set({ italic: !s.italic })} title={t('Italic')} aria-label={t('Italic')} aria-pressed={s.italic}
          className={btn(s.italic)}><span className="text-sm italic" style={{ fontFamily: 'Georgia, serif' }}>I</span></button>
        <span className={rowTop ? 'w-px h-5 bg-black/[0.08] mx-1' : 'w-1'} />
        {TEXT_SIZES.map(z => (
          <button key={z.id} onMouseDown={keepFocus} onClick={() => set({ fontSize: z.size })} title={t('Size {s}', { s: z.id })}
            className={`${btn(Math.abs(s.fontSize - z.size) < 1e-6)} text-xs font-semibold`}>{z.id}</button>
        ))}
        <span className={rowTop ? 'w-px h-5 bg-black/[0.08] mx-1' : 'w-1'} />
        <div className="relative shrink-0">
          <button ref={fontBtnRef} onMouseDown={keepFocus} onClick={() => setFontMenuOpen(o => !o)} title={t('Font')} aria-label={t('Font')}
            className={`h-7 px-2 rounded-lg text-xs text-gray-700 hover:bg-black/[0.05] flex items-center gap-1 whitespace-nowrap ${p.compact ? 'h-10' : ''}`}
            style={{ fontFamily: font.css }}>
            {t(font.label)} <Icon name="chevronD" size={11} />
          </button>
          {fontMenuOpen && typeof document !== 'undefined' && createPortal((() => {
            const r = fontBtnRef.current?.getBoundingClientRect();
            const left = Math.min(r ? r.left : 100, window.innerWidth - 220);
            const top = r && r.bottom + 330 > window.innerHeight ? Math.max(8, r.top - 330) : (r ? r.bottom + 6 : 60);
            return (
              <>
                <div style={{ position: 'fixed', inset: 0, zIndex: 59 }} onMouseDown={keepFocus} onClick={() => setFontMenuOpen(false)} />
                <div role="menu" style={{ position: 'fixed', left, top, zIndex: 60, width: 210, maxHeight: `calc(100dvh - ${top + 8}px)`, overflowY: 'auto', background: 'white', borderRadius: 14,
                  border: '1px solid rgba(0,0,0,0.08)', boxShadow: '0 12px 32px rgba(0,0,0,0.16)', padding: 6 }}>
                  {FONTS.map(f => (
                    <button key={f.id} role="menuitem" onMouseDown={keepFocus}
                      onClick={() => { set({ font: f.id }); setFontMenuOpen(false); }}
                      className={`w-full text-left px-3 py-2 rounded-lg text-[15px] hover:bg-black/[0.05] flex items-center justify-between ${
                        f.id === s.font ? 'text-indigo-600' : 'text-gray-800'}`}
                      style={{ fontFamily: f.css }}>
                      <span>{t(f.label)}</span><span className="text-xs text-gray-400">Aa 中</span>
                    </button>
                  ))}
                </div>
              </>
            );
          })(), document.body)}
        </div>
      </div>
    );
  }

  // Templates: ready-made teaching marks. Pick one, then click the score to place it.
  function templateRow() {
    // Top bar: one button with the chosen template that opens the full list (12 don't fit in a row).
    if (rowTop) {
      const cur = TEMPLATES.find(tp => tp.id === p.activeTemplate) ?? TEMPLATES[0];
      return (
        <div className="relative shrink-0">
          <button ref={tplBtnRef} onClick={() => setTplMenuOpen(o => !o)} title={t('Templates')}
            className={`h-7 px-2.5 rounded-lg text-xs whitespace-nowrap flex items-center gap-1.5 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-300 ${p.compact ? 'h-10' : ''}`}>
            <span className="font-semibold opacity-70">{cur.icon}</span>{t(cur.label)}<Icon name="chevronD" size={11} />
          </button>
          {tplMenuOpen && typeof document !== 'undefined' && createPortal((() => {
            const r = tplBtnRef.current?.getBoundingClientRect();
            const left = Math.min(r ? r.left : 100, window.innerWidth - 250);
            return (
              <>
                <div style={{ position: 'fixed', inset: 0, zIndex: 59 }} onClick={() => setTplMenuOpen(false)} />
                <div role="menu" style={{ position: 'fixed', left, top: r ? r.bottom + 6 : 60, zIndex: 60, width: 240,
                  maxHeight: '70vh', overflowY: 'auto', background: 'white', borderRadius: 14,
                  border: '1px solid rgba(0,0,0,0.08)', boxShadow: '0 12px 32px rgba(0,0,0,0.16)', padding: 6 }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 px-3 pt-1 pb-1.5">{t('Pick one, then tap the score')}</p>
                  {TEMPLATES.map(tp => (
                    <button key={tp.id} role="menuitem" onClick={() => { p.onPickTemplate(tp.id); setTplMenuOpen(false); }}
                      className={`w-full text-left px-3 py-2 rounded-lg text-[13px] hover:bg-black/[0.05] flex items-center gap-2.5 ${
                        tp.id === p.activeTemplate ? 'text-indigo-600 bg-indigo-50' : 'text-gray-800'}`}>
                      <span className="w-12 text-center text-xs font-semibold opacity-60 shrink-0">{tp.icon}</span>{t(tp.label)}
                    </button>
                  ))}
                </div>
              </>
            );
          })(), document.body)}
        </div>
      );
    }
    return (
      <div className={`flex items-center gap-1 flex-wrap px-2 pb-1.5`}>
        {TEMPLATES.map(tp => (
          <button key={tp.id} onClick={() => p.onPickTemplate(tp.id)} title={t(tp.label)}
            className={`h-7 px-2 rounded-lg text-xs whitespace-nowrap flex items-center gap-1.5 transition-colors shrink-0 ${p.compact ? 'h-10' : ''} ${
              p.activeTemplate === tp.id ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-300' : 'text-gray-600 hover:bg-black/[0.05]'}`}>
            <span className="font-semibold opacity-70">{tp.icon}</span>{t(tp.label)}
          </button>
        ))}
      </div>
    );
  }

  function strokeRow() {
    const isHl = p.activeTool === 'highlight';
    const sizes = isHl ? HIGHLIGHTER_SIZES : STROKE_SIZES;
    return (
      <div className={`flex items-center gap-0.5 ${!rowTop ? 'px-2 pb-1' : 'shrink-0'}`}>
        {sizes.map(s => (
          <button key={s.label} onClick={() => p.setStrokeWidth(s.w)} title={t(s.label)}
            className={`rounded-lg flex items-center justify-center transition-colors shrink-0 ${p.compact ? 'w-10 h-10' : rowTop ? 'w-7 h-7' : 'flex-1 h-7'} ${
              p.strokeWidth === s.w ? 'bg-black/[0.08]' : 'hover:bg-black/[0.04]'
            }`}>
            <span className={isHl ? 'rounded-sm' : 'rounded-full bg-gray-600'} style={{
              width: s.dot, height: s.dot,
              ...(isHl ? { backgroundColor: p.color, opacity: Math.max(p.highlighterOpacity, 0.25) } : {}),
            }} />
          </button>
        ))}
      </div>
    );
  }

  // Highlighter opacity, 5%–100%. Like the other rows and contextPanel, a plain render function and not a
  // component: as components they were rebuilt at every change, which let go of the slider mid-drag.
  function opacityRow() {
    const now = Math.round(p.highlighterOpacity * 100);
    return (
      <div className={`flex items-center gap-1.5 shrink-0 ${!rowTop ? 'flex-wrap px-2 pb-1.5' : ''}`} title={t('Highlighter opacity')}>
        <span className="text-[10px] text-gray-500 select-none">{t('Opacity')}</span>
        <input type="range" min={5} max={100} step={1} aria-label={t('Highlighter opacity')} value={now}
          onChange={e => p.setHighlighterOpacity(Number(e.target.value) / 100)}
          className={rowTop ? 'w-28 h-7' : 'flex-1 min-w-0 h-7'} style={{ accentColor: 'var(--cp-ink)', touchAction: 'none' }} />
        <span className="text-[10px] text-gray-500 w-8 text-right tabular-nums select-none">{now}%</span>
        <div className={`flex gap-0.5 ${!rowTop ? 'w-full' : ''}`}>
          {[20, 40, 60, 80].map(v => (
            <button key={v} onClick={() => p.setHighlighterOpacity(v / 100)} title={`${v}%`} aria-label={`${t('Highlighter opacity')} ${v}%`} aria-pressed={now === v}
              className={`rounded-lg flex items-center justify-center ${p.compact ? 'w-9 h-9' : rowTop ? 'w-7 h-7' : 'flex-1 h-7'} ${now === v ? 'bg-black/[0.08]' : 'hover:bg-black/[0.04]'}`}>
              <span className="w-4 h-4 rounded-[4px]" style={{ backgroundColor: p.color, opacity: v / 100 }} />
            </button>
          ))}
        </div>
      </div>
    );
  }

  // Symbols tool controls: current + recent symbols, "All" palette, and S/M/L size.
  // Plain render function (not a component) so the popover state lives in Toolbar.
  function symbolRow() {
    const quick = [p.activeSymbol, ...p.recentSymbols.filter(s => s !== p.activeSymbol)].slice(0, 6);
    return (
      <div className={`flex items-center gap-0.5 ${!rowTop ? 'flex-wrap px-2 pb-1.5' : 'shrink-0'}`}>
        {quick.map(id => (
          <button key={id} onClick={() => p.onPickSymbol(id)} title={t(SYMBOL_LABELS[id])} aria-label={t(SYMBOL_LABELS[id])}
            className={`h-7 px-1 rounded-lg flex items-center justify-center transition-colors ${
              id === p.activeSymbol ? 'bg-indigo-50 text-indigo-600 ring-1 ring-indigo-300' : 'text-gray-700 hover:bg-black/[0.05]'
            }`}>
            <SymbolIcon id={id} size={14} />
          </button>
        ))}
        <button ref={allSymbolsBtnRef} title={t('All symbols')} aria-label={t('All symbols')}
          onClick={() => {
            const r = allSymbolsBtnRef.current?.getBoundingClientRect();
            setSymbolPaletteAt(prev => prev ? null : { left: r ? r.left : 100, top: r ? r.bottom + 6 : 60 });
          }}
          className="h-7 px-2 rounded-lg text-xs font-medium text-gray-600 hover:bg-black/[0.05]">
          {t('All|symbols')}
        </button>
        <div className={rowTop ? 'w-px h-5 bg-black/[0.08] mx-1' : 'w-full h-px bg-black/[0.05] my-1'} />
        {(['S', 'M', 'L'] as const).map(s => (
          <button key={s} onClick={() => p.setSymbolSize(s)} title={t('Size {s}', { s })}
            className={`w-7 h-7 rounded-lg text-xs font-semibold transition-colors ${
              p.symbolSize === s ? 'bg-black/[0.08] text-gray-900' : 'text-gray-500 hover:bg-black/[0.04]'
            }`}>
            {s}
          </button>
        ))}
        {p.onResizeAllSymbols && (
          <button onClick={p.onResizeAllSymbols} title={t('Make every symbol on the score this size')}
            className="h-7 px-2 rounded-lg text-xs font-medium text-gray-600 hover:bg-black/[0.05] whitespace-nowrap">
            {t('Apply to all')}
          </button>
        )}
        {symbolPaletteAt && (
          <SymbolPopover left={symbolPaletteAt.left} top={symbolPaletteAt.top}
            recent={p.recentSymbols} active={p.activeSymbol}
            onPick={id => { p.onPickSymbol(id); setSymbolPaletteAt(null); }}
            onClose={() => setSymbolPaletteAt(null)} />
        )}
      </div>
    );
  }

  // The context panel: color+stroke for draw tools, mode toggle for eraser
  function contextPanel() {
    if (p.activeTool === 'eraser') {
      return (
        <div className={`flex items-center gap-0.5 ${!rowTop ? 'mx-2 mb-2 rounded-xl overflow-hidden' : ''}`}
          style={{ background: !rowTop ? 'rgba(0,0,0,0.04)' : undefined }}>
          {(['stroke', 'pixel'] as const).map(m => (
            <button key={m} onClick={() => p.setEraserMode(m)}
              className={`px-2.5 ${p.compact ? 'h-9 px-4 text-sm' : 'h-7'} rounded-lg text-xs font-medium transition-colors ${
                p.eraserMode === m ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'
              }`}>
              {m === 'stroke' ? t('Stroke|eraser') : t('Pixel|eraser')}
            </button>
          ))}
        </div>
      );
    }
    if (!isDraw) return null;
    if (p.activeTool === 'symbol') {
      return rowTop
        ? (<><Divider />{colorRow()}<Divider />{symbolRow()}</>)
        : (
          <div className="mx-2 mb-2 rounded-xl" style={{ background: 'rgba(0,0,0,0.03)', border: '1px solid rgba(0,0,0,0.05)' }}>
            {colorRow()}
            <div className="mx-2 h-px bg-black/[0.05] my-1" />
            {symbolRow()}
          </div>
        );
    }
    // Second row per tool: text style, arrow heads, or the template list instead of stroke sizes.
    const extra = (p.activeTool === 'text' || styleSelected) ? textStyleRow()
      : p.activeTool === 'template' ? templateRow()
      : p.activeTool === 'arrow' ? (<>{strokeRow()}{rowTop ? <Divider /> : null}{arrowRow()}</>)
      : (<>{strokeRow()}{p.activeTool === 'highlight' && (rowTop ? <><Divider />{opacityRow()}</> : opacityRow())}</>);
    if (rowTop) {
      return (
        <>
          <Divider />
          {colorRow()}
          <Divider />
          {extra}
        </>
      );
    }
    return (
      <div className="mx-2 mb-2 rounded-xl overflow-hidden" style={{ background: 'rgba(0,0,0,0.03)', border: '1px solid rgba(0,0,0,0.05)' }}>
        {colorRow()}
        <div className="mx-2 h-px bg-black/[0.05] my-1" />
        {extra}
      </div>
    );
  }

  function Divider() {
    return rowTop
      ? <div className="w-px h-5 bg-black/[0.08] mx-1 shrink-0" />
      : <div className="h-px bg-black/[0.05] mx-3 my-1" />;
  }

  // ── Position toggle menu ──────────────────────────────────────────────────

  const posIcons: Record<ToolbarPos, string> = { top: 'layoutT', left: 'layoutL', right: 'layoutR' };
  const posLabels: Record<ToolbarPos, string> = { top: 'Top bar', left: 'Left sidebar', right: 'Right sidebar' };

  // Toolbar position menu (wide screens only). Language is chosen before entering a room.
  function PosMenu() {
    return (
      <div className="relative">
        <button onClick={() => setShowPosMenu(v => !v)} title={t('Toolbar position')} aria-label={t('Toolbar position')}
          className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-black/[0.04] transition-colors shrink-0">
          <Icon name={posIcons[p.pos]} size={14} />
        </button>
        {showPosMenu && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setShowPosMenu(false)} />
            <div className={`absolute z-50 rounded-2xl shadow-xl py-1.5 overflow-hidden ${
              p.pos === 'top' ? 'top-full right-0 mt-1.5' : p.pos === 'left' ? 'left-full bottom-0 ml-2' : 'right-full bottom-0 mr-2'
            }`} style={{ background: 'white', border: '1px solid rgba(0,0,0,0.08)', width: 220, backdropFilter: 'blur(20px)' }}>
              {(
                <>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 px-3 pt-1 pb-1.5">{t('Toolbar position')}</p>
                  {(['top', 'left', 'right'] as ToolbarPos[]).map(opt => (
                    <button key={opt}
                      onClick={() => { p.onPosChange(opt); setShowPosMenu(false); }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm transition-colors ${
                        p.pos === opt ? 'bg-indigo-50 text-indigo-600' : 'text-gray-700 hover:bg-gray-50'
                      }`}>
                      <Icon name={posIcons[opt]} size={14} />
                      <span>{t(posLabels[opt])}</span>
                      {p.pos === opt && <span className="ml-auto text-indigo-400"><Glyph name="check" size={14} /></span>}
                    </button>
                  ))}
                </>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  // ── Sidebar section header ────────────────────────────────────────────────

  function SectionHeader({ id, label }: { id: string; label: string }) {
    return (
      <button onClick={() => toggle(id)}
        className="w-full flex items-center justify-between px-3 py-1.5 group select-none">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 group-hover:text-gray-600 transition-colors">{t(label)}</span>
        <Icon name="chevronD" size={11} />
      </button>
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // TOP BAR
  // ─────────────────────────────────────────────────────────────────────────

  if (p.pos === 'top' && p.compact && !glass) { // older phone bar (the glass layout above replaces it)
    const iconBtn = 'w-10 h-10 rounded-lg flex items-center justify-center text-gray-600 active:bg-black/[0.06] disabled:opacity-30 transition-colors shrink-0';
    const contextRow = isAnnotate && (isDraw || p.activeTool === 'eraser');
    return (
      <div className="flex flex-col select-none shrink-0"
        style={{ position: 'relative', zIndex: 45, width: '100%', background: 'rgba(255,255,255,0.95)', backdropFilter: 'blur(20px) saturate(1.8)', borderBottom: '1px solid rgba(0,0,0,0.06)', paddingTop: 'env(safe-area-inset-top)' }}>
        {/* Row 1: home, room status, share */}
        <div className="flex items-center gap-1 px-2" style={{ height: 48 }}>
          <button onClick={p.onGoHome} aria-label={t('Home')} className={`${iconBtn} text-indigo-600`}>
            <LogoMark size={32} />
          </button>
          {p.nickname && (
            <button onClick={p.onRename} title={t('Change name')}
              className="text-xs text-gray-500 rounded-md px-1.5 py-1 truncate min-w-0 max-w-[110px]">
              {p.isHost ? <><Glyph name="crown" size={13} /> </> : ''}{p.nickname}
            </button>
          )}
          <span className="text-[11px] text-gray-400 tabular-nums shrink-0"><Glyph name="people" size={13} /> {p.participantCount}</span>
          <div className="flex-1" />
          {p.isHost ? (
            <>
              <button onClick={p.onToggleScrollSync} aria-label={p.scrollSyncEnabled ? t('Scroll sync on') : t('Scroll sync off')}
                className={`${iconBtn} ${p.scrollSyncEnabled ? 'text-indigo-600 bg-indigo-50' : 'text-gray-400'}`}>
                <Icon name="sync" size={16} />
              </button>
              {p.raisedHands.length > 0 && (
                <button onClick={p.onOpenHandsPanel}
                  className="text-xs font-semibold text-amber-700 bg-amber-100 rounded-full px-2 py-1 shrink-0">
                  <span key={`${p.handRaised}${p.raisedHands.length}`} className={p.handRaised || p.raisedHands.length ? "mo-hand" : "inline-flex"}><Glyph name="hand" size={14} /></span>{p.raisedHands.length}
                </button>
              )}
            </>
          ) : (
            <button onClick={p.onToggleHand} aria-label={p.handRaised ? t('Lower hand') : t('Raise hand')}
              className={`h-9 px-2.5 rounded-lg text-sm shrink-0 ${p.handRaised ? 'bg-amber-100 text-amber-700' : 'text-gray-500'}`}>
              <span key={`${p.handRaised}${p.raisedHands.length}`} className={p.handRaised || p.raisedHands.length ? "mo-hand" : "inline-flex"}><Glyph name="hand" size={14} /></span>{p.handRaised ? ' ' + t('Lower') : ''}
            </button>
          )}
          <button data-tour="share" onClick={p.onCopyLink} aria-label={t('Copy share link')}
            className={`flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-medium shrink-0 ${
              p.copied ? 'bg-green-500 text-white' : 'bg-gray-900 text-white'
            }`}>
            <Icon name={p.copied ? 'check' : 'link'} size={15} />
            {p.copied ? t('Copied') : t('Share')}
          </button>
        </div>
        {/* Row 2: tools (swipe sideways for more) + undo/redo/clear */}
        <div className="flex items-center gap-0.5 px-2 overflow-x-auto no-scrollbar" style={{ height: 50, borderTop: '1px solid rgba(0,0,0,0.04)' }}>
          {ANNOTATE_TOOLS.map(t => <ToolBtn key={t.id} id={t.id} label={t.label} />)}
          <Divider />
          <button onClick={p.onUndo} disabled={!p.canUndo} aria-label={t('Undo')} className={iconBtn}><Icon name="undo" size={18} /></button>
          <button onClick={p.onRedo} disabled={!p.canRedo} aria-label={t('Redo')} className={iconBtn}><Icon name="redo" size={18} /></button>
          <button onClick={p.onClearAll} aria-label={t('Clear all')} className={`${iconBtn} hover:text-red-500`}><Icon name="trash" size={18} /></button>
        </div>
        {/* Row 3: options for the current tool */}
        {contextRow && (
          <div className="flex items-center gap-1 px-3 overflow-x-auto no-scrollbar" style={{ height: 48, borderTop: '1px solid rgba(0,0,0,0.04)' }}>
            {contextPanel()}
          </div>
        )}
      </div>
    );
  }

  if (glass) {
    // In simple mode a tool from "More" stays visible for as long as it is the one in use
    const GROUPS = p.simple
      ? [SIMPLE_TOOLS.includes(p.activeTool) || !ANNOTATE_TOOLS.some(x => x.id === p.activeTool) ? SIMPLE_TOOLS : [...SIMPLE_TOOLS, p.activeTool]]
      : [['select', 'pen', 'highlight', 'eraser'], ['ellipse', 'line', 'arrow', 'text', 'symbol', 'template'], ['laser']];
    const label = (id: string) => t(ANNOTATE_TOOLS.find(x => x.id === id)?.label ?? id);
    const hasOptions = (id: string) => DRAW_TOOLS.has(id) || id === 'eraser';
    const pick = (id: string, el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      setOptsTop(Math.max(70, Math.min(window.innerHeight - 380, r.top - 24)));
      if (p.activeTool === id) { setOptsOpen(o => !o); return; }
      p.setActiveTool(id);
      setOptsOpen(hasOptions(id) && !p.compact);   // on a phone it would cover the music: the colour dot opens it
    };
    const showOpts = optsOpen && hasOptions(p.activeTool) && (isDraw || p.activeTool === 'eraser');
    const swatch = p.personColor ?? (p.activeTool === 'eraser' ? '#9ca3af' : p.color);
    return (
      <>
        {/* Room capsule: home, pages, people, share */}
        <div className="cp-glass q-drop fixed z-[45] flex items-center gap-1 rounded-full pl-1.5 pr-1.5 py-1.5 select-none"
          style={p.compact
            ? { top: 'calc(8px + env(safe-area-inset-top))', left: 'calc(8px + env(safe-area-inset-left))', right: 'calc(8px + env(safe-area-inset-right))' }
            : { top: 'calc(10px + env(safe-area-inset-top))', left: 'calc(12px + env(safe-area-inset-left))', right: 'calc(12px + env(safe-area-inset-right))' }}>
          <button onClick={p.onGoHome} title={t('Home')} aria-label={t('Home')} className="cp-btn h-9 rounded-full gap-2 pl-1.5 pr-3">
            <LogoMark size={30} />{!p.compact && <span className="cp-serif text-[16px] tracking-tight" style={{ color: 'var(--cp-ink)' }}>Unino</span>}
          </button>
          {!p.compact && <span className="flex-1" />}
          {p.compact && <span className="flex-1" />}
          {p.numPages > 1 && !p.compact && (
            <>
              <button onClick={() => p.onPageChange(p.currentPage - 1)} disabled={p.currentPage === 0} aria-label={t('Previous page')} className="cp-btn w-8 h-8 rounded-full"><Icon name="chevronL" size={16} /></button>
              <span className="cp-serif text-[15px] tabular-nums px-1 whitespace-nowrap">{p.currentPage + 1}<span style={{ color: 'var(--cp-ink-3)' }}> / {p.numPages}</span></span>
              <button onClick={() => p.onPageChange(p.currentPage + 1)} disabled={p.currentPage >= p.numPages - 1} aria-label={t('Next page')} className="cp-btn w-8 h-8 rounded-full"><Icon name="chevronR" size={16} /></button>
            </>
          )}
          {!p.compact && <span className="flex-1" />}
          <span className="cp-sep w-px h-5 mx-1" />
          {p.isHost ? (
            <>
              {p.nickname && <button onClick={p.onRename} title={t('Change name')} className="cp-btn h-8 px-2.5 rounded-full text-[12px] max-w-[110px] truncate"><Glyph name="crown" size={13} /> {p.nickname}</button>}
              <button onClick={() => setPeopleOpen(o => !o)} aria-expanded={peopleOpen} title={t('Who is in the room')}
                className="cp-chip h-8 px-3 flex items-center gap-1.5" style={peopleOpen ? { background: 'var(--accent-bg)', color: 'var(--accent-fg)' } : undefined}>
                <Glyph name="people" size={15} /><span className="text-[12px] font-medium">{t('People')}</span>
                <span className="tabular-nums text-[12px] opacity-70">{p.participantCount}</span>
                {(p.members ?? []).some(m => m.hand) && <span className="w-2 h-2 rounded-full bg-amber-500" />}
              </button>
              <button onClick={p.onToggleScrollSync} data-tour="lead" aria-pressed={p.scrollSyncEnabled}
                title={t('Every student follows your page, scrolling and playback')} className="cp-chip h-8 px-2.5 flex items-center gap-1.5"
                style={p.scrollSyncEnabled ? { background: 'var(--accent)', color: '#fff' } : undefined}>
                <Icon name="sync" size={14} /><span className="text-[12px] font-medium hidden md:inline">{p.scrollSyncEnabled ? t('Everyone follows me') : t('Lead the class')}</span>
              </button>
              {p.raisedHands.length > 0 && (
                <button onClick={p.onOpenHandsPanel} className="cp-chip h-8 px-2.5" style={{ background: 'var(--pop)', color: 'var(--pop-ink)' }}><span key={`${p.handRaised}${p.raisedHands.length}`} className={p.handRaised || p.raisedHands.length ? "mo-hand" : "inline-flex"}><Glyph name="hand" size={14} /></span> {p.raisedHands.length}</button>
              )}
            </>
          ) : (
            <>
              <button onClick={p.onToggleHand} data-tour="hand" aria-pressed={p.handRaised} className="cp-chip h-8" style={p.handRaised ? { background: 'var(--pop)', color: 'var(--pop-ink)', boxShadow: 'none' } : undefined}><span key={`${p.handRaised}${p.raisedHands.length}`} className={p.handRaised || p.raisedHands.length ? "mo-hand" : "inline-flex"}><Glyph name="hand" size={14} /></span> {p.handRaised ? t('Lower') : t('Raise hand')}</button>
              {p.nickname && <button onClick={p.onRename} title={t('Change name')} className="cp-btn h-8 px-2.5 rounded-full text-[12px] max-w-[110px] truncate">{p.nickname}</button>}
            </>
          )}
          <button data-tour="share" onClick={p.onCopyLink}
            className="h-9 px-4 rounded-full text-[13px] font-medium flex items-center gap-1.5 shrink-0 transition-transform active:scale-95 ml-1"
            style={{ background: p.copied ? '#2f9e5b' : 'var(--cp-ink)', color: 'var(--cp-paper)' }}>
            <Icon name={p.copied ? 'check' : 'link'} size={14} />{p.copied ? t('Copied') : t('Share')}
          </button>
          {!p.compact && !p.simple && <PosMenu />}
        </div>
        {/* Rendered on <body>: inside the bar it was clipped and never showed */}
        {peopleOpen && p.isHost && typeof document !== 'undefined' && createPortal(<PeoplePanel p={p} onClose={() => setPeopleOpen(false)} />, document.body)}

        {/* Tool dock (a scrolling strip under the capsule on phones) */}
        <div ref={dockRef} className={`cp-glass fixed z-[45] flex items-center gap-0.5 p-1.5 select-none ${p.compact
            ? 'q-drop flex-row rounded-[20px] overflow-x-auto no-scrollbar' : 'q-left flex-col rounded-[22px] overflow-y-auto overflow-x-hidden no-scrollbar [&>*]:shrink-0'}`}
          style={p.compact
            ? { top: 'calc(62px + env(safe-area-inset-top))', left: 'calc(8px + env(safe-area-inset-left))', right: 'calc(8px + env(safe-area-inset-right))' }
            : { left: 'calc(12px + env(safe-area-inset-left))', top: '50%', transform: 'translateY(-50%)', maxHeight: 'calc(100dvh - 140px)', overscrollBehavior: 'contain' }}>
          {pillAt && <span className="cp-pill" style={{ left: 0, top: 0, width: 40, height: 40, transform: `translate(${pillAt.x}px, ${pillAt.y}px)`,
            boxShadow: p.activeTool === 'laser' ? 'inset 0 0 0 1.2px #e5484d' : undefined }} />}
          {GROUPS.map((g, gi) => (
            <div key={gi} className={`flex items-center gap-0.5 shrink-0 ${p.compact ? 'flex-row' : 'flex-col'}`}>
              {gi > 0 && <span className={p.compact ? 'cp-sep w-px h-6 mx-1' : 'cp-sep h-px w-6 my-1'} />}
              {g.map(id => (
                <button key={id} data-tool={id} onClick={e => pick(id, e.currentTarget)} title={label(id)} aria-label={label(id)}
                  data-tour={id === 'pen' ? 'draw' : id === 'text' || id === 'select' ? id : undefined}
                  className="cp-btn w-10 h-10" style={p.activeTool === id ? { color: id === 'laser' ? '#e5484d' : 'var(--cp-ink)' } : undefined}>
                  <Icon name={id} size={19} />
                </button>
              ))}
            </div>
          ))}
          <span className={p.compact ? 'cp-sep w-px h-6 mx-1 shrink-0' : 'cp-sep h-px w-6 my-1'} />
          <button onClick={e => { if (hasOptions(p.activeTool)) { const r = e.currentTarget.getBoundingClientRect(); setOptsTop(Math.max(70, Math.min(window.innerHeight - 380, r.top - 120))); setOptsOpen(o => !o); } else { p.setActiveTool('pen'); setOptsOpen(true); } }}
            title={t('Color and size')} aria-label={t('Color and size')} className="w-10 h-10 grid place-items-center rounded-xl transition-transform active:scale-90 shrink-0">
            <span key={swatch} className="block w-[22px] h-[22px] rounded-full cp-pop" style={{ background: swatch, boxShadow: '0 0 0 2px var(--cp-glass-strong), 0 0 0 3px var(--cp-hair)' }} />
          </button>
          <button onClick={p.onUndo} data-tour="undo" disabled={!p.canUndo} title={t('Undo (Cmd/Ctrl+Z)')} aria-label={t('Undo')} className="cp-btn w-10 h-10"><Icon name="undo" size={17} /></button>
          {!p.simple && (
            <>
              <button onClick={p.onRedo} disabled={!p.canRedo} title={t('Redo (Shift+Cmd/Ctrl+Z)')} aria-label={t('Redo')} className="cp-btn w-10 h-10"><Icon name="redo" size={17} /></button>
              <button onClick={p.onClearAll} title={t('Clear all')} aria-label={t('Clear all')} className="cp-btn w-10 h-10 hover:!text-red-500"><Icon name="trash" size={17} /></button>
            </>
          )}
          {p.onToggleSimple && (
            <>
              {!p.compact && <span className="cp-sep h-px w-6 my-1" />}
              <button onClick={p.onToggleSimple} data-tour="more" aria-expanded={!p.simple} title={p.simple ? t('Show all tools') : t('Only the everyday tools')}
                className="cp-btn w-10 h-11 shrink-0 flex-col gap-0.5 z-[1]"
                // all tools open: the way back stays in reach when the dock scrolls
                style={{ color: 'var(--cp-ink)', ...(p.simple ? {} : { position: 'sticky', bottom: -2, right: -2, background: 'var(--cp-dock-end)', borderRadius: 14 }) }}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
                  {p.simple
                    ? <><rect x="4" y="4" width="6.5" height="6.5" rx="1.8" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8" /><path d="M16.75 13.8v6M13.75 16.8h6" /></>
                    : <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />}
                </svg>
                <span className="text-[10px] leading-none font-medium">{p.simple ? t('More') : t('Less')}</span>
              </button>
            </>
          )}
        </div>

        {/* The chosen tool's options, beside the dock */}
        {showOpts && (
          <>
            <div key={p.activeTool} data-tool-options="" className={`cp-glass cp-solid cp-pop fixed z-[46] rounded-[20px] pt-3 pb-1 select-none ${p.compact ? 'q-drop' : 'q-left w-[236px]'}`}
              style={p.compact
                ? { top: 'calc(118px + env(safe-area-inset-top))', left: 'calc(8px + env(safe-area-inset-left))', right: 'calc(8px + env(safe-area-inset-right))', transformOrigin: 'top center', maxHeight: '55vh', overflowY: 'auto' }
                : { left: 'calc(72px + env(safe-area-inset-left))', top: optsTop, transformOrigin: 'left center', maxHeight: 'calc(100vh - 100px)', overflowY: 'auto' }}>
              <p className="cp-label px-4 pb-2">{label(p.activeTool)}</p>
              {contextPanel()}
            </div>
          </>
        )}
      </>
    );
  }

  if (p.pos === 'top') {
    return (
      <div className="flex flex-col select-none shrink-0"
        style={{ position: 'relative', zIndex: 45, width: '100%', background: 'rgba(255,255,255,0.92)', backdropFilter: 'blur(20px) saturate(1.8)', borderBottom: '1px solid rgba(0,0,0,0.06)', animation: 'tbFadeIn 0.18s ease' }}>

        {/* ── Main bar ─────────────────────────────────────────────────── */}
        <div className="flex items-center" style={{ height: 52 }}>

          {/* LEFT: logo + annotation tools + undo/clear + page nav */}
          {/* On narrower screens (iPad portrait) this part scrolls sideways instead of cutting tools off */}
          <div className="flex items-center gap-0.5 px-3 min-w-0 overflow-x-auto no-scrollbar" style={{ flex: '1 1 0' }}>
            <button onClick={p.onGoHome}
              className="flex items-center gap-2 pl-1 pr-3 h-9 rounded-lg text-gray-800 hover:bg-black/[0.04] transition-colors shrink-0">
              <LogoMark size={30} />
              <span className="text-sm font-semibold tracking-tight text-indigo-600">Unino</span>
            </button>

            <Divider />

            <div className="flex items-center gap-0.5 shrink-0">
              {ANNOTATE_TOOLS.map(t => <ToolBtn key={t.id} id={t.id} label={t.label} />)}
            </div>

            {isAnnotate && contextPanel()}

            <Divider />

            <button onClick={p.onUndo} disabled={!p.canUndo} title={t('Undo (Cmd/Ctrl+Z)')}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-500 hover:bg-black/[0.04] hover:text-gray-800 disabled:opacity-30 transition-colors shrink-0">
              <Icon name="undo" size={16} />
            </button>
            <button onClick={p.onRedo} disabled={!p.canRedo} title={t('Redo (Shift+Cmd/Ctrl+Z)')}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-500 hover:bg-black/[0.04] hover:text-gray-800 disabled:opacity-30 transition-colors shrink-0">
              <Icon name="redo" size={16} />
            </button>
            <button onClick={p.onClearAll} title={t('Clear all')}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-500 hover:bg-red-50 hover:text-red-500 transition-colors shrink-0">
              <Icon name="trash" size={16} />
            </button>

            {p.numPages > 1 && (
              <>
                <Divider />
                <button onClick={() => p.onPageChange(p.currentPage - 1)} disabled={p.currentPage === 0}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-500 hover:bg-black/[0.04] disabled:opacity-30 transition-colors shrink-0">
                  <Icon name="chevronL" />
                </button>
                <span className="text-xs font-medium text-gray-500 tabular-nums w-11 text-center select-none shrink-0">
                  {p.currentPage + 1} / {p.numPages}
                </span>
                <button onClick={() => p.onPageChange(p.currentPage + 1)} disabled={p.currentPage >= p.numPages - 1}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-500 hover:bg-black/[0.04] disabled:opacity-30 transition-colors shrink-0">
                  <Icon name="chevronR" />
                </button>
              </>
            )}
          </div>

          {/* RIGHT: minimal room status + share + pos menu */}
          <div className="flex items-center gap-1 px-3 shrink-0">
            {p.isHost ? (
              <>
                <span className="text-[11px] font-semibold text-amber-600 select-none px-1.5 py-0.5 rounded-md bg-amber-50 border border-amber-100 shrink-0"><Glyph name="crown" size={13} /></span>
                {p.nickname && (
                  <button onClick={p.onRename} title={t('Change name')}
                    className="text-[11px] text-gray-500 hover:text-gray-800 hover:bg-black/[0.04] rounded-md px-1.5 py-0.5 transition-colors shrink-0 max-w-[90px] truncate">
                    {p.nickname}
                  </button>
                )}
                <span className="text-[11px] text-gray-400 select-none tabular-nums shrink-0">{p.participantCount}</span>
                <button onClick={p.onToggleScrollSync} title={p.scrollSyncEnabled ? t('Scroll sync on') : t('Scroll sync off')}
                  className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
                    p.scrollSyncEnabled ? 'text-indigo-600 bg-indigo-50' : 'text-gray-400 hover:text-gray-700 hover:bg-black/[0.04]'
                  }`}>
                  <Icon name="sync" size={13} />
                </button>
                {p.raisedHands.length > 0 && (
                  <button onClick={p.onOpenHandsPanel}
                    className="text-[10px] font-semibold text-amber-700 bg-amber-100 hover:bg-amber-200 rounded-full px-1.5 py-0.5 select-none shrink-0 transition-colors">
                    <span key={`${p.handRaised}${p.raisedHands.length}`} className={p.handRaised || p.raisedHands.length ? "mo-hand" : "inline-flex"}><Glyph name="hand" size={14} /></span>{p.raisedHands.length}
                  </button>
                )}
              </>
            ) : (
              <>
                <button onClick={p.onToggleHand}
                  className={`flex items-center gap-1 h-7 px-2 rounded-lg text-[11px] font-medium transition-colors shrink-0 ${
                    p.handRaised ? 'bg-amber-100 text-amber-700' : 'text-gray-500 hover:bg-black/[0.04] hover:text-gray-700'
                  }`}>
                  <span key={`${p.handRaised}${p.raisedHands.length}`} className={p.handRaised || p.raisedHands.length ? "mo-hand" : "inline-flex"}><Glyph name="hand" size={14} /></span> {p.handRaised ? t('Lower') : t('Raise hand')}
                </button>
                {p.nickname && (
                  <button onClick={p.onRename} title={t('Change name')}
                    className="text-[11px] text-gray-500 hover:text-gray-800 hover:bg-black/[0.04] rounded-md px-1.5 py-0.5 transition-colors shrink-0 max-w-[90px] truncate">
                    {p.nickname}
                  </button>
                )}
              </>
            )}

            <div className="w-px h-4 bg-black/[0.08] mx-1 shrink-0" />

            <button data-tour="share" onClick={p.onCopyLink}
              className={`flex items-center gap-1.5 h-8 px-3 rounded-lg text-sm font-medium transition-colors shrink-0 ${
                p.copied ? 'bg-green-500 text-white' : 'bg-gray-900 text-white hover:bg-gray-700'
              }`}>
              <Icon name={p.copied ? 'check' : 'link'} size={14} />
              {p.copied ? t('Copied') : t('Share')}
            </button>

            <PosMenu />
          </div>
        </div>
      </div>
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // LEFT / RIGHT SIDEBAR
  // ─────────────────────────────────────────────────────────────────────────

  const borderSide = p.pos === 'left' ? 'borderRight' : 'borderLeft';

  return (
    <div className="flex flex-col select-none"
      style={{
        width: 192,
        position: 'relative',
        zIndex: 45,
        flexShrink: 0,
        alignSelf: 'stretch',
        background: 'rgba(255,255,255,0.88)',
        backdropFilter: 'blur(20px) saturate(1.8)',
        [borderSide]: '1px solid rgba(0,0,0,0.07)',
        animation: 'tbFadeIn 0.18s ease',
      }}>

      {/* Logo */}
      <button onClick={p.onGoHome}
        className="flex items-center gap-2.5 px-4 h-14 shrink-0 text-gray-800 hover:bg-black/[0.03] transition-colors"
        style={{ borderBottom: '1px solid rgba(0,0,0,0.06)' }}>
        <LogoMark size={30} />
        <span className="text-sm font-semibold tracking-tight text-indigo-600">Unino</span>
      </button>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto py-2">

        {/* ── ANNOTATE ── */}
        <SectionHeader id="annotate" label="Annotate" />
        {!collapsed.annotate && (
          <div className="px-2 pb-1">
            <div className="grid grid-cols-4 gap-0.5">
              {ANNOTATE_TOOLS.map(t => <ToolBtn key={t.id} id={t.id} label={t.label} />)}
            </div>
            {isAnnotate && (
              <div className="mt-1">
                {contextPanel()}
              </div>
            )}
          </div>
        )}

        <Divider />

        {/* ── NAVIGATE ── */}
        <SectionHeader id="navigate" label="Navigate" />
        {!collapsed.navigate && (
          <div className="px-2 pb-1 flex flex-col gap-0.5">
            {/* Page navigation */}
            {p.numPages > 1 ? (
              <div className="flex items-center gap-1 px-1">
                <button onClick={() => p.onPageChange(p.currentPage - 1)} disabled={p.currentPage === 0}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-500 hover:bg-black/[0.04] disabled:opacity-30 transition-colors">
                  <Icon name="chevronL" size={15} />
                </button>
                <span className="flex-1 text-center text-xs font-medium text-gray-500 tabular-nums select-none">
                  {p.currentPage + 1} / {p.numPages}
                </span>
                <button onClick={() => p.onPageChange(p.currentPage + 1)} disabled={p.currentPage >= p.numPages - 1}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-500 hover:bg-black/[0.04] disabled:opacity-30 transition-colors">
                  <Icon name="chevronR" size={15} />
                </button>
              </div>
            ) : (
              <p className="text-[10px] text-gray-400 px-2 py-1">{t('Single page')}</p>
            )}
            {/* Undo / Clear */}
            <SideRow icon="undo" label={t('Undo')} disabled={!p.canUndo} onClick={p.onUndo} />
            <SideRow icon="redo" label={t('Redo')} disabled={!p.canRedo} onClick={p.onRedo} />
            <SideRow icon="trash" label={t('Clear all')} danger onClick={p.onClearAll} />
            {/* Scroll sync (host only) */}
            {p.isHost && (
              <button onClick={p.onToggleScrollSync}
                className={`flex items-center gap-2.5 px-2 py-2 rounded-xl text-sm transition-colors ${
                  p.scrollSyncEnabled ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:bg-black/[0.04] hover:text-gray-800'
                }`}>
                <Icon name="sync" size={15} />
                <span className="text-xs font-medium">{p.scrollSyncEnabled ? t('Scroll sync on') : t('Scroll sync off')}</span>
              </button>
            )}
            {/* Thumbnails */}
            <button onClick={p.onToggleThumbs}
              className={`flex items-center gap-2.5 w-full px-2 py-2 rounded-xl text-sm transition-colors ${
                p.thumbsOpen ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:bg-black/[0.04] hover:text-gray-800'
              }`}>
              <Icon name="pages" size={15} />
              <span className="text-xs font-medium">{t('Thumbnails')}</span>
            </button>
            {/* Bookmark current page */}
            <button onClick={p.onToggleBookmark}
              className={`flex items-center gap-2.5 w-full px-2 py-2 rounded-xl text-sm transition-colors ${
                p.bookmarkActive ? 'bg-amber-50 text-amber-600' : 'text-gray-500 hover:bg-black/[0.04] hover:text-gray-800'
              }`}>
              <Icon name={p.bookmarkActive ? 'bookmarkFill' : 'bookmark'} size={15} />
              <span className="text-xs font-medium">{p.bookmarkActive ? t('Bookmarked') : t('Bookmark page')}</span>
            </button>
          </div>
        )}

        <Divider />

        {/* ── ROOM ── */}
        <SectionHeader id="room" label="Room" />
        {!collapsed.room && (
          <div className="px-2 pb-1 flex flex-col gap-0.5">
            {p.isHost ? (
              <>
                <div className="flex items-center gap-2 px-2 py-1.5">
                  <Glyph name="crown" size={15} />
                  <span className="text-xs font-semibold text-amber-600">{t('Host')}</span>
                </div>
                {p.nickname && (
                  <button onClick={p.onRename}
                    className="flex items-center gap-2 px-2 py-1.5 w-full rounded-xl text-left text-gray-500 hover:bg-black/[0.04] hover:text-gray-800 transition-colors">
                    <span className="text-xs font-medium truncate">{p.nickname}</span>
                    <span className="text-[10px] text-gray-400 ml-auto shrink-0">{t('rename')}</span>
                  </button>
                )}
                {p.participantCount > 0 && (
                  <div className="flex items-center gap-2 px-2 py-1.5 text-gray-500">
                    <Glyph name="people" size={15} />
                    <span className="text-xs font-medium">{t('{n} in room', { n: p.participantCount })}</span>
                  </div>
                )}
                {p.raisedHands.length > 0 && (
                  <button onClick={p.onOpenHandsPanel}
                    className="flex items-center gap-2 px-2 py-1.5 w-full rounded-xl bg-amber-50 text-amber-700 hover:bg-amber-100 transition-colors">
                    <span key={`${p.handRaised}${p.raisedHands.length}`} className={p.handRaised || p.raisedHands.length ? "mo-hand" : "inline-flex"}><Glyph name="hand" size={15} /></span>
                    <span className="text-xs font-medium">{t('{n} raised', { n: p.raisedHands.length })}</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 px-2 py-1.5 text-gray-400">
                  <span className="text-xs font-medium">{t('Participant')}</span>
                </div>
                {p.nickname && (
                  <button onClick={p.onRename}
                    className="flex items-center gap-2 px-2 py-1.5 w-full rounded-xl text-left text-gray-500 hover:bg-black/[0.04] hover:text-gray-800 transition-colors">
                    <span className="text-xs font-medium truncate">{p.nickname}</span>
                    <span className="text-[10px] text-gray-400 ml-auto shrink-0">{t('rename')}</span>
                  </button>
                )}
                <button onClick={p.onToggleHand}
                  className={`flex items-center gap-2.5 px-2 py-2 rounded-xl text-sm transition-colors ${
                    p.handRaised ? 'bg-amber-50 text-amber-700' : 'text-gray-500 hover:bg-black/[0.04]'
                  }`}>
                  <span key={`${p.handRaised}${p.raisedHands.length}`} className={p.handRaised || p.raisedHands.length ? "mo-hand" : "inline-flex"}><Glyph name="hand" size={14} /></span>
                  <span className="text-xs font-medium">{p.handRaised ? t('Lower hand') : t('Raise hand')}</span>
                </button>
              </>
            )}
          </div>
        )}

        <Divider />

        {/* ── TOOLS ── */}
        <SectionHeader id="tools" label="Tools" />
        {!collapsed.tools && (
          <div className="px-2 pb-1">
            <button onClick={p.onToggleMetronome}
              className={`flex items-center gap-2.5 w-full px-2 py-2 rounded-xl text-sm transition-colors ${
                p.metronomePanelOpen ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:bg-black/[0.04] hover:text-gray-800'
              }`}>
              <Icon name="metronome" size={15} />
              <span className="text-xs font-medium">{t('Metronome')}</span>
            </button>
            {p.onSummary && (
              <button onClick={p.onSummary}
                className="flex items-center gap-2.5 w-full px-2 py-2 rounded-xl text-sm text-gray-500 hover:bg-black/[0.04] hover:text-gray-800 transition-colors">
                <Icon name="summary" size={15} />
                <span className="text-xs font-medium">{t('Lesson summary')}</span>
              </button>
            )}
            <button onClick={p.onExportPDF}
              className="flex items-center gap-2.5 w-full px-2 py-2 rounded-xl text-sm text-gray-500 hover:bg-black/[0.04] hover:text-gray-800 transition-colors">
              <Icon name="download" size={15} />
              <span className="text-xs font-medium">{t('Export PDF')}</span>
            </button>
            <div className="relative">
              <button onClick={p.onToggleChat}
                className={`flex items-center gap-2.5 w-full px-2 py-2 rounded-xl text-sm transition-colors ${
                  p.chatOpen ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:bg-black/[0.04] hover:text-gray-800'
                }`}>
                <Icon name="chat" size={15} />
                <span className="text-xs font-medium">{t('Chat')}</span>
              </button>
              {p.chatUnread > 0 && !p.chatOpen && (
                <span className="absolute top-1.5 right-2 w-4 h-4 bg-red-500 rounded-full text-[9px] font-bold text-white flex items-center justify-center leading-none pointer-events-none">
                  {p.chatUnread > 9 ? '9+' : p.chatUnread}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="shrink-0 px-3 py-3 flex items-center gap-2"
        style={{ borderTop: '1px solid rgba(0,0,0,0.06)' }}>
        <button data-tour="share" onClick={p.onCopyLink}
          className={`flex-1 flex items-center justify-center gap-1.5 h-8 rounded-lg text-xs font-semibold transition-colors ${
            p.copied ? 'bg-green-500 text-white' : 'bg-gray-900 text-white hover:bg-gray-700'
          }`}>
          <Icon name={p.copied ? 'check' : 'link'} size={13} />
          {p.copied ? t('Copied') : t('Share')}
        </button>
        <PosMenu />
      </div>
    </div>
  );
}

// ── Small helper for sidebar row buttons ─────────────────────────────────────

function SideRow({ icon, label, onClick, disabled, danger }: {
  icon: string; label: string; onClick: () => void; disabled?: boolean; danger?: boolean;
}) {
  const ICONS_LOCAL: Record<string, React.ReactNode> = {
    undo:  (<><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H9" /></>),
    trash: (<><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M10 11v6" /><path d="M14 11v6" /></>),
  };
  return (
    <button onClick={onClick} disabled={disabled}
      className={`flex items-center gap-2.5 px-2 py-2 rounded-xl w-full text-sm transition-colors disabled:opacity-30 ${
        danger ? 'text-gray-500 hover:bg-red-50 hover:text-red-500' : 'text-gray-500 hover:bg-black/[0.04] hover:text-gray-800'
      }`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
        strokeLinecap="round" strokeLinejoin="round" style={{ width: 15, height: 15 }}>
        {ICONS_LOCAL[icon]}
      </svg>
      <span className="text-xs font-medium">{label}</span>
    </button>
  );
}
