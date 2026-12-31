'use client';

// What someone who is not signed in sees on the home page: what Unino does, the two ways in, a way to
// try it at once, moving pictures of what it saves in a lesson, and three steps. Signed-in people go straight to their lessons.

import type { CSSProperties } from 'react';
import { useT } from '../lib/i18n';
import { useHeroPlayer } from '../lib/heroPlayer';
import { PlayingBar } from './HeroPlay';

export function IntroLead({ onStart, onJoin, onTry }: { onStart: () => void; onJoin: () => void; onTry: () => void }) {
  const t = useT();
  return (
    <div className="hi-lead">
      <p>{t('No more “third line, second bar”. Draw on the score, and your student sees it at once.')}<br />{t('Students join by link, no account needed.')}</p>
      <div className="hi-go">
        <button onClick={onStart} className="hi-start">{t('Start a session')}</button>
        <button onClick={onJoin} className="hi-join">{t('Join a session')}</button>
      </div>
      <button onClick={onTry} className="hi-try">{t('No score at hand? Try it on ours')} →</button>
    </div>
  );
}

// ── Moving pictures ──
// Page 1 of the cello suite (public domain, 1200 x 915)
const RED = '#cf3f31', BLUE = '#2f62c4';

/** A phone photo turns into a clean score that plays. The button plays it for real. */
function PhotoDemo() {
  const t = useT();
  const { notes, bar, loading, head, play, stop } = useHeroPlayer('cello');
  const boxes = notes?.pages[0].slice(0, 8) ?? [];   // the four lines in the photo
  const playing = bar != null;
  return (
    <div className="hi-big">
      <div className="hi-stage" data-playing={playing || undefined}>
        <div className="hi-clean">
          <svg viewBox="28 6 1142 723" aria-hidden>
            <image href="/hero/cello-1.webp" width="1200" height="915" />
            <g transform="scale(.7752)">
              {boxes.map(([x, y, w, h], i) => <rect key={i} x={x} y={y} width={w} height={h} rx="10" className="hi-found" style={{ '--n': i } as CSSProperties} />)}
              <PlayingBar box={bar ? boxes[bar - 1] ?? null : null} head={head} />
            </g>
          </svg>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- small, already the right size */}
        <img src="/hero/photo-demo.webp" alt="" width="1200" height="760" loading="lazy" draggable={false} />
        <i className="hi-scan" />
      </div>
      <div className="hi-title">
        <h3>{t('Take a photo and the score plays')}</h3>
        {notes && (
          <button onClick={() => (playing ? stop() : play(1, 8))}>
            <svg width="16" height="16" viewBox="0 0 14 14" fill="currentColor" aria-hidden>{playing ? <rect x="2" y="2" width="10" height="10" rx="2" /> : <path d="M3 1.200v11.600L12.500 7z" />}</svg>
            {loading ? t('Loading…') : playing ? t('Stop') : t('Hear this one')}
          </button>
        )}
      </div>
      <p>{t('Unino finds the notes in a photo of a paper score, and plays from any bar you tap. Reading takes a little while, and it can get a note wrong.')}</p>
    </div>
  );
}

function Follow() {
  const t = useT();
  const pages = <span className="hi-pages">{[1, 2, 3, 1].map((p, i) => <i key={i} style={{ backgroundImage: `url(/hero/cello-${p}.webp)` }}><u>{p} / 3</u></i>)}</span>;
  return (
    <div className="hi-devices" aria-hidden>
      <div className="hi-tablet"><div>{pages}</div><b style={{ background: RED }}>{t('Ms. Lin')}</b></div>
      <div className="hi-phone"><div>{pages}</div><b style={{ background: BLUE }}>{t('Mia')}</b></div>
    </div>
  );
}

function Stays() {
  const t = useT();
  const draw = { pathLength: 1, fill: 'none', strokeWidth: 10, strokeLinecap: 'round' as const };
  return (
    <div className="hi-lessons" aria-hidden>
      <svg className="hi-paper" viewBox="40 262 760 500">
        <image href="/hero/cello-1.webp" width="1200" height="915" />
        <g stroke={RED}><path className="hi-m1" {...draw} d="M260 280c60-24 96 18 82 62s-104 52-124 10 10-66 58-76" /><path className="hi-m2" {...draw} d="M150 520c110 14 330 10 470 0" /></g>
        <path className="hi-m3" {...draw} stroke={BLUE} d="M716 428c56-24 92 16 80 60s-102 50-120 10 10-64 54-72" />
        <path className="hi-m4" {...draw} stroke={RED} d="m420 690 30 34 66-84" />
      </svg>
      <span className="hi-day hi-day1">{t('Lesson 1')}</span><span className="hi-day hi-day2">{t('Lesson 2')}</span>
    </div>
  );
}

export function IntroDemos() {
  const t = useT();
  const small = [
    { art: <Follow />, title: t('No more “which page are you on?”'), text: t('Lead the class, and your student’s page turns with yours.') },
    { art: <Stays />, title: t('No repeating last week’s lesson'), text: t('Your marks stay on the score. Open it again and carry on.') },
  ];
  return (
    <section className="hi-demos" aria-label={t('Less explaining, more playing')}>
      <h2>{t('Less explaining, more playing')}</h2>
      <div className="hi-grid">
        <PhotoDemo />
        <ul>{small.map(d => <li key={d.title}><div className="hi-art">{d.art}</div><div><h3>{d.title}</h3><p>{d.text}</p></div></li>)}</ul>
      </div>
    </section>
  );
}

const STEPS = [
  { title: 'Upload a score', text: 'A PDF, or photos of the pages.',
    art: <><path d="M16 6h22l10 10v34H16z" /><path d="M38 6v10h10" /><path className="hi-pop" d="M32 42V26m-7 7 7-7 7 7" /></> },
  { title: 'Send the link', text: 'Your student opens it in any browser.',
    art: <><rect x="8" y="12" width="34" height="26" rx="4" /><path d="M4 44h42" /><rect className="hi-fill" x="42" y="24" width="16" height="28" rx="4" /><path className="hi-pop" d="M17 25h13m-5-5 5 5-5 5" /></> },
  { title: 'Mark it together', text: 'You both see every mark right away.',
    art: <><path d="M6 20h52M6 28h52M6 36h52M6 44h52" opacity=".45" /><path className="hi-pop" d="M20 14c12-6 20 4 18 17S20 50 14 40s-2-22 6-26z" /><path className="hi-fill" d="m44 34 14 6-6 2.500-2.500 6z" /></> },
];

export function IntroSteps() {
  const t = useT();
  return (
    <section className="hi-steps" aria-label={t('How it works')}>
      <h2>{t('How it works')}</h2>
      <ol>
        {STEPS.map(s => (
          <li key={s.title}>
            <svg viewBox="0 0 64 56" aria-hidden>{s.art}</svg>
            <div><h3>{t(s.title)}</h3><p>{t(s.text)}</p></div>
          </li>
        ))}
      </ol>
    </section>
  );
}
