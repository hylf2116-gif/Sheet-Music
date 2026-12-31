'use client';

// The home page's picture: three pages of a real score that two people are marking together, the
// way it looks in a lesson. Which score depends on the instrument (heroPieces.ts).

import { useEffect, useRef } from 'react';
import { SYMBOL_DEFS, type SymbolId } from './symbols';
import { useT } from '../lib/i18n';
import type { MyInstrument } from '../lib/instruments';
import { PIECES, STAY } from './heroPieces';
import { useHeroPlay } from './HeroPlay';

const W = 1548, H = 1180;           // one sheet, in the units the marks below use
const PAGES = [1, 2, 3];

const LOOP = STAY * PAGES.length;
const REST: [number, number][] = [[690, 560], [1180, 760]];   // where the pens wait
const COLOR = ['#cf3f31', '#2f62c4'];

const ease = (k: number) => k < 0 ? 0 : k > 1 ? 1 : k * k * (3 - 2 * k);

function Stamp({ id, x, y }: { id: SymbolId; x: number; y: number }) {
  const g = SYMBOL_DEFS[id], k = 36 / g.bh;
  return <path d={g.d} transform={`translate(${x - (g.bx + g.bw / 2) * k} ${y - (g.by + g.bh / 2) * k}) scale(${k})`} />;
}

// Mount it with key={instrument}: a new instrument starts from its first page
// `live`: a visitor can play it and draw on it
export default function HeroScore({ instrument, live = false }: { instrument: MyInstrument; live?: boolean }) {
  const t = useT();
  const MARKS = PIECES[instrument]!.pages;
  const box = useRef<HTMLDivElement>(null);
  const held = useRef(false), page = useRef(0), toFirst = useRef(() => {});
  const { drawn, layer, caption } = useHeroPlay(live ? instrument : null, held, page, toFirst);

  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const MARKS = PIECES[instrument]!.pages;
    const sheets = [...root.querySelectorAll<HTMLElement>('[data-sheet]')];
    const els = sheets.map(s => [...s.querySelectorAll<SVGGraphicsElement>('[data-mark]')]);
    const pens = [...root.querySelectorAll<SVGGElement>('[data-pen]')];
    const count = root.querySelector<HTMLElement>('[data-count]')!;
    const len = els.map((page, p) => page.map((e, i) => MARKS[p][i].d ? (e as SVGPathElement).getTotalLength() : 0));
    // Where the pen is during a mark, k = 0..1
    const at = (p: number, i: number, k: number): [number, number] => {
      const m = MARKS[p][i];
      if (m.stamp) return [m.x! + 14, m.y! + 14];
      if (m.text) return [m.x! + (els[p][i].getBBox().width + 8) * k, m.y! + 6];
      const q = (els[p][i] as SVGPathElement).getPointAtLength(len[p][i] * k);
      return [q.x, q.y];
    };
    const drawMarks = (p: number, s: number) => MARKS[p].forEach((m, i) => {
      const k = ease((s - m.from) / (m.to - m.from)), e = els[p][i];
      e.style.opacity = m.stamp ? String(k) : k > 0 ? '' : '0';
      if (m.stamp) e.style.scale = String(1.8 - 0.8 * k);
      else if (m.text) e.style.clipPath = `inset(-30% ${100 - 100 * k}% -30% -5%)`;
      else e.style.strokeDashoffset = String(1 - k);
    });
    let front = 0, cleared = true;
    function draw(clock: number, time = clock) {
      const p = Math.floor(clock / STAY) % PAGES.length, s = clock % STAY;
      if (p !== front) {
        // The front sheet swings out and goes to the back of the pile
        sheets.forEach((e, i) => {
          e.dataset.pos = String((i - p + PAGES.length) % PAGES.length);
          e.classList.toggle('hs-out', i === front);
        });
        count.textContent = `${p + 1} / ${PAGES.length}`;
        front = page.current = p; cleared = false;
      }
      if (!cleared && s > 0.9) { MARKS.forEach((_, i) => { if (i !== p) drawMarks(i, 0); }); cleared = true; }
      drawMarks(p, s);
      pens.forEach((pen, who) => {
        let pos = REST[who], since = 0;
        for (let i = 0; i < MARKS[p].length; i++) {
          const m = MARKS[p][i];
          if (m.who !== who) continue;
          if (s >= m.to) { pos = at(p, i, 1); since = m.to; continue; }
          if (s >= m.from) pos = at(p, i, ease((s - m.from) / (m.to - m.from)));
          else {
            // Travel to the next mark, starting at most 0.7 s before it
            const go = Math.max(since, m.from - 0.7), k = ease((s - go) / (m.from - go)), b = at(p, i, 0);
            pos = [pos[0] + (b[0] - pos[0]) * k, pos[1] + (b[1] - pos[1]) * k];
          }
          since = -1;
          break;
        }
        if (since >= 0) {   // all done: drift back
          const k = ease((s - since - 0.2) / 1);
          pos = [pos[0] + (REST[who][0] - pos[0]) * k, pos[1] + (REST[who][1] - pos[1]) * k];
        }
        const sway = Math.sin(time * 1.7 + who * 2) * 4;
        pen.setAttribute('transform', `translate(${pos[0].toFixed(1)} ${(pos[1] + sway).toFixed(1)}) scale(2.7)`);
      });
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { draw(STAY - 0.1); return; }
    // Runs only while it is on screen
    let raf = 0, clock = 0, last = 0, stay = 0;   // stay: seconds on this sheet while it is held
    toFirst.current = () => { clock = stay = 0; draw(0); };
    const frame = (now: number) => {
      const dt = Math.max(0, Math.min(now - last, 100)) / 1000;
      const ink = sheets[front].querySelector('svg')!;
      last = now;
      if (held.current) {
        // A visitor is playing or drawing: the marking goes on, over and over, without turning the page
        stay = stay + dt > STAY + 2 ? 0 : stay + dt;
        clock = front * STAY + Math.min(stay, STAY - 0.01);
        ink.style.opacity = stay > STAY + 1.5 ? String((STAY + 2 - stay) * 2) : '';
      } else {
        clock = (clock + dt) % LOOP;
        stay = clock % STAY;
        ink.style.opacity = '';
      }
      draw(clock, now / 1000);
      raf = requestAnimationFrame(frame);
    };
    const seen = new IntersectionObserver(([e]) => {
      cancelAnimationFrame(raf);
      if (e.isIntersecting) { last = performance.now(); raf = requestAnimationFrame(frame); }
    });
    draw(0);
    seen.observe(root);
    return () => { cancelAnimationFrame(raf); seen.disconnect(); };
  }, [instrument]);

  return (
    <>
    <div className="hs" ref={box} aria-hidden data-drawn={drawn || undefined}>
      {PAGES.map((n, p) => (
        <div key={n} className="hs-sheet" data-sheet data-pos={p}>
          {/* eslint-disable-next-line @next/next/no-img-element -- small, already the right size */}
          <img src={`/hero/${instrument}-${n}.webp`} alt="" width={W} height={H} draggable={false} />
          <svg viewBox={`0 0 ${W} ${H}`}>
            {MARKS[p].map((m, i) => m.stamp
              ? <g key={i} data-mark fill={COLOR[m.who]} style={{ opacity: 0, transformBox: 'fill-box', transformOrigin: 'center' }}><Stamp id={m.stamp} x={m.x!} y={m.y!} /></g>
              : m.text ? <text key={i} data-mark x={m.x} y={m.y} fill={COLOR[m.who]} lang={/[\u4e00-\u9fff]/.test(m.text) ? 'zh' : 'en'} className="hs-note" style={{ opacity: 0 }}>{m.text}</text>
              : <path key={i} data-mark d={m.d} pathLength={1} fill="none" strokeLinecap={m.hl ? 'butt' : 'round'} strokeLinejoin="round" strokeDasharray="1 1.1"
                  stroke={m.hl ? 'var(--pop)' : COLOR[m.who]} strokeOpacity={m.hl ? 0.4 : 1} strokeWidth={m.hl ?? 6.5} style={{ opacity: 0, strokeDashoffset: 1 }} />)}
          </svg>
        </div>
      ))}
      <svg className="hs-pens" viewBox={`0 0 ${W} ${H}`}>
        {[t('Ms. Lin'), t('Mia')].map((name, who) => {
          const w = [...name].reduce((n, c) => n + (c > '\u2e80' ? 14 : 7.6), 18);
          return (
            <g key={who} data-pen transform={`translate(${REST[who]}) scale(2.7)`}>
              <path d="M0 0L4.6 15.5L8 9.4L14.6 7.4Z" fill={COLOR[who]} stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
              <rect x="11" y="13" width={w} height="23" rx="11.5" fill={COLOR[who]} />
              <text x={11 + w / 2} y="29" textAnchor="middle" fontSize="13.5" fontWeight="600" fill="#fff">{name}</text>
            </g>
          );
        })}
      </svg>
      {layer}
      <span className="hs-count" data-count>1 / {PAGES.length}</span>
    </div>
    {caption}
    </>
  );
}
