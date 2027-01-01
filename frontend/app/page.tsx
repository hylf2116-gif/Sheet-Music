'use client';

import { useLayoutEffect, useState, useEffect, useRef, useMemo } from 'react';
import Glyph from './Glyph';
import { unlockAudio } from '../lib/scorePlayer';
import { SYMBOL_DEFS } from './symbols';
import { applyAccent, savedAccent } from '../lib/accent';
import { io } from 'socket.io-client';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { BACKEND_URL, backendUrl, resolvePdfUrl } from '../lib/config';
import PDFViewer from './PDFViewer';
import MetronomePanel, { type MetronomeState } from './MetronomePanel';
import Toolbar, { type ToolbarPos } from './Toolbar';
import AuthModal from './AuthModal';
import Sidebar from './Sidebar';
import { exportAnnotatedPDF, buildSuggestedFilename } from './exportAnnotatedPDF';
import ExportModal from './ExportModal';
import LayersPopover, { type LayerOwner } from './LayersPopover';
import NicknameModal from './NicknameModal';
import { OpeningScreen, MoveScreen, ConnectionNotice, BrowserTip, inWeChat, type Opening } from './Arrival';
import RaisedHandsPanel from './RaisedHandsPanel';
import { upsertSession, fetchRecentSessions, deleteSession, type RecentSession } from '../lib/sessions';
import { IntroDemos, IntroLead, IntroSteps } from './HomeIntro';
import { InviteDialog, MyHomework, StudentsPanel } from './Homework';
import { EMPTY_STUDIO, fetchStudio, type Studio } from '../lib/studio';
import { fetchMyRooms, hasHostToken, deleteRoomForEveryone, loadPinned, savePinned, type LibraryRoom } from '../lib/library';
import ScoreLibrary from './ScoreLibrary';
import TechniqueLibrary from './TechniqueLibrary';
import LessonSummary from './LessonSummary';
import RowMenu from './RowMenu';
import ArrangePages from './ArrangePages';
import AccountPanel, { type PanelTab, type Theme } from './AccountPanel';
import IMSLPPanel from './IMSLPPanel';
import GuestSettings from './GuestSettings';
import ColorModePicker, { loadColorMode, COLOR_MODE_KEY, type ColorMode } from './ColorModePicker';
import ChatPanel, { type ChatMessage } from './ChatPanel';
import ThumbnailPanel from './ThumbnailPanel';
import TunerPanel from './TunerPanel';
import PitchTrace, { type RemotePitchEntry } from './PitchTrace';
import { usePitch } from '../hooks/usePitch';
import type { InstrumentKey } from '../lib/pitch';
import { savedInstrument } from '../lib/instruments';
import SymbolPopover, { SYMBOL_SIZE_FACTOR, DEFAULT_SYMBOL_EM, makeSymbolAnnotation, isSymbolId, type SymbolSize } from './SymbolPalette';
import type { SymbolId } from './symbols';
import { usePhone, useNarrow } from './useMediaQuery';
import OMRPanel, { type OmrState, type OmrPrefs, type OmrMeasure, DEFAULT_OMR_PREFS } from './OMRPanel';
import { useT, type TFunc } from '../lib/i18n';
import { LogoMark } from './Logo';
import HomeHero, { MovingBackground, ScoreCredit } from './HomeHero';
import PlaybackBar from './PlaybackBar';
import FirstTimeGuide from './FirstTimeGuide';
import { accountLabel, publicName } from '../lib/account';
import { looksLikePdf, uploadPdf } from '../lib/uploadPdf';
import { deviceRooms, forgetDeviceRoom, rememberRoom, type DeviceRoom } from '../lib/deviceRooms';
import { isPhoto, photosToPdf } from '../lib/photosToPdf';
import { uid } from '../lib/uid';
import Tour, { type TourStep } from './Tour';
import type { BarBox } from './PDFViewer';
import { TEMPLATES, DEFAULT_TEXT_STYLE, type TextStyle } from '../lib/annotationStyle';

const OMR_PREFS_KEY = 'unino_omr_prefs';

// One recorded change for undo/redo. `ann` / `before` / `after` hold full data so the
// change can be replayed in both directions.
type HistoryOp =
  | { kind: 'add'; ann: any }
  | { kind: 'delete'; ann: any }
  | { kind: 'update'; id: string; before: any; after: any };

// WebSocket first: no slow polling start, so hands, follow and playback arrive at once.
let chimeCtx: AudioContext | null = null;
const socket = io(BACKEND_URL, { transports: ['websocket', 'polling'] });

// Server clock offset (server ms - local ms), measured with a few quick pings; the one with the
// shortest round trip wins. Synced playback uses it to know how long a message was on the way.
let clockOffset = 0, clockRtt = Infinity;
function measureClock(times = 6) {
  for (let i = 0; i < times; i++) {
    setTimeout(() => {
      const t0 = Date.now();
      socket.timeout(3000).emit('clock', (err: unknown, server: number) => {
        if (err || typeof server !== 'number') return;
        const t1 = Date.now(), rtt = t1 - t0;
        if (rtt <= clockRtt) { clockRtt = rtt; clockOffset = server - (t0 + t1) / 2; }
      });
    }, i * 250);
  }
}
socket.on('connect', () => { clockRtt = Infinity; measureClock(); });
if (typeof window !== 'undefined') setInterval(() => { clockRtt = Infinity; measureClock(4); }, 60000);
const serverNow = () => Date.now() + clockOffset;

// Offline edits. While the connection is down, socket.io keeps emits in a buffer and sends
// them the moment it reconnects, before our 'connect' handler can re-join the room, so the
// server would drop them. We take them out of the buffer when the transport reopens and send
// them again right after join-room. pendingShapeIds keeps those drawings on screen meanwhile.
let offlineQueue: unknown[][] = [];
const pendingShapeIds = new Set<string>();
socket.io.on('open', () => {
  const buf = (socket as unknown as { sendBuffer: { data: unknown[] }[] }).sendBuffer;
  if (!buf.length) return;
  for (const packet of buf) {
    const args = packet.data;
    if (args[0] === 'new-shape') {
      const id = (args[1] as { shape?: { id?: string } })?.shape?.id;
      if (id) pendingShapeIds.add(id);
    }
    offlineQueue.push(args);
  }
  buf.length = 0;
});
function flushOfflineQueue(skipJoin: boolean) {
  const queued = offlineQueue;
  offlineQueue = [];
  for (const args of queued) {
    if (skipJoin && args[0] === 'join-room') continue;
    socket.emit(...(args as [string, ...unknown[]]));
  }
}
const POS_KEY = 'unino_toolbar_pos';

function getOrCreateClientId(): string {
  try {
    const stored = localStorage.getItem('unino_client_id');
    if (stored) return stored;
    const id = uid();
    localStorage.setItem('unino_client_id', id);
    return id;
  } catch {
    return uid();
  }
}
const OWNER_COLORS = ['#6366f1','#10b981','#f59e0b','#ef4444','#8b5cf6','#06b6d4','#f97316','#84cc16'];

// ── Floating action cluster icons ─────────────────────────────────────────────
const FC_ICONS: Record<string, React.ReactNode> = {
  arrange: (<><rect x="3" y="3" width="7" height="9" rx="1" /><rect x="14" y="12" width="7" height="9" rx="1" /><path d="M14 6h4a3 3 0 0 1 3 3v0" /><path d="m19 7 2 2 2-2" /><path d="M10 18H6a3 3 0 0 1-3-3v0" /><path d="m5 17-2-2-2 2" /></>),
  more: (<><circle cx="5" cy="12" r="1.6" fill="currentColor" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><circle cx="19" cy="12" r="1.6" fill="currentColor" /></>),
  pages:        (<><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>),
  chat:         <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  metronome:    (<><path d="M12 22V8" /><path d="M5 22h14" /><path d="M9 8h6" /><path d="M12 4v4" /><path d="M8.5 15.5 12 8l3.5 7.5" /></>),
  bookmark:     <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />,
  bookmarkFill: <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" fill="currentColor" />,
  summary:      (<><rect x="5" y="3.5" width="14" height="17" rx="2.5" /><path d="M9 8.5h6M9 12h6M9 15.5h3.5" /></>),
  download:     (<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></>),
  tuner:        (<><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></>),
  pitchlive:    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />,
  measures:     (<><rect x="3" y="5" width="18" height="14" rx="1" /><line x1="9" y1="5" x2="9" y2="19" /><line x1="15" y1="5" x2="15" y2="19" /></>),
  layers:       (<><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></>),
};

interface FloatingClusterProps {
  thumbsOpen: boolean; onToggleThumbs: () => void;
  chatOpen: boolean; chatUnread: number; onToggleChat: () => void;
  metronomePanelOpen: boolean; onToggleMetronome: () => void;
  bookmarkActive: boolean; onToggleBookmark: () => void;
  tunerOpen: boolean; onToggleTuner: () => void;
  pitchLiveOpen: boolean; onTogglePitchLive: () => void;
  layersOpen: boolean; hasHiddenLayers: boolean; onToggleLayers: () => void;
  omrOpen: boolean; omrRunning: boolean; onToggleOmr: () => void;
  onExportPDF: () => void;
  onSummary: () => void;
  rightOffset: number;
  // Host only: rearrange pages / play order
  onArrange?: () => void;
  playOrderOn?: boolean;
}

// One button of the floating cluster. Module-level so React keeps it stable between renders.
function FBtn({ icon, active, onClick, title, amber, badge, dot }: {
  icon: string; active: boolean; onClick: () => void; title: string; amber?: boolean; badge?: number; dot?: boolean;
}) {
    return (
      <div style={{ position: 'relative' }}>
        <button onClick={onClick} title={title} aria-label={title} aria-pressed={active}
          className="cp-btn w-10 h-10" style={active && amber ? { color: 'var(--cp-live)', boxShadow: 'inset 0 0 0 1.2px var(--pop)' } : undefined}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
            strokeLinecap="round" strokeLinejoin="round" style={{ width: 17, height: 17 }}>
            {FC_ICONS[icon]}
          </svg>
        </button>
        {badge != null && badge > 0 && (
          <span style={{
            position: 'absolute', top: 0, right: 0, width: 14, height: 14,
            background: '#ef4444', borderRadius: 7, fontSize: 9, fontWeight: 700,
            color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center',
            pointerEvents: 'none',
          }}>
            {badge > 9 ? '9+' : badge}
          </span>
        )}
        {dot && (
          <span style={{
            position: 'absolute', top: 2, right: 2, width: 7, height: 7,
            background: 'var(--pop)', borderRadius: 4, border: '1.5px solid var(--cp-glass-strong)',
            pointerEvents: 'none',
          }} />
        )}
      </div>
    );
}

function FloatingCluster(p: FloatingClusterProps & { compact?: boolean; simple?: boolean }) {
  const t = useT();
  // On phones the cluster folds into one "more" button in the bottom-right corner.
  const [open, setOpen] = useState(false);
  if (p.compact && !open) {
    return (
      <div className="cp-glass" style={{
        position: 'fixed', right: 12, bottom: 'calc(16px + env(safe-area-inset-bottom))', zIndex: 40,
        borderRadius: 18, padding: 5,
      }}>
        <FBtn icon="more" active={false} onClick={() => setOpen(true)} title={t('More tools')}
          badge={p.chatOpen ? 0 : p.chatUnread} />
      </div>
    );
  }
  // Simple mode: these tools wait behind "More". Only a new message still shows itself.
  if (p.simple && !p.compact) {
    if (!p.chatUnread || p.chatOpen) return null;
    return (
      <div className="cp-glass cp-pop" style={{ position: 'fixed', right: p.rightOffset, bottom: 24, zIndex: 40, borderRadius: 18, padding: 5 }}>
        <FBtn icon="chat" active={false} onClick={p.onToggleChat} title={t('Chat')} badge={p.chatUnread} />
      </div>
    );
  }
  return (
    <div onClick={p.compact ? () => setOpen(false) : undefined} className={`cp-glass ${p.compact ? 'cp-pop' : 'q-right'}`} style={{
      position: 'fixed', right: p.compact ? 12 : p.rightOffset,
      ...(p.compact ? { bottom: 'calc(16px + env(safe-area-inset-bottom))', transformOrigin: 'bottom right' } : { top: '50%', transform: 'translateY(-50%)' }),
      zIndex: 40, display: 'flex', flexDirection: 'column', gap: 2,
      borderRadius: 22, padding: 6,
      // short screens: the tools scroll instead of running off the edge
      maxHeight: p.compact ? 'calc(100dvh - 90px)' : 'calc(100dvh - 140px)', overflowY: 'auto', overflowX: 'hidden', scrollbarWidth: 'none', overscrollBehavior: 'contain',
    }}>
      <FBtn icon="pages"     active={p.thumbsOpen}          onClick={p.onToggleThumbs}      title={t('Page thumbnails')} />
      <FBtn icon="chat"      active={p.chatOpen}            onClick={p.onToggleChat}         title={t('Chat')} badge={p.chatOpen ? 0 : p.chatUnread} />
      <FBtn icon="metronome" active={p.metronomePanelOpen}  onClick={p.onToggleMetronome}    title={t('Metronome')} />
      <FBtn icon={p.bookmarkActive ? 'bookmarkFill' : 'bookmark'} active={p.bookmarkActive} onClick={p.onToggleBookmark} title={p.bookmarkActive ? t('Remove bookmark') : t('Bookmark this page')} amber />
      <div className="cp-sep" style={{ height: 1, width: 24, margin: '4px auto' }} />
      <FBtn icon="tuner"     active={p.tunerOpen}           onClick={p.onToggleTuner}        title={t('Tuner')} />
      <FBtn icon="pitchlive" active={p.pitchLiveOpen}       onClick={p.onTogglePitchLive}    title={t('Live Pitch')} />
      <FBtn icon="layers"    active={p.layersOpen}          onClick={p.onToggleLayers}       title={t('Annotation layers')} dot={p.hasHiddenLayers} />
      <FBtn icon="measures"  active={p.omrOpen}             onClick={p.onToggleOmr}          title={t('Measures (bar numbers, highlight, jump)')} dot={p.omrRunning} />
      <div className="cp-sep" style={{ height: 1, width: 24, margin: '4px auto' }} />
      {p.onArrange && <FBtn icon="arrange" active={false} onClick={p.onArrange} title={t('Arrange pages & play order')} dot={p.playOrderOn} />}
      <FBtn icon="summary"   active={false}                 onClick={p.onSummary}            title={t('Lesson summary')} />
      <FBtn icon="download"  active={false}                 onClick={p.onExportPDF}          title={t('Export PDF')} />
      {p.compact && <FBtn icon="more" active onClick={() => setOpen(false)} title={t('Close')} />}
    </div>
  );
}

function relativeTime(iso: string, t: TFunc): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return t('Just now');
  if (mins < 60) return t('{n}m ago', { n: mins });
  const hours = Math.floor(diff / 3_600_000);
  if (hours < 24) return t('{n}h ago', { n: hours });
  const days = Math.floor(diff / 86_400_000);
  if (days === 1) return t('Yesterday');
  if (days < 7) return t('{n} days ago', { n: days });
  return new Date(iso).toLocaleDateString(t('en-US'), { month: 'short', day: 'numeric' });
}

// An upload can also start from the sidebar: bring its error message into view.
const showError = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'center', behavior: 'smooth' });

export default function Home() {
  const t = useT();
  // Socket handlers are set up once; they read the current language through this ref.
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);
  const [stage, setStage] = useState<'home' | 'room'>('home');
  const [roomId, setRoomId] = useState<string | null>(null);
  // The room has softer, easy-on-the-eyes colours (globals.css)
  useLayoutEffect(() => {
    document.documentElement.dataset.stage = stage;
    return () => { delete document.documentElement.dataset.stage; };
  }, [stage]);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [annotations, setAnnotations] = useState<any[]>([]);
  const [activeTool, setActiveTool] = useState('pen');
  const [eraserMode, setEraserMode] = useState<'stroke' | 'pixel'>('stroke');
  const [color, setColor] = useState('#ff3b30');
  // Arrow heads, text style and the chosen template (tools added after the basic ones)
  const [arrowStyle, setArrowStyle] = useState<'end' | 'both'>('end');
  const [textStyle, setTextStyle] = useState<TextStyle>(DEFAULT_TEXT_STYLE);
  const [activeTemplate, setActiveTemplate] = useState(TEMPLATES[0].id);
  // The mark selected in the viewer (text style and color buttons restyle a selected text)
  const [selectedAnn, setSelectedAnn] = useState<any | null>(null);
  const [strokeWidth, setStrokeWidth] = useState(4);
  // Highlighter has its own color, width and opacity (remembered per browser).
  const [hl, setHl] = useState({ color: '#ffcc00', width: 18, opacity: 0.4 });
  useEffect(() => {
    try {
      const raw = localStorage.getItem('unino_highlighter');
      // eslint-disable-next-line react-hooks/set-state-in-effect -- load saved settings after mount (localStorage is not available during server render)
      if (raw) setHl(prev => ({ ...prev, ...JSON.parse(raw) }));
    } catch {}
  }, []);
  // ── Music symbols ──
  const [activeSymbol, setActiveSymbol] = useState<SymbolId>('downBow');
  const [symbolSize, setSymbolSizeState] = useState<SymbolSize>('M');
  const [recentSymbols, setRecentSymbols] = useState<SymbolId[]>([]);
  // Right-click / long-press menu: where it opened (page coords) and where to show it (screen coords).
  const [symbolMenu, setSymbolMenu] = useState<{ page: number; x: number; y: number; asp: number; clientX: number; clientY: number } | null>(null);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('unino_symbols') || '{}');
      const recent = Array.isArray(saved.recent) ? saved.recent.filter(isSymbolId).slice(0, 8) : [];
      // eslint-disable-next-line react-hooks/set-state-in-effect -- load saved settings after mount (localStorage is not available during server render)
      setRecentSymbols(recent);
      if (isSymbolId(saved.active)) setActiveSymbol(saved.active);
      if (saved.size === 'S' || saved.size === 'M' || saved.size === 'L') setSymbolSizeState(saved.size);
    } catch {}
  }, []);
  function saveSymbolPrefs(changes: { recent?: SymbolId[]; active?: SymbolId; size?: SymbolSize }) {
    try {
      const saved = JSON.parse(localStorage.getItem('unino_symbols') || '{}');
      localStorage.setItem('unino_symbols', JSON.stringify({ ...saved, ...changes }));
    } catch {}
  }
  function rememberSymbol(id: SymbolId) {
    setRecentSymbols(prev => {
      const next = [id, ...prev.filter(s => s !== id)].slice(0, 8);
      saveSymbolPrefs({ recent: next });
      return next;
    });
  }
  function pickSymbol(id: SymbolId) {
    setActiveSymbol(id);
    saveSymbolPrefs({ active: id });
  }
  function setSymbolSize(s: SymbolSize) {
    setSymbolSizeState(s);
    saveSymbolPrefs({ size: s });
  }

  function updateHl(changes: Partial<typeof hl>) {
    setHl(prev => {
      const next = { ...prev, ...changes };
      try { localStorage.setItem('unino_highlighter', JSON.stringify(next)); } catch {}
      return next;
    });
  }
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploadPct, setUploadPct] = useState<number | null>(null); // while a score is being sent
  // Undo/redo history. Each entry is a group of changes undone/redone together
  // (one drawing = one group; one whole eraser swipe = one group).
  const [undoStack, setUndoStack] = useState<HistoryOp[][]>([]);
  const [redoStack, setRedoStack] = useState<HistoryOp[][]>([]);
  // While an eraser swipe is in progress, changes are collected here instead of each
  // becoming its own undo step.
  const historyBatchRef = useRef<HistoryOp[] | null>(null);
  // Latest known annotation by id, including ones added moments ago that React state
  // has not rendered yet (an eraser swipe can add a piece and delete it again quickly).
  const knownAnnotationsRef = useRef<Map<string, any>>(new Map());

  // Identity & role
  const [myClientId] = useState(() => getOrCreateClientId());
  const [mySocketId, setMySocketId] = useState('');
  const [isHost, setIsHost] = useState(false);
  // ── Color by person ──
  // Choice for the next room this browser creates (remembered).
  const [newRoomColorMode, setNewRoomColorMode] = useState<ColorMode>('free');
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load saved choice after mount (localStorage is not available during server render)
    setNewRoomColorMode(loadColorMode());
  }, []);
  function chooseNewRoomColorMode(m: ColorMode) {
    setNewRoomColorMode(m);
    try { localStorage.setItem(COLOR_MODE_KEY, m); } catch {}
  }
  // The current room's mode and each person's color (clientId → color), sent by the server.
  const [colorMode, setColorMode] = useState<ColorMode>('free');
  const [personColors, setPersonColors] = useState<Record<string, string>>({});
  const [personNames, setPersonNames] = useState<Record<string, string>>({});

  // Page navigation
  const [currentPage, setCurrentPage] = useState(0);
  const [numPages, setNumPages] = useState(0);

  // Raise hand
  const [handRaised, setHandRaised] = useState(false);
  const [raisedHands, setRaisedHands] = useState<string[]>([]);

  // Laser
  const [remoteLasers, setRemoteLasers] = useState<
    { socketId: string; x: number; y: number; page: number }[]
  >([]);

  // Toasts
  const [toasts, setToasts] = useState<{ id: string; msg: string; onClick?: () => void }[]>([]);

  const [metronomePanelOpen, setMetronomePanelOpen] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatUnread, setChatUnread] = useState(0);
  const chatOpenRef = useRef(false);
  useEffect(() => { chatOpenRef.current = chatOpen; }, [chatOpen]);
  const [thumbsOpen, setThumbsOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<number[]>([]);
  const [tunerOpen, setTunerOpen] = useState(false);
  const [pitchLiveOpen, setPitchLiveOpen] = useState(false);
  const [pitchShareEnabled, setPitchShareEnabled] = useState(false);
  const [pitchA4Ref, setPitchA4Ref] = useState(440);
  const [pitchInstrument, setPitchInstrument] = useState<InstrumentKey>('violin');
  const [remotePitches, setRemotePitches] = useState<Record<string, RemotePitchEntry>>({});
  const remotePitchTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [recentSessions, setRecentSessions] = useState<RecentSession[]>([]);
  // Not signed in: the last lessons on this device, offered on the home page
  const [lastRooms, setLastRooms] = useState<DeviceRoom[]>([]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- only known in the browser
  useEffect(() => { if (stage === 'home') setLastRooms(deviceRooms()); }, [stage]);
  const [showAllSessions, setShowAllSessions] = useState(false);
  // My Scores: rooms this person hosts (from this browser's host tokens and their account).
  const [myRooms, setMyRooms] = useState<LibraryRoom[]>([]);
  const [showTechniques, setShowTechniques] = useState(false);
  const [techFocus, setTechFocus] = useState<string | null>(null); // open the technique library on this technique
  const [showSummary, setShowSummary] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const [studio, setStudio] = useState<Studio>(EMPTY_STUDIO); // my students, my teachers, homework
  const [studentsPanel, setStudentsPanel] = useState<{ id?: string } | null>(null);
  const [invite, setInvite] = useState<string | null>(null);  // code from a teacher's ?invite= link
  const [libraryStudent, setLibraryStudent] = useState<string | undefined>(undefined);
  function openLibrary(student?: string) { setLibraryStudent(student); setShowLibrary(true); }
  // Pinned scores for the sidebar (this browser).
  const [pinned, setPinned] = useState<string[]>([]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load saved pins after mount (localStorage is not available during server render)
    setPinned(loadPinned());
  }, []);
  function togglePin(rid: string) {
    setPinned(prev => { const next = prev.includes(rid) ? prev.filter(x => x !== rid) : [rid, ...prev]; savePinned(next); return next; });
  }
  // Hidden file picker so the sidebar's "New lesson" can start an upload directly.
  const sidebarUploadRef = useRef<HTMLInputElement>(null);
  // Arrange pages / play order (host tool) and the room's play order for repeats.
  const [arrangeOpen, setArrangeOpen] = useState(false);
  const [playOrder, setPlayOrder] = useState<number[] | null>(null);
  const [playPos, setPlayPos] = useState(0);
  const [accountPanel, setAccountPanel] = useState<PanelTab | null>(null);
  const [theme, setThemeState] = useState<Theme>('auto');
  const [scoreName, setScoreName] = useState('Untitled Score');
  const [opening, setOpening] = useState<Opening | null>(null); // on the way into a room
  const [browserTip, setBrowserTip] = useState<'export' | 'mic' | 'upload' | null>(null); // WeChat only
  const [wechat, setWechat] = useState(false);
  const [moving, setMoving] = useState<string | null>(null); // in WeChat, about to leave for the browser: the room
  // eslint-disable-next-line react-hooks/set-state-in-effect -- only known in the browser
  useEffect(() => { setWechat(inWeChat()); }, []);
  const [remoteMetronomeState, setRemoteMetronomeState] = useState<MetronomeState | null>(null);
  const [hiddenOwners, setHiddenOwners] = useState<Set<string>>(new Set());
  const [layersOpen, setLayersOpen] = useState(false);
  // ── OMR (measure detection) ──
  const [omrOpen, setOmrOpen] = useState(false);
  const [omrState, setOmrState] = useState<OmrState | null>(null);
  const [omrPrefs, setOmrPrefsState] = useState<OmrPrefs>(DEFAULT_OMR_PREFS);
  const [measureJump, setMeasureJump] = useState<{ page: number; y: number; n: number; nonce: number } | null>(null);
  const omrStateRef = useRef<OmrState | null>(null);
  omrStateRef.current = omrState;
  useEffect(() => {
    try {
      const raw = localStorage.getItem(OMR_PREFS_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- load saved settings after mount (localStorage is not available during server render)
      if (raw) setOmrPrefsState({ ...DEFAULT_OMR_PREFS, ...JSON.parse(raw) });
    } catch {}
  }, []);
  function setOmrPrefs(p: OmrPrefs) {
    setOmrPrefsState(p);
    try { localStorage.setItem(OMR_PREFS_KEY, JSON.stringify(p)); } catch {}
  }
  const measuresByPage = useMemo(() => {
    // Finished pages are usable while later pages are still being recognized.
    if (!omrState?.pages || (omrState.status !== 'done' && !omrState.partial)) return null;
    const map: Record<number, OmrMeasure[]> = {};
    for (const p of omrState.pages) map[p.page] = p.measures;
    return map;
  }, [omrState]);
  // Scroll to bar n locally. Returns false if the bar is unknown.
  function jumpToMeasureLocal(n: number): boolean {
    for (const p of omrStateRef.current?.pages ?? []) {
      const m = p.measures.find(mm => mm.n === n);
      if (m) { setMeasureJump({ page: p.page, y: m.y, n, nonce: Date.now() }); return true; }
    }
    return false;
  }
  // ── Checking bars (Phase 4): recognition suggests, the teacher confirms ──
  const [barDraft, setBarDraft] = useState<{ page: number; measures: BarBox[] }[] | null>(null);
  const [barSel, setBarSel] = useState<{ page: number; i: number } | null>(null);
  const [barSplit, setBarSplit] = useState(false);
  const [barMsg, setBarMsg] = useState('');
  function startBarCheck() {
    const pages = omrStateRef.current?.pages;
    if (!pages) return;
    setBarDraft(pages.map(pg => ({ page: pg.page, measures: pg.measures.map(m => ({ x: m.x, y: m.y, w: m.w, h: m.h })) })));
    setBarSel(null); setBarSplit(false); setBarMsg('');
  }
  function editPage(page: number, fn: (ms: BarBox[]) => BarBox[]) {
    setBarDraft(d => d && d.map(pg => (pg.page === page ? { ...pg, measures: fn(pg.measures) } : pg)));
  }
  function splitBar(page: number, i: number, x: number) {
    editPage(page, ms => {
      const m = ms[i];
      if (x <= m.x + 0.01 || x >= m.x + m.w - 0.01) return ms;
      return [...ms.slice(0, i), { ...m, w: x - m.x }, { ...m, x, w: m.x + m.w - x }, ...ms.slice(i + 1)];
    });
    setBarSplit(false); setBarSel({ page, i });
  }
  function mergeBarWithNext() {
    if (!barSel) return;
    const { page, i } = barSel;
    editPage(page, ms => {
      if (i + 1 >= ms.length) return ms;
      const a = ms[i], b = ms[i + 1];
      if (Math.abs(a.y - b.y) > Math.min(a.h, b.h) * 0.5) return ms; // different lines: don't merge
      const x = Math.min(a.x, b.x), r = Math.max(a.x + a.w, b.x + b.w);
      return [...ms.slice(0, i), { ...a, x, w: r - x }, ...ms.slice(i + 2)];
    });
  }
  function deleteBar() {
    if (!barSel) return;
    editPage(barSel.page, ms => ms.filter((_, k) => k !== barSel.i));
    setBarSel(null);
  }
  async function confirmBars() {
    if (!barDraft) return;
    setBarMsg(t('Saving…'));
    let hostToken: string | null = null;
    try { hostToken = localStorage.getItem(`unino_host_${roomId}`); } catch {}
    let supabaseToken: string | null = null;
    if (!hostToken && supabase) { try { const { data } = await supabase.auth.getSession(); supabaseToken = data.session?.access_token ?? null; } catch {} }
    try {
      const res = await fetch(backendUrl(`/omr/${roomId}/measures`), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostToken, supabaseToken, pages: barDraft }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setBarMsg(t(data.error || 'Could not save.')); return; }
      setBarDraft(null); setBarSel(null); setBarMsg('');
      addToast(t('{n} bars confirmed', { n: data.measureCount }));
    } catch { setBarMsg(t('Could not reach our server. Check your connection.')); }
  }
  const barDraftCount = barDraft ? barDraft.reduce((s, pg) => s + pg.measures.length, 0) : 0;

  // Playback of the recognized score: the bar being played (local to this device).
  const [playingBar, setPlayingBar] = useState<number | null>(null);
  // Playback: "click the score to play" mode, the bar picked there, and the looped bars
  const [playPick, setPlayPick] = useState(false);
  const [pickedBar, setPickedBar] = useState<{ n: number; shift: boolean; nonce: number } | null>(null);
  const [loopBars, setLoopBars] = useState<{ from: number; to: number } | null>(null);
  const lastPlayedLineRef = useRef<string>('');
  // Keep the played bar on screen: scroll when playback moves to a new line of music (or page).
  // After scrolling or turning the page by hand the score stays where the person looks. The page goes
  // along again when the music reaches the part on screen, or when they press Play or "Back to the music".
  const lookedAwayRef = useRef(false);
  const [lookedAway, setLookedAway] = useState(false);
  function lookAway() { lookedAwayRef.current = true; if (!lookedAway) setLookedAway(true); }
  function followPlay() { lookedAwayRef.current = false; setLookedAway(false); lastPlayedLineRef.current = ''; }
  const omrPages = () => omrStateRef.current?.pages ?? [];
  function barOnScreen(n: number): boolean {
    const p = omrPages().find(pg => pg.measures.some(m => m.n === n));
    const m = p?.measures.find(mm => mm.n === n);
    const r = p && document.querySelector(`[data-page-index="${p.page}"] .score-paper`)?.getBoundingClientRect();
    if (!m || !r) return false;
    const mid = r.top + (m.y + m.h / 2) * r.height;
    return mid > 60 && mid < window.innerHeight - 60;
  }
  // Where Play starts after looking elsewhere: the same bar if it is still in view, else the first
  // bar on the page being looked at (or the next page with music, after a title page).
  function startNear(bar: number): number {
    if (!lookedAwayRef.current || barOnScreen(bar)) return bar;
    const pg = omrPages().filter(p => p.page >= currentPage && p.measures.length).sort((a, b) => a.page - b.page)[0];
    return pg ? Math.min(...pg.measures.map(m => m.n)) : bar;
  }
  function backToMusic() { const n = playingBar; followPlay(); if (n != null) keepBarInView(n); }
  function keepBarInView(n: number) {
    if (lookedAwayRef.current) { if (barOnScreen(n)) followPlay(); else return; }
    for (const p of omrStateRef.current?.pages ?? []) {
      const m = p.measures.find(mm => mm.n === n);
      if (!m) continue;
      const line = `${p.page}:${m.y.toFixed(3)}`;
      if (line !== lastPlayedLineRef.current) { lastPlayedLineRef.current = line; jumpToMeasureLocal(n); }
      return;
    }
  }
  // Out-of-tune notes found by "Follow me" become small marks above their bars (one undo step).
  function markOffNotes(list: { bar: number; midi: number; cents: number }[]) {
    const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
    const byBar = new Map<number, string[]>();
    for (const o of list) {
      const label = `${NAMES[o.midi % 12]} ${o.cents > 0 ? '↑+' : '↓'}${o.cents}¢`;
      const arr = byBar.get(o.bar) ?? [];
      if (!arr.includes(label)) arr.push(label);
      byBar.set(o.bar, arr);
    }
    beginHistoryBatch();
    for (const [bar, labels] of byBar) {
      for (const pg of omrStateRef.current?.pages ?? []) {
        const m = pg.measures.find(mm => mm.n === bar);
        if (!m) continue;
        handleAnnotationAdd({
          id: uid(), type: 'text', page: pg.page,
          x: m.x + 0.005, y: Math.max(0.02, m.y - 0.004), text: labels.slice(0, 3).join('  '),
          color: myPersonColor ?? '#f97316', fontSize: 0.018, bold: true,
        });
        break;
      }
    }
    endHistoryBatch();
  }
  // AI marks: text above each bar (stacked when a bar gets several), hard bars lightly highlighted.
  function placeAiMarks(marks: { bar: number; kind: string; text: string }[]) {
    const perBar = new Map<number, number>();
    beginHistoryBatch();
    for (const mk of marks) {
      for (const pg of omrStateRef.current?.pages ?? []) {
        const m = pg.measures.find(mm => mm.n === mk.bar);
        if (!m) continue;
        const k = perBar.get(mk.bar) ?? 0;
        perBar.set(mk.bar, k + 1);
        handleAnnotationAdd({
          id: uid(), type: 'text', page: pg.page,
          x: m.x + 0.005, y: Math.max(0.02, m.y - 0.004 - k * 0.02), text: '✦ ' + mk.text,
          color: myPersonColor ?? '#8b5cf6', fontSize: 0.016, bold: k === 0,
        });
        if (mk.kind === 'difficult' && k === 0) {
          handleAnnotationAdd({ id: uid(), type: 'highlight', page: pg.page, x: m.x, y: m.y, w: m.w, h: m.h, color: '#c4b5fd' });
        }
        break;
      }
    }
    endHistoryBatch();
    setActiveTool('select'); // ready to be moved, recoloured or deleted
    addToast(t('Tap an AI mark to move it, change its color or delete it.'));
  }
  const [imslpSource, setImslpSource] = useState<{ pageUrl: string; fileUrl: string } | null>(null);

  // Nicknames
  const [nickname, setNickname] = useState('');
  const [nicknameMap, setNicknameMap] = useState<Record<string, string>>({});
  // Synced playback: the teacher's player state (students) and how to send it (teacher)
  // The playback bar can be tucked away (remembered on this device)
  const [playbarHidden, setPlaybarHidden] = useState(false);
  useEffect(() => { try { if (localStorage.getItem('unino_playbar_hidden') === '1') setPlaybarHidden(true); } catch {} }, []); // eslint-disable-line react-hooks/set-state-in-effect
  const togglePlaybarHidden = () => setPlaybarHidden(h => { try { localStorage.setItem('unino_playbar_hidden', h ? '0' : '1'); } catch {} return !h; });
  const [playbackSync, setPlaybackSync] = useState<{ playing: boolean; t: number; tempo: number; on: boolean; received: number } | null>(null);
  // Host only: who is in the room right now (names), from the server
  const [members, setMembers] = useState<{ id: string; name: string; host: boolean; coHost?: boolean; following?: boolean; hand?: boolean }[]>([]);
  const [isCoHost, setIsCoHost] = useState(false);
  const [showNicknameModal, setShowNicknameModal] = useState(false);
  const [nicknameModalDefault, setNicknameModalDefault] = useState('');
  const [pendingRoomId, setPendingRoomId] = useState<string | null>(null);

  // Raise-hand panel
  const [showHandsPanel, setShowHandsPanel] = useState(false);
  const [handSoundMuted, setHandSoundMuted] = useState(() => {
    try { return localStorage.getItem('unino_hand_muted') === '1'; } catch { return false; }
  });

  // Single shared mic stream — active only when tuner or live pitch is open
  // Entering a room, the tuner is set to the instrument chosen in Settings
  useEffect(() => {
    const mine = stage === 'room' ? savedInstrument() : null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the saved choice is only known in the browser
    if (mine) setPitchInstrument(mine.tuner);
  }, [stage]);
  const { reading: pitchReading, error: pitchError } = usePitch(
    stage === 'room' && (tunerOpen || pitchLiveOpen),
    pitchInstrument,
    pitchA4Ref,
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- answer to an error from the microphone
    if (pitchError && inWeChat()) setBrowserTip('mic');
  }, [pitchError]);

  // Throttled pitch share: emit at most 20/sec when sharing is on
  const lastPitchEmitRef = useRef(0);
  useEffect(() => {
    if (!pitchShareEnabled || !pitchReading?.active || !roomId) return;
    const now = Date.now();
    if (now - lastPitchEmitRef.current < 50) return;
    lastPitchEmitRef.current = now;
    const senderName =
      (user?.user_metadata?.full_name as string | undefined)?.trim() ||
      publicName(user) || 'Guest';
    socket.emit('pitch-update', {
      roomId,
      senderName,
      note: `${pitchReading.note}${pitchReading.octave}`,
      cents: pitchReading.cents,
      freq: pitchReading.freq,
      midi: pitchReading.midi,
      timestamp: now,
    });
  }, [pitchReading, pitchShareEnabled, roomId]);

  const roomIdRef = useRef<string | null>(null);
  useEffect(() => { roomIdRef.current = roomId; }, [roomId]);
  const nicknameRef = useRef('');
  useEffect(() => { nicknameRef.current = nickname; }, [nickname]);
  const isHostRef = useRef(false);
  useEffect(() => { isHostRef.current = isHost; }, [isHost]);
  const handSoundMutedRef = useRef(handSoundMuted);
  useEffect(() => { handSoundMutedRef.current = handSoundMuted; }, [handSoundMuted]);
  const nicknameMapRef = useRef<Record<string, string>>({});
  useEffect(() => { nicknameMapRef.current = nicknameMap; }, [nicknameMap]);

  // Persist bookmarks to localStorage whenever they change
  useEffect(() => {
    if (!roomId) return;
    localStorage.setItem(`unino_bookmarks_${roomId}`, JSON.stringify(bookmarks));
  }, [bookmarks, roomId]);

  // Load saved layer visibility when entering a room
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/load layer visibility when the room changes
    if (!roomId) { setHiddenOwners(new Set()); return; }
    try {
      const saved = localStorage.getItem(`unino_layers_${roomId}`);
      setHiddenOwners(saved ? new Set(JSON.parse(saved)) : new Set());
    } catch { setHiddenOwners(new Set()); }
  }, [roomId]);

  // Persist layer visibility whenever it changes
  useEffect(() => {
    if (!roomId) return;
    try { localStorage.setItem(`unino_layers_${roomId}`, JSON.stringify([...hiddenOwners])); } catch {}
  }, [hiddenOwners, roomId]);

  // Scroll sync & presence
  const [scrollSyncEnabled, setScrollSyncEnabled] = useState(false);
  // ── Follow the teacher (students) ──
  // On: the student's view follows the teacher's page, scroll (when the teacher shares it)
  // and bar jumps. Scrolling by hand while the teacher shares scroll pauses following.
  // "Lead" (teacher's switch): every student must follow. Otherwise each student chooses.
  // (For the host, scrollSyncEnabled is that same switch.)
  const [lead, setLead] = useState(false);
  const leadRef = useRef(false);
  leadRef.current = lead;
  const [followTeacher, setFollowTeacher] = useState(false);
  const followRef = useRef(false);
  followRef.current = followTeacher || lead;
  // Where the teacher is, kept up to date even while not following, so "Follow" can jump back.
  const teacherPosRef = useRef<{ page: number; scroll: number | null; bar: number | null }>({ page: 0, scroll: null, bar: null });
  const [remoteScrollPosition, setRemoteScrollPosition] = useState<number | null>(null);
  const [participantCount, setParticipantCount] = useState(0);

  // Toolbar position
  const [savedToolbarPos, setToolbarPosState] = useState<ToolbarPos>('top');
  // Phones and iPad portrait always use the top bar; side bars are too wide for them.
  const isPhone = usePhone();
  const isNarrow = useNarrow();
  // Quiet mode (in a room): after a few seconds without touching anything the controls slide
  // away so the score is clear; any movement, tap, scroll or key brings them back at once.
  useEffect(() => {
    const root = document.documentElement;
    if (stage !== 'room') { root.classList.remove('ui-idle'); return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      root.classList.remove('ui-idle');
      clearTimeout(timer);
      timer = setTimeout(function hide() {
        // a guide is pointing at the controls: keep them on screen
        if (document.querySelector('[data-guide]')) { timer = setTimeout(hide, 1000); return; }
        root.classList.add('ui-idle');
      }, 3000);
    };
    const evs = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    evs.forEach(e => window.addEventListener(e, wake, { passive: true }));
    wake();
    return () => { clearTimeout(timer); evs.forEach(e => window.removeEventListener(e, wake)); root.classList.remove('ui-idle'); };
  }, [stage]);
  const toolbarPos: ToolbarPos = isNarrow ? 'top' : savedToolbarPos;
  // Simple mode (the default): a lesson starts with the everyday tools only. Remembered on this device.
  const [simple, setSimple] = useState(true);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the saved choice is only known in the browser
  useEffect(() => { try { if (localStorage.getItem('unino_all_tools') === '1') setSimple(false); } catch {} }, []);
  const simpleOn = simple && toolbarPos === 'top';
  function toggleSimple() {
    try { localStorage.setItem('unino_all_tools', simple ? '1' : '0'); } catch {}
    setSimple(!simple);
  }
  useEffect(() => {
    const saved = localStorage.getItem(POS_KEY) as ToolbarPos | null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load saved settings after mount (localStorage is not available during server render)
    if (saved === 'top' || saved === 'left' || saved === 'right') setToolbarPosState(saved);
  }, []);

  // ── Theme ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    const saved = localStorage.getItem('unino_theme') as Theme | null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load saved settings after mount (localStorage is not available during server render)
    if (saved === 'auto' || saved === 'dark' || saved === 'light') setThemeState(saved);
  }, []);

  function applyThemeSetting(t: Theme) {
    const effective = t === 'auto'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : t;
    document.documentElement.setAttribute('data-theme', effective);
    applyAccent(savedAccent()); // light and dark use different shades of the theme colour
  }

  useEffect(() => {
    applyThemeSetting(theme);
    localStorage.setItem('unino_theme', theme);
  }, [theme]);

  // Real-time system preference updates when in auto mode
  useEffect(() => {
    if (theme !== 'auto') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => {
      document.documentElement.setAttribute('data-theme', e.matches ? 'dark' : 'light');
      applyAccent(savedAccent());
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [theme]);

  function setTheme(t: Theme) { setThemeState(t); }

  // ── Auth ──────────────────────────────────────────────────────────────────
  const [user, setUser] = useState<User | null>(null);

  // ── New-user tutorial (after the first sign-in): home → practice room → done ──
  // Stored per account on this device: unset = not started, 'room' = in the practice room, 'done'.
  const [tutorial, setTutorial] = useState<'home' | 'room' | null>(null);
  const tutorialKey = (uid: string) => `unino_tutorial_${uid}`;
  // Signed out, the tutorial only runs when asked for (?tour=1), and is remembered for this device.
  function saveTutorial(v: 'room' | 'done') {
    try { localStorage.setItem(tutorialKey(user?.id ?? 'device'), v); } catch {}
  }
  useEffect(() => {
    let v: string | null = null;
    try { v = localStorage.getItem(tutorialKey(user?.id ?? 'device')); } catch {}
    const asked = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tour') === '1';
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follows sign-in state and the ?tour=1 link
    if (asked) { setTutorial('home'); return; }
    if (!user) { setTutorial(v === 'room' ? 'room' : null); return; }
    setTutorial(v === 'done' ? null : v === 'room' ? 'room' : 'home');
  }, [user]);
  function endTutorial() { saveTutorial('done'); setTutorial(null); }
  async function openPracticeRoom() {
    let supabaseToken: string | null = null;
    if (supabase) { try { const { data } = await supabase.auth.getSession(); supabaseToken = data.session?.access_token ?? null; } catch {} }
    try {
      const res = await fetch(backendUrl('/demo-room'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: myClientId, supabaseToken }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      try { localStorage.setItem(`unino_host_${data.roomId}`, data.hostToken); localStorage.setItem('unino_guide_done', '1'); } catch {}
      saveTutorial('room');
      setTutorial('room');
      joinRoom(data.roomId);
    } catch { alert(t('Could not open the practice score. Try again.')); }
  }
  // Counts my marks, so the "draw a line" step knows when I did it.
  const myMarksRef = useRef(0);
  useEffect(() => { myMarksRef.current = annotations.filter(a => a.ownerId === myClientId).length; });
  const drawStartRef = useRef<number | null>(null);
  // On a phone a lesson starts with the arrow, so one finger moves the score; tap the pen to write.
  // (The tutorial's first step is drawing, so there the pen is ready.)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the screen size is only known in the browser
    if (stage === 'room' && window.innerWidth < 768) setActiveTool(tutorial === 'room' ? 'pen' : 'select');
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps
  const homeTutorialSteps: TourStep[] = [
    { title: t('Welcome to Unino'), body: t('In about a minute we’ll walk through a lesson together on a practice score: draw, write, share with a student, turn pages.') },
    { target: 'upload', title: t('Lessons start with a score'), hideBack: false,
      body: t('Later you’ll upload your own PDF here. For now, try everything on a practice score. Nothing you do there matters.'),
      action: { label: t('Open practice score'), run: openPracticeRoom } },
  ];
  // What the "try it" steps look at (their checks run outside rendering)
  const tourNowRef = useRef({ page: 0, picked: false, playing: false, undos: 0 });
  useEffect(() => { tourNowRef.current = { page: currentPage, picked: !!selectedAnn, playing: playingBar != null, undos: undoStack.length }; });
  const tourFromRef = useRef<Record<string, number>>({});
  const since = (key: string, now: number) => (tourFromRef.current[key] ??= now);
  const roomTutorialSteps: TourStep[] = [
    { target: 'draw', title: t('Draw a line on the score'), hideBack: true,
      body: t('The pen is already selected. Circle a note or draw anywhere on the music.'),
      waitFor: () => { if (drawStartRef.current == null) drawStartRef.current = myMarksRef.current; return myMarksRef.current > drawStartRef.current; },
      doneText: t('Nice! A student in this room sees that the moment you draw it.') },
    { target: 'select', title: t('Change a mark'),
      body: t('Tap this arrow, then tap your line. You can move it, change its color or delete it.'),
      waitFor: () => tourNowRef.current.picked },
    { target: 'undo', title: t('Made a mistake?'),
      body: t('Tap here to take back the last step.'),
      waitFor: () => { const from = since('undo', tourNowRef.current.undos); return tourNowRef.current.undos < from; } },
    { target: 'nav', title: t('Turn the page'),
      body: t('Tap the arrow. Students who follow you turn with you. + and − zoom only your own view.'),
      waitFor: () => { const from = since('page', tourNowRef.current.page); return tourNowRef.current.page !== from; } },
    { target: 'play', title: t('Hear the score'),
      body: t('Tap play. Your own scores can be played too, after Unino has read them (about a minute a page).'),
      waitFor: () => tourNowRef.current.playing,
      doneText: t('That is the score, read by Unino.') },
    { target: 'share', title: t('Invite your student'),
      body: t('This copies a link. Your student opens it in a browser, no app and no account.') },
    { target: 'lead', title: t('Keep everyone together'),
      body: t('Switch this on and every student sees your page, scrolling and playback.') },
    { target: 'more', title: t('Everything else is here'),
      body: t('Symbols, arrows, tuner, metronome, chat and more. Tap again to put them away.') },
    { title: t('You’re ready to teach'),
      body: t('Next, upload a real score and send the link to a student.'),
      action: { label: t('Upload my own score'), run: () => { endTutorial(); goHomeRef.current(); } } },
  ];

  const [authLoading, setAuthLoading] = useState(true);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  // On a phone the open bar covers the page, so it starts closed
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the screen size is only known in the browser
  useEffect(() => { if (window.innerWidth < 768) setSidebarOpen(false); }, []);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
      setAuthLoading(false);
      if (session?.user) {
        fetchRecentSessions(session.user.id).then(setRecentSessions);
      }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      if (session?.user) {
        setShowAuthModal(false);
        fetchRecentSessions(session.user.id).then(setRecentSessions);
      } else {
        setRecentSessions([]);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  function getInitial() {
    const name = user?.user_metadata?.full_name as string | undefined;
    if (name) return name[0].toUpperCase();
    if (user?.email) return (publicName(user)[0] ?? '♪').toUpperCase();
    return '?';
  }

  async function handleSignOut() {
    setShowUserMenu(false);
    setAccountPanel(null);
    if (stage === 'room') goHome();
    await supabase.auth.signOut();
  }

  const owners = useMemo<LayerOwner[]>(() => {
    const seen = new Map<string, number>();
    for (const ann of annotations) {
      if (ann.ownerId && !seen.has(ann.ownerId)) seen.set(ann.ownerId, seen.size);
    }
    return Array.from(seen.entries()).map(([ownerId, idx]) => {
      const isMe = ownerId === myClientId;
      const label = nicknameMap[ownerId] || personNames[ownerId] || (isMe ? (nickname || 'You') : 'Guest');
      const color = (colorMode !== 'free' && personColors[ownerId]) || OWNER_COLORS[idx % OWNER_COLORS.length];
      return { ownerId, label, color, isMe };
    });
  }, [annotations, myClientId, nicknameMap, nickname, colorMode, personColors, personNames]);

  // Colors: every mark keeps the color it was drawn in. Only with "Host assigns" is a student's
  // pen locked to the color the host gave them; the host can always pick any color.
  const byPerson = colorMode === 'assigned';
  const myPersonColor = byPerson && !isHost ? personColors[myClientId] : undefined;
  const displayAnnotations = annotations;
  // People who have a color in this room (everyone who joined, plus anyone who drew).
  const colorPeople = useMemo(() => Object.entries(personColors).map(([cid, c]) => ({
    clientId: cid,
    color: c,
    label: nicknameMap[cid] || personNames[cid] || (cid === myClientId ? (nickname || 'You') : 'Guest'),
    isMe: cid === myClientId,
  })), [personColors, personNames, nicknameMap, myClientId, nickname]);
  function setPersonColor(clientId: string, c: string) {
    if (!roomId) return;
    setPersonColors(prev => ({ ...prev, [clientId]: c })); // show at once; the server confirms
    socket.emit('set-person-color', { roomId, clientId, color: c });
  }
  function setRoomColorMode(m: ColorMode) {
    if (!roomId || !isHost) return;
    socket.emit('set-color-mode', { roomId, mode: m });
  }

  // ── Shared helpers ────────────────────────────────────────────────────────
  function changeToolbarPos(p: ToolbarPos) {
    setToolbarPosState(p);
    localStorage.setItem(POS_KEY, p);
  }

  function addToast(msg: string, onClick?: () => void) {
    const id = uid();
    setToasts(prev => [...prev, { id, msg, onClick }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 3500);
  }

  function playChime() {
    if (handSoundMutedRef.current) return;
    try {
      const ctx = chimeCtx || (chimeCtx = new AudioContext());
      void ctx.resume();
      const t = ctx.currentTime;
      [523.25, 659.25].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, t + i * 0.14);
        gain.gain.linearRampToValueAtTime(0.15, t + i * 0.14 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.14 + 0.5);
        osc.start(t + i * 0.14);
        osc.stop(t + i * 0.14 + 0.5);
      });
    } catch {}
  }

  function maybeNotify(title: string, body: string) {
    try {
      if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') return;
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(title, { body, silent: true });
      }
    } catch {}
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync socket id if the socket connected before mount
    if (socket.connected) setMySocketId(socket.id!);
    socket.on('connect', async () => {
      setMySocketId(socket.id!);
      if (roomIdRef.current && nicknameRef.current) {
        const rid = roomIdRef.current;
        let storedHostToken: string | null = null;
        try { storedHostToken = localStorage.getItem(`unino_host_${rid}`); } catch {}
        // Signed-in hosts on another device have no stored token, so send the login too.
        let supabaseToken: string | null = null;
        if (!storedHostToken && supabase) {
          try { const { data } = await supabase.auth.getSession(); supabaseToken = data.session?.access_token ?? null; } catch {}
        }
        socket.emit('join-room', {
          roomId: rid,
          nickname: nicknameRef.current,
          clientId: myClientId,
          hostToken: storedHostToken,
          supabaseToken,
        });
        flushOfflineQueue(true);
      } else {
        flushOfflineQueue(false);
      }
    });

    const params = new URLSearchParams(window.location.search);
    const rid = params.get('room');
    const move = params.get('move');
    if (rid && move && inWeChat()) setMoving(rid);
    else if (rid && move) arriveFromWeChat(rid, move);
    else if (rid) joinRoom(rid);
    else if (params.get('invite')) setInvite(params.get('invite'));
    requestAnimationFrame(() => { delete document.documentElement.dataset.invite; }); // see layout.tsx

    socket.on('load-shapes', (existing: any[]) => {
      const seen = new Set<string>();
      const fromServer = existing.filter(a => seen.has(a.id) ? false : seen.add(a.id) && true);
      // Keep drawings made while offline; they are being re-sent right now.
      const pending = new Set(pendingShapeIds); // copy: React runs the update later
      pendingShapeIds.clear();
      setAnnotations(prev => [...fromServer, ...prev.filter(a => pending.has(a.id) && !seen.has(a.id))]);
    });
    socket.on('new-shape', (shape: any) =>
      setAnnotations(prev => prev.some(a => a.id === shape.id) ? prev : [...prev, shape]));
    socket.on('clear', () => setAnnotations([]));
    socket.on('delete-shape', (id) => setAnnotations(prev => prev.filter(a => a.id !== id)));
    socket.on('update-shape', ({ id, changes }: { id: string; changes: any }) =>
      setAnnotations(prev => prev.map(a => a.id === id ? { ...a, ...changes } : a)));
    socket.on('undo', (id: string) => setAnnotations(prev => prev.filter(a => a.id !== id)));

    socket.on('play-order', ({ order }: { order: number[] | null }) => {
      setPlayOrder(Array.isArray(order) && order.length ? order : null);
      setPlayPos(0);
    });
    socket.on('score-replaced', ({ pdfUrl: newUrl, shapes }: { pdfUrl: string; shapes: any[] }) => {
      // Page numbers changed: load the new PDF and the moved annotations, and start fresh history.
      setPdfUrl(resolvePdfUrl(newUrl));
      setAnnotations(shapes || []);
      setUndoStack([]);
      setRedoStack([]);
      setCurrentPage(0);
      addToast(tRef.current('The score was rearranged'));
    });
    socket.on('room-deleted', () => {
      addToast(tRef.current('The host deleted this room.'));
      goHomeRef.current();
    });
    socket.on('room-info', ({ isHost: h, raisedHands: rh, currentPage: cp, lead: ld }: {
      isHost: boolean; raisedHands: string[]; currentPage: number; lead?: boolean;
    }) => {
      setIsHost(h);
      setRaisedHands(rh ?? []);
      setCurrentPage(cp ?? 0);
      teacherPosRef.current = { page: cp ?? 0, scroll: null, bar: null };
      setFollowTeacher(false);
      setLead(!!ld); leadRef.current = !!ld;
      if (h) setScrollSyncEnabled(!!ld);
    });
    socket.on('lead', ({ on }: { on: boolean }) => {
      setLead(on); leadRef.current = on;
      if (isHostRef.current) { setScrollSyncEnabled(on); return; }
      if (on) { resumeFollowingRef.current(); addToast(tRef.current('The teacher is leading: you follow their page, scrolling and playback')); }
      else addToast(tRef.current('The teacher stopped leading. You can follow or look around on your own.'));
    });

    socket.on('page-changed', (page: number) => {
      teacherPosRef.current = { ...teacherPosRef.current, page, bar: null };
      if (followRef.current) setCurrentPage(page);
    });

    socket.on('omr-state', (s: OmrState) => setOmrState(s));
    socket.on('measure-highlight', ({ n }: { n: number | null }) =>
      setOmrState(prev => prev ? { ...prev, highlightedMeasure: n } : prev));
    socket.on('measure-jump', ({ n }: { n: number }) => {
      teacherPosRef.current = { ...teacherPosRef.current, bar: n };
      if (followRef.current) jumpToMeasureLocal(n);
    });

    socket.on('laser-move', ({ socketId, x, y, page }: {
      socketId: string; x: number; y: number; page: number;
    }) => {
      setRemoteLasers(prev => [
        ...prev.filter(l => l.socketId !== socketId),
        { socketId, x, y, page },
      ]);
    });
    socket.on('laser-stop', ({ socketId }: { socketId: string }) => {
      setRemoteLasers(prev => prev.filter(l => l.socketId !== socketId));
    });

    socket.on('raise-hand', ({ socketId, nickname: raiserNick }: { socketId: string; nickname?: string }) => {
      setRaisedHands(prev => prev.includes(socketId) ? prev : [...prev, socketId]);
      if (socketId !== socket.id && isHostRef.current) {
        const displayName = raiserNick || nicknameMapRef.current[socketId] || 'Someone';
        addToast(tRef.current('{name} raised a hand', { name: displayName }), () => setShowHandsPanel(true));
        playChime();
        maybeNotify(tRef.current('Hand raised'), tRef.current('{name} wants to speak', { name: displayName }));
      }
    });
    socket.on('lower-hand', ({ socketId }: { socketId: string }) => {
      setRaisedHands(prev => prev.filter(id => id !== socketId));
      // If the host dismissed our hand, sync local state.
      if (socketId === socket.id) setHandRaised(false);
    });

    socket.on('nickname-assigned', ({ nickname: n }: { nickname: string }) => {
      setNickname(n);
      nicknameRef.current = n;
      try { localStorage.setItem('unino_nickname', n); } catch {}
    });
    socket.on('nickname-map', (map: Record<string, string>) => {
      setNicknameMap(map);
      nicknameMapRef.current = map;
    });
    socket.on('member-joined', ({ socketId, clientId: cid, nickname: n }: { socketId: string; clientId?: string; nickname: string }) => {
      setNicknameMap(prev => {
        const next = { ...prev, [socketId]: n };
        if (cid) next[cid] = n;
        nicknameMapRef.current = next;
        return next;
      });
    });
    socket.on('member-left', ({ socketId }: { socketId: string }) => {
      // Keep the clientId entry — it's stable and needed for annotation ownership labels
      setNicknameMap(prev => { const next = { ...prev }; delete next[socketId]; nicknameMapRef.current = next; return next; });
    });
    socket.on('name-changed', ({ socketId, clientId: cid, nickname: n }: { socketId: string; clientId?: string; nickname: string }) => {
      setNicknameMap(prev => {
        const next = { ...prev, [socketId]: n };
        if (cid) next[cid] = n;
        nicknameMapRef.current = next;
        return next;
      });
    });
    socket.on('person-colors', ({ mode, colors, names }: { mode: ColorMode; colors: Record<string, string>; names?: Record<string, string> }) => {
      setColorMode(mode === 'assigned' || mode === 'self' ? mode : 'free');
      setPersonColors(colors || {});
      setPersonNames(names || {});
    });
    // Another host gave or took back control, or handed the room to someone else.
    socket.on('host-status', ({ isHost: h, coHost, by, transferred, to }: { isHost: boolean; coHost?: boolean; by?: string; transferred?: boolean; to?: string }) => {
      setIsHost(h);
      setIsCoHost(!!coHost);
      if (transferred) {
        if (roomIdRef.current) { try { localStorage.removeItem(`unino_host_${roomIdRef.current}`); } catch {} }
        addToast(tRef.current('You handed this room to {name}', { name: to || '' }));
      } else addToast(h ? tRef.current('{name} gave you control of the lesson', { name: by || '' }) : tRef.current('The host took back control'));
    });
    socket.on('host-claimed', ({ hostToken }: { hostToken: string }) => {
      setIsCoHost(false);
      if (roomIdRef.current) {
        try { localStorage.setItem(`unino_host_${roomIdRef.current}`, hostToken); } catch {}
      }
      setIsHost(true);
      addToast(tRef.current('You are now the host of this room'));
    });

    socket.on('scroll-sync', (ratio: number | null) => {
      teacherPosRef.current = { ...teacherPosRef.current, scroll: ratio, bar: null };
      if (followRef.current) setRemoteScrollPosition(ratio);
    });
    socket.on('room-members-count', (count: number) => setParticipantCount(count));
    socket.on('playback-sync', (msg: { playing: boolean; t: number; tempo: number; on: boolean; at?: number }) => {
      // how long ago the teacher read this position (network delay included), from the shared clock
      const ago = typeof msg.at === 'number' ? Math.min(3000, Math.max(0, serverNow() - msg.at)) : 0;
      setPlaybackSync({ ...msg, received: performance.now() - ago });
    });
    socket.on('room-members', (list: { id: string; name: string; host: boolean }[]) => setMembers(Array.isArray(list) ? list : []));
    socket.on('metronome-update', (state: MetronomeState) => setRemoteMetronomeState(state));

    socket.on('chat-history', (history: ChatMessage[]) => {
      setChatMessages(history);
      setChatUnread(0);
    });
    socket.on('chat-message', (msg: ChatMessage) => {
      // Skip own messages — they're shown optimistically in handleSendChat
      if (msg.senderId === socket.id) return;
      setChatMessages(prev => [...prev, msg]);
      if (!chatOpenRef.current) {
        setChatUnread(prev => prev + 1);
      }
    });

    socket.on('bookmark-add', ({ page }: { page: number }) => {
      setBookmarks(prev => prev.includes(page) ? prev : [...prev, page].sort((a, b) => a - b));
    });
    socket.on('bookmark-remove', ({ page }: { page: number }) => {
      setBookmarks(prev => prev.filter(p => p !== page));
    });

    socket.on('pitch-update', (entry: RemotePitchEntry) => {
      setRemotePitches(prev => ({ ...prev, [entry.senderId]: { ...entry, updatedAt: Date.now() } }));
      // Auto-expire sender after 3s of silence
      clearTimeout(remotePitchTimers.current[entry.senderId]);
      remotePitchTimers.current[entry.senderId] = setTimeout(() => {
        setRemotePitches(prev => {
          const next = { ...prev };
          delete next[entry.senderId];
          return next;
        });
      }, 3000);
    });

    return () => {
      socket.off('connect');
      socket.off('load-shapes'); socket.off('new-shape'); socket.off('clear');
      socket.off('delete-shape'); socket.off('update-shape'); socket.off('undo');
      socket.off('room-info'); socket.off('page-changed');
      socket.off('laser-move'); socket.off('laser-stop');
      socket.off('raise-hand'); socket.off('lower-hand');
      socket.off('nickname-assigned'); socket.off('nickname-map');
      socket.off('member-joined'); socket.off('member-left'); socket.off('name-changed');
      socket.off('host-claimed'); socket.off('host-status'); socket.off('person-colors'); socket.off('room-deleted'); socket.off('play-order'); socket.off('score-replaced');
      socket.off('scroll-sync'); socket.off('lead'); socket.off('room-members-count');
      socket.off('metronome-update');
      socket.off('chat-history'); socket.off('chat-message');
      socket.off('bookmark-add'); socket.off('bookmark-remove');
      socket.off('pitch-update');
      socket.off('omr-state'); socket.off('measure-highlight'); socket.off('measure-jump');
    };
  }, []);

  function getNicknameDefault() {
    try { const s = localStorage.getItem('unino_nickname'); if (s) return s; } catch {}
    const firstName = ((user?.user_metadata?.full_name as string) || '').split(' ')[0] || '';
    return firstName || publicName(user) || '';
  }

  // A lesson moves from WeChat to the phone's browser: this page is loaded anew with a one-time code
  // in its address, because WeChat's “Open in browser” passes on nothing but the address.
  async function moveToBrowser() {
    if (!roomId) return;
    try {
      const hostToken = localStorage.getItem(`unino_host_${roomId}`);
      const res = await fetch(backendUrl(`/room/${roomId}/move`), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hostToken, name: nickname }),
      });
      if (!res.ok) throw new Error();
      const { code } = await res.json();
      window.location.assign(`/?room=${roomId}&move=${code}`);
    } catch { addToast(t('Could not reach Unino')); }
  }
  async function arriveFromWeChat(rid: string, code: string) {
    let known = false;
    try {
      const res = await fetch(backendUrl(`/move/${encodeURIComponent(code)}`), { method: 'POST' });
      if (res.ok) {
        const m = await res.json();
        localStorage.setItem(`unino_host_${m.roomId}`, m.hostToken);
        if (m.name) localStorage.setItem('unino_nickname', m.name);
        localStorage.setItem('unino_guide_done', '1');
        known = true;
      } else known = !!localStorage.getItem(`unino_host_${rid}`); // the page was opened a second time
    } catch {}
    joinRoom(rid, undefined, known);
  }

  // resume = back to a lesson this person was just in: straight in, under the same name
  async function joinRoom(rid: string, atPage?: number, resume = false) {
    const match = rid.match(/room=([a-f0-9-]{36})/);
    const cleanId = match ? match[1] : rid.trim();
    setLoading(true);
    setOpening({ rid: cleanId, atPage, status: 'loading' });
    try {
      // Far from the server a request can get lost: try up to three times before giving up.
      let res: Response | null = null;
      for (let i = 0; !res; i++) {
        try {
          res = await fetch(backendUrl(`/room/${encodeURIComponent(cleanId)}`), { signal: AbortSignal.timeout(12000) });
        } catch (err) {
          if (i >= 2) throw err;
          setOpening({ rid: cleanId, atPage, status: 'slow' });
          await new Promise(r => setTimeout(r, 1000 * (i + 1)));
        }
      }
      if (res.status === 404) dropLastRoom(cleanId);
      if (!res.ok) { setOpening({ rid: cleanId, atPage, status: res.status === 404 ? 'missing' : 'failed' }); setLoading(false); return; }
      const data = await res.json();
      const sn = data.scoreName || 'Untitled Score';
      setScoreName(sn);
      setPdfUrl(resolvePdfUrl(data.pdfUrl));
      setCurrentPage(atPage ?? data.currentPage ?? 0);
      setImslpSource(data.imslpSource ?? null);
      setRoomId(cleanId);
      roomIdRef.current = cleanId;
      const savedBM = localStorage.getItem(`unino_bookmarks_${cleanId}`);
      setBookmarks(savedBM ? JSON.parse(savedBM) : []);
      setStage('room');
      window.history.pushState({}, '', `?room=${cleanId}`);
      let savedName = '';
      if (resume) { try { savedName = localStorage.getItem('unino_nickname') ?? ''; } catch {} }
      if (savedName) {
        enterRoom(cleanId, savedName, sn);
      } else {
        setPendingRoomId(cleanId);
        setNicknameModalDefault(getNicknameDefault());
        setShowNicknameModal(true);
      }
      setOpening(null);
    } catch { setOpening({ rid: cleanId, atPage, status: 'failed' }); }
    setLoading(false);
  }

  // One PDF, or any number of photos (they become the pages of one score).
  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    const input = e.target;
    const fail = (message: string) => {
      setUploadError(message);
      setLoading(false);
      setUploadPct(null);
      input.value = '';
    };
    setUploadError('');
    setLoading(true);
    let file = files[0];
    if (files.every(isPhoto)) {
      try { file = await photosToPdf(files, t('Photo score')); }
      catch { return fail('This photo could not be opened. Try another one.'); }
    } else if (files.length > 1) {
      return fail('Choose one PDF, or only photos.');
    } else if (!(await looksLikePdf(file))) {
      return fail('Choose a PDF or photos of the score.');
    }
    // Same limit as the server (200 MB); checked here too so big files fail instantly.
    if (file.size > 200 * 1024 * 1024) return fail('This PDF is larger than 200 MB. Try a smaller file.');
    setUploadPct(0);
    try {
      // Never create a room without a PDF.
      const { url, scoreName: uploadedName } = await uploadPdf(backendUrl('/upload'), file, setUploadPct);
      const sn = uploadedName || file.name.replace(/\.pdf$/i, '').trim() || 'Untitled Score';
      let supabaseToken: string | null = null;
      if (user) {
        try { const { data } = await supabase.auth.getSession(); supabaseToken = data.session?.access_token ?? null; } catch {}
      }
      const res = await fetch(backendUrl('/create-room'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pdfUrl: url, scoreName: sn, creatorId: user?.id ?? null, clientId: myClientId, supabaseToken, colorMode: newRoomColorMode }),
      }).catch(() => { throw new Error('The upload stopped. Check your internet and try again.'); });
      const { roomId: rid, hostToken, error } = await res.json().catch(() => ({}));
      if (!res.ok || !rid) throw new Error(error || 'Upload failed. Try again.');
      setScoreName(sn);
      try { localStorage.setItem(`unino_host_${rid}`, hostToken); } catch {};
      setPdfUrl(resolvePdfUrl(url));
      setCurrentPage(0);
      setRoomId(rid);
      roomIdRef.current = rid;
      setBookmarks([]);
      setIsHost(true);
      setStage('room');
      window.history.pushState({}, '', `?room=${rid}`);
      setPendingRoomId(rid);
      setNicknameModalDefault(getNicknameDefault());
      setShowNicknameModal(true);
      setLoading(false);
      setUploadPct(null);
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Upload failed. Try again.');
    }
  }

  function handleIMSLPImport(data: { roomId: string; hostToken: string; pdfUrl: string; scoreName: string; imslpPageUrl?: string }) {
    try { localStorage.setItem(`unino_host_${data.roomId}`, data.hostToken); } catch {}
    setScoreName(data.scoreName);
    setPdfUrl(resolvePdfUrl(data.pdfUrl));
    setCurrentPage(0);
    setRoomId(data.roomId);
    roomIdRef.current = data.roomId;
    setBookmarks([]);
    setIsHost(true);
    setStage('room');
    if (data.imslpPageUrl) setImslpSource({ pageUrl: data.imslpPageUrl, fileUrl: data.imslpPageUrl });
    window.history.pushState({}, '', `?room=${data.roomId}`);
    setPendingRoomId(data.roomId);
    setNicknameModalDefault(getNicknameDefault());
    setShowNicknameModal(true);
  }

  async function confirmNickname(name: string) {
    const trimmed = name.trim().slice(0, 20);
    setShowNicknameModal(false);
    if (pendingRoomId) {
      setPendingRoomId(null);
      await enterRoom(pendingRoomId, trimmed, scoreName);
    } else if (roomId) {
      socket.emit('rename', { roomId, nickname: trimmed });
    }
  }

  async function enterRoom(rid: string, name: string, score: string) {
    setNicknameMap({});
    nicknameMapRef.current = {};

    let storedHostToken: string | null = null;
    try { storedHostToken = localStorage.getItem(`unino_host_${rid}`); } catch {}

    let supabaseToken: string | null = null;
    if (user) {
      try { const { data } = await supabase.auth.getSession(); supabaseToken = data.session?.access_token ?? null; } catch {}
    }

    socket.emit('join-room', { roomId: rid, nickname: name, clientId: myClientId, hostToken: storedHostToken, supabaseToken });
    if (user) {
      upsertSession(user.id, rid, score).then(() =>
        fetchRecentSessions(user.id).then(setRecentSessions),
      );
    } else {
      rememberRoom(rid, score); // signed in, My Scores and Recent do this
    }
  }

  function handleRename() {
    setNicknameModalDefault(nickname);
    setShowNicknameModal(true);
  }

  function handleToggleChat() {
    setChatOpen(prev => {
      if (!prev) setChatUnread(0); // clear badge when opening
      return !prev;
    });
  }

  function handleToggleThumbs() {
    setThumbsOpen(prev => !prev);
  }

  function handleToggleBookmark() {
    if (!roomId) return;
    const page = currentPage;
    const isBookmarked = bookmarks.includes(page);
    if (isBookmarked) {
      setBookmarks(prev => prev.filter(p => p !== page));
      socket.emit('bookmark-remove', { roomId, page });
    } else {
      setBookmarks(prev => [...prev, page].sort((a, b) => a - b));
      socket.emit('bookmark-add', { roomId, page });
    }
  }

  function handleSendChat(text: string) {
    if (!roomId) return;
    const senderName = nickname || (user?.user_metadata?.full_name as string | undefined)?.trim() || publicName(user) || 'Guest';
    // Optimistic: show own message immediately without waiting for server echo
    const optimisticMsg: ChatMessage = {
      id: `local-${Date.now()}-${Math.random()}`,
      senderId: socket.id ?? '',
      senderName,
      text,
      timestamp: new Date().toISOString(),
      isHost,
    };
    setChatMessages(prev => [...prev, optimisticMsg]);
    socket.emit('chat-message', { roomId, text, senderName });
  }

  // Refresh My Scores whenever the home page shows (or the signed-in account changes).
  useEffect(() => {
    if (stage !== 'home') return;
    let cancelled = false;
    fetchMyRooms().then(list => { if (!cancelled) setMyRooms(list); });
    return () => { cancelled = true; };
  }, [stage, user?.id]);

  // Homework: refreshed when the home page shows and whenever the person comes back to this tab.
  useEffect(() => {
    if (stage !== 'home' || !user?.id) return;
    let cancelled = false;
    const load = () => {
      if (document.visibilityState === 'visible') fetchStudio().then(s => { if (!cancelled) setStudio(s); }).catch(() => {});
    };
    load();
    document.addEventListener('visibilitychange', load);
    return () => { cancelled = true; document.removeEventListener('visibilitychange', load); setStudio(EMPTY_STUDIO); };
  }, [stage, user?.id]);
  function closeInvite() { setInvite(null); window.history.replaceState({}, '', '/'); }

  // Recent list: hide a room for me only.
  async function removeFromRecent(s: RecentSession) {
    setRecentSessions(prev => prev.filter(x => x.id !== s.id));
    await deleteSession(s.id);
  }
  // Delete a room for everyone (host only), then drop it from my lists.
  async function deleteRoomEverywhere(rid: string, name: string) {
    if (!window.confirm(t('Delete “{name}” for everyone? Its annotations and chat will be gone for good.', { name }))) return;
    try {
      await deleteRoomForEveryone(rid);
      forgetRoom(rid);
      addToast(t('Room deleted'));
    } catch (e) {
      addToast(t(e instanceof Error ? e.message : 'Could not delete the room.'));
    }
  }
  function dropLastRoom(rid: string) {
    forgetDeviceRoom(rid);
    setLastRooms(deviceRooms());
  }

  function forgetRoom(rid: string) {
    dropLastRoom(rid);
    setMyRooms(prev => prev.filter(r => r.roomId !== rid));
    setRecentSessions(prev => {
      prev.filter(x => x.room_id === rid).forEach(x => { deleteSession(x.id); });
      return prev.filter(x => x.room_id !== rid);
    });
  }
  const iHostRoom = (rid: string) => hasHostToken(rid) || myRooms.some(r => r.roomId === rid);

  const goHomeRef = useRef<() => void>(() => {});
  useEffect(() => { goHomeRef.current = goHome; });
  function goHome() {
    if (roomId) socket.emit('leave-room', roomId);
    setStage('home');
    setRoomId(null);
    setPdfUrl(null);
    setAnnotations([]);
    setUndoStack([]);
    setRedoStack([]);
    setIsHost(false);
    setHandRaised(false);
    setRaisedHands([]);
    setRemoteLasers([]);
    setCurrentPage(0);
    setNumPages(0);
    setScrollSyncEnabled(false);
    setRemoteScrollPosition(null);
    setParticipantCount(0);
    setScoreName('Untitled Score');
    setChatOpen(false);
    setChatMessages([]);
    setChatUnread(0);
    setThumbsOpen(false);
    setBookmarks([]);
    setLayersOpen(false);
    setHiddenOwners(new Set());
    setColorMode('free');
    setPersonColors({});
    setPersonNames({});
    setImslpSource(null);
    setShowHandsPanel(false);
    setNicknameMap({});
    nicknameMapRef.current = {};
    setPendingRoomId(null);
    setShowNicknameModal(false);
    setTunerOpen(false);
    setPitchLiveOpen(false);
    setPitchShareEnabled(false);
    setRemotePitches({});
    Object.values(remotePitchTimers.current).forEach(clearTimeout);
    remotePitchTimers.current = {};
    window.history.pushState({}, '', '/');
  }

  // The browser tab, and the card when a room is forwarded inside WeChat, show the score's name.
  useEffect(() => {
    if (stage !== 'room' || scoreName === 'Untitled Score') return;
    const before = document.title, want = `${scoreName} · UNINO`;
    const apply = () => { if (document.title !== want) document.title = want; };
    apply();
    const watch = new MutationObserver(apply); // Next.js puts its own title back after an address change
    watch.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => { watch.disconnect(); document.title = before; };
  }, [stage, scoreName]);

  // Share copies the score's name with the link, so the receiver sees what it is.
  function copyLink() {
    const link = `${window.location.origin}/?room=${roomId}`;
    copyText(scoreName !== 'Untitled Score' ? `${t('“{name}”', { name: scoreName })} ${link}` : link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function copyText(link: string) {
    // navigator.clipboard only exists on secure pages (https / localhost); on an iPad using the
    // home-network address, copy through a hidden text box instead.
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link).catch(() => {});
    else {
      const ta = document.createElement('textarea');
      ta.value = link; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch {}
      ta.remove();
    }
  }

  // ── Undo / redo ─────────────────────────────────────────────────────────
  function recordHistory(op: HistoryOp) {
    if (historyBatchRef.current) { historyBatchRef.current.push(op); return; }
    setUndoStack(prev => [...prev, [op]]);
    setRedoStack([]);
  }
  function beginHistoryBatch() { historyBatchRef.current = []; }

  // Cmd/Ctrl+Z = undo, Shift+Cmd/Ctrl+Z or Ctrl+Y = redo (not while typing in a field).
  const undoRedoRef = useRef({ undo: () => {}, redo: () => {} });
  undoRedoRef.current = { undo, redo };
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (!(e.metaKey || e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undoRedoRef.current.undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); undoRedoRef.current.redo(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  function endHistoryBatch() {
    const ops = historyBatchRef.current;
    historyBatchRef.current = null;
    if (ops && ops.length) {
      setUndoStack(prev => [...prev, ops]);
      setRedoStack([]);
    }
  }

  // Apply one change locally and on the server (used by undo and redo).
  function applyAdd(ann: any) {
    knownAnnotationsRef.current.set(ann.id, ann);
    setAnnotations(prev => prev.some(a => a.id === ann.id) ? prev : [...prev, ann]);
    socket.emit('new-shape', { roomId, shape: ann });
  }
  function applyDelete(id: string) {
    setAnnotations(prev => prev.filter(a => a.id !== id));
    socket.emit('delete-shape', { roomId, id });
  }
  function applyGeometry(id: string, changes: any) {
    setAnnotations(prev => prev.map(a => a.id === id ? { ...a, ...changes } : a));
    socket.emit('update-shape', { roomId, id, changes });
  }

  function undo() {
    const group = undoStack[undoStack.length - 1];
    if (!group) return;
    setUndoStack(prev => prev.slice(0, -1));
    // Reverse each change, last first.
    for (const op of [...group].reverse()) {
      if (op.kind === 'add') applyDelete(op.ann.id);
      else if (op.kind === 'delete') applyAdd(op.ann);
      else applyGeometry(op.id, op.before);
    }
    setRedoStack(prev => [...prev, group]);
  }

  function redo() {
    const group = redoStack[redoStack.length - 1];
    if (!group) return;
    setRedoStack(prev => prev.slice(0, -1));
    for (const op of group) {
      if (op.kind === 'add') applyAdd(op.ann);
      else if (op.kind === 'delete') applyDelete(op.ann.id);
      else applyGeometry(op.id, op.after);
    }
    setUndoStack(prev => [...prev, group]);
  }

  function handleAnnotationAdd(annotation: any) {
    const { _skipUndo, ...rest } = annotation;
    const withOwner = { ...rest, ownerId: rest.ownerId ?? myClientId };
    knownAnnotationsRef.current.set(withOwner.id, withOwner);
    setAnnotations(prev => prev.some(a => a.id === withOwner.id) ? prev : [...prev, withOwner]);
    // Pieces created by the eraser are recorded as part of the swipe's undo group.
    if (!_skipUndo || historyBatchRef.current) recordHistory({ kind: 'add', ann: withOwner });
    socket.emit('new-shape', { roomId, shape: withOwner });
    // If I drew while my layer is hidden, automatically un-hide it.
    if (hiddenOwners.has(myClientId)) {
      setHiddenOwners(prev => { const n = new Set(prev); n.delete(myClientId); return n; });
    }
  }

  function extractGeometry(a: any) {
    if (a.type === 'pen')       return { points: a.points };
    if (a.type === 'highlight' || a.type === 'symbol') return { x: a.x, y: a.y, w: a.w, h: a.h };
    if (a.type === 'ellipse')   return { cx: a.cx, cy: a.cy, rx: a.rx, ry: a.ry };
    if (a.type === 'line')      return { x1: a.x1, y1: a.y1, x2: a.x2, y2: a.y2 };
    if (a.type === 'text')      return { x: a.x, y: a.y, fontSize: a.fontSize };
    return {};
  }

  // What an update changed, as it was before (so undo can put text, style and color back).
  const STYLE_DEFAULTS: Record<string, unknown> = { bold: false, italic: false, font: 'sans', text: '' };
  function beforeValues(prev: any, changes: any) {
    const out: Record<string, unknown> = { ...extractGeometry(prev) };
    for (const k of Object.keys(changes)) out[k] = prev[k] ?? STYLE_DEFAULTS[k] ?? prev[k];
    return out;
  }

  function handleAnnotationUpdate(id: string, changes: any, final: boolean, prevAnnotation?: any) {
    socket.emit('update-shape', { roomId, id, changes });
    if (final) {
      setAnnotations(prev => prev.map(a => a.id === id ? { ...a, ...changes } : a));
      if (prevAnnotation) {
        recordHistory({ kind: 'update', id, before: beforeValues(prevAnnotation, changes), after: changes });
      }
    }
  }

  // Templates: stamp all marks of the chosen template at once, as one undo step.
  // The marks of the chosen template at (x, y), kept on the page. Used for the faded preview and for placing.
  function templateMarks(x: number, y: number) {
    const tp = TEMPLATES.find(tt => tt.id === activeTemplate) ?? TEMPLATES[0];
    return tp.build(x, y, myPersonColor ?? color, s => t(s)).map(m => {
      const clamped: Record<string, unknown> = { ...m };
      for (const k of ['x', 'y', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2']) {
        if (typeof clamped[k] === 'number') clamped[k] = Math.max(0.005, Math.min(0.97, clamped[k] as number));
      }
      return clamped;
    });
  }
  function stampTemplate(page: number, x: number, y: number) {
    beginHistoryBatch();
    for (const m of templateMarks(x, y)) handleAnnotationAdd({ ...m, id: uid(), page });
    endHistoryBatch();
  }

  // Text style buttons: set the style for new text, and restyle a selected text I may edit.
  function changeTextStyle(s: TextStyle) {
    setTextStyle(s);
    const a = selectedAnn;
    if (!a || a.type !== 'text' || !(isHost || a.ownerId === myClientId)) return;
    const changes: Record<string, unknown> = {};
    if (!!a.bold !== s.bold) changes.bold = s.bold;
    if (!!a.italic !== s.italic) changes.italic = s.italic;
    if ((a.font || 'sans') !== s.font) changes.font = s.font;
    if (Math.abs((a.fontSize || 0.03) - s.fontSize) > 1e-6) changes.fontSize = s.fontSize;
    if (Object.keys(changes).length) handleAnnotationUpdate(a.id, changes, true, a);
  }
  function changeColor(c: string) {
    setColor(c);
    const a = selectedAnn;
    if (!a || myPersonColor || !(isHost || a.ownerId === myClientId)) return;
    if ((a.type === 'text' || a.type === 'line') && a.color !== c) handleAnnotationUpdate(a.id, { color: c }, true, a);
  }
  // Selecting a text shows its style on the toolbar.
  function handleSelectionChange(a: any | null) {
    setSelectedAnn(a);
    if (a?.type === 'text') {
      setTextStyle({ bold: !!a.bold, italic: !!a.italic, font: a.font || 'sans', fontSize: a.fontSize || 0.03 });
    }
  }

  function handleAnnotationDelete(id: string) {
    // Prefer rendered state (current geometry); fall back to pieces added moments ago.
    const ann = annotations.find(a => a.id === id) ?? knownAnnotationsRef.current.get(id);
    if (ann && (isHost || ann.ownerId === myClientId)) recordHistory({ kind: 'delete', ann });
    setAnnotations(prev => prev.filter(a => a.id !== id));
    socket.emit('delete-shape', { roomId, id });
  }

  function clearAll() {
    // Only the host can wipe everything; students clear just their own marks (server enforces this too).
    if (hiddenOwners.size === 0 && isHost) {
      setAnnotations([]);
      setUndoStack([]);
      setRedoStack([]);
      socket.emit('clear', roomId);
    } else {
      // Only clear visible (non-hidden) annotations that this user has permission to delete.
      const toDelete = annotations.filter(a => !hiddenOwners.has(a.ownerId) && (isHost || a.ownerId === myClientId));
      toDelete.forEach(a => socket.emit('delete-shape', { roomId, id: a.id }));
      setAnnotations(prev => prev.filter(a => hiddenOwners.has(a.ownerId) || (!isHost && a.ownerId !== myClientId)));
      setUndoStack([]);
      setRedoStack([]);
    }
  }

  // Teacher: "Everyone follows me" on/off.
  function toggleScrollSync() {
    const next = !scrollSyncEnabled;
    setScrollSyncEnabled(next);
    socket.emit('set-lead', { roomId, on: next });
  }

  function toggleHand() {
    const next = !handRaised;
    setHandRaised(next);
    socket.emit(next ? 'raise-hand' : 'lower-hand', roomId);
  }

  function handleLaserMove(x: number, y: number, page: number) {
    socket.emit('laser-move', { roomId, x, y, page });
  }

  function handleLaserStop() {
    socket.emit('laser-stop', roomId);
  }

  function handleScrollPositionChange(ratio: number) {
    socket.emit('scroll-sync', { roomId, ratio });
  }

  // A student moving around on their own stops following, but only when it would otherwise
  // be overridden: hand-scrolling only matters while the teacher shares scroll position.
  function pauseFollowing(reason: 'scroll' | 'page') {
    if (isHost || !followRef.current || leadRef.current) return; // while the teacher leads, students stay with them
    if (reason === 'scroll' && teacherPosRef.current.scroll === null) return;
    followRef.current = false;
    setFollowTeacher(false);
  }

  // Follow again and jump straight to where the teacher is.
  function resumeFollowing() {
    followRef.current = true;
    setFollowTeacher(true);
    unlockAudio(); // this tap lets the teacher's playback sound here too
    const pos = teacherPosRef.current;
    if (pos.bar != null && jumpToMeasureLocal(pos.bar)) return;
    setCurrentPage(pos.page);
    if (pos.scroll !== null) {
      // Re-send the ratio even if unchanged, after the page scroll has started.
      setRemoteScrollPosition(null);
      setTimeout(() => setRemoteScrollPosition(pos.scroll), 450);
    }
  }

  const resumeFollowingRef = useRef(resumeFollowing);
  // eslint-disable-next-line react-hooks/refs -- socket handlers call the latest version
  resumeFollowingRef.current = resumeFollowing;
  // Tell the teacher whether this student follows (shown in the teacher's People list).
  useEffect(() => {
    if (!roomId || isHost) return;
    socket.emit('follow-state', { roomId, following: followTeacher || lead });
  }, [followTeacher, lead, roomId, isHost]);

  // Page arrows: follow the play order (repeats) when one is set, otherwise go to the next/previous page.
  function stepPage(dir: 1 | -1) {
    if (!playOrder) { handlePageChange(currentPage + dir); return; }
    // If the reader moved away, continue from the closest place in the order that shows this page.
    let pos = playPos;
    if (playOrder[pos] !== currentPage) {
      const found = playOrder.findIndex((p, i) => p === currentPage && i >= pos);
      pos = found >= 0 ? found : Math.max(0, playOrder.indexOf(currentPage));
    }
    const next = Math.max(0, Math.min(playOrder.length - 1, pos + dir));
    setPlayPos(next);
    handlePageChange(playOrder[next]);
  }

  function handlePageChange(page: number, fromScroll = false) {
    if (!fromScroll) { pauseFollowing('page'); lookAway(); }
    if (page < 0 || page >= numPages || page === currentPage) return;
    setCurrentPage(page);
    if (isHost) { // always sent: students who follow (or everyone while leading) go along
      socket.emit('change-page', { roomId, page });
    }
  }

  function setHighlightedMeasure(n: number | null) {
    setOmrState(prev => prev ? { ...prev, highlightedMeasure: n } : prev);
    socket.emit('measure-highlight', { roomId, n });
  }

  function handleMeasureClick(n: number) {
    setHighlightedMeasure(omrState?.highlightedMeasure === n ? null : n);
  }

  function handleMeasureJump(n: number): boolean {
    if (!jumpToMeasureLocal(n)) return false;
    if (isHost) socket.emit('measure-jump', { roomId, n });
    return true;
  }

  function handleMetronomeUpdate(state: MetronomeState) {
    socket.emit('metronome-update', { roomId, state });
  }

  async function handleExportPDF() {
    if (!pdfUrl) return;
    if (inWeChat()) { setBrowserTip('export'); return; } // its browser ignores downloads
    // Always show the modal so user can opt into "only visible layers" when layers are hidden.
    if (hiddenOwners.size > 0) {
      setShowExportModal(true);
      return;
    }
    if (typeof window !== 'undefined' && 'showSaveFilePicker' in window) {
      const suggested = buildSuggestedFilename(pdfUrl, scoreName) + '.pdf';
      try {
        await exportAnnotatedPDF(pdfUrl, displayAnnotations, suggested);
      } catch (err: any) {
        if (err?.name !== 'AbortError') addToast(t('Export failed'));
      }
    } else {
      setShowExportModal(true);
    }
  }

  async function handleExportConfirm(filename: string, onlyVisible: boolean) {
    setShowExportModal(false);
    if (!pdfUrl) return;
    const annsToExport = onlyVisible
      ? displayAnnotations.filter(a => !hiddenOwners.has(a.ownerId))
      : displayAnnotations;
    try {
      await exportAnnotatedPDF(pdfUrl, annsToExport, filename);
      addToast(t('Saved to Downloads folder'));
    } catch {
      addToast(t('Export failed'));
    }
  }

  if (moving) return <MoveScreen onStay={() => window.location.replace(`/?room=${moving}`)} />;

  if (stage === 'home' && opening) {
    return (
      <OpeningScreen opening={opening}
        onRetry={() => joinRoom(opening.rid, opening.atPage)}
        onHome={() => { setOpening(null); window.history.replaceState({}, '', '/'); }} />
    );
  }

  // ── HOME ──────────────────────────────────────────────────────────────────
  if (stage === 'home') {
    const guest = !user && !authLoading;
    const goToCard = (id: string) => {
      const card = document.getElementById(id);
      card?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      card?.querySelector<HTMLInputElement>('input[type="text"]')?.focus({ preventScroll: true });
    };
    const displayName =
      ((user?.user_metadata?.full_name as string) ?? '').split(' ')[0] ||
      publicName(user);

    return (
      <div className="unino-page uh-page min-h-screen flex" style={{ color: 'var(--t)' }}>
        {(user || myRooms.length > 0) && (
          <Sidebar
            open={sidebarOpen}
            onToggle={() => setSidebarOpen(o => !o)}
            myRooms={myRooms}
            pinned={pinned}
            onOpenRoom={joinRoom}
            onNewSession={() => sidebarUploadRef.current?.click()}
            onShowLibrary={openLibrary}
            linked={studio.students}
            onShowStudents={id => (user ? setStudentsPanel({ id }) : setShowAuthModal(true))}
            uploading={loading}
          />
        )}
        {sidebarOpen && <div className="sb-veil" onClick={() => setSidebarOpen(false)} />}
        <input ref={sidebarUploadRef} type="file" multiple accept={wechat ? undefined : '.pdf,application/pdf,image/*'} onChange={handleUpload} className="hidden" disabled={loading} />

        <div className="relative flex-1 flex flex-col overflow-hidden">
          <MovingBackground mark />
          <HomeHero
            title={user ? (displayName ? t('Welcome back, {name}', { name: displayName }) : t('Welcome back')) : t('Annotate Music')}
            highlight={user ? undefined : t('Together')}
            lead={guest && <IntroLead onStart={() => goToCard('start-card')} onJoin={() => goToCard('join-card')} onTry={openPracticeRoom} />}
            header={
          <header className="uh-head">
            <div className="flex items-center gap-2.5">
              <LogoMark size={40} draw alive />
              <span className="text-lg font-bold tracking-tight">Unino</span>
            </div>

            <div className="flex items-center gap-2">
            {!authLoading && (
              user ? (
                <div className="relative" ref={userMenuRef}>
                  <button
                    onClick={() => setShowUserMenu(o => !o)}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold text-white select-none unino-avatar-btn"
                  >
                    {getInitial()}
                  </button>

                  {showUserMenu && (
                    <div className="unino-modal absolute right-0 top-11 py-1.5 w-48 z-50"
                      style={{ backgroundColor: 'var(--modal-bg)', border: '1px solid var(--border-md)', borderRadius: 'var(--r-lg)', boxShadow: 'var(--shadow-lg)' }}>
                      <div className="px-4 py-2.5 mb-1" style={{ borderBottom: '1px solid var(--divider)' }}>
                        <p className="text-sm font-medium text-white truncate">
                          {(user.user_metadata?.full_name as string) || accountLabel(user)}
                        </p>
                        {user.user_metadata?.full_name && (
                          <p className="text-xs text-gray-500 truncate mt-0.5">{accountLabel(user)}</p>
                        )}
                      </div>
                      {([
                        { label: 'Profile',     tab: 'profile'  },
                        { label: 'My Sessions', tab: 'sessions' },
                        { label: 'Settings',    tab: 'settings' },
                      ] as { label: string; tab: PanelTab }[]).map(({ label, tab }) => (
                        <button key={label}
                          onClick={() => { setShowUserMenu(false); setAccountPanel(tab); }}
                          className="w-full text-left px-4 py-2 text-sm text-gray-300 hover:bg-white/5 hover:text-white transition-colors">
                          {t(label)}
                        </button>
                      ))}
                      <div className="mt-1 pt-1" style={{ borderTop: '1px solid var(--divider)' }}>
                        <button
                          onClick={handleSignOut}
                          className="w-full text-left px-4 py-2 text-sm text-red-400 hover:bg-white/5 transition-colors"
                        >
                          {t('Log out')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <>
                <GuestSettings />
                <button
                  onClick={() => setShowAuthModal(true)}
                  className="px-4 py-2 text-sm font-semibold unino-signin-btn"
                >
                  {t('Sign in')}
                </button>
                </>
              )
            )}
            </div>
          </header>
            }
          />

          {/* ── Main content ── */}
          <main className="relative z-10 flex flex-col items-center justify-center px-4 sm:px-6 pt-2 pb-16 text-center flex-1">

            {user && <MyHomework teachers={studio.teachers} onStudio={setStudio} onOpen={joinRoom} />}

            {/* Recent sessions — logged-in only. One slim line, so the lesson cards below stay in view:
                three lessons side by side on a computer, the latest one on a phone. */}
            {user && recentSessions.length > 0 && (
              <div className="mo-rise relative z-20 w-full max-w-[1072px] mb-4 text-left" style={{ ['--i' as string]: 1 }}>
                <div className="flex items-center justify-between mb-2 px-1">
                  <h3 className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--t2)' }}>{t('Recent')}</h3>
                  <div className="flex items-center gap-4 text-xs" style={{ color: 'var(--accent-fg)' }}>
                    {recentSessions.length > 1 && (
                      <button onClick={() => setShowAllSessions(s => !s)} aria-expanded={showAllSessions}
                        className={`py-1 hover:underline ${recentSessions.length <= 3 ? 'md:hidden' : ''}`}>
                        {showAllSessions ? t('Show less') : t('See all {n} →', { n: recentSessions.length })}
                      </button>
                    )}
                    <button onClick={() => openLibrary()} className="py-1 hover:underline">{t('My Scores')} →</button>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  {(showAllSessions ? recentSessions : recentSessions.slice(0, 3)).map((s, i) => (
                    <div key={s.id} className={`${i > 0 && !showAllSessions ? 'hidden md:flex' : 'flex'} items-center min-w-0 pr-1.5 unino-session-row`}
                      style={{ borderRadius: 'var(--r-lg)' }}>
                      <button onClick={() => joinRoom(s.room_id)} title={s.score_name} className="flex-1 min-w-0 pl-4 pr-1 py-2.5 text-left">
                        <span className="block text-sm font-medium truncate u-text">{s.score_name}</span>
                        <span className="block text-xs mt-0.5" style={{ color: 'var(--t3)' }}>{relativeTime(s.last_accessed, t)}</span>
                      </button>
                      <RowMenu items={[
                        { label: t('Remove from Recent'), onClick: () => removeFromRecent(s) },
                        ...(iHostRoom(s.room_id) ? [{ label: t('Delete room for everyone'), danger: true, onClick: () => deleteRoomEverywhere(s.room_id, s.score_name) }] : []),
                      ]} />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Not signed in: the way back into the last lessons */}
            {!user && lastRooms.length > 0 && (
              <div className="w-full max-w-[1072px] flex flex-col gap-2 mb-5">
                {lastRooms.map((r, i) => (
                  <div key={r.id} className="flex items-center" style={{ background: 'var(--modal-bg)', border: i === 0 ? '1.5px solid var(--accent-solid)' : '1px solid var(--border)', borderRadius: 'var(--r-lg)' }}>
                    <button onClick={() => joinRoom(r.id, undefined, true)} disabled={loading} className="flex-1 min-w-0 flex items-center gap-3 pl-5 pr-2 py-3.5 text-left">
                      <span className="flex-1 min-w-0">
                        {i === 0 && <span className="block text-xs mb-0.5" style={{ color: 'var(--t3)' }}>{t('Your last lesson')}</span>}
                        <span className="block text-[15px] font-semibold truncate u-text">{r.name}</span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold" style={{ color: 'var(--accent-fg)' }}>{t('Go back in')} →</span>
                    </button>
                    <button onClick={() => dropLastRoom(r.id)} aria-label={t('Remove from this list')} title={t('Remove from this list')}
                      className="shrink-0 w-11 h-11 flex items-center justify-center text-base" style={{ color: 'var(--t3)' }}>×</button>
                  </div>
                ))}
              </div>
            )}

            {guest && lastRooms.length === 0 && <><IntroDemos /><IntroSteps /></>}

            {/* Action cards — always shown */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 w-full max-w-[1072px]">
              <div id="start-card" className="mo-rise mo-card p-6 sm:p-8 flex flex-col items-start gap-5 text-left"
                style={{ ['--i' as string]: 3, background: 'var(--modal-bg)', boxShadow: 'var(--shadow-sm)', border: '1px solid var(--border)', borderRadius: 'var(--r-xl)' }}>
                <div className="mo-icon w-14 h-14 flex items-center justify-center"
                  style={{ borderRadius: 'var(--r-lg)', background: 'var(--accent-bg)', border: '1px solid rgba(var(--accent-rgb),0.2)' }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"
                    className="w-6 h-6" style={{ color: 'var(--accent-fg)' }}>
                    <path d="M9 18V5l12-2v13"/>
                    <circle cx="6" cy="18" r="3"/>
                    <circle cx="18" cy="16" r="3"/>
                  </svg>
                </div>
                <div>
                  <h2 className="text-xl font-bold mb-2 u-text">{t('Start a session')}</h2>
                  <p className="text-sm leading-relaxed" style={{ color: 'var(--t2)' }}>{t('Upload a PDF or photos of a score and create a room. Share the link with anyone to collaborate.')}</p>
                </div>
                {!guest && <ColorModePicker value={newRoomColorMode} onChange={chooseNewRoomColorMode} />}
                <label data-tour="upload" className={`w-full py-3 text-sm font-semibold text-center cursor-pointer transition-colors ${loading ? 'bg-gray-600 text-gray-400 cursor-not-allowed' : 'bg-indigo-600 hover:bg-indigo-500 text-white'}`}
                  style={{ borderRadius: 'var(--r-md)' }}>
                  {loading ? `${t('Uploading…')}${uploadPct == null ? '' : ` ${uploadPct}%`}` : t('+ Upload Score')}
                  <input type="file" multiple accept={wechat ? undefined : '.pdf,application/pdf,image/*'} onChange={handleUpload} className="hidden" disabled={loading} />
                </label>
                {uploadError && <p role="alert" ref={showError} className="mo-shake w-full -mt-2 text-sm text-center" style={{ color: '#c81e2b' }}>{t(uploadError)}</p>}
                {wechat && (
                  <button onClick={() => setBrowserTip('upload')} className="self-center -mt-2 text-[13px] underline underline-offset-4" style={{ color: 'var(--t2)' }}>
                    {t('Easier in your browser than in WeChat')}
                  </button>
                )}
                <button onClick={openPracticeRoom} className="self-center -mt-2 text-[13px] font-medium underline-offset-4 hover:underline" style={{ color: 'var(--accent-fg)' }}>
                  {t('First time? Learn it on a practice score')} →
                </button>
                {guest && (
                  <details className="hi-colors">
                    <summary>{t('Choose who draws in which color')}</summary>
                    <ColorModePicker value={newRoomColorMode} onChange={chooseNewRoomColorMode} />
                  </details>
                )}
              </div>

              <div id="join-card" className="mo-rise mo-card p-6 sm:p-8 flex flex-col items-start gap-5 text-left"
                style={{ ['--i' as string]: 4, background: 'var(--modal-bg)', boxShadow: 'var(--shadow-sm)', border: '1px solid var(--border)', borderRadius: 'var(--r-xl)' }}>
                <div className="mo-icon w-14 h-14 flex items-center justify-center"
                  style={{ borderRadius: 'var(--r-lg)', background: 'color-mix(in srgb, var(--pop) 18%, transparent)', border: '1px solid color-mix(in srgb, var(--pop) 45%, transparent)' }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"
                    className="w-6 h-6" style={{ color: 'var(--cp-live)' }}>
                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                  </svg>
                </div>
                <div>
                  <h2 className="text-xl font-bold mb-2 u-text">{t('Join a session')}</h2>
                  <p className="text-sm leading-relaxed" style={{ color: 'var(--t2)' }}>{t('Paste the link or room code you received to join a live session.')}</p>
                </div>
                <div className="w-full flex flex-col gap-2">
                  <input
                    type="text"
                    placeholder={t('Paste link or room code…')}
                    value={joinCode}
                    onChange={e => setJoinCode(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && joinCode && joinRoom(joinCode)}
                    className="w-full px-4 py-2.5 text-sm focus:outline-none u-input"
                  />
                  <button
                    onClick={() => joinCode && joinRoom(joinCode)}
                    disabled={loading || !joinCode}
                    className="w-full py-2.5 text-sm font-semibold transition-colors disabled:opacity-50"
                    style={{ borderRadius: 'var(--r-md)', border: '1.5px solid var(--accent-fg)', color: 'var(--accent-fg)', background: 'var(--accent-bg)' }}
                  >
                    {loading ? t('Joining…') : t('Join Session →')}
                  </button>
                </div>
              </div>
            </div>
            <div className="mo-rise w-full max-w-[1072px] mt-5" style={{ ['--i' as string]: 5 }}>
                <IMSLPPanel
                  clientId={myClientId}
                  colorMode={newRoomColorMode}
                  user={user}
                  onImportSuccess={handleIMSLPImport}
                  onUploadPdf={() => sidebarUploadRef.current?.click()}
                />
            </div>
          </main>

          <footer className="relative z-10 text-center text-sm px-6 pb-8" style={{ color: 'var(--page-ink)' }}>
            {t('Built for musicians')}
            <nav className="flex justify-center gap-5 my-2">
              {[['/privacy', t('Privacy')], ['/terms', t('Terms')], ['/terms#contact', t('Contact')]].map(([href, label]) => (
                <a key={href} href={href} className="py-1.5 hover:underline" style={{ color: 'inherit' }}>{label}</a>
              ))}
            </nav>
            <div className="text-xs mt-1" style={{ opacity: 0.75 }}>
              {t('Musical notation glyphs:')} <a href="/licenses/Bravura-LICENSE.txt" target="_blank" rel="noopener" style={{ color: 'inherit', textDecoration: 'underline' }}>Bravura</a> &amp; <a href="/licenses/STIXTwo-LICENSE.txt" target="_blank" rel="noopener" style={{ color: 'inherit', textDecoration: 'underline' }}>STIX Two</a> (SIL OFL 1.1)<br />
              <ScoreCredit />
            </div>
          </footer>
        </div>

        {showAuthModal && <AuthModal onClose={() => setShowAuthModal(false)} />}

        {studentsPanel && user && (
          <StudentsPanel studio={studio} rooms={myRooms} initial={studentsPanel.id}
            teacherName={((user.user_metadata?.full_name as string) ?? '').trim() || publicName(user)}
            onStudio={setStudio} onOpen={rid => { setStudentsPanel(null); joinRoom(rid); }} onClose={() => setStudentsPanel(null)} />
        )}
        {invite && !showAuthModal && !authLoading && (
          <InviteDialog code={invite} signedIn={!!user} onSignIn={() => setShowAuthModal(true)}
            onAccepted={s => { setStudio(s); closeInvite(); addToast(t('You are connected. Homework will show up here.')); }} onClose={closeInvite} />
        )}

        {showLibrary && (
          <ScoreLibrary
            rooms={myRooms}
            onRoomsChange={setMyRooms}
            onOpen={rid => { setShowLibrary(false); joinRoom(rid); }}
            onClose={() => setShowLibrary(false)}
            onRoomDeleted={forgetRoom}
            pinned={pinned}
            onTogglePin={togglePin}
            student={libraryStudent}
            onTechniques={() => setShowTechniques(true)}
          />
        )}

        {showTechniques && (
          <TechniqueLibrary
            initialTech={techFocus}
            onClose={() => { setShowTechniques(false); setTechFocus(null); }}
            onOpenAt={(rid, pg) => { setShowTechniques(false); setTechFocus(null); setShowLibrary(false); if (rid === roomId) handlePageChange(pg); else joinRoom(rid, pg); }}
          />
        )}

        {browserTip && <BrowserTip reason={browserTip} isHost={false} onClose={() => setBrowserTip(null)} />}
        {accountPanel && user && (
          <AccountPanel
            user={user}
            sessions={recentSessions}
            initialTab={accountPanel}
            theme={theme}
            onClose={() => setAccountPanel(null)}
            onOpenRoom={joinRoom}
            onSessionsChange={setRecentSessions}
            onThemeChange={setTheme}
            onUserUpdated={updated => setUser(updated)}
            onSignOut={handleSignOut}
          />
        )}
        {tutorial === 'home' && !invite && <Tour steps={homeTutorialSteps} onClose={endTutorial} />}
      </div>
    );
  }

  // ── ROOM ──────────────────────────────────────────────────────────────────

  const isHighlighter = activeTool === 'highlight';
  // Symbol em size (one staff height, as a fraction of page height): measured staff height
  // from measure detection when available, otherwise a default; scaled by S/M/L.
  function symbolEmForPage(page: number): number {
    // One score uses one staff size, so use the middle value of all pages. A single page's reading can be
    // badly off (cover pages, a big piano system), which made the same size look different per page.
    const ok = (v: unknown): v is number => typeof v === 'number' && v > 0.005 && v < 0.2;
    const all = (omrState?.pages ?? []).map(p => p.staffHeight).filter(ok).sort((a, b) => a - b);
    const staff = all.length ? all[Math.floor(all.length / 2)] : undefined;
    void page;
    const base = staff ?? DEFAULT_SYMBOL_EM;
    return base * SYMBOL_SIZE_FACTOR[symbolSize];
  }
  // Give every symbol on the score the current S/M/L size (keeps each one centred where it is). One undo step.
  function resizeAllSymbols() {
    const syms = annotations.filter(a => a.type === 'symbol' && isSymbolId(a.symbolId));
    if (!syms.length) return;
    beginHistoryBatch();
    for (const a of syms) {
      // The page's height/width, read back from how the symbol was made (w = bw/bh × h × aspect).
      const d = SYMBOL_DEFS[a.symbolId as SymbolId];
      const meta = d && a.h > 0 ? (a.w * d.bh) / (d.bw * a.h) : 1.3;
      const fresh = makeSymbolAnnotation(a.symbolId, a.page ?? 0, a.x + a.w / 2, a.y + a.h / 2, symbolEmForPage(a.page ?? 0), meta, a.color);
      const changes = { x: fresh.x, y: fresh.y, w: fresh.w, h: fresh.h };
      if (Math.abs(changes.w - a.w) > 1e-4 || Math.abs(changes.h - a.h) > 1e-4) handleAnnotationUpdate(a.id, changes, true, a);
    }
    endHistoryBatch();
    addToast(t('All symbols are now size {s}', { s: symbolSize }));
  }
  function exitSymbolTool() { setActiveTool('select'); }
  const toolbarProps = {
    pos: toolbarPos,
    compact: isNarrow,
    simple: simpleOn,
    onToggleSimple: toolbarPos === 'top' ? toggleSimple : undefined,
    personColor: myPersonColor,
    members,
    canManageHosts: isHost && !isCoHost,
    onDismissHand: (sid: string) => socket.emit('dismiss-hand', { roomId, socketId: sid }),
    onSetCoHost: (id: string, on: boolean) => socket.emit('set-cohost', { roomId, targetId: id, on }),
    onTransferHost: (id: string, name: string) => {
      if (window.confirm(t('Hand this room over to {name}? They become the host for good; this score leaves your My Scores.', { name }))) {
        socket.emit('transfer-host', { roomId, targetId: id });
      }
    },
    mySocketId: socket.id,
    canPickPersonColor: colorMode === 'self' || isHost,
    onPickPersonColor: (c: string) => setPersonColor(myClientId, c),
    onPosChange: changeToolbarPos,
    activeTool,
    setActiveTool,
    eraserMode,
    setEraserMode,
    // Color/width controls edit the highlighter's own settings while it is the active tool.
    color: isHighlighter ? hl.color : color,
    setColor: (c: string) => (isHighlighter ? updateHl({ color: c }) : changeColor(c)),
    arrowStyle,
    setArrowStyle,
    textStyle,
    setTextStyle: changeTextStyle,
    activeTemplate,
    onPickTemplate: setActiveTemplate,
    selectedKind: selectedAnn && (isHost || selectedAnn.ownerId === myClientId) ? selectedAnn.type : null,
    strokeWidth: isHighlighter ? hl.width : strokeWidth,
    setStrokeWidth: (w: number) => (isHighlighter ? updateHl({ width: w }) : setStrokeWidth(w)),
    highlighterOpacity: hl.opacity,
    setHighlighterOpacity: (o: number) => updateHl({ opacity: o }),
    activeSymbol,
    onPickSymbol: pickSymbol,
    recentSymbols,
    symbolSize,
    setSymbolSize,
    isHost,
    participantCount,
    scrollSyncEnabled,
    handRaised,
    raisedHands,
    copied,
    metronomePanelOpen,
    currentPage,
    numPages,
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    onRedo: redo,
    onGoHome: goHome,
    onUndo: undo,
    onClearAll: clearAll,
    onToggleScrollSync: toggleScrollSync,
    onToggleHand: toggleHand,
    onCopyLink: copyLink,
    onPageChange: (page: number) => (playOrder ? stepPage(page > currentPage ? 1 : -1) : handlePageChange(page)),
    onToggleMetronome: () => setMetronomePanelOpen(o => !o),
    onExportPDF: handleExportPDF,
    onSummary: () => setShowSummary(true),
    onResizeAllSymbols: isHost ? resizeAllSymbols : undefined,
    chatOpen,
    chatUnread,
    onToggleChat: handleToggleChat,
    thumbsOpen,
    onToggleThumbs: handleToggleThumbs,
    bookmarkActive: bookmarks.includes(currentPage),
    onToggleBookmark: handleToggleBookmark,
    nickname,
    onRename: handleRename,
    onOpenHandsPanel: () => setShowHandsPanel(true),
  };

  return (
    <div
      className="flex overflow-hidden"
      style={{ height: '100dvh', background: 'var(--app-bg)', color: 'var(--t)', flexDirection: toolbarPos === 'top' ? 'column' : 'row' }}
    >
      {toolbarPos !== 'right' && <Toolbar key={toolbarPos} {...toolbarProps} />}

      {/* Thumbnail panel (left) + PDF + Chat panel (right) */}
      <div className={toolbarPos !== 'top' ? undefined : isNarrow ? 'room-strip' : 'room-dock'} style={{ background: 'var(--room-bg)', flex: '1 1 0', overflow: 'hidden', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'row' }}>
        {thumbsOpen && pdfUrl && (
          <ThumbnailPanel
            pdfUrl={pdfUrl}
            currentPage={currentPage}
            bookmarks={bookmarks}
            onPageClick={handlePageChange}
            onClose={handleToggleThumbs}
          />
        )}
        <div style={{ flex: '1 1 0', overflow: 'hidden', minWidth: 0, minHeight: 0 }}>
          {pdfUrl && (
            <PDFViewer
              pdfUrl={pdfUrl}
              annotations={displayAnnotations}
              activeTool={activeTool}
              eraserMode={eraserMode}
              color={myPersonColor ?? (isHighlighter ? hl.color : color)}
              strokeWidth={isHighlighter ? hl.width : strokeWidth}
              highlighterOpacity={hl.opacity}
              arrowStyle={arrowStyle}
              textStyle={textStyle}
              onStampTemplate={stampTemplate}
              templatePreview={templateMarks}
              onSelectionChange={handleSelectionChange}
              colorLocked={!!myPersonColor}
              isHost={isHost}
              mySocketId={mySocketId}
              myClientId={myClientId}
              remoteLasers={remoteLasers}
              currentPage={currentPage}
              onPageChange={handlePageChange}
              onStepPage={stepPage}
              navLabel={playOrder ? t('Play order {i}/{n}', { i: playPos + 1, n: playOrder.length }) : undefined}
              onNumPagesLoaded={setNumPages}
              onAnnotationAdd={handleAnnotationAdd}
              onAnnotationDelete={handleAnnotationDelete}
              onAnnotationUpdate={handleAnnotationUpdate}
              hiddenOwners={hiddenOwners}
              onLaserMove={handleLaserMove}
              onLaserStop={handleLaserStop}
              scrollSyncEnabled={scrollSyncEnabled}
              remoteScrollPosition={remoteScrollPosition}
              onScrollPositionChange={handleScrollPositionChange}
              measuresByPage={measuresByPage}
              showMeasureNumbers={omrPrefs.showNumbers}
              highlightedMeasure={playingBar ?? (omrPrefs.showHighlight ? (omrState?.highlightedMeasure ?? null) : null)}
              measureClickMode={(playPick || omrPrefs.clickToHighlight) && !!measuresByPage && !barDraft}
              loopBars={loopBars}
              showPlayhead={playingBar != null}
              barEdit={barDraft ? {
                pages: barDraft, selected: barSel, splitMode: barSplit,
                onSelect: setBarSel, onSplit: splitBar,
                onResize: (page, i, box) => editPage(page, ms => ms.map((m, k) => (k === i ? box : m))),
              } : null}
              onMeasureClick={(n, shift) => (playPick ? setPickedBar({ n, shift: !!shift, nonce: Date.now() }) : handleMeasureClick(n))}
              measureJump={measureJump}
              activeSymbol={activeSymbol}
              symbolEmForPage={symbolEmForPage}
              onSymbolPlaced={rememberSymbol}
              onSymbolMenu={setSymbolMenu}
              onExitSymbolTool={exitSymbolTool}
              onUserScroll={() => { pauseFollowing('scroll'); lookAway(); }}
              onEraseStart={beginHistoryBatch}
              onEraseEnd={endHistoryBatch}
            />
          )}
        </div>
        {chatOpen && (
          <ChatPanel
            messages={chatMessages}
            mySocketId={mySocketId}
            onSend={handleSendChat}
            onClose={handleToggleChat}
          />
        )}
      </div>

      {toolbarPos === 'right' && <Toolbar key={toolbarPos} {...toolbarProps} />}

      {/* Floating action cluster */}
      <FloatingCluster
        thumbsOpen={thumbsOpen}
        onToggleThumbs={handleToggleThumbs}
        chatOpen={chatOpen}
        chatUnread={chatUnread}
        onToggleChat={handleToggleChat}
        metronomePanelOpen={metronomePanelOpen}
        onToggleMetronome={() => setMetronomePanelOpen(o => !o)}
        bookmarkActive={bookmarks.includes(currentPage)}
        onToggleBookmark={handleToggleBookmark}
        tunerOpen={tunerOpen}
        onToggleTuner={() => setTunerOpen(o => !o)}
        pitchLiveOpen={pitchLiveOpen}
        onTogglePitchLive={() => setPitchLiveOpen(o => !o)}
        layersOpen={layersOpen}
        hasHiddenLayers={hiddenOwners.size > 0}
        onToggleLayers={() => setLayersOpen(o => !o)}
        omrOpen={omrOpen}
        omrRunning={omrState?.status === 'running'}
        onToggleOmr={() => setOmrOpen(o => !o)}
        onExportPDF={handleExportPDF}
        onSummary={() => setShowSummary(true)}
        compact={isPhone}
        simple={simpleOn}
        onArrange={isHost ? () => setArrangeOpen(true) : undefined}
        playOrderOn={!!playOrder}
        rightOffset={
          chatOpen ? (toolbarPos === 'right' ? 516 : 324)
          : toolbarPos === 'right' ? 206
          : 14
        }
      />

      {/* IMSLP source credit */}
      {imslpSource && (
        <div style={{
          position: 'fixed', bottom: 24, left: thumbsOpen && !isPhone ? (toolbarPos === 'top' && !isNarrow ? 284 : 220) : 24, zIndex: 10,
          display: 'flex', alignItems: 'center', gap: 5,
          padding: '4px 10px', borderRadius: 20,
          background: 'var(--surface)', border: '1px solid var(--border)',
          fontSize: 11, color: 'var(--t3)', pointerEvents: 'auto',
        }}>
          {t('Source:')}&nbsp;
          <a href={imslpSource.pageUrl} target="_blank" rel="noopener noreferrer"
            style={{ color: '#fbbf24', textDecoration: 'none', fontWeight: 600 }}>
            IMSLP
          </a>
        </div>
      )}

      <ConnectionNotice socket={socket} />
      {browserTip && <BrowserTip reason={browserTip} isHost={isHost} onClose={() => setBrowserTip(null)} />}

      {/* Toast notifications */}
      <div className="fixed bottom-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 z-50">
        {toasts.map(toast => (
          <div key={toast.id}
            onClick={toast.onClick}
            className="mo-toast text-sm px-4 py-2.5 rounded-xl backdrop-blur-sm shadow-lg whitespace-nowrap"
            style={{
              background: 'var(--float-bg)', color: '#e2e8f0', border: '1px solid var(--float-border)',
              cursor: toast.onClick ? 'pointer' : 'default',
              pointerEvents: toast.onClick ? 'auto' : 'none',
            }}>
            {toast.msg}
          </div>
        ))}
      </div>

      {/* Arrange pages / play order (host) */}
      {arrangeOpen && isHost && pdfUrl && roomId && (
        <ArrangePages
          pdfUrl={pdfUrl}
          scoreName={scoreName}
          numPages={numPages}
          playOrder={playOrder}
          onApply={(newUrl, pageMap, pageCount) => {
            socket.emit('replace-score', { roomId, pdfUrl: newUrl, pageMap, pageCount });
            setArrangeOpen(false);
          }}
          onSetPlayOrder={order => {
            socket.emit('set-play-order', { roomId, order });
            setArrangeOpen(false);
            addToast(order ? t('Play order on') : t('Play order off'));
          }}
          onClose={() => setArrangeOpen(false)}
        />
      )}

      {/* Export modal */}
      {showExportModal && pdfUrl && (
        <ExportModal
          defaultName={buildSuggestedFilename(pdfUrl, scoreName)}
          hasHiddenLayers={hiddenOwners.size > 0}
          onConfirm={handleExportConfirm}
          onClose={() => setShowExportModal(false)}
        />
      )}

      {/* Nickname modal */}
      {showNicknameModal && (
        <NicknameModal
          defaultValue={nicknameModalDefault}
          scoreName={roomId && !iHostRoom(roomId) && scoreName !== 'Untitled Score' ? scoreName : undefined}
          dismissible={pendingRoomId === null}
          onConfirm={confirmNickname}
          onClose={() => setShowNicknameModal(false)}
          onExit={goHome}
        />
      )}

      {/* Raised hands panel (host only) */}
      {showHandsPanel && isHost && (
        <RaisedHandsPanel
          raisedHands={raisedHands}
          nicknameMap={nicknameMap}
          mySocketId={mySocketId}
          soundMuted={handSoundMuted}
          rightOffset={
            chatOpen ? (toolbarPos === 'right' ? 516 : 324)
            : toolbarPos === 'right' ? 206
            : 14
          }
          onMuteToggle={() => {
            setHandSoundMuted(prev => {
              const next = !prev;
              try { localStorage.setItem('unino_hand_muted', next ? '1' : '0'); } catch {}
              return next;
            });
          }}
          onDismiss={socketId => socket.emit('dismiss-hand', { roomId, socketId })}
          onDismissAll={() => raisedHands.forEach(sid => socket.emit('dismiss-hand', { roomId, socketId: sid }))}
          onClose={() => setShowHandsPanel(false)}
        />
      )}

      {/* Layers popover */}
      {layersOpen && (
        <LayersPopover
          owners={owners}
          hiddenOwners={hiddenOwners}
          colorMode={colorMode}
          isHost={isHost}
          people={colorPeople}
          onSetPersonColor={setPersonColor}
          onSetColorMode={setRoomColorMode}
          rightOffset={
            chatOpen ? (toolbarPos === 'right' ? 516 : 324)
            : toolbarPos === 'right' ? 206
            : 14
          }
          onToggle={ownerId => setHiddenOwners(prev => {
            const n = new Set(prev);
            if (n.has(ownerId)) n.delete(ownerId); else n.add(ownerId);
            return n;
          })}
          onShowAll={() => setHiddenOwners(new Set())}
          onOnlyMine={() => {
            const otherIds = owners.filter(o => !o.isMe).map(o => o.ownerId);
            setHiddenOwners(new Set(otherIds));
          }}
          onClose={() => setLayersOpen(false)}
        />
      )}

      {/* First visit on this device: 3-step guide (draw, share, pages/zoom) */}
      {roomId && tutorial !== 'room' && <FirstTimeGuide isHost={isHost} ready={!showNicknameModal && numPages > 0 && !!nickname} />}
      {roomId && tutorial === 'room' && isHost && !showNicknameModal && numPages > 0 && !!nickname && (
        <Tour steps={roomTutorialSteps} onClose={endTutorial} />
      )}

      {/* Checking bars: what the teacher can do, and Confirm */}
      {barDraft && (
        <div className="fixed left-1/2 -translate-x-1/2 z-50 flex items-center gap-1.5 px-3 py-2 rounded-2xl shadow-xl text-white flex-wrap justify-center"
          style={{ top: 72, background: 'rgba(49,46,129,0.95)', maxWidth: 'calc(100vw - 24px)' }}>
          <span className="text-[12px] font-semibold mr-1 whitespace-nowrap">{t('Checking bars: {n}', { n: barDraftCount })}</span>
          <span className="text-[11px] text-white/70 mr-2 hidden sm:inline">
            {barSplit ? t('Click where the missing bar line is') : barSel ? t('Drag the edges, or:') : t('Click a bar to fix it')}
          </span>
          {[
            { label: barSplit ? t('Cancel split') : t('Split'), on: () => setBarSplit(s => !s), disabled: false, active: barSplit },
            { label: t('Merge with next'), on: mergeBarWithNext, disabled: !barSel },
            { label: t('Delete'), on: deleteBar, disabled: !barSel },
          ].map(b => (
            <button key={b.label} onClick={b.on} disabled={b.disabled}
              className={`h-8 px-3 rounded-full text-[12px] font-semibold disabled:opacity-35 ${b.active ? 'bg-amber-300 text-gray-900' : 'bg-white/15 hover:bg-white/25'}`}>
              {b.label}
            </button>
          ))}
          <span className="w-px h-5 bg-white/25 mx-1" />
          <button onClick={() => { setBarDraft(null); setBarSel(null); setBarSplit(false); }}
            className="h-8 px-3 rounded-full text-[12px] bg-white/10 hover:bg-white/20">{t('Cancel')}</button>
          <button onClick={confirmBars}
            className="h-8 px-4 rounded-full text-[12px] font-bold bg-white text-indigo-900 hover:bg-indigo-50">{t('Confirm {n} bars', { n: barDraftCount })}</button>
          {barMsg && <span className="text-[11px] text-amber-200 ml-1">{barMsg}</span>}
        </div>
      )}

      {/* Playback of the recognized score (above the page bar) */}
      {roomId && (isHost || omrState?.imported || omrState?.status === 'running' || (omrState?.hasMusicXml && (omrState.status === 'done' || omrState.partial))) && (
        <>
        {/* Hidden playback bar: a small pill brings it back (it keeps playing while hidden) */}
        {playbarHidden && (
          <button onClick={togglePlaybarHidden} className="cp-glass cp-solid fixed left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[12px] font-medium"
            style={{ bottom: 72 }} title={t('Show playback')} aria-label={t('Show playback')}>
            <Glyph name="play" size={12} /> {t('Playback')}
          </button>
        )}
        <div className="fixed left-1/2 -translate-x-1/2 z-40" style={{ bottom: 72, maxWidth: isNarrow ? 'calc(100vw - 16px)' : 'calc(100vw - 150px)', display: playbarHidden ? 'none' : undefined }}>
          {/* Tuck the bar away */}
          <button onClick={togglePlaybarHidden} className="cp-glass cp-solid absolute left-1/2 -translate-x-1/2 -top-3 z-10 flex items-center justify-center w-10 h-5 rounded-full opacity-70 hover:opacity-100"
            title={t('Hide playback')} aria-label={t('Hide playback')}>
            <Glyph name="caret" size={13} />
          </button>
          {lookedAway && playingBar != null && (
            <button onClick={backToMusic} className="cp-pop absolute left-1/2 -top-14 z-10 -translate-x-1/2 flex items-center gap-1.5 h-9 px-4 rounded-full text-[13px] font-medium whitespace-nowrap shadow-lg"
              style={{ background: 'var(--pop)', color: 'var(--pop-ink)' }}>
              <Glyph name="play" size={12} /> {t('Back to the music')}
            </button>
          )}
          <PlaybackBar roomId={roomId}
            ready={!!omrState?.hasMusicXml && (omrState.status === 'done' || !!omrState.partial)}
            version={`${omrState?.status}:${omrState?.measureCount ?? 0}`}
            partial={!!omrState?.partial}
            readingScore={omrState?.status === 'running' ? (omrState.progress ?? { page: 0, total: null }) : null}
            imported={omrState?.imported ?? null}
            barBoxCount={omrState?.measureCount}
            startBar={omrState?.highlightedMeasure ?? null}
            onBar={b => { setPlayingBar(b); if (b == null) lastPlayedLineRef.current = ''; }}
            keepInView={keepBarInView}
            onFollowPlay={followPlay} startNear={startNear}
            onMarkOffNotes={markOffNotes}
            isHost={isHost}
            simple={simpleOn}
            onAiMarks={placeAiMarks}
            canPick={!!measuresByPage}
            pickMode={playPick} onPickMode={setPlayPick}
            pickedBar={pickedBar} onLoopBars={setLoopBars}
            showBarNumbers={omrPrefs.showNumbers}
            onToggleBarNumbers={() => setOmrPrefs({ ...omrPrefs, showNumbers: !omrPrefs.showNumbers })}
            onOpenBars={() => setOmrOpen(true)}
            syncIn={playbackSync}
            follow={followTeacher || lead}
            onSyncOut={msg => { if (roomIdRef.current) socket.emit('playback-sync', { roomId: roomIdRef.current, ...msg, at: serverNow() }); }} />
        </div>
        </>
      )}

      {/* In WeChat, switching to a chat closes this page: offer the phone's own browser */}
      {isHost && wechat && roomId && (
        <button onClick={moveToBrowser} className="cp-glass q-fade flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-full"
          style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', zIndex: 30, color: 'var(--accent-fg)',
            top: isNarrow ? 'calc(130px + env(safe-area-inset-top))' : 62 }}>
          {t('Continue in your browser')} ↗
        </button>
      )}

      {/* Follow the teacher (students only) */}
      {!isHost && roomId && (
        <div style={{
          position: 'fixed', left: '50%', transform: 'translateX(-50%)', zIndex: 30,
          top: toolbarPos === 'top' ? (isNarrow ? 'calc(156px + env(safe-area-inset-top))' : 62) : 12,
        }}>
          {lead ? (
            <span title={t('The teacher decides what everyone sees and hears')}
              className="cp-glass flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full"
              style={{ color: 'var(--accent-fg)' }}>
              <span className="w-2 h-2 rounded-full animate-pulse" style={{ background: 'var(--accent)' }} />
              {t('The teacher is leading')}
            </span>
          ) : followTeacher ? (
            <button onClick={() => { followRef.current = false; setFollowTeacher(false); }}
              data-tour="follow"
              title={t("Stop following the teacher's page, scrolling and playback")}
              className="cp-glass flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full"
              style={{ color: 'var(--accent-fg)' }}>
              <span className="w-2 h-2 rounded-full" style={{ background: 'var(--accent)' }} />
              {t('Following teacher')} <span className="font-normal opacity-70">· {t('Stop')}</span>
            </button>
          ) : (
            <button onClick={resumeFollowing} data-tour="follow"
              title={t("Follow the teacher's page, scrolling and playback")}
              className="flex items-center gap-1.5 text-xs font-semibold px-3.5 py-1.5 rounded-full shadow-md text-white"
              style={{ background: 'var(--accent)' }}>
              <Glyph name="people" size={13} /> {t('Follow teacher')}
            </button>
          )}
        </div>
      )}

      {/* Symbol menu (right-click / long-press on the score) */}
      {showSummary && (
        <LessonSummary
          annotations={annotations}
          omrPages={omrState?.pages}
          scoreName={scoreName}
          onClose={() => setShowSummary(false)}
          onJump={pg => { setShowSummary(false); handlePageChange(pg); }}
        />
      )}

      {/* A technique mark is selected: offer every earlier example of it (host). */}
      {isHost && selectedAnn?.type === 'symbol' && ['vibrato', 'slideUp', 'slideDown'].includes(selectedAnn.symbolId) && !showTechniques && (
        <button onClick={() => { setTechFocus(selectedAnn.symbolId); setShowTechniques(true); }}
          className="cp-glass cp-btn fixed z-40 left-1/2 -translate-x-1/2 bottom-24 h-9 px-4 rounded-full text-[13px] font-medium flex items-center gap-2"
          style={{ color: 'var(--accent-fg)' }}>
          <Glyph name="spark" size={14} /> {t('Earlier examples of this technique')}
        </button>
      )}

      {symbolMenu && (
        <SymbolPopover
          left={symbolMenu.clientX + 4}
          top={symbolMenu.clientY + 4}
          recent={recentSymbols}
          onPick={id => {
            handleAnnotationAdd(makeSymbolAnnotation(id, symbolMenu.page, symbolMenu.x, symbolMenu.y,
              symbolEmForPage(symbolMenu.page), symbolMenu.asp, color));
            rememberSymbol(id);
            setSymbolMenu(null);
          }}
          onClose={() => setSymbolMenu(null)}
        />
      )}

      {/* Measures (OMR) panel */}
      {omrOpen && roomId && (
        <OMRPanel
          state={omrState}
          isHost={isHost}
          prefs={omrPrefs}
          musicXmlUrl={backendUrl(`/omr/${roomId}/musicxml`)}
          rightOffset={
            chatOpen ? (toolbarPos === 'right' ? 516 : 324)
            : toolbarPos === 'right' ? 206
            : 14
          }
          onPrefsChange={setOmrPrefs}
          onDetect={() => socket.emit('omr-detect', roomId)}
          onJump={handleMeasureJump}
          onClearHighlight={() => setHighlightedMeasure(null)}
          onClose={() => setOmrOpen(false)}
          onCheckBars={startBarCheck}
        />
      )}

      {/* Tuner panel */}
      {tunerOpen && (
        <TunerPanel
          reading={pitchReading}
          error={pitchError}
          instrument={pitchInstrument}
          a4Ref={pitchA4Ref}
          onInstrumentChange={setPitchInstrument}
          onA4Change={setPitchA4Ref}
          onClose={() => setTunerOpen(false)}
        />
      )}

      {/* Live pitch trace widget */}
      {pitchLiveOpen && (
        <PitchTrace
          pitchReading={pitchReading}
          a4Ref={pitchA4Ref}
          remotePitches={remotePitches}
          shareEnabled={pitchShareEnabled}
          onShareChange={setPitchShareEnabled}
          onClose={() => { setPitchLiveOpen(false); setPitchShareEnabled(false); }}
          myName={
            (user?.user_metadata?.full_name as string | undefined)?.split(' ')[0] ||
            publicName(user) || 'Me'
          }
        />
      )}

      {/* Metronome panel */}
      {metronomePanelOpen && (
        <MetronomePanel
          isHost={isHost}
          roomId={roomId}
          remoteState={remoteMetronomeState}
          onUpdate={handleMetronomeUpdate}
          onClose={() => setMetronomePanelOpen(false)}
        />
      )}
    </div>
  );
}
