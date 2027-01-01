// Makes a correct performance sound played rather than typed. Works only from what is written, so
// every device works out exactly the same thing (synced playback depends on that):
//  - voicing: the top line sings, the notes under it and the left hand step back
//  - phrases: each one grows towards its high point and relaxes at its end
//  - time: the music takes a small breath where a phrase really ends, and slows into the last bar
// Written dynamics and accents stay in charge: these are small changes around them.

import type { PerfBar, PerfNote } from './performance';

const TOGETHER = 0.02;    // notes this close (seconds) are one chord
const BREATH = 0.09;      // how much longer the last beat of a phrase takes
const LAST_BAR = 0.16;    // the same for the last bar of the piece

/** beats[i]: length of perf bar i in quarter notes. closes: notes that end a phrase (breath, fermata). */
export function addExpression(notes: PerfNote[], bars: PerfBar[], beats: number[], closes: Set<PerfNote>): number {
  const barAt = (t: number) => {
    let lo = 0, hi = bars.length - 1, at = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (bars[m].t <= t + 1e-6) { at = m; lo = m + 1; } else hi = m - 1; }
    return at;
  };
  const beatLen = (i: number) => bars[i].dur / Math.max(1, beats[i] || 1);
  const asked = new Map(notes.map(n => [n, n.vel]));   // so that nothing quiet is pushed out of hearing
  const parts = new Map<number, PerfNote[]>();
  for (const n of notes) { if (!parts.has(n.part)) parts.set(n.part, []); parts.get(n.part)!.push(n); }

  // bars where a single-line part (a singer, a violin) has the tune: a piano there accompanies
  const keyboards = new Set([...parts].filter(([, list]) => list.some(n => n.hand === 1)).map(([p]) => p));
  const soloBars = new Set<number>();
  for (const [p, list] of parts) if (!keyboards.has(p)) for (const n of list) soloBars.add(barAt(n.t));

  const ends = new Map<number, number>();   // perf bar → how many parts finish a phrase in its last beat
  for (const [p, list] of parts) {
    const keys = keyboards.has(p);
    const rightBars = new Set(list.filter(n => !n.hand).map(n => barAt(n.t)));

    // ── the tune: the top note of each chord of the right hand (or of the left where it is alone) ──
    const tune: PerfNote[] = [];
    const lines = new Map<number, PerfNote[]>();
    for (const n of list) { const h = n.hand ?? 0; if (!lines.has(h)) lines.set(h, []); lines.get(h)!.push(n); }
    for (const [hand, line] of lines) {
      for (let i = 0; i < line.length;) {
        let j = i, top = line[i];
        while (j < line.length && line[j].t - line[i].t < TOGETHER) { if (line[j].midi > top.midi) top = line[j]; j++; }
        const b = barAt(line[i].t);
        const sings = hand === 0 || !rightBars.has(b);
        if (sings) top.vel = Math.max(top.vel, (top.written ?? top.vel) * 0.95);   // chords are softened as a whole: not their tune
        for (let k = i; k < j; k++) {
          const n = line[k];
          if (sings && n === top) { tune.push(n); if (keys) n.vel += soloBars.has(b) ? 0.02 : 0.1; else if (j - i > 1) n.vel += 0.05; }
          else if (sings) n.vel -= keys ? 0.07 : 0.03;
          else n.vel -= n.midi === Math.min(...line.slice(i, j).map(x => x.midi)) ? 0.06 : 0.09;   // the bass a little firmer
        }
        i = j;
      }
    }
    tune.sort((a, b) => a.t - b.t);
    if (!tune.length) continue;

    // ── phrases: up to a rest, a breath or a fermata; very long stretches go in four-bar groups ──
    const starts = [0];
    for (let i = 1; i < tune.length; i++) {
      const a = tune[i - 1], b = barAt(a.t);
      if (closes.has(a) || tune[i].t - a.end > beatLen(b) * 0.45) {
        starts.push(i);
        const end = barAt(a.end - 0.01);
        if (bars[end].t + bars[end].dur - a.end < beatLen(end) * 1.05) ends.set(end, (ends.get(end) ?? 0) + 1);
      }
    }
    const phrases: { from: number; to: number }[] = [];
    starts.forEach((s, k) => {
      const e = (starts[k + 1] ?? tune.length) - 1;
      const b0 = barAt(tune[s].t), b1 = barAt(tune[e].t);
      const cuts = b1 - b0 >= 6 ? Math.round((b1 - b0 + 1) / 4) : 1;
      let from = tune[s].t;
      for (let c = 1; c <= cuts; c++) {
        const to = c === cuts ? tune[e].end : bars[Math.min(bars.length - 1, b0 + Math.round((b1 - b0 + 1) * c / cuts))].t;
        if (to > from) phrases.push({ from, to });
        from = to;
      }
    });
    let at = 0, line = 0;
    for (const ph of phrases) {
      const own: PerfNote[] = [];
      while (at < tune.length && tune[at].t < ph.to - 1e-6) own.push(tune[at++]);
      if (!own.length) continue;
      const mean = own.reduce((s, n) => s + n.midi, 0) / own.length;
      const loud = own.map(n => n.written ?? n.vel);
      const size = Math.min(1, (ph.to - ph.from) / beatLen(barAt(ph.from)) / 8)     // two notes are not a phrase
        * (Math.max(...loud) - Math.min(...loud) > 0.12 ? 0.4 : 1);                 // a written cresc. already shapes it
      for (const n of own) n.vel += size * Math.max(-0.04, Math.min(0.05, (n.midi - mean) * 0.006));
      while (line < list.length && list[line].t < ph.to - 1e-6) {
        const n = list[line++], x = Math.max(0, (n.t - ph.from) / (ph.to - ph.from));
        const arc = x < 0.6 ? Math.sin((x / 0.6) * Math.PI / 2) : Math.cos(((x - 0.6) / 0.4) * Math.PI / 2);
        n.vel += size * (0.13 * arc - 0.05);
      }
    }
  }
  // the beat: notes between the beats are a little lighter
  for (const n of notes) {
    const b = barAt(n.t), pos = (n.t - bars[b].t) / beatLen(b);
    if (!n.quick && Math.abs(pos - Math.round(pos)) > 0.08) n.vel -= 0.02;
    n.vel = Math.max(0.15, Math.min(0.22, asked.get(n)!), asked.get(n)! * 0.72, Math.min(1, n.vel));
  }

  // ── time: stretch the last beat where most of the parts finish a phrase together ──
  const busy = bars.map(() => new Set<number>());
  for (const n of notes) busy[barAt(n.t)]?.add(n.part);
  let t = 0;
  const grid = bars.map((b, i) => {
    const last = i === bars.length - 1 && bars.length > 3;
    const calm = (ends.get(i) ?? 0) * 2 > busy[i].size;
    const beat = Math.min(b.dur, beatLen(i));
    const from = last ? 0 : b.dur - beat, more = last ? LAST_BAR : calm ? BREATH : 0;
    const g = { was: b.t, at: t, from, more };
    b.t = t; b.dur += (b.dur - from) * more; t += b.dur;
    return g;
  });
  const old = grid.map(g => g.was);
  const move = (x: number) => {
    let lo = 0, hi = old.length - 1, i = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (old[m] <= x + 1e-6) { i = m; lo = m + 1; } else hi = m - 1; }
    const g = grid[i], y = x - g.was;
    return g.at + y + Math.max(0, y - g.from) * g.more;
  };
  for (const n of notes) {
    const s = move(n.t), e = move(n.t + n.dur);
    n.end = move(n.end); n.dur = n.quick ? n.dur : e - s; n.t = s;
  }
  return t;
}
