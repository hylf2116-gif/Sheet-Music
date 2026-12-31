// Lets a visitor play the scores shown on the home page: real notes and bar positions
// (public/hero/notes/*.json), played by the lesson player. The files were made by Unino's own reader
// from the pictures in public/hero and then checked against the print, bar by bar.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScoreModel } from './musicxml';
import type { ScorePlayer, Sound } from './scorePlayer';
import type { MyInstrument } from './instruments';

export type Box = [x: number, y: number, w: number, h: number];   // a bar, on a sheet of 1548 x 1180
interface HeroNotes { sounds: Sound[]; pages: Box[][]; score: ScoreModel }   // one sound per part

/** Scores with checked notes, and for how many of their three sheets. The others can only be drawn on. */
export const PLAYABLE: Partial<Record<MyInstrument, number>> = { cello: 3, viola: 3, violin: 1, flute: 1, piano: 1, trumpet: 1 };

let active: (() => void) | null = null;   // only one score sounds at a time

export function useHeroPlayer(instrument: MyInstrument | null) {
  const [notes, setNotes] = useState<HeroNotes | null>(null);
  const [bar, setBar] = useState<number | null>(null);   // the bar sounding now, counted from 1
  const [loading, setLoading] = useState(false);         // the recordings are still downloading
  const head = useRef<SVGLineElement>(null);             // the moving line
  const player = useRef<ScorePlayer | null>(null);
  const make = useRef<(() => ScorePlayer) | null>(null);
  const raf = useRef(0);

  // Everything is fetched before the tap: Safari only allows sound started directly by it
  useEffect(() => {
    if (!instrument || !PLAYABLE[instrument]) return;
    let gone = false;
    Promise.all([import('./scorePlayer'), fetch(`/hero/notes/${instrument}.json`).then(r => r.json() as Promise<HeroNotes>)]).then(([lib, data]) => {
      if (gone) return;
      make.current = () => {
        const p = new lib.ScorePlayer(data.score);
        p.partSounds = { ...data.sounds };
        p.onLoading = setLoading;
        return p;
      };
      setNotes(data);
    }).catch(() => {});   // no sound then; the score can still be drawn on
    return () => { gone = true; cancelAnimationFrame(raf.current); player.current?.dispose(); player.current = null; make.current = null; };
  }, [instrument]);

  const stop = useCallback(() => {
    cancelAnimationFrame(raf.current);
    player.current?.stop();
    setBar(null);
    setLoading(false);
  }, []);

  /** Play from one bar to another (both counted from 1). */
  const play = useCallback((from: number, to: number) => {
    if (!notes || !make.current) return;
    if (active !== stop) active?.();
    active = stop;
    const p = (player.current ??= make.current());
    cancelAnimationFrame(raf.current);
    p.onEnd = stop;
    p.unlock();
    p.playFromBar(from);
    setBar(from);
    const boxes = notes.pages.flat();
    const tick = () => {
      const at = p.playing ? p.progress() : null;
      if (at && at.bar > to) return stop();
      if (at) {
        setBar(at.bar);
        const [x, , w] = boxes[at.bar - 1];
        head.current?.setAttribute('transform', `translate(${(x + w * at.frac).toFixed(1)} 0)`);
      }
      raf.current = requestAnimationFrame(tick);
    };
    tick();
  }, [notes, stop]);

  return { notes, bar, loading, head, play, stop };
}
