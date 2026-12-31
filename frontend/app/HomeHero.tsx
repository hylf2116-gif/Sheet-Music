'use client';

// The home page's look: a quiet, almost white moving gradient behind everything, and the headline
// beside a score that two people are marking.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import HeroScore from './HeroScore';
import { PIECES } from './heroPieces';
import { InstrumentIcon } from './InstrumentPicker';
import { MY_INSTRUMENTS, saveInstrument, useMyInstrument, type MyInstrument } from '../lib/instruments';
import { useLang, useT } from '../lib/i18n';
import { MARK } from './Logo';
import { DriftingNotes } from './Motion';

// Waves repeat every half width, so sliding them by half looks endless
const wave = (y: number, a: number) => `M0 ${y}C240 ${y - a} 480 ${y - a} 720 ${y}S1200 ${y + a} 1440 ${y}S1920 ${y - a} 2160 ${y}S2640 ${y + a} 2880 ${y}`;
const FILL = `${wave(80, 70)}V200H0Z`;
const STAFF = [0, 1, 2, 3, 4].map(n => wave(100 + n * 13, 80)).join('');

/** The logo, very large. Each moving part is a layer of its own, so the browser only slides
 *  layers around instead of redrawing a huge picture on every frame. */
function Watermark() {
  const part = (cls: string, shape: ReactNode) => <svg className={cls} viewBox="0 0 156 118">{shape}</svg>;
  return (
    <div className="uh-mark"><div className="wm">
      {part('wm-note', <path d={MARK.note} />)}
      {part('wm-u', <><path d={MARK.u} /><path d={MARK.fold} className="wm-fold" /></>)}
      {part('wm-ribbon', <path d={MARK.ribbon} />)}
      {part('wm-star', <path d={MARK.star} />)}
      {part('wm-spark', <circle r="2" />)}
    </div></div>
  );
}

/** Fixed behind the page. Everything here is a faint texture: flowing staves, rising notes and,
 *  with `mark`, the moving logo as a large watermark. */
export function MovingBackground({ mark }: { mark?: boolean }) {
  return (
    <div className="uh-bg" aria-hidden>
      <span className="uh-orb uh-o1" /><span className="uh-orb uh-o2" /><span className="uh-orb uh-o3" /><span className="uh-orb uh-o4" />
      {mark && <Watermark />}
      <svg className="uh-wave uh-staff uh-s1" viewBox="0 0 2880 250" preserveAspectRatio="none"><path d={STAFF} /></svg>
      <svg className="uh-wave uh-staff uh-s2" viewBox="0 0 2880 250" preserveAspectRatio="none"><path d={STAFF} /></svg>
      <svg className="uh-wave uh-w1" viewBox="0 0 2880 200" preserveAspectRatio="none"><path d={FILL} /></svg>
      <svg className="uh-wave uh-w2" viewBox="0 0 2880 200" preserveAspectRatio="none"><path d={FILL} /></svg>
      <DriftingNotes />
    </div>
  );
}

/** The instrument whose score is shown: the chosen one, or the violin until there is a score for it. */
function useDemo() {
  const mine = useMyInstrument();
  const shown: MyInstrument = mine && PIECES[mine] ? mine : 'violin';
  return { mine, shown };
}

/** One button with the chosen instrument and its piece; it opens the full choice. */
function InstrumentChoice() {
  const t = useT(), { lang } = useLang();
  const { mine, shown } = useDemo();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const chosen = MY_INSTRUMENTS.find(i => i.id === (mine ?? 'violin'))!;
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector('.uh-menu')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', esc); };
  }, [open]);
  const tiles = (ready: boolean) => (
    <div className="uh-tiles">
      {MY_INSTRUMENTS.filter(i => !!PIECES[i.id] === ready).map(({ id, name }) => (
        <button key={id} aria-pressed={chosen.id === id} className={ready ? 'in-tile' : 'in-tile uh-soon'}
          onClick={() => { saveInstrument(id); setOpen(false); }}>
          <InstrumentIcon id={id} size={30} /><span>{t(name)}</span>
        </button>
      ))}
    </div>
  );
  return (
    <div className="uh-pick" ref={box}>
      <button className="uh-now" aria-expanded={open} title={t('Choose your instrument')} onClick={() => setOpen(o => !o)}>
        <InstrumentIcon key={chosen.id} id={chosen.id} size={34} />
        <span><b>{t(chosen.name)}</b><small>{PIECES[chosen.id] ? PIECES[shown]!.title[lang === 'zh' ? 1 : 0] : t('No demo score yet')}</small></span>
        <svg className="uh-chev" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3.5 6 8 10.5 12.5 6" /></svg>
      </button>
      {open && (
        <div className="uh-menu" role="group" aria-label={t('Choose your instrument')}>
          {tiles(true)}
          <p>{t('Not available yet')}</p>
          {tiles(false)}
        </div>
      )}
    </div>
  );
}

/** Who typeset the score on show; CC BY-SA asks for this line. */
export function ScoreCredit() {
  const t = useT(), { lang } = useLang();
  const { title, credit } = PIECES[useDemo().shown]!;
  const link = { target: '_blank', rel: 'noopener', style: { color: 'inherit', textDecoration: 'underline' } };
  return (
    <>
      {t('Score:')} <a href={credit.url ?? `https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=${credit.id}`} {...link}>{title[lang === 'zh' ? 1 : 0]}</a> · {credit.by}{credit.id && ', Mutopia'} · {credit.license
        ? <><a href={`https://creativecommons.org/licenses/by-sa/${credit.license}/`} {...link}>CC BY-SA {credit.license}</a> ({t('cropped')})</>
        : t('public domain')}
    </>
  );
}

export default function HomeHero({ header, title, highlight, lead }: { header: ReactNode; title: string; highlight?: string; lead?: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const { shown } = useDemo();
  // The score leans a little towards the mouse, anywhere on the page
  useEffect(() => {
    function lean(e: PointerEvent) {
      if (e.pointerType !== 'mouse') return;
      ref.current?.style.setProperty('--mx', String(e.clientX / window.innerWidth - 0.5));
      ref.current?.style.setProperty('--my', String(e.clientY / window.innerHeight - 0.5));
    }
    window.addEventListener('pointermove', lean, { passive: true });
    return () => window.removeEventListener('pointermove', lean);
  }, []);
  return (
    <section className="uh" ref={ref}>
      {header}
      <div className={lead ? 'uh-body uh-has-lead' : 'uh-body'}>
        <h1 className={highlight ? 'uh-pen' : 'uh-pen uh-one'}>
          <span className="uh-line"><span>{title}</span></span>
          {highlight && <span className="uh-line uh-two"><span>{highlight}</span></span>}
        </h1>
        {lead}
        <div className="uh-score"><HeroScore key={`${shown}${!!lead}`} instrument={shown} live={!!lead} /></div>
        <InstrumentChoice />
      </div>
    </section>
  );
}
