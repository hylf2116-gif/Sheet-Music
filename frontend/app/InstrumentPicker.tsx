'use client';

import type { ReactNode } from 'react';
import { MY_INSTRUMENTS, saveInstrument, useMyInstrument, type MyInstrument } from '../lib/instruments';
import { useT } from '../lib/i18n';

// Two-colour drawings on a 48 x 48 field: .a = the theme colour, .b = its highlight, .l = thin
// lines in the background colour. Long instruments lean, like in a player's hands.
const BODY = 'M24 19.5c-4.2 0-6.6 2-6.6 5 0 2.2 1.5 2.9 1.5 4.7 0 2-3.7 3-3.7 7.7 0 4.9 3.7 8.1 8.8 8.1s8.8-3.2 8.8-8.1c0-4.7-3.7-5.7-3.7-7.7 0-1.8 1.5-2.5 1.5-4.7 0-3-2.4-5-6.6-5z';
const strung = (body: string, pegs = true) => (
  <>
    <path className="a" d={body} />
    <path className="l" d="M20.4 29.5c-1.3 1 .9 4-.4 5M27.6 29.5c1.3 1-.9 4 .4 5" />
    <path className="b" d="M22.8 6h2.4l.5 24h-3.4zM22.2 35.5h3.6l-.7 6h-2.2z" />
    <circle className="b" cx="24" cy="4.8" r="2.5" />
    {pegs && <path className="bl" d="M20.3 8.5h7.4M20.3 11.5h7.4" />}
  </>
);
const lean = (deg: number, x: ReactNode) => <g transform={`rotate(${deg} 24 24)`}>{x}</g>;
const holes = (xs: number[], y = 24, r = 1.1) => xs.map(x => <circle key={x} className="h" cx={x} cy={y} r={r} />);

const ART: Record<MyInstrument, ReactNode> = {
  violin: <>{lean(38, strung(BODY))}<path className="bl" d="M6 41L42 33" transform="rotate(-24 24 37)" /></>,
  viola: lean(-32, strung(BODY)),
  cello: <><path className="bl" d="M24 43v4.5" /><g transform="translate(-2.4 -1.5) scale(1.1 1)">{strung(BODY)}</g></>,
  bass: <><path className="bl" d="M24 43v4.5" /><path className="bl" d="M37 8L41 44M35.5 9h3" />
    <g transform="translate(-4 -1)">{strung('M24 16c-1.5 4-7.5 5-7.5 9.5 0 2 1.3 2.6 1.3 4.2 0 2-3.8 2.9-3.8 7.3 0 5 4.2 8 10 8s10-3 10-8c0-4.4-3.8-5.3-3.8-7.3 0-1.6 1.3-2.2 1.3-4.2C31.5 21 25.5 20 24 16z')}</g></>,
  piano: <><path className="a" d="M5 40V17C5 9 10 6 16 6c9 0 8 9 15 11 6 1.5 12 3 12 10v13z" /><path className="b" d="M5 30h38v10H5z" /><path className="k" d="M11.3 30v10M17.7 30v10M24 30v10M30.3 30v10M36.7 30v10" /><path className="kb" d="M11.3 30v5.5M17.7 30v5.5M30.3 30v5.5M36.7 30v5.5" /></>,
  guitar: lean(38, <><path className="a" d="M24 20c-5 0-7 2.3-7 5.3 0 2.5 1 3 1 4.7 0 2-3.6 2.8-3.6 7.5 0 5 4.2 7.9 9.6 7.9s9.6-2.9 9.6-7.9c0-4.7-3.6-5.5-3.6-7.5 0-1.7 1-2.2 1-4.7 0-3-2-5.3-7-5.3z" /><circle className="h" cx="24" cy="31" r="3.3" /><path className="b" d="M22.6 8h2.8v23h-2.8zM21.3 1.5h5.4L26 8h-4zM20 38.5h8v2h-8z" /><path className="bl" d="M19.3 3.5h9.4M19.7 6h8.6" /></>),
  harp: <><path className="s" d="M14 8v11.5M19 9.5v15M24 11v20M29 11v26M34 9.5v27" /><path className="al" d="M11 42V7c5-1 8 3 14 3s8-5 13-4c4 1 3 6 0 9" /><path className="bl t" d="M12 41C24 40 36 32 38.5 15" /><path className="a" d="M7 41h13v4H7z" /></>,
  voice: lean(35, <><rect className="a" x="16.5" y="3" width="15" height="19" rx="7.5" /><path className="l" d="M17 10h14M17 14.5h14M24 3v17" /><path className="b" d="M16 20.5h16l-1.3 4H17.3z" /><path className="a" d="M18.8 26.5h10.4L26.5 45h-5z" /></>),
  flute: lean(-35, <><rect className="a" x="1" y="21.7" width="46" height="4.6" rx="2.3" /><rect className="b" x="7" y="20" width="7" height="8" rx="3" /><ellipse className="h" cx="10.5" cy="24" rx="1.6" ry="1.2" /><path className="bl" d="M22 19.5h19" /><g className="b">{[23, 27.5, 32, 36.5, 41].map(x => <circle key={x} cx={x} cy="24" r="1.7" />)}</g></>),
  clarinet: lean(42, <><path className="b" d="M22.3 1.5h2.2L26 9h-4z" /><path className="a" d="M21.8 9h4.4v28c.3 4 2.8 6 4.3 9h-13c1.5-3 4-5 4.3-9z" /><path className="b" d="M21 14.5h6v1.8h-6zM21 27h6v1.8h-6zM20.4 37.5h7.2v1.8h-7.2z" /><path className="bl" d="M29 18v6M29 30.5v4" />{[19, 22, 25, 31, 34].map(y => <circle key={y} className="h" cx="24" cy={y} r="1" />)}</>),
  oboe: lean(-42, <><path className="bl" d="M24 1v8" /><path className="a" d="M22.2 8.5h3.6l.8 28c2.6 2 2.6 6 .4 9h-6c-2.2-3-2.2-7 .4-9z" /><path className="b" d="M21.3 13.5h5.4v1.5h-5.4zM21 25h6v1.5h-6zM20.8 35.5h6.4V37h-6.4z" /><path className="bl" d="M19.3 17v5M28.7 28.5V34M19 29v3" /></>),
  saxophone: <><path className="bl t" d="M6 9c5-5 11-4 12 1" /><path className="a" d="M15.8 10h4.6l3 22c.5 4 5.6 4.5 6.6 0l1.5-9c-1.5-1-3-2-3.5-4h14c-.5 2-2 3-3 4l-2.5 12c-2.5 11-16.5 11.5-18.5-1z" /><path className="b" d="M27 18h16.5v2.6H27z" /><g className="b"><circle cx="20" cy="17" r="1.9" /><circle cx="20.8" cy="22.5" r="1.9" /><circle cx="21.6" cy="28" r="1.9" /><circle cx="27" cy="39" r="2.2" /></g></>,
  trumpet: lean(-14, <><path className="al" d="M5 20h30M12 20c-6 0-6 12 0 12h18c6 0 6-12 0-12" /><path className="a" d="M31 18.7c6-.7 10-3.2 13-7.7v18c-3-4.5-7-7-13-7.7z" /><path className="b" d="M2 17.3l4 1.3v2.8l-4 1.3zM16 14h3.4v21H16zM21 14h3.4v21H21zM26 14h3.4v21H26z" /><path className="bl" d="M15.5 12h4.4M20.5 12h4.4M25.5 12h4.4" /></>),
  horn: <><path className="al" d="M8 5c3 0 5 2 6 5" /><circle className="al" cx="22" cy="21" r="13" /><circle className="bl t" cx="22" cy="21" r="7.5" /><path className="al" d="M33 28c1 3 1 5-1 7" /><path className="a" d="M35 25c1 7-1 10-5 11.5L22 45c8 2 19 0 23-9z" /><path className="b" d="M4.5 3h4v4h-4zM18 19h2.2v7H18zM21.5 19h2.2v7h-2.2zM25 19h2.2v7H25z" /></>,
  trombone: lean(-32, <><path className="al" d="M4 19h28M9 29h34c5 0 5-10 0-10" /><path className="al" d="M9 29c-6 0-6-10 0-10" /><path className="a" d="M27 17.7c7 0 11-3 14-7.7v18c-3-4.5-7-7.7-14-7.7z" transform="matrix(-1 0 0 1 43 10)" /><path className="b" d="M31 16.5l4 1v3l-4 1zM22 17h2.5v14H22zM36 17h2.5v14H36z" /></>),
  drums: <><path className="bl t" d="M5 7l20 12M43 7L23 19" /><circle className="b" cx="5" cy="7" r="2.5" /><circle className="b" cx="43" cy="7" r="2.5" /><path className="a" d="M7 22v14c0 4 7.5 7 17 7s17-3 17-7V22z" /><ellipse className="b" cx="24" cy="22" rx="17" ry="6" /><ellipse className="h" cx="24" cy="22" rx="13.5" ry="4" /><path className="l" d="M9 30l6 9 6-8.5 6 8.5 6-9 5 6" /></>,
  erhu: <><path className="b" d="M21 6h2.6v36H21zM21 6c0-4 5-5 6-2l-2 .5c-1-.5-1.5 0-1.4 1.5z" /><path className="bl t" d="M15 11.5h9M15 17h9" /><path className="a" d="M15.5 34h13.6l2.4 3v5l-2.4 3H15.5l-2-3v-5z" /><circle className="h" cx="22.3" cy="39.5" r="2.6" /><path className="bl" d="M34 7C40 18 40 30 32.5 41" /><path className="s" d="M34 7L32.5 41" /></>,
  pipa: lean(24, <><path className="a" d="M24 15c-1.5 6-11 11-11 20 0 6 4.5 10 11 10s11-4 11-10c0-9-9.5-14-11-20z" /><path className="b" d="M22.3 5h3.4l.8 15h-5zM22.3 5c0-3 2-4.5 5-4l-.8 2c-.8 0-.8.8-.8 2zM19 39h10v2H19z" /><path className="bl" d="M18.8 7.5h10.4M18.8 11h10.4" /><path className="l" d="M20.5 24h7M19 28h10M18 32h12" /></>),
  guzheng: lean(-24, <><path className="a" d="M2 19c14-4 30-4 44 0v11c-14-3-30-3-44 0z" /><path className="b" d="M2 19l3.5-.9v11.2L2 30zM46 19l-3.5-.9v11.2l3.5.700z" /><path className="l" d="M6 20.5c12-2.5 24-2.5 36 0M6 23.3c12-2.5 24-2.5 36 0M6 26.2c12-2.5 24-2.5 36 0" /><path className="bl t" d="M13 26l2-3M19.5 24.5l2-3M26 23l2-3M32.5 21.5l2-2.5" /><path className="al" d="M9 30l-1 5M39 30l1 5" /></>),
  dizi: lean(-30, <><rect className="a" x="1" y="21" width="46" height="6" rx="2" /><path className="b" d="M1 21h4v6H1zM43 21h4v6h-4zM16.5 21H18v6h-1.5z" /><ellipse className="h" cx="10.5" cy="24" rx="1.8" ry="1.3" />{holes([22, 25.5, 29, 32.5, 36, 39.5])}<path className="bl" d="M44 27c-1 4 2 5 0 9M42.5 36h3l.5 6h-4z" /></>),
};

export function InstrumentIcon({ id, size = 34 }: { id: MyInstrument; size?: number }) {
  return <svg className="in-art" viewBox="0 0 48 48" width={size} height={size} aria-hidden>{ART[id]}</svg>;
}

// Settings: "My instrument". Tapping the chosen one again clears it.
export default function InstrumentPicker({ columns = 4 }: { columns?: number }) {
  const t = useT();
  const cur = useMyInstrument();
  return (
    <div className="in-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {MY_INSTRUMENTS.map(({ id, name }) => (
        <button key={id} className="in-tile" aria-pressed={cur === id} title={t(name)}
          onClick={() => saveInstrument(cur === id ? null : id)}>
          <InstrumentIcon id={id} />
          <span>{t(name)}</span>
        </button>
      ))}
    </div>
  );
}
