'use client';

import { useEffect, useRef, useState } from 'react';
import Glyph from './Glyph';
import { useT, useLang } from '../lib/i18n';
import { backendUrl } from '../lib/config';
import { parseMusicXml, type ScoreModel } from '../lib/musicxml';
import { parseMidi } from '../lib/midi';
import { ScorePlayer, isPercussion, soundForPart, SOUNDS, type Instrument, type Sound } from '../lib/scorePlayer';
import { ScoreFollower, type OffNote } from '../lib/scoreFollower';
import { usePitch } from '../hooks/usePitch';

// Plays the recognized score: start/stop, speed, sound. While playing it highlights the bar
// being played and keeps it on screen (turning pages). Each person plays on their own device.
export interface AiMark { bar: number; kind: string; text: string }

export default function PlaybackBar({ roomId, ready, version, partial, imported, barBoxCount, startBar, onBar, keepInView, onScore, onMarkOffNotes, isHost, onAiMarks, canPick, pickMode, onPickMode, pickedBar, onLoopBars, readingScore, syncIn, follow, onSyncOut, showBarNumbers, onToggleBarNumbers, onOpenBars, onFollowPlay, startNear, simple }: {
  simple?: boolean;                     // everyday buttons only: AI marks move into the More panel
  onFollowPlay?: () => void;            // Play was pressed or a bar chosen: the page goes along again
  startNear?: (bar: number) => number;  // the person looked elsewhere: start on the page they are looking at
  syncIn?: { playing: boolean; t: number; tempo: number; on: boolean; received: number } | null; // teacher's player (students)
  follow?: boolean; // student follows the teacher (their choice, or the teacher is leading)
  onSyncOut?: (msg: { playing: boolean; t: number; tempo: number; on: boolean }) => void;            // send mine (teacher)
  readingScore?: { page: number; total: number | null } | null; // recognition running: pages read so far
  showBarNumbers?: boolean;             // bar numbers drawn on the score
  onToggleBarNumbers?: () => void;
  onOpenBars?: () => void;              // the Bars panel (numbers, highlight, check and fix bars)
  canPick?: boolean;                    // bar boxes exist, so bars can be clicked on the score
  pickMode?: boolean;                   // "click the score to play" is on
  onPickMode?: (on: boolean) => void;
  pickedBar?: { n: number; shift: boolean; nonce: number } | null; // a bar clicked on the score in that mode
  onLoopBars?: (r: { from: number; to: number } | null) => void;  // shade the looped bars on the score
  roomId: string;
  imported?: { name: string; kind: string } | null; // teacher-added MusicXML/MIDI (used instead of recognition)
  barBoxCount?: number;                 // bars found on the PDF (to warn when the file doesn't match)
  ready: boolean;                       // the score has been recognized (with MusicXML)
  version?: string;                     // changes when more pages become ready: reload the notes
  partial?: boolean;                    // only the first pages are ready so far
  startBar: number | null;              // highlighted bar: play from there
  onBar: (bar: number | null) => void;  // bar being played (null when stopped)
  keepInView: (bar: number) => void;    // scroll so the bar is visible
  onScore?: (score: ScoreModel | null) => void;
  // Put the out-of-tune notes found while following on the score as marks
  onMarkOffNotes?: (notes: OffNote[]) => void;
  isHost?: boolean;
  // AI teaching marks to place on the score (teacher only)
  onAiMarks?: (marks: AiMark[]) => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState('');
  async function askAi() {
    if (aiBusy) return;
    setAiBusy(true); setAiMsg('');
    try {
      let hostToken: string | null = null;
      try { hostToken = localStorage.getItem(`unino_host_${roomId}`); } catch {}
      let supabaseToken: string | null = null;
      if (!hostToken) {
        try {
          const { supabase } = await import('../lib/supabase');
          const { data } = await supabase.auth.getSession();
          supabaseToken = data.session?.access_token ?? null;
        } catch {}
      }
      const res = await fetch(backendUrl(`/omr/${roomId}/ai-marks`), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostToken, supabaseToken, instrument: score && effectiveSound(0) === 'violin' ? 'violin' : 'cello', lang }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setAiMsg(t(data.message || 'The AI could not make suggestions right now. Try again in a minute.')); return; }
      const marks: AiMark[] = Array.isArray(data.marks) ? data.marks : [];
      if (!marks.length) { setAiMsg(t('The AI had no suggestions for this score.')); return; }
      onAiMarks?.(marks);
      setAiMsg(t('{n} AI marks added. Undo removes them all.', { n: marks.length }));
    } catch {
      setAiMsg(t('Could not reach our server. Check your connection.'));
    } finally { setAiBusy(false); }
  }
  const [score, setScore] = useState<ScoreModel | null>(null);
  const [loadError, setLoadError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [loadingSounds, setLoadingSounds] = useState(false);
  const [tempo, setTempo] = useState(80);
  // Each part's sound is chosen in the mixer; 'auto' = by the part's name / clef
  const instrument: Instrument = 'auto';
  const playerRef = useRef<ScorePlayer | null>(null);
  // Where Play starts: a bar the person picks (or the highlighted bar), or where they paused.
  const [fromBar, setFromBar] = useState(1);
  const [resumeAt, setResumeAt] = useState<number | null>(null);  // performance seconds, after a pause
  const [atBar, setAtBar] = useState<number | null>(null);         // bar now playing / paused on
  const onBarRef = useRef(onBar);
  const keepRef = useRef(keepInView);
  const onScoreRef = useRef(onScore);
  useEffect(() => { onBarRef.current = onBar; keepRef.current = keepInView; onScoreRef.current = onScore; });

  // Load the notes: the teacher's imported file if there is one (exact), else the recognized score.
  useEffect(() => {
    if (!ready && !imported) return;
    let cancelled = false;
    (async () => {
      try {
        let model: ScoreModel;
        if (imported) {
          const res = await fetch(backendUrl(`/omr/${roomId}/import`));
          if (!res.ok) throw new Error('missing');
          model = imported.kind === 'midi' ? parseMidi(await res.arrayBuffer()) : parseMusicXml(await res.text());
        } else {
          const res = await fetch(backendUrl(`/omr/${roomId}/score-xml`));
          if (!res.ok) throw new Error('missing');
          model = parseMusicXml(await res.text());
        }
        if (cancelled) return;
        setScore(model);
        onScoreRef.current?.(model);
        if (model.tempo) setTempo(Math.round(Math.min(200, Math.max(30, model.tempo))));
        setLoadError('');
      } catch {
        if (!cancelled) setLoadError(t('Could not load the recognized notes.'));
      }
    })();
    return () => { cancelled = true; };
  }, [ready, roomId, version, imported?.name, imported?.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // More pages arrived: give the running player the longer score instead of starting over.
  useEffect(() => {
    if (!score) return;
    const existing = playerRef.current;
    if (existing) {
      existing.setScore(score);
      const f = followerRef.current;
      if (f) { const nf = new ScoreFollower(score); nf.startAt(f.bar || 1); nf.off = f.off; followerRef.current = nf; }
      return;
    }
    const p = new ScorePlayer(score);
    p.onBar = bar => { setAtBar(bar); onBarRef.current(bar); keepRef.current(bar); };
    p.onEnd = () => { setPlaying(false); setResumeAt(null); setAtBar(null); setFromBar(1); onBarRef.current(null); };
    p.onLoading = setLoadingSounds;
    playerRef.current = p;
  }, [score]);
  // Stop sound when the bar goes away.
  useEffect(() => () => { playerRef.current?.dispose(); playerRef.current = null; }, []);

  useEffect(() => { playerRef.current?.setTempo(tempo); }, [tempo, score]);

  // ── Parts mixer: each part's sound, mute, solo and volume (what you see is what plays) ──
  const [partSounds, setPartSounds] = useState<Record<number, Sound>>({});
  const [muted, setMuted] = useState<number[]>([]);
  const [solo, setSolo] = useState<number | null>(null);
  const [vols, setVols] = useState<Record<number, number>>({});
  const [handVols, setHandVols] = useState<Record<number, [number, number]>>({});   // piano: right, left
  const [activeParts, setActiveParts] = useState<number[]>([]);
  // Percussion starts muted: there is no drum sound yet, and its lines would play as wrong notes.
  // Start fresh only when the parts change. While a long score is being read, a new version arrives
  // after every page; the teacher's mutes and volumes must survive that.
  const partCount = score?.parts?.length ?? 0;
  useEffect(() => { setPartSounds({}); setMuted((score?.parts ?? []).flatMap((n, i) => (isPercussion(n) ? [i] : []))); setSolo(null); setVols({}); setHandVols({}); }, [partCount]); // eslint-disable-line react-hooks/set-state-in-effect
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !score) return;
    const n = score.parts?.length ?? 1;
    p.mutedParts = new Set(Array.from({ length: n }, (_, i) => i).filter(i => (solo != null ? i !== solo : muted.includes(i))));
    p.partVolume = vols;
    p.handVolume = handVols;
    const changed = JSON.stringify(p.partSounds) !== JSON.stringify(partSounds);
    p.partSounds = partSounds;
    if (changed && p.playing) void p.play(p.currentTime()); // load the new sound and carry on
  }, [partSounds, muted, solo, vols, handVols, score]);
  const twoHands = new Set((score?.notes ?? []).filter(n => n.hand === 1).map(n => n.part ?? 0));   // parts written for two hands
  const effectiveSound = (i: number): Sound => partSounds[i] ?? (score ? soundForPart(score, i) : 'piano');
  // ── Loop bars A–B ──
  const [looping, setLooping] = useState(false);
  const [loopFrom, setLoopFrom] = useState(1);
  const [loopTo, setLoopTo] = useState(4);
  useEffect(() => {
    playerRef.current?.setLoopBars(looping ? { from: loopFrom, to: loopTo } : null);
    onLoopBars?.(looping ? { from: loopFrom, to: loopTo } : null);
  }, [looping, loopFrom, loopTo, score]); // eslint-disable-line react-hooks/exhaustive-deps
  // Choosing a loop by tapping two bars on the score (works on touch screens, no Shift key needed)
  const [loopPick, setLoopPick] = useState<null | 'first' | { from: number }>(null);
  function toggleLoop() {
    if (loopPick) { setLoopPick(null); onLoopBars?.(null); onPickMode?.(false); return; }        // cancel choosing
    if (!looping && canPick && onPickMode) { setLoopPick('first'); onPickMode(true); return; }
    if (!looping) {
      const a = startBar ?? 1;
      const max = score?.bars.length ?? a;
      setLoopFrom(a); setLoopTo(Math.min(max, a + 3));
    }
    setLooping(l => !l);
  }

  // ── Teacher adds / removes a MusicXML or MIDI file ──
  const fileRef = useRef<HTMLInputElement>(null);
  const [importMsg, setImportMsg] = useState('');
  async function hostCreds() {
    let hostToken: string | null = null;
    try { hostToken = localStorage.getItem(`unino_host_${roomId}`); } catch {}
    let supabaseToken: string | null = null;
    if (!hostToken) {
      try { const { supabase } = await import('../lib/supabase'); const { data } = await supabase.auth.getSession(); supabaseToken = data.session?.access_token ?? null; } catch {}
    }
    return { hostToken, supabaseToken };
  }
  async function uploadScoreFile(file: File) {
    setImportMsg(t('Adding {name}…', { name: file.name }));
    try {
      const { hostToken, supabaseToken } = await hostCreds();
      const fd = new FormData();
      fd.append('score', file);
      if (hostToken) fd.append('hostToken', hostToken);
      if (supabaseToken) fd.append('supabaseToken', supabaseToken);
      const res = await fetch(backendUrl(`/omr/${roomId}/import`), { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      setImportMsg(res.ok ? t('Playing from {name}', { name: data.name || file.name }) : t(data.error || 'Could not read this file.'));
    } catch { setImportMsg(t('Could not reach our server. Check your connection.')); }
  }
  async function removeScoreFile() {
    const creds = await hostCreds();
    await fetch(backendUrl(`/omr/${roomId}/import/remove`), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(creds),
    }).catch(() => {});
    setImportMsg('');
  }

  // ── Follow me: listen to the player and move along the score ──
  const [following, setFollowing] = useState(false);
  const [offNotes, setOffNotes] = useState<OffNote[]>([]);
  const followerRef = useRef<ScoreFollower | null>(null);
  const firstSound = score ? effectiveSound(0) : 'piano';
  const micInstrument = firstSound === 'violin' || firstSound === 'cello' ? firstSound : 'custom';
  const { reading, error: micError } = usePitch(following, micInstrument);
  useEffect(() => {
    const f = followerRef.current;
    if (!following || !f || !reading) return;
    const before = f.bar;
    const bar = f.feed({ midi: reading.midi, cents: reading.cents, active: reading.active }, performance.now());
    if (bar !== before && bar > 0) { onBarRef.current(bar); keepRef.current(bar); }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show newly found out-of-tune notes
    if (f.off.length !== offNotes.length) setOffNotes([...f.off]);
  }, [reading, following]); // eslint-disable-line react-hooks/exhaustive-deps
  function toggleFollow() {
    if (following) { setFollowing(false); onBar(null); return; }
    if (!score) return;
    playerRef.current?.stop(); setPlaying(false); setResumeAt(null);
    const f = new ScoreFollower(score);
    f.startAt(fromBar);
    // eslint-disable-next-line react-hooks/immutability -- the follower lives in a ref and is updated outside rendering
    followerRef.current = f;
    setOffNotes([]);
    onBar(fromBar);
    setFollowing(true);
  }

  // Space bar starts/stops playback (not while typing).
  const toggleRef = useRef<() => void>(() => {});
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (e.code === 'Space' && !e.metaKey && !e.ctrlKey && playerRef.current) { e.preventDefault(); toggleRef.current(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function toggle() {
    const p = playerRef.current;
    if (!p) return;
    if (playing) { p.stop(); setPlaying(false); setResumeAt(p.currentTime()); return; } // pause: keep the place
    if (following) setFollowing(false);
    p.tempo = tempo; p.instrument = instrument;
    // Looked at another page since: play what is on the screen, instead of pulling the page back
    const here = resumeAt != null ? atBar ?? fromBar : fromBar;
    const near = looping ? here : startNear?.(here) ?? here;
    onFollowPlay?.();
    if (looping) p.playFromBar(Math.min(loopFrom, loopTo));
    else if (near !== here) { setFromBar(near); setResumeAt(null); p.playFromBar(near); }
    else if (resumeAt != null) void p.play(resumeAt);
    else p.playFromBar(fromBar);
    setPlaying(true);
  }
  /** Start (or jump) at a bar the person chose. */
  function goToBar(n: number) {
    const max = score?.bars.length ?? n;
    const bar = Math.max(1, Math.min(max, Math.round(n) || 1));
    setFromBar(bar); setResumeAt(null); onFollowPlay?.();
    const p = playerRef.current;
    if (p && playing) { p.instrument = instrument; p.playFromBar(bar); setTimeout(() => sendSyncRef.current(), 60); }
    else if (atBar != null) { setAtBar(null); onBar(null); }
  }
  /** Clicked on the score: play from that bar at once. Shift-click: loop from the start bar to it. */
  function pickBar(n: number, shift: boolean) {
    const p = playerRef.current;
    if (!p || !score) return;
    const bar = Math.max(1, Math.min(score.bars.length, n));
    onFollowPlay?.();
    if (loopPick === 'first') { setLoopPick({ from: bar }); onLoopBars?.({ from: bar, to: bar }); return; }
    if (loopPick) {
      const a = Math.min(loopPick.from, bar), z = Math.max(loopPick.from, bar);
      setLoopPick(null);
      setLoopFrom(a); setLoopTo(z); setLooping(true); setFromBar(a); setResumeAt(null);
      p.setLoopBars({ from: a, to: z });
      p.tempo = tempo; p.instrument = instrument;
      p.playFromBar(a); setPlaying(true);
      onPickMode?.(false); // both ends chosen: the score is for writing again
      return;
    }
    if (shift) {
      const a = atBar ?? fromBar;
      setLoopFrom(Math.min(a, bar)); setLoopTo(Math.max(a, bar)); setLooping(true);
      p.setLoopBars({ from: Math.min(a, bar), to: Math.max(a, bar) });
      if (!playing) { p.tempo = tempo; p.instrument = instrument; p.playFromBar(Math.min(a, bar)); setPlaying(true); }
      return;
    }
    if (looping) { setLooping(false); p.setLoopBars(null); }
    setFromBar(bar); setResumeAt(null);
    if (following) setFollowing(false);
    p.tempo = tempo; p.instrument = instrument;
    p.playFromBar(bar);
    setPlaying(true);
    onPickMode?.(false); // one tap is enough: the button switches itself off
    setTimeout(() => sendSyncRef.current(), 60);
  }
  const pickRef = useRef(pickBar);
  // eslint-disable-next-line react-hooks/refs -- the pick effect always calls the latest version
  pickRef.current = pickBar;
  useEffect(() => { if (pickedBar) pickRef.current(pickedBar.n, pickedBar.shift); }, [pickedBar]);

  // Progress line (moved every frame while playing) and the settings panel
  const progRef = useRef<HTMLDivElement>(null);
  const [showMore, setShowMore] = useState(false);
  const [showMix, setShowMix] = useState(false);   // the parts mixer drawer on the bar
  const [partFilter, setPartFilter] = useState('');   // find a part by name in a big score
  /** Click on the progress line: jump there (keeps playing if it was). */
  function seek(frac: number) {
    const p = playerRef.current;
    if (!p) return;
    const at = p.timeAt(frac);
    if (progRef.current) progRef.current.style.width = `${(100 * frac).toFixed(2)}%`;
    onFollowPlay?.();
    if (playing) { p.instrument = instrument; void p.play(at); setTimeout(() => sendSyncRef.current(), 60); } else setResumeAt(at);
  }

  // ── Synced playback ──
  // Teacher: "Students hear it too" sends play / pause / position / speed to the room.
  // Students: follow the teacher's playback (they can switch it off and play on their own).
  // On by default: students who follow the teacher hear the teacher's playback.
  const [shareSync, setShareSync] = useState(true);
  const followSync = follow !== false;
  const sendSync = (on = shareSync) => {
    const p = playerRef.current;
    if (!isHost || !onSyncOut || !p) return;
    onSyncOut({ playing: p.playing, t: p.playing ? p.heardPos() : p.currentTime(), tempo: p.tempo, on });
  };
  const sendSyncRef = useRef(sendSync);
  // eslint-disable-next-line react-hooks/refs -- the timers always call the latest version
  sendSyncRef.current = sendSync;
  // teacher: send on every change, and every second while playing (keeps students in step)
  useEffect(() => {
    if (!isHost || !shareSync) return;
    sendSyncRef.current(true);
    if (!playing) return;
    // the sounds may still be loading when Play is pressed: send again as soon as it really plays
    const first = setInterval(() => { if (playerRef.current?.playing) { sendSyncRef.current(true); clearInterval(first); } }, 100);
    const id = setInterval(() => sendSyncRef.current(true), 1000);
    return () => { clearInterval(first); clearInterval(id); };
  }, [isHost, shareSync, playing, tempo, fromBar]);
  // student: stop the teacher's playback when they stop following
  useEffect(() => {
    if (isHost || followSync) return;
    const p = playerRef.current;
    if (p?.playing) { p.stop(); setPlaying(false); } // eslint-disable-line react-hooks/set-state-in-effect
  }, [followSync, isHost]);
  // student: follow. Compare what each side hears; a small gap is ignored, a bigger one restarts
  // at the teacher's place (taken at the moment the sound really starts, network delay included).
  const syncStartRef = useRef(0);
  useEffect(() => {
    const p = playerRef.current;
    if (isHost || !syncIn || !followSync || !p || !score) return;
    if (!syncIn.on) return;
    if (syncIn.tempo && Math.round(syncIn.tempo) !== tempo) setTempo(Math.round(syncIn.tempo)); // eslint-disable-line react-hooks/set-state-in-effect
    if (syncIn.playing) {
      const msg = syncIn;
      const target = () => msg.t + ((performance.now() - msg.received) / 1000) * p.speedFor(msg.tempo || p.tempo);
      const starting = performance.now() - syncStartRef.current < 1000; // a restart is loading or just began
      if (!starting && (!p.playing || Math.abs(p.heardPos() - target()) > 0.12)) {
        syncStartRef.current = Infinity; // loading the sounds
        p.tempo = Math.round(msg.tempo) || p.tempo;
        void p.play(0, target).then(() => { syncStartRef.current = performance.now(); });
      }
      setPlaying(true); // eslint-disable-line react-hooks/set-state-in-effect
    } else if (p.playing) {
      p.stop(); setPlaying(false); setResumeAt(syncIn.t); // eslint-disable-line react-hooks/set-state-in-effect
    }
  }, [syncIn]); // eslint-disable-line react-hooks/exhaustive-deps

  // Count-in before the music starts
  const [countIn, setCountIn] = useState(false);
  useEffect(() => { if (playerRef.current) playerRef.current.countIn = countIn; }, [countIn, score]);

  // Move the playhead line along the playing bar (drawn by the PDF viewer, moved here every frame)
  useEffect(() => {
    if (!playing) { setActiveParts([]); return; } // eslint-disable-line react-hooks/set-state-in-effect
    let raf = 0, lastLight = 0;
    const step = () => {
      const act = playerRef.current?.activeParts();
      if (act && performance.now() - lastLight > 120) {
        lastLight = performance.now();
        const arr = [...act].sort();
        setActiveParts(prev => (prev.join() === arr.join() ? prev : arr));
      }
      const pos = playerRef.current?.position();
      if (pos && progRef.current) progRef.current.style.width = `${(100 * pos.t / (pos.total || 1)).toFixed(2)}%`;
      const pr = playerRef.current?.progress();
      if (pr) {
        document.querySelectorAll<SVGLineElement>('line[data-playhead]').forEach(el => {
          if (Number(el.dataset.bar) !== pr.bar) return;
          const x = Number(el.dataset.x) + Number(el.dataset.w) * pr.frac;
          el.setAttribute('x1', String(x)); el.setAttribute('x2', String(x));
        });
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const goToBarRef = useRef(goToBar);
  // eslint-disable-next-line react-hooks/refs -- the bar-click effect always calls the latest version
  goToBarRef.current = goToBar;
  // Clicking / highlighting a bar on the score: play from there (jumps there while playing).
  const hadStartRef = useRef(false);
  useEffect(() => {
    if (startBar != null) { hadStartRef.current = true; goToBarRef.current(startBar); }
    // the highlight was taken away: forget that bar too, so Play does not jump back to it
    else if (hadStartRef.current) { hadStartRef.current = false; setFromBar(1); }
  }, [startBar]);

  // eslint-disable-next-line react-hooks/refs -- the Space shortcut always calls the latest toggle
  toggleRef.current = toggle;

  const hasSource = ready || !!imported;
  if (!hasSource && !isHost && !readingScore) return null;
  // Part names for people: the AI reader calls a melody line "Voice", so show the instrument instead
  const parts = (score?.parts ?? []).map((name, i) =>
    score && /^voice\b/i.test(name) ? t(soundForPart(score, i) === 'cello' ? 'Cello' : 'Violin') : name);
  const mismatch = score && barBoxCount && Math.abs(score.bars.length - barBoxCount) > 0
    ? t('This file has {a} bars, the PDF {b}: highlights may be off.', { a: score.bars.length, b: barBoxCount }) : '';
  const fileInput = (
    <input ref={fileRef} type="file" accept=".mid,.midi,.musicxml,.xml,.mxl" className="hidden"
      onChange={e => { const f = e.target.files?.[0]; if (f) uploadScoreFile(f); e.target.value = ''; }} />
  );
  // Teacher, nothing to play yet: just offer to add a file.
  if (!hasSource && !readingScore) {
    return (
      <div className="cp-glass flex items-center gap-2 px-2 py-1.5 rounded-full">
        {fileInput}
        <button onClick={() => fileRef.current?.click()} className="cp-chip">
          ♪ {t('Add MusicXML / MIDI for playback')}
        </button>
        {importMsg && <span className="text-[11px] text-white/70 max-w-[220px] truncate">{importMsg}</span>}
      </div>
    );
  }
  const total = score?.bars.length ?? 0;
  const shownBar = atBar ?? fromBar;
  const readingText = readingScore
    ? (readingScore.total ? t('Reading the score: page {a} of {b}', { a: Math.min(readingScore.page + 1, readingScore.total), b: readingScore.total }) : t('Reading the score…'))
    : '';
  const title = loadError || (micError && t(micError)) || (!score ? (readingText || t('Loading notes…'))
    : following ? t('Listening…')
    : playing ? t('Playing') : resumeAt != null ? t('Paused') : t('Ready'));
  const caption = loopPick === 'first' ? t('Loop: tap the first bar on the score')
    : loopPick ? t('Loop: now tap the last bar')
    : importMsg || mismatch || aiMsg || (following
      ? (offNotes.length ? t('{n} notes out of tune', { n: offNotes.length }) : t('Play — the score follows you'))
      : loadingSounds ? t('Loading instrument sounds…')
      : readingScore && score ? readingText + ' · ' + t('the pages read so far can be played')
      : pickMode ? t('Tap a bar on the score to play from it.')
      : '');
  // loop range on the progress line (by written beats: close enough to show where it is)
  const loopF = (() => {
    if (!looping || !score?.totalBeats) return null;
    const lo = score.bars.find(b => b.n === Math.min(loopFrom, loopTo)), hi = score.bars.find(b => b.n === Math.max(loopFrom, loopTo));
    return lo && hi ? { a: lo.beat / score.totalBeats, b: (hi.beat + hi.beats) / score.totalBeats } : null;
  })();

  const nParts = Math.max(1, parts.length);
  const onCount = parts.filter((_, i) => !(solo != null ? solo !== i : muted.includes(i))).length;
  const shownParts = (parts.length ? parts : [t('Score')]).map((name, i) => ({ name, i }))
    .filter(q => !partFilter.trim() || q.name.toLowerCase().includes(partFilter.trim().toLowerCase()));
  const partOff = (i: number) => (solo != null ? solo !== i : muted.includes(i));
  const progressPct = score && total ? 0 : 0; // the line is moved every frame while playing (progRef)

  return (
    <div className={`relative ${showMix ? 'min-w-[calc(100vw-16px)] sm:min-w-[min(1040px,calc(100vw-150px))]' : ''}`} style={{ width: 'min(1040px, 100%)', minWidth: showMix ? undefined : 'min(1040px, calc(100vw - 150px))', fontFeatureSettings: '"tnum"' }}>
      {/* Settings: start bar, loop range, tempo on phones, score file */}
      {showMore && (
        <>
          <div className="fixed inset-0 z-[1]" onClick={() => setShowMore(false)} />
          <div className="cp-glass cp-solid cp-pop absolute bottom-full mb-2 right-0 z-[2] w-[300px] max-w-full p-4 rounded-[22px] flex flex-col gap-3.5 overflow-y-auto"
            style={{ transformOrigin: 'bottom right', maxHeight: 'calc(100dvh - 160px)', overscrollBehavior: 'contain' }}>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('Start at bar')}>
                <input type="number" min={1} max={total || 999} value={fromBar} aria-label={t('Start at bar')}
                  onChange={e => goToBar(Number(e.target.value))} className="cp-input w-full h-8 text-center text-[13px]" />
              </Field>
              <Field label={t('Loop bars')}>
                <div className="flex items-center gap-1">
                  <input type="number" min={1} max={total || 999} value={loopFrom} aria-label={t('Loop from bar')}
                    onChange={e => { setLoopFrom(Math.max(1, Number(e.target.value) || 1)); setLooping(true); }}
                    className="cp-input w-full h-8 text-center text-[13px]" />
                  <span style={{ color: 'var(--cp-ink-3)' }}>–</span>
                  <input type="number" min={1} max={total || 999} value={loopTo} aria-label={t('Loop to bar')}
                    onChange={e => { setLoopTo(Math.max(1, Number(e.target.value) || 1)); setLooping(true); }}
                    className="cp-input w-full h-8 text-center text-[13px]" />
                </div>
              </Field>
            </div>
            {/* The bar only holds what is used all the time; everything else lives here */}
            <div className="flex flex-col gap-1.5">
              {isHost && onAiMarks && (
                <button onClick={() => { askAi(); setShowMore(false); }} disabled={!score || aiBusy} className={`cp-chip ${simple ? '' : 'sm:hidden'} w-full justify-center`} style={{ boxShadow: 'inset 0 0 0 1px var(--cp-ink)' }}>
                  <Glyph name="spark" size={14} /> {aiBusy ? t('Thinking…') : t('AI marks')}
                </button>
              )}
              <button onClick={() => { toggleFollow(); setShowMore(false); }} aria-pressed={following} disabled={!score} className="cp-chip cp-rose w-full"
                title={t('Follow me: the score moves as you play')}>
                <Glyph name="mic" size={14} /> {following ? t('Stop listening') : t('Follow me')}
              </button>
              <MoreSwitch label={t('Count-in')} hint={t('One bar of clicks before playing')} on={countIn} onToggle={() => setCountIn(c => !c)} />
              {isHost && onSyncOut && (
                <MoreSwitch label={t('Students hear it')} hint={t('Students hear the same playback, in step with you')} on={shareSync}
                  onToggle={() => { const on = !shareSync; setShareSync(on); if (!on) sendSyncRef.current(false); }} />
              )}
              {onToggleBarNumbers && <MoreSwitch label={t('Bar numbers')} on={!!showBarNumbers} onToggle={onToggleBarNumbers} />}
              {onOpenBars && <button onClick={() => { onOpenBars(); setShowMore(false); }} className="cp-chip justify-between w-full">{t('Check / fix bars')} <span>→</span></button>}
            </div>
            <div className="sm:hidden">
              <Field label={t('Speed (quarter notes per minute)')}>
                <div className="flex items-center gap-3">
                  <input type="range" min={30} max={200} value={tempo} onChange={e => setTempo(Number(e.target.value))}
                    className="flex-1" style={{ accentColor: 'var(--cp-ink)' }} aria-label={t('Speed (quarter notes per minute)')} />
                  <span className="cp-serif text-[15px] w-12 text-right">♩ {tempo}</span>
                </div>
              </Field>
            </div>
            {isHost && (
              <div className="pt-3" style={{ borderTop: '0.5px solid var(--cp-hair)' }}>
                {fileInput}
                <button onClick={() => (imported ? removeScoreFile() : fileRef.current?.click())}
                  title={imported ? t('Stop using {name}; play the recognized score instead', { name: imported.name }) : t('Add a MusicXML or MIDI file: exact notes for demo or accompaniment')}
                  className="cp-chip w-full justify-center truncate">
                  {imported ? <>{imported.name} <Glyph name="close" size={12} /></> : t('Add MusicXML / MIDI file')}
                </button>
              </div>
            )}
          </div>
        </>
      )}

      <div className="cp-glass rounded-[28px] p-1.5">
        <div className="flex items-center justify-between gap-1.5 sm:gap-2 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
          <button onClick={() => goToBar(fromBar)} disabled={!score} title={t('Back to bar {n}', { n: fromBar })} aria-label={t('Back to bar {n}', { n: fromBar })}
            className="cp-btn w-9 h-9 rounded-full hidden xl:flex q-bottom-extra">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M6 5v14M18 6l-9 6 9 6z" /><rect x="5" y="5" width="2" height="14" rx="1" /></svg>
          </button>

          {/* Play / pause */}
          <button onClick={toggle} disabled={!score} data-tour="play"
            title={playing ? t('Pause') + ' (Space)' : t('Play the score') + ' (Space)'}
            aria-label={playing ? t('Pause') : t('Play the score')}
            className="w-11 h-11 rounded-full grid place-items-center shrink-0 disabled:opacity-40 transition-transform active:scale-90"
            style={{ background: 'var(--cp-ink)', color: 'var(--cp-paper)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.25), 0 8px 20px -8px rgba(0,0,0,.45)' }}>
            <span key={playing ? 'pa' : 'pl'} className="cp-pop grid place-items-center">
              {playing
                ? <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><rect x="6" y="5" width="4.2" height="14" rx="1.3" /><rect x="13.8" y="5" width="4.2" height="14" rx="1.3" /></svg>
                : <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><path d="M8.5 5.5v13a.8.8 0 0 0 1.2.7l10.2-6.5a.8.8 0 0 0 0-1.4L9.7 4.8a.8.8 0 0 0-1.2.7z" /></svg>}
            </span>
          </button>

          {/* Bar counter + what's happening */}
          <div className="flex flex-col justify-center shrink-0 w-[92px] sm:w-[108px] pl-1">
            <div className="flex items-baseline gap-1.5 leading-none">
              <span className="text-[10px] uppercase tracking-[0.14em]" style={{ color: 'var(--cp-live)' }}>{t('Bar')}</span>
              <span key={shownBar} className="cp-serif cp-pop text-[19px] tracking-tight">{shownBar}</span>
              {total > 0 && <span className="text-[11px]" style={{ color: 'var(--cp-ink-3)' }}>/ {total}</span>}
            </div>
            <span className="text-[10.5px] leading-tight mt-1 truncate" style={{ color: 'var(--cp-ink-2)' }} title={caption || title}>{caption || title}</span>
          </div>

          {/* Progress through the piece (click to jump); loop range shaded */}
          <div className="hidden xl:block relative flex-1 min-w-[80px] h-7 cursor-pointer group q-bottom-extra" title={t('Click to jump')}
            onClick={e => { const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / r.width); }}>
            <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[3px] group-hover:h-[5px] rounded-full overflow-hidden transition-all" style={{ background: 'var(--cp-wash)' }}>
              {loopF && <div className="absolute inset-y-0" style={{ left: `${loopF.a * 100}%`, width: `${(loopF.b - loopF.a) * 100}%`, background: 'rgba(80,150,220,.35)' }} />}
              <div ref={progRef} className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${progressPct}%`, background: 'var(--pop)' }} />
            </div>
          </div>

          {/* Tempo */}
          <div className="hidden sm:flex items-center shrink-0 rounded-full h-9 q-bottom-extra" style={{ background: 'var(--cp-wash)' }} title={t('Speed (quarter notes per minute)')}>
            <button onClick={() => setTempo(v => Math.max(30, v - 4))} aria-label={t('Slower')} className="w-8 h-9 text-[16px] rounded-full transition-transform active:scale-90" style={{ color: 'var(--cp-ink-2)' }}>−</button>
            <span className="cp-serif text-[15px] min-w-[46px] text-center"><span style={{ color: 'var(--cp-ink-3)' }}>♩</span> {tempo}</span>
            <button onClick={() => setTempo(v => Math.min(200, v + 4))} aria-label={t('Faster')} className="w-8 h-9 text-[16px] rounded-full transition-transform active:scale-90" style={{ color: 'var(--cp-ink-2)' }}>+</button>
          </div>

          {/* Practice tools: always visible, with words */}
          <div className="flex items-center gap-1.5 shrink-0 q-bottom-extra">
            {canPick && onPickMode && (
              <button onClick={() => onPickMode(!pickMode)} aria-pressed={!!pickMode} disabled={!score} className="cp-chip" title={t('Tap a bar on the score to play from it.')}>
                <ChipIcon><path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V11m0-1.5a1.5 1.5 0 0 1 3 0V11m0-.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.8-2.4L4.6 16a1.5 1.5 0 0 1 2.3-1.9L9 16" /></ChipIcon>
                <span className="hidden xl:inline">{t('Tap to play')}</span>
              </button>
            )}
            <button onClick={toggleLoop} aria-pressed={looping || !!loopPick} disabled={!score} className="cp-chip"
              title={loopPick ? t('Cancel') : t('Loop bars: tap the first and last bar on the score')}>
              <ChipIcon><path d="M17 2l3 3-3 3M3 11V9a4 4 0 0 1 4-4h13M7 22l-3-3 3-3M21 13v2a4 4 0 0 1-4 4H4" /></ChipIcon>
              <span className="hidden xl:inline">{loopPick ? t('Cancel') : t('Loop')}</span>
            </button>
            {following && <button onClick={toggleFollow} aria-pressed className="cp-chip cp-rose"
              title={t('Stop listening')}>
              <ChipIcon><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></ChipIcon>
              <span className="hidden xl:inline">{t('Listening')}</span>
            </button>}
          </div>

          {/* Parts, right on the bar: tap a part to mute it, S to hear only it; ▾ opens sound + volume */}
          <div className="flex items-center gap-1 shrink-0 q-bottom-extra rounded-full p-[3px]" style={{ background: 'var(--cp-wash)' }}>
            {parts.length > 2 && (
              // many parts: one compact chip (a light per part); names, mute and solo are in the drawer
              <button onClick={() => setShowMix(v => !v)} aria-expanded={showMix} className="h-7 px-2.5 rounded-full flex items-center gap-1.5 text-[12px] font-medium"
                style={{ background: 'var(--cp-glass-strong)', color: 'var(--cp-ink)' }} title={t('Parts: sound, mute, solo, volume')}>
                {/* a light per part only while they fit; a big score shows how many are on */}
                {parts.length <= 8 && parts.map((_, i) => (
                  <span key={i} className="w-2 h-2 rounded-full transition-all" style={{
                    background: activeParts.includes(i) && !partOff(i) ? 'var(--cp-live)' : partOff(i) ? 'transparent' : 'var(--cp-ink-3)',
                    boxShadow: activeParts.includes(i) && !partOff(i) ? '0 0 8px var(--cp-live)' : partOff(i) ? 'inset 0 0 0 1px var(--cp-ink-3)' : 'none' }} />
                ))}
                {parts.length <= 8
                  ? <span className="hidden sm:inline">{t('{n} parts', { n: parts.length })}</span>
                  : <span className="whitespace-nowrap">{onCount === parts.length ? t('{n} parts', { n: parts.length }) : t('{a} of {n} parts', { a: onCount, n: parts.length })}</span>}
              </button>
            )}
            {(parts.length > 2 ? [] : parts.length ? parts : [t('Score')]).map((name, i) => {
              const off = partOff(i), live = activeParts.includes(i) && !off;
              return (
                <div key={i} className={`${parts.length > 1 ? 'flex' : 'hidden sm:flex' /* one part: on phones the arrow is enough */} items-center rounded-full transition-all`} style={{ background: off ? 'transparent' : 'var(--cp-glass-strong)', boxShadow: off ? 'inset 0 0 0 1px var(--cp-hair)' : '0 1px 2px rgba(0,0,0,.08)' }}>
                  <button onClick={() => { setSolo(null); setMuted(m => (m.includes(i) ? m.filter(x => x !== i) : [...m, i])); }} aria-pressed={!off}
                    title={off ? t('Turn {part} on', { part: name }) : t('Mute {part} (e.g. the student plays it)', { part: name })}
                    className="h-7 pl-2.5 pr-2 rounded-full flex items-center gap-1.5 text-[12px] font-medium transition-transform active:scale-95"
                    style={{ color: off ? 'var(--cp-ink-3)' : 'var(--cp-ink)', textDecoration: off ? 'line-through' : 'none' }}>
                    <span className="w-2 h-2 rounded-full shrink-0 transition-all" style={{ background: live ? 'var(--cp-live)' : off ? 'transparent' : 'var(--cp-ink-3)',
                      boxShadow: live ? '0 0 8px var(--cp-live)' : off ? 'inset 0 0 0 1px var(--cp-ink-3)' : 'none' }} />
                    <span className="max-w-[72px] truncate">{name}</span>
                  </button>
                  {parts.length > 1 && (
                    <button onClick={() => setSolo(sv => (sv === i ? null : i))} aria-pressed={solo === i} title={t('Only {part}', { part: name })}
                      className="w-6 h-6 mr-0.5 rounded-full text-[10px] font-bold transition-all active:scale-90"
                      style={solo === i ? { background: 'var(--cp-ink)', color: 'var(--cp-paper)' } : { color: 'var(--cp-ink-3)' }}>S</button>
                  )}
                </div>
              );
            })}
            <button onClick={() => setShowMix(v => !v)} aria-expanded={showMix} disabled={!score} title={t('Parts: sound, mute, solo, volume')}
              className="w-7 h-7 rounded-full grid place-items-center transition-transform active:scale-90" style={{ color: 'var(--cp-ink-2)', transform: showMix ? 'rotate(180deg)' : 'none' }}>
              <ChipIcon><path d="M6 9l6 6 6-6" /></ChipIcon>
            </button>
          </div>

          {offNotes.length > 0 && onMarkOffNotes && (
            <button onClick={() => { onMarkOffNotes(offNotes); setOffNotes([]); followerRef.current?.clearOff(); }} className="cp-chip" style={{ color: 'var(--cp-live)' }}>
              {t('Mark them on the score')}
            </button>
          )}
          {isHost && onAiMarks && !simple && (
            <button onClick={askAi} disabled={!score || aiBusy} className="cp-chip q-bottom-extra hidden sm:flex" style={{ boxShadow: 'inset 0 0 0 1px var(--cp-ink)' }}
              title={aiMsg || t('AI suggests teaching marks for this score (fingering, shifts, bowing, hard spots)')}>
              <Glyph name="spark" size={14} /><span className="hidden xl:inline">{aiBusy ? t('Thinking…') : t('AI marks')}</span>
            </button>
          )}
          <button onClick={() => setShowMore(v => !v)} aria-pressed={showMore} title={t('Playback settings')} aria-label={t('Playback settings')}
            className="cp-chip q-bottom-extra">
            <ChipIcon><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></ChipIcon>
            <span className="hidden xl:inline">{t('More')}</span>
          </button>
        </div>

        {/* Mixer drawer: one row per part — what you set here is exactly what plays */}
        <div className="grid transition-all duration-500" style={{ gridTemplateRows: showMix ? '1fr' : '0fr', opacity: showMix ? 1 : 0,
          transitionTimingFunction: 'var(--cp-spring)' }}>
          <div className="overflow-hidden" inert={!showMix}>
            {parts.length > 2 && (
              <div className="flex items-center gap-1.5 flex-wrap px-2 pt-2.5">
                <span className="text-[12.5px] font-medium mr-auto pl-1 w-full sm:w-auto" style={{ color: 'var(--cp-ink-2)' }}>
                  {onCount === parts.length ? t('All {n} parts on', { n: parts.length }) : t('{a} of {n} parts on', { a: onCount, n: parts.length })}
                </span>
                {parts.length > 8 && (
                  <input type="search" value={partFilter} onChange={e => setPartFilter(e.target.value)} placeholder={t('Find a part')} aria-label={t('Find a part')}
                    className="cp-input h-8 px-3 text-[12.5px] w-[130px] flex-1 sm:flex-none" />
                )}
                <button onClick={() => { setSolo(null); setMuted([]); }} disabled={onCount === parts.length} className="cp-chip disabled:opacity-40">{t('All on')}</button>
                <button onClick={() => { setSolo(null); setMuted(parts.map((_, i) => i)); }} disabled={onCount === 0} className="cp-chip disabled:opacity-40"
                  title={t('Then turn on only the parts you want to hear')}>{t('Mute all')}</button>
              </div>
            )}
            {/* The list scrolls by itself, so every part can be reached on any screen */}
            <div className="flex flex-col gap-1.5 px-1 pt-2 pb-2 overflow-y-auto" tabIndex={-1}
              style={{ maxHeight: 'max(120px, min(56dvh, calc(100dvh - 270px)))', overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch', scrollbarWidth: 'thin', scrollbarColor: 'var(--cp-ink-3) transparent' }}>
              {shownParts.length === 0 && <p className="text-[13px] text-center py-4" style={{ color: 'var(--cp-ink-3)' }}>{t('No part with this name')}</p>}
              {shownParts.map(({ name, i }) => (
                <div key={i} className="flex items-center flex-wrap sm:flex-nowrap gap-2 sm:gap-3 rounded-[18px] px-3 py-2 transition-opacity shrink-0"
                  style={{ background: 'var(--cp-wash)', opacity: partOff(i) ? 0.5 : 1 }}>
                  <span className="w-2 h-2 rounded-full shrink-0 transition-all" title={t('Playing now')} style={{
                    background: activeParts.includes(i) && !partOff(i) ? 'var(--cp-live)' : 'var(--cp-hair)',
                    boxShadow: activeParts.includes(i) && !partOff(i) ? '0 0 8px var(--cp-live)' : 'none' }} />
                  <span className="cp-serif text-[15px] truncate w-[calc(100%-20px)] sm:w-[190px] sm:shrink-0" title={name}>{name}</span>
                  <select value={effectiveSound(i)} aria-label={t('Sound for {part}', { part: name })}
                    onChange={e => setPartSounds(ps => ({ ...ps, [i]: e.target.value as Sound }))}
                    className="cp-input h-8 pl-2 pr-1 text-[12.5px] shrink-0">
                    {SOUNDS.map(v => <option key={v} value={v}>{t(SOUND_LABEL[v])}</option>)}
                  </select>
                  <button onClick={() => { setSolo(null); setMuted(m => (m.includes(i) ? m.filter(x => x !== i) : [...m, i])); }} aria-pressed={muted.includes(i)}
                    title={t('Mute {part} (e.g. the student plays it)', { part: name })}
                    className="w-8 h-8 rounded-[10px] text-[12px] font-semibold shrink-0 transition-all active:scale-90"
                    style={muted.includes(i) ? { background: '#e5484d', color: '#fff' } : { background: 'var(--cp-wash)', color: 'var(--cp-ink-2)' }}>M</button>
                  {parts.length > 1 && (
                    <button onClick={() => setSolo(s => (s === i ? null : i))} aria-pressed={solo === i} title={t('Only {part}', { part: name })}
                      className="w-8 h-8 rounded-[10px] text-[12px] font-semibold shrink-0 transition-all active:scale-90"
                      style={solo === i ? { background: 'var(--cp-ink)', color: 'var(--cp-paper)' } : { background: 'var(--cp-wash)', color: 'var(--cp-ink-2)' }}>S</button>
                  )}
                  {twoHands.has(i) ? (
                    <div className="flex flex-1 basis-full sm:basis-0 gap-3 min-w-0">
                      {([['Right hand', 0], ['Left hand', 1]] as const).map(([label, h]) => (
                        <label key={h} className="flex items-center gap-1.5 flex-1 min-w-0 text-[12px]" style={{ color: 'var(--cp-ink-2)' }}>
                          <span className="shrink-0">{t(label)}</span>
                          <input type="range" min={0} max={150} value={Math.round((handVols[i]?.[h] ?? 1) * 100)}
                            onChange={e => { const v = Number(e.target.value) / 100; setHandVols(m => { const [r, l] = m[i] ?? [1, 1]; return { ...m, [i]: h ? [r, v] : [v, l] }; }); }}
                            className="flex-1 min-w-[50px]" style={{ accentColor: 'var(--cp-ink)' }} />
                        </label>
                      ))}
                    </div>
                  ) : (
                    <input type="range" min={0} max={150} value={Math.round((vols[i] ?? 1) * 100)} aria-label={t('Volume of {part}', { part: name })}
                      onChange={e => setVols(v => ({ ...v, [i]: Number(e.target.value) / 100 }))}
                      className="flex-1 min-w-[60px]" style={{ accentColor: 'var(--cp-ink)' }} />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const SOUND_LABEL: Record<Sound, string> = { piano: 'Piano', violin: 'Violin', cello: 'Cello', flute: 'Flute', clarinet: 'Clarinet', trumpet: 'Trumpet' };

function ChipIcon({ children }: { children: React.ReactNode }) {
  return <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="shrink-0">{children}</svg>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="cp-label">{label}</span>
      {children}
    </div>
  );
}

/** A line in the More panel that is on or off. */
function MoreSwitch({ label, hint, on, onToggle }: { label: string; hint?: string; on: boolean; onToggle: () => void }) {
  return (
    <button role="switch" aria-checked={on} onClick={onToggle} title={hint} className="cp-chip justify-between w-full">
      {label}
      <span className="relative w-8 h-[18px] rounded-full transition-colors" style={{ background: on ? 'var(--accent-solid)' : 'var(--cp-hair)' }}>
        <span className="absolute top-[2px] left-[2px] w-[14px] h-[14px] rounded-full bg-white transition-transform" style={{ transform: on ? 'translateX(14px)' : 'none' }} />
      </span>
    </button>
  );
}
