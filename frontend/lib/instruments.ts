// The instrument a person plays, chosen in Settings and kept on this device only. The tuner opens
// with it, and a single-part score that does not name its instrument plays with its sound.
import { useSyncExternalStore } from 'react';
import type { InstrumentKey } from './pitch';
import type { Sound } from './scorePlayer';

export const MY_INSTRUMENTS = [
  { id: 'violin',    name: 'Violin',      tuner: 'violin', sound: 'violin' },
  { id: 'viola',     name: 'Viola',       tuner: 'viola',  sound: 'violin' },
  { id: 'cello',     name: 'Cello',       tuner: 'cello',  sound: 'cello' },
  { id: 'bass',      name: 'Bass',        tuner: 'bass',   sound: 'cello' },
  { id: 'piano',     name: 'Piano',       tuner: 'custom', sound: 'piano' },
  { id: 'guitar',    name: 'Guitar',      tuner: 'guitar', sound: 'piano' },
  { id: 'harp',      name: 'Harp',        tuner: 'custom', sound: 'piano' },
  { id: 'voice',     name: 'Voice',       tuner: 'voice',  sound: 'violin' },
  { id: 'flute',     name: 'Flute',       tuner: 'flute',  sound: 'flute' },
  { id: 'clarinet',  name: 'Clarinet',    tuner: 'custom', sound: 'clarinet' },
  { id: 'oboe',      name: 'Oboe',        tuner: 'custom', sound: 'clarinet' },
  { id: 'saxophone', name: 'Saxophone',   tuner: 'custom', sound: 'clarinet' },
  { id: 'trumpet',   name: 'Trumpet',     tuner: 'custom', sound: 'trumpet' },
  { id: 'horn',      name: 'Horn',        tuner: 'custom', sound: 'trumpet' },
  { id: 'trombone',  name: 'Trombone',    tuner: 'custom', sound: 'trumpet' },
  { id: 'drums',     name: 'Percussion',  tuner: 'custom', sound: 'piano' },
  { id: 'erhu',      name: 'Erhu',        tuner: 'erhu',   sound: 'violin' },
  { id: 'pipa',      name: 'Pipa',        tuner: 'pipa',   sound: 'piano' },
  { id: 'guzheng',   name: 'Guzheng',     tuner: 'custom', sound: 'piano' },
  { id: 'dizi',      name: 'Dizi',        tuner: 'custom', sound: 'flute' },
] as const satisfies readonly { id: string; name: string; tuner: InstrumentKey; sound: Sound }[];

export type MyInstrument = typeof MY_INSTRUMENTS[number]['id'];
const KEY = 'unino_instrument';
const listeners = new Set<() => void>();

export function savedInstrument() {
  try { const id = localStorage.getItem(KEY); return MY_INSTRUMENTS.find(i => i.id === id) ?? null; } catch { return null; }
}

export function saveInstrument(id: MyInstrument | null) {
  try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch {}
  listeners.forEach(f => f());
}

/** The chosen instrument, the same everywhere on the page (null = none chosen, or not known yet). */
export function useMyInstrument(): MyInstrument | null {
  return useSyncExternalStore(
    f => { listeners.add(f); return () => { listeners.delete(f); }; },
    () => savedInstrument()?.id ?? null,
    () => null,
  );
}
