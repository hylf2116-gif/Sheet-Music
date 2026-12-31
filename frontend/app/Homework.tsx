'use client';

import { useEffect, useState } from 'react';
import Glyph from './Glyph';
import RowMenu from './RowMenu';
import { useT, type TFunc } from '../lib/i18n';
import type { LibraryRoom } from '../lib/library';
import {
  acceptInvite, addStudent, answerHomework, deleteHomework, endConnection, giveHomework, inviteLink, markSeen, readInvite,
  type Homework, type HomeworkStatus, type Student, type Studio, type Teacher,
} from '../lib/studio';

const ANSWERS: { value: HomeworkStatus; label: string; color: string }[] = [
  { value: 'practised', label: 'Practised', color: '#2563eb' },
  { value: 'can', label: 'Can play it', color: '#15803d' },
  { value: 'help', label: 'Need help', color: '#c2410c' },
];
const input = 'w-full u-input rounded-xl px-3.5 py-2.5 text-sm focus:outline-none';
const say = (e: unknown) => (e instanceof Error ? e.message : 'Could not save.');

function dueText(due: string, t: TFunc) {
  const [y, m, d] = due.split('-').map(Number);
  const day = new Date(y, m - 1, d), now = new Date();
  const days = Math.round((day.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
  if (days === 0) return t('For today');
  if (days === 1) return t('For tomorrow');
  return t('For {date}', { date: day.toLocaleDateString(t('en-US'), { month: 'short', day: 'numeric', weekday: 'short' }) });
}

function Facts({ hw, onOpen }: { hw: Homework; onOpen: (roomId: string) => void }) {
  const t = useT();
  return (
    <>
      <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words u-text">{hw.text}</p>
      {(hw.bars || hw.due) && (
        <p className="text-xs mt-1" style={{ color: 'var(--t2)' }}>
          {[hw.bars && t('Bars {bars}', { bars: hw.bars }), hw.due && dueText(hw.due, t)].filter(Boolean).join(' · ')}
        </p>
      )}
      {hw.roomId && (
        <button onClick={() => onOpen(hw.roomId!)} className="mt-2 max-w-full inline-flex items-center gap-1.5 py-1 text-sm font-semibold hover:underline" style={{ color: 'var(--accent-fg)' }}>
          <span className="truncate">{hw.scoreName}</span><span className="shrink-0">→</span>
        </button>
      )}
    </>
  );
}

// ── Student: homework on the front page ──────────────────────────────────────
function StudentCard({ hw, onStudio, onOpen }: { hw: Homework; onStudio: (s: Studio) => void; onOpen: (roomId: string) => void }) {
  const t = useT();
  const [note, setNote] = useState(hw.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function answer(status: HomeworkStatus | null) {
    setBusy(true); setError('');
    try { onStudio(await answerHomework(hw.id, status, note)); } catch (e) { setError(say(e)); }
    setBusy(false);
  }
  return (
    <div className="p-4 min-w-0" style={{ background: 'var(--modal-bg)', border: '1px solid var(--border)', borderRadius: 'var(--r-lg)' }}>
      <Facts hw={hw} onOpen={onOpen} />
      <div className="flex gap-2 mt-3" role="group" aria-label={t('How is it going?')}>
        {ANSWERS.map(a => {
          const on = hw.status === a.value;
          return (
            <button key={a.value} disabled={busy} aria-pressed={on} onClick={() => answer(on ? null : a.value)}
              className="flex-1 min-h-11 px-1.5 text-[13px] font-semibold leading-tight disabled:opacity-60"
              style={{ borderRadius: 'var(--r-md)', border: `1.5px solid ${on ? a.color : 'var(--border-md)'}`, background: on ? a.color : 'transparent', color: on ? '#fff' : 'var(--t)' }}>
              {t(a.label)}
            </button>
          );
        })}
      </div>
      {hw.status && (
        <form className="flex gap-2 mt-2" onSubmit={e => { e.preventDefault(); answer(hw.status); }}>
          <input value={note} onChange={e => setNote(e.target.value)} maxLength={500} aria-label={t('A note to your teacher (optional)')}
            placeholder={t('A note to your teacher (optional)')} className={`${input} min-w-0`} />
          {note.trim() !== hw.note && (
            <button type="submit" disabled={busy} className="shrink-0 px-4 text-sm font-semibold rounded-xl bg-indigo-600 text-white disabled:opacity-50">{t('Send')}</button>
          )}
        </form>
      )}
      {error && <p role="alert" className="text-xs mt-2" style={{ color: '#c81e2b' }}>{t(error)}</p>}
    </div>
  );
}

export function MyHomework({ teachers, onStudio, onOpen }: { teachers: Teacher[]; onStudio: (s: Studio) => void; onOpen: (roomId: string) => void }) {
  const t = useT();
  const [showDone, setShowDone] = useState(false);
  async function leave(teacher: Teacher) {
    if (!window.confirm(t('Leave {name}? The homework between you will be deleted.', { name: teacher.name || t('Your teacher') }))) return;
    try { onStudio(await endConnection(teacher.id)); } catch (e) { window.alert(t(say(e))); }
  }
  return (
    <>
      {teachers.map(teacher => {
        const open = teacher.homework.filter(h => h.status !== 'can');
        const done = teacher.homework.filter(h => h.status === 'can');
        return (
          <section key={teacher.id} className="mo-rise relative z-30 w-full max-w-[1072px] mb-5 text-left">
            <div className="flex items-center gap-2 mb-2 px-1">
              <h3 className="flex-1 min-w-0 truncate text-sm font-semibold u-text">{t('Homework from {name}', { name: teacher.name || t('Your teacher') })}</h3>
              {done.length > 0 && (
                <button onClick={() => setShowDone(v => !v)} aria-expanded={showDone} className="shrink-0 text-xs py-1 hover:underline" style={{ color: 'var(--accent-fg)' }}>
                  {showDone ? t('Hide finished') : t('Finished ({n})', { n: done.length })}
                </button>
              )}
              <RowMenu items={[{ label: t('Leave this teacher'), danger: true, onClick: () => leave(teacher) }]} />
            </div>
            {open.length === 0 && (
              <p className="px-4 py-3 text-sm" style={{ background: 'var(--modal-bg)', border: '1px solid var(--border)', borderRadius: 'var(--r-lg)', color: 'var(--t2)' }}>
                {done.length ? t('All done. Well played!') : t('Nothing to practise yet. New homework shows up here.')}
              </p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {[...open, ...(showDone ? done : [])].map(h => <StudentCard key={h.id} hw={h} onStudio={onStudio} onOpen={onOpen} />)}
            </div>
          </section>
        );
      })}
    </>
  );
}

// ── Student: opening the teacher's invite ────────────────────────────────────
export function InviteDialog({ code, signedIn, onSignIn, onAccepted, onClose }: {
  code: string; signedIn: boolean; onSignIn: () => void; onAccepted: (s: Studio) => void; onClose: () => void;
}) {
  const t = useT();
  const [teacher, setTeacher] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let off = false;
    readInvite(code).then(i => { if (!off) setTeacher(i.teacherName); }).catch(e => { if (!off) setError(say(e)); });
    return () => { off = true; };
  }, [code]);
  async function accept() {
    setBusy(true); setError('');
    try { onAccepted(await acceptInvite(code)); } catch (e) { setError(say(e)); setBusy(false); }
  }
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={t('Invitation')}>
      <div className="unino-modal w-full max-w-sm p-6 rounded-2xl shadow-2xl text-center" style={{ backgroundColor: 'var(--modal-bg)', border: '1px solid var(--border-md)' }}>
        <div className="mb-3" style={{ color: 'var(--accent-fg)' }}><Glyph name="people" size={34} /></div>
        {teacher !== null && (
          <>
            <h2 className="text-lg font-bold u-text">{t('{name} invites you as a student', { name: teacher || t('Your teacher') })}</h2>
            <p className="text-sm leading-relaxed mt-2 mb-5" style={{ color: 'var(--t2)' }}>
              {t('You’ll see your homework here and can tell your teacher how practice is going.')}
              {!signedIn && ` ${t('Sign in or create an account first.')}`}
            </p>
          </>
        )}
        {error && <p role="alert" className="text-sm mb-4" style={{ color: '#c81e2b' }}>{t(error)}</p>}
        {teacher === null && !error && <p className="text-sm mb-4" style={{ color: 'var(--t2)' }}>{t('Opening…')}</p>}
        {teacher !== null && (
          <button onClick={signedIn ? accept : onSignIn} disabled={busy} className="w-full py-3 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50">
            {signedIn ? t('Accept') : t('Sign in')}
          </button>
        )}
        <button onClick={onClose} className="mt-2 w-full py-2.5 text-sm" style={{ color: 'var(--t2)' }}>{teacher !== null ? t('Not now') : t('Close')}</button>
      </div>
    </div>
  );
}

// ── Teacher: students and their homework ─────────────────────────────────────
function InviteRow({ student }: { student: Student }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const link = inviteLink(student.code!);
  async function copy() {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch {}
  }
  return (
    <div className="p-3.5" style={{ background: 'var(--accent-bg)', borderRadius: 'var(--r-lg)' }}>
      <p className="text-sm mb-2 u-text">{t('Send this link to {name}. It works once, for one person.', { name: student.name })}</p>
      <div className="flex gap-2">
        <input readOnly value={link} onFocus={e => e.target.select()} aria-label={t('Invite link')} className={`${input} min-w-0`} />
        <button onClick={copy} className="shrink-0 px-4 rounded-xl text-sm font-semibold bg-indigo-600 text-white">{copied ? t('Copied') : t('Copy')}</button>
      </div>
    </div>
  );
}

function GiveForm({ student, rooms, onStudio, onDone }: { student: Student; rooms: LibraryRoom[]; onStudio: (s: Studio) => void; onDone: () => void }) {
  const t = useT();
  const [hw, setHw] = useState({ text: '', roomId: '', bars: '', due: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof typeof hw) => (e: { target: { value: string } }) => setHw(v => ({ ...v, [k]: e.target.value }));
  // This student's scores first
  const mine = (r: LibraryRoom) => (r.studentTag === student.name ? 0 : 1);
  const sorted = [...rooms].sort((a, b) => mine(a) - mine(b));
  async function give(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { onStudio(await giveHomework(student.id, hw)); onDone(); } catch (err) { setError(say(err)); setBusy(false); }
  }
  const label = 'block text-xs font-medium mb-1';
  return (
    <form onSubmit={give} className="flex flex-col gap-3 p-4" style={{ border: '1px solid var(--accent)', borderRadius: 'var(--r-lg)' }}>
      <label><span className={label} style={{ color: 'var(--t2)' }}>{t('What to practise')}</span>
        <textarea value={hw.text} onChange={set('text')} required maxLength={1000} rows={3} autoFocus placeholder={t('e.g. Slowly with a metronome at 60, then a little faster')} className={`${input} resize-y`} /></label>
      <label><span className={label} style={{ color: 'var(--t2)' }}>{t('Score (optional)')}</span>
        <select value={hw.roomId} onChange={set('roomId')} className={input}>
          <option value="">{t('No score')}</option>
          {sorted.map(r => <option key={r.roomId} value={r.roomId}>{r.scoreName}{r.studentTag ? ` · ${r.studentTag}` : ''}</option>)}
        </select></label>
      {hw.roomId && <p className="text-xs -mt-1.5" style={{ color: 'var(--t2)' }}>{t('The student can open this score and see everything on it.')}</p>}
      <div className="grid grid-cols-2 gap-3">
        <label className="min-w-0"><span className={label} style={{ color: 'var(--t2)' }}>{t('Bars (optional)')}</span>
          <input value={hw.bars} onChange={set('bars')} maxLength={40} placeholder="5–12" className={input} /></label>
        <label className="min-w-0"><span className={label} style={{ color: 'var(--t2)' }}>{t('For when (optional)')}</span>
          <input type="date" value={hw.due} onChange={set('due')} className={`${input} min-w-0`} /></label>
      </div>
      {error && <p role="alert" className="text-xs" style={{ color: '#c81e2b' }}>{t(error)}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="px-4 py-2 text-sm" style={{ color: 'var(--t2)' }}>{t('Cancel')}</button>
        <button type="submit" disabled={busy || !hw.text.trim()} className="px-4 py-2 rounded-xl text-sm font-semibold bg-indigo-600 text-white disabled:opacity-50">{t('Give homework')}</button>
      </div>
    </form>
  );
}

function StudentView({ student, rooms, onStudio, onOpen, onBack }: {
  student: Student; rooms: LibraryRoom[]; onStudio: (s: Studio) => void; onOpen: (roomId: string) => void; onBack: () => void;
}) {
  const t = useT();
  const [giving, setGiving] = useState(false);
  const [error, setError] = useState('');
  const { id, news } = student;
  // Looking at the answers clears the "new" badge
  useEffect(() => { if (news) markSeen(id).then(onStudio).catch(() => {}); }, [id, news, onStudio]);
  async function run(p: Promise<Studio>, after?: () => void) { setError(''); try { onStudio(await p); after?.(); } catch (e) { setError(say(e)); } }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <button onClick={onBack} className="py-1 pr-2 text-sm" style={{ color: 'var(--accent-fg)' }}>← {t('Students')}</button>
        <h3 className="flex-1 min-w-0 truncate text-base font-bold u-text">{student.name}</h3>
        <RowMenu items={[{ label: t('Remove this student'), danger: true, onClick: () => {
          if (window.confirm(t('Remove {name}? Their homework will be deleted too. Scores stay.', { name: student.name }))) run(endConnection(student.id), onBack);
        } }]} />
      </div>
      {student.code && <InviteRow student={student} />}
      {error && <p role="alert" className="text-xs" style={{ color: '#c81e2b' }}>{t(error)}</p>}
      {giving
        ? <GiveForm student={student} rooms={rooms} onStudio={onStudio} onDone={() => setGiving(false)} />
        : <button onClick={() => setGiving(true)} className="w-full py-3 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white">+ {t('Give homework')}</button>}
      {student.homework.length === 0 && !giving && <p className="text-sm text-center py-6" style={{ color: 'var(--t2)' }}>{t('No homework yet.')}</p>}
      {student.homework.map(h => {
        const a = ANSWERS.find(x => x.value === h.status);
        return (
          <div key={h.id} className="p-4" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-lg)' }}>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={a ? { background: a.color, color: '#fff' } : { border: '1px solid var(--border-md)', color: 'var(--t2)' }}>
                {a ? t(a.label) : t('No answer yet')}
              </span>
              <span className="flex-1" />
              <RowMenu items={[{ label: t('Delete homework'), danger: true, onClick: () => run(deleteHomework(h.id)) }]} />
            </div>
            <Facts hw={h} onOpen={onOpen} />
            {h.note && <p className="mt-2 px-3 py-2 text-sm whitespace-pre-wrap break-words u-text" style={{ background: 'var(--modal-bg)', borderRadius: 'var(--r-md)' }}>“{h.note}”</p>}
          </div>
        );
      })}
    </div>
  );
}

export function StudentsPanel({ studio, rooms, teacherName, initial, onStudio, onOpen, onClose }: {
  studio: Studio; rooms: LibraryRoom[]; teacherName: string; initial?: string;
  onStudio: (s: Studio) => void; onOpen: (roomId: string) => void; onClose: () => void;
}) {
  const t = useT();
  const [openId, setOpenId] = useState<string | undefined>(initial);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const student = studio.students.find(s => s.id === openId);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const before = new Set(studio.students.map(s => s.id));
      const next = await addStudent(name, teacherName);
      onStudio(next); setName('');
      setOpenId(next.students.find(s => !before.has(s.id))?.id);
    } catch (err) { setError(say(err)); }
    setBusy(false);
  }
  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label={t('Students and homework')}>
      <div className="flex-1 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="unino-modal w-full max-w-lg flex flex-col shadow-2xl overflow-hidden"
        style={{ animation: 'slideInRight 0.45s var(--cp-ease)', backgroundColor: 'var(--panel-bg)', borderLeft: '1px solid var(--panel-border)' }}>
        <div className="flex items-center justify-between px-5 py-4 shrink-0" style={{ borderBottom: '1px solid var(--divider)' }}>
          <h2 className="text-base font-semibold u-text">{t('Students and homework')}</h2>
          <button onClick={onClose} aria-label={t('Close')} className="w-9 h-9 flex items-center justify-center rounded-lg" style={{ color: 'var(--t2)' }}><Glyph name="close" size={14} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {student ? (
            <StudentView key={student.id} student={student} rooms={rooms} onStudio={onStudio} onOpen={onOpen} onBack={() => setOpenId(undefined)} />
          ) : (
            <div className="flex flex-col gap-4">
              <form onSubmit={add}>
                <label className="block text-sm mb-2 u-text" htmlFor="new-student">{t('Add a student, then send them their invite link.')}</label>
                <div className="flex gap-2">
                  <input id="new-student" value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder={t('Student’s name')} className={`${input} min-w-0`} />
                  <button type="submit" disabled={busy || !name.trim()} className="shrink-0 px-4 rounded-xl text-sm font-semibold bg-indigo-600 text-white disabled:opacity-50">{t('Add')}</button>
                </div>
                {error && <p role="alert" className="text-xs mt-2" style={{ color: '#c81e2b' }}>{t(error)}</p>}
              </form>
              <div className="flex flex-col gap-2">
                {studio.students.map(s => {
                  const open = s.homework.filter(h => h.status !== 'can').length;
                  const help = s.homework.filter(h => h.status === 'help').length;
                  return (
                    <button key={s.id} onClick={() => setOpenId(s.id)} className="w-full flex items-center gap-3 px-4 py-3 text-left unino-session-row" style={{ borderRadius: 'var(--r-lg)' }}>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-semibold truncate u-text">{s.name}</span>
                        <span className="block text-xs mt-0.5" style={{ color: help ? '#c2410c' : 'var(--t2)' }}>
                          {!s.joined ? t('Invite not accepted yet') : help ? t('Needs help with {n}', { n: help }) : open ? t('{n} to practise', { n: open }) : t('Nothing open')}
                        </span>
                      </span>
                      {s.news > 0 && <span className="shrink-0 text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: 'var(--accent-solid)', color: '#fff' }}>{t('{n} new', { n: s.news })}</span>}
                      <span className="shrink-0" style={{ color: 'var(--t3)' }}>›</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
