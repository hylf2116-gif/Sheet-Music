'use client';

// The home page's score for visitors: tap a bar and it plays, draw on it and the student answers.

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { useT } from '../lib/i18n';
import { useHeroPlayer, type Box } from '../lib/heroPlayer';
import type { MyInstrument } from '../lib/instruments';

const W = 1548, H = 1180;
const IDLE = 12000;   // ms without a touch before the picture moves on by itself
type Point = [number, number];
const line = (p: Point[]) => 'M' + p.map(([x, y]) => `${Math.round(x)} ${Math.round(y)}`).join('L');

export function PlayingBar({ box, head }: { box: Box | null; head: RefObject<SVGLineElement | null> }) {
  return (
    <g style={{ display: box ? undefined : 'none' }}>
      {box && <rect x={box[0]} y={box[1]} width={box[2]} height={box[3]} rx="10" className="hl-bar" />}
      {/* always mounted, so the player can move it from the first frame */}
      <line ref={head} x1="0" x2="0" y1={box ? box[1] - 6 : 0} y2={box ? box[1] + box[3] + 6 : 0} className="hl-head" />
    </g>
  );
}

/** `heldRef` keeps the sheet in front while the visitor uses it; `pageRef` is the sheet in front;
 *  `toFirstRef` brings the first sheet back. */
export function useHeroPlay(instrument: MyInstrument | null, heldRef: RefObject<boolean>, pageRef: RefObject<number>, toFirstRef: RefObject<() => void>) {
  const t = useT();
  const { notes, bar, loading, head, play, stop } = useHeroPlayer(instrument);
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [answer, setAnswer] = useState<Point | null>(null);   // where the student puts a tick
  const [holding, setHolding] = useState(false);
  const drawing = useRef<{ id: number; from: Point; points: Point[]; moved: boolean } | null>(null);
  const [now, setNow] = useState<Point[] | null>(null);
  const reply = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const playing = bar != null;

  const hold = useCallback((on: boolean) => { heldRef.current = on; setHolding(on); }, [heldRef]);
  const clear = useCallback(() => { clearTimeout(reply.current); setStrokes([]); setAnswer(null); }, []);
  useEffect(() => () => clearTimeout(reply.current), []);
  useEffect(() => {
    if (!holding || playing || now) return;
    const id = setTimeout(() => { clear(); hold(false); }, IDLE);
    return () => clearTimeout(id);
  }, [holding, playing, now, strokes, answer, clear, hold]);

  if (!instrument) return { drawn: false, layer: null, caption: null };

  const at = (e: { nativeEvent: { offsetX: number; offsetY: number }; currentTarget: HTMLElement }): Point =>
    [e.nativeEvent.offsetX / e.currentTarget.clientWidth * W, e.nativeEvent.offsetY / e.currentTarget.clientHeight * H];
  // Bars of the sheet in front: number of the first one, and the last
  const range = () => {
    const before = notes!.pages.slice(0, pageRef.current).flat().length;
    return [before + 1, before + notes!.pages[pageRef.current].length];
  };
  /** From the first bar of the sheet in front; a sheet without checked notes gives way to the first one. */
  const playSheet = () => {
    if (!notes!.pages[pageRef.current]) { clear(); toFirstRef.current(); }
    const [first, last] = range();
    play(first, last);
  };
  const listen = ([x, y]: Point) => {
    if (!notes) return;
    if (!notes.pages[pageRef.current]) return playSheet();
    const [first, last] = range();
    // The nearest bar, so a tap between two lines counts too
    const far = notes.pages[pageRef.current].map(([bx, by, bw, bh]) => Math.hypot(Math.max(bx - x, 0, x - bx - bw), Math.max(by - y, 0, y - by - bh)));
    const i = far.indexOf(Math.min(...far));
    if (far[i] > 110) return;
    if (bar === first + i) stop(); else play(first + i, last);
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || drawing.current) return;
    hold(true);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    const p = at(e);
    drawing.current = { id: e.pointerId, from: p, points: [p], moved: false };
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    const p = at(e);
    if (!d.moved && Math.hypot(p[0] - d.from[0], p[1] - d.from[1]) < 6 * W / e.currentTarget.clientWidth) return;
    d.moved = true;
    d.points.push(p);
    setNow([...d.points]);
  };
  const up = () => {
    const d = drawing.current;
    if (!d?.moved) return;   // a tap: the click below plays the bar
    setNow(null);
    setStrokes(s => [...s.slice(-7), d.points]);
    clearTimeout(reply.current);
    const right = Math.max(...d.points.map(p => p[0])), top = Math.min(...d.points.map(p => p[1]));
    reply.current = setTimeout(() => setAnswer([Math.min(right + 28, W - 190), Math.max(top, 60)]), 650);
  };
  const click = (e: React.MouseEvent<HTMLDivElement>) => {
    const d = drawing.current;
    drawing.current = null;
    if (d && !d.moved) listen(d.from);
    else if (!d) listen(at(e));
  };
  const cancel = () => { drawing.current = null; setNow(null); };   // the finger scrolls the page instead

  const box = playing && notes ? notes.pages.flat()[bar - 1] : null;
  const name = t('Mia'), w = [...name].reduce((n, c) => n + (c > '\u2e80' ? 14 : 7.6), 18);
  const layer = (
    <>
      <svg className="hs-pens" viewBox={`0 0 ${W} ${H}`}>
        <PlayingBar box={box} head={head} />
        {[...strokes, ...(now ? [now] : [])].map((s, i) => <path key={i} d={line(s)} className="hl-ink" />)}
        {answer && (
          <g key={answer.join()} style={{ transform: `translate(${answer[0]}px, ${answer[1]}px)` }}>
            <path d="M0 26L22 50L66 -8" pathLength={1} className="hl-tick" />
            <g className="hl-pen"><g transform="scale(2.7)">
              <path d="M0 0L4.6 15.5L8 9.4L14.6 7.4Z" />
              <rect x="11" y="13" width={w} height="23" rx="11.5" /><text x={11 + w / 2} y="29" textAnchor="middle">{name}</text>
            </g></g>
          </g>
        )}
      </svg>
      <div className="hs-touch" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onClick={click} />
    </>
  );
  const caption = (
    <div className="hl-try">
      {notes && (
        <button onClick={() => { if (playing) { stop(); return; } hold(true); playSheet(); }}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden>{playing ? <rect x="2" y="2" width="10" height="10" rx="2" /> : <path d="M3 1.200v11.600L12.500 7z" />}</svg>
          {playing ? t('Stop') : t('Listen')}
        </button>
      )}
      <p aria-live="polite">{loading ? t('Loading the sound…') : answer ? t('In a lesson, your student sees it just as fast.') : notes ? t('Tap any bar to hear it, or draw on the score.') : t('Try drawing on the score.')}</p>
      {strokes.length > 0 && <button className="hl-clear" onClick={clear}>{t('Clear')}</button>}
    </div>
  );
  return { drawn: strokes.length > 0 || now != null, layer, caption };
}
