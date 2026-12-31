'use client';

import { useMemo } from 'react';
import Glyph from './Glyph';
import type { LibraryRoom } from '../lib/library';
import type { Student } from '../lib/studio';
import { useT } from '../lib/i18n';

// Home sidebar: a teacher's workspace. It does not repeat the Recent list from the page;
// it gives quick ways in: start a lesson, pinned scores, and scores per student.
interface Props {
  open: boolean;
  onToggle: () => void;
  myRooms: LibraryRoom[];
  pinned: string[];                       // roomIds pinned by this person
  onOpenRoom: (roomId: string) => void;
  onNewSession: () => void;               // opens the PDF picker
  onShowLibrary: (student?: string) => void; // '' = scores without a student
  linked: Student[];                      // connected (or invited) students, with homework
  onShowStudents: (linkId?: string) => void;
  uploading?: boolean;
}

const AVATAR_COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6', '#f97316'];
function avatarColor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function SectionTitle({ children, icon }: { children: React.ReactNode; icon: React.ReactNode }) {
  return <div className="sb-title">{icon}<span>{children}</span></div>;
}

const STAR = 'M12 2.5l2.9 6.100 6.600.9-4.800 4.700 1.2 6.700L12 17.700l-5.9 3.2 1.2-6.700L2.5 9.5l6.600-.9z';

// The moving foot of the bar: two waves and a staff that flow, with notes hopping on the staff
function Foot() {
  const wave = (y: number, a: number) => `M0 ${y}C40 ${y - a} 80 ${y - a} 120 ${y}S200 ${y + a} 240 ${y}S320 ${y - a} 360 ${y}S440 ${y + a} 480 ${y}`;
  return (
    <div className="sb-foot" aria-hidden>
      <svg className="sb-w sb-w1" viewBox="0 0 480 150" preserveAspectRatio="none"><path d={`${wave(34, 26)}V150H0Z`} /></svg>
      <svg className="sb-w sb-w2" viewBox="0 0 480 150" preserveAspectRatio="none"><path d={`${wave(58, 20)}V150H0Z`} /></svg>
      <svg className="sb-w sb-w3" viewBox="0 0 480 150" preserveAspectRatio="none"><path d={[0, 1, 2, 3, 4].map(n => wave(78 + n * 7, 12)).join('')} /></svg>
      {[0, 1, 2].map(n => (
        <svg key={n} className="sb-note" viewBox="0 0 24 24"><path d="M9 18V5l11-2v13" fill="none" stroke="currentColor" strokeWidth="2.2" /><circle cx="6" cy="18" r="3.2" fill="currentColor" /><circle cx="17" cy="16" r="3.2" fill="currentColor" /></svg>
      ))}
    </div>
  );
}

export default function Sidebar({ open, onToggle, myRooms, pinned, onOpenRoom, onNewSession, onShowLibrary, linked, onShowStudents, uploading }: Props) {
  const t = useT();

  const pinnedRooms = useMemo(
    () => pinned.map(id => myRooms.find(r => r.roomId === id)).filter((r): r is LibraryRoom => !!r),
    [pinned, myRooms],
  );
  const students = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of myRooms) if (r.studentTag) map.set(r.studentTag, (map.get(r.studentTag) ?? 0) + 1);
    for (const s of linked) map.delete(s.name);   // connected students have their own row
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [myRooms, linked]);
  const news = linked.reduce((n, s) => n + s.news, 0);
  const unassigned = myRooms.filter(r => !r.studentTag).length;

  const row = 'w-full flex items-center gap-2.5 px-2.5 py-2 text-left sb-row';

  // Collapsed: a slim rail of icons
  if (!open) {
    return (
      <nav className="unino-sidebar sb sb-slim flex-shrink-0 flex flex-col items-center gap-1 py-3">
        <Foot />
        <button onClick={onToggle} title={t('Expand sidebar')} aria-label={t('Expand sidebar')}
          className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-[var(--surface)]" style={{ color: 'var(--t3)' }}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M5 2l5 5-5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button onClick={onNewSession} disabled={uploading} title={t('New lesson')} aria-label={t('New lesson')}
          className="w-9 h-9 rounded-xl flex items-center justify-center text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 mt-1">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
        </button>
        <button onClick={() => onShowLibrary()} title={t('My Scores')} aria-label={t('My Scores')}
          className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-[var(--surface)] mt-2" style={{ color: 'var(--t2)' }}>
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5V5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2z" /><path d="M8 7h6" /></svg>
        </button>
        <button onClick={() => onShowStudents()} title={t('Students and homework')} aria-label={t('Students and homework')}
          className="relative w-9 h-9 rounded-lg flex items-center justify-center hover:bg-[var(--surface)]" style={{ color: 'var(--t2)' }}>
          <Glyph name="people" size={18} />
          {news > 0 && <span className="absolute top-1 right-1 w-2.5 h-2.5 rounded-full" style={{ background: '#c2410c' }} />}
        </button>
        {students.slice(0, 6).map(([name]) => (
          <button key={name} onClick={() => onShowLibrary(name)} title={name} aria-label={name}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold text-white"
            style={{ background: avatarColor(name) }}>
            {name.trim()[0]?.toUpperCase()}
          </button>
        ))}
      </nav>
    );
  }

  return (
    <nav className="unino-sidebar sb flex-shrink-0 flex flex-col">
      <Foot />
      <div className="sb-in flex items-center justify-between px-3 pt-4">
        <span className="sb-head"><i /><i /><i />{t('Teaching')}</span>
        <button onClick={onToggle} title={t('Collapse sidebar')} aria-label={t('Collapse sidebar')}
          className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[var(--surface)]" style={{ color: 'var(--t3)' }}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M9 2L4 7l5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </div>

      <div className="sb-in px-3 pt-3">
        <button onClick={onNewSession} disabled={uploading}
          className="sb-new w-full flex items-center justify-center gap-2 h-11 rounded-xl text-sm font-semibold disabled:opacity-50">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          {uploading ? t('Uploading…') : t('New lesson')}
        </button>
      </div>

      <div className="sb-in flex-1 overflow-y-auto px-3 pb-4">
        {/* Pinned */}
        <SectionTitle icon={<svg viewBox="0 0 24 24"><path d={STAR} fill="var(--pop)" /></svg>}>{t('Pinned')}</SectionTitle>
        {pinnedRooms.length === 0 ? (
          <button className="sb-empty" onClick={() => onShowLibrary()}>
            <svg viewBox="0 0 64 44" aria-hidden>
              <g className="sb-page"><rect x="8" y="6" width="28" height="36" rx="4" transform="rotate(-9 22 24)" /></g>
              <g className="sb-page sb-p2"><rect x="20" y="4" width="28" height="36" rx="4" transform="rotate(5 34 22)" /><path d="M26 14h17M26 18h17M25.5 25h17M25.5 29h11" transform="rotate(5 34 22)" /></g>
              <path className="sb-star" d={STAR} transform="translate(39 20) scale(.95)" />
            </svg>
            {t('Tap the star on a score to pin it here')}
          </button>
        ) : pinnedRooms.map(r => (
          <button key={r.roomId} onClick={() => onOpenRoom(r.roomId)} className={row} title={r.scoreName}>
            <span className="text-amber-500 shrink-0"><Glyph name="starFill" size={14} /></span>
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] font-medium truncate" style={{ color: 'var(--t)' }}>{r.scoreName}</span>
              {r.studentTag && <span className="block text-[11px] truncate" style={{ color: 'var(--t3)' }}>{r.studentTag}</span>}
            </span>
          </button>
        ))}

        {/* Students */}
        <SectionTitle icon={<svg viewBox="0 0 24 24" fill="var(--accent-fg)"><circle cx="9" cy="8" r="4" /><path d="M1.5 20c0-4.5 3.300-7 7.500-7s7.500 2.500 7.500 7z" /><g opacity=".5"><circle cx="17" cy="9" r="3" /><path d="M18 20c0-3-.8-5-2.200-6.700 3.700-.6 6.700 2 6.700 6.700z" /></g></svg>}>{t('Students')}</SectionTitle>
        {linked.map(s => (
          <button key={s.id} onClick={() => onShowStudents(s.id)} className={row}>
            <span className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold text-white shrink-0"
              style={{ background: avatarColor(s.name) }}>
              {s.name.trim()[0]?.toUpperCase()}
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] font-medium truncate" style={{ color: 'var(--t)' }}>{s.name}</span>
              {!s.joined && <span className="block text-[11px] truncate" style={{ color: 'var(--t2)' }}>{t('Invite not accepted yet')}</span>}
            </span>
            {s.news > 0 && <span className="text-[11px] font-semibold px-1.5 rounded-full shrink-0" style={{ background: 'var(--accent-solid)', color: '#fff' }}>{s.news}</span>}
          </button>
        ))}
        {students.length === 0 && linked.length > 0 ? null : students.length === 0 ? (
          <button className="sb-empty" onClick={() => onShowStudents()}>
            <svg viewBox="0 0 64 44" aria-hidden>
              {[16, 33, 50].map((x, n) => (
                <g key={x} className={`sb-face sb-f${n}`}><circle cx={x} cy="23" r="13" /><circle className="w" cx={x} cy="19.5" r="4.2" /><path className="w" d={`M${x - 7.5} 31.5c0-9 15-9 15 0z`} /></g>
              ))}
            </svg>
            {t('Add a student to give homework')}
          </button>
        ) : students.map(([name, n]) => (
          <button key={name} onClick={() => onShowLibrary(name)} className={row}>
            <span className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold text-white shrink-0"
              style={{ background: avatarColor(name) }}>
              {name.trim()[0]?.toUpperCase()}
            </span>
            <span className="flex-1 min-w-0 text-[13px] font-medium truncate" style={{ color: 'var(--t)' }}>{name}</span>
            <span className="text-[11px] tabular-nums shrink-0" style={{ color: 'var(--t3)' }}>{n}</span>
          </button>
        ))}
        {(linked.length > 0 || students.length > 0) && (
          <button onClick={() => onShowStudents()} className={`${row} text-[13px] font-medium`} style={{ color: 'var(--accent-fg)' }}>+ {t('Add a student')}</button>
        )}
        {students.length > 0 && unassigned > 0 && (
          <button onClick={() => onShowLibrary('')} className={row}>
            <span className="w-7 h-7 rounded-full flex items-center justify-center text-[13px] shrink-0"
              style={{ border: '1.5px dashed var(--border-md)', color: 'var(--t3)' }}>?</span>
            <span className="flex-1 min-w-0 text-[13px] truncate" style={{ color: 'var(--t2)' }}>{t('No student yet')}</span>
            <span className="text-[11px] tabular-nums shrink-0" style={{ color: 'var(--t3)' }}>{unassigned}</span>
          </button>
        )}
      </div>

      {/* Library */}
      <div className="sb-in px-3 pb-4 pt-2">
        <button onClick={() => onShowLibrary()} className="sb-lib">
          <span className="flex items-center gap-2.5">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5V5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2z" /><path d="M8 7h6" /></svg>
            <span className="text-[13px] font-medium">{t('My Scores')}</span>
          </span>
          <span className="text-[11px] tabular-nums px-1.5 py-0.5 rounded-md">{myRooms.length}</span>
        </button>
      </div>
    </nav>
  );
}
