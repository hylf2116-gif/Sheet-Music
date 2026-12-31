// Themes: a deep main colour plus a contrasting highlight ("pop"). The app's code uses Tailwind's
// indigo-* classes and var(--accent) for the main colour, amber-* and var(--pop) for the highlight;
// choosing a theme redefines those variables on <html>, so every screen follows without code changes.

export interface Accent {
  id: string;
  name: string;    // English; translated with t()
  main: string;    // deep: buttons, headlines, the home page
  bright: string;  // livelier: the page gradient, and buttons in dark mode (white text must be readable)
  pop: string;     // highlight: raised hands, progress, the main call to action
}

// The first one is the default. globals.css holds the values computed from it, so the page has the
// right colours before this file runs. Keep the two in step.
export const ACCENTS: Accent[] = [
  { id: 'midnight', name: 'Midnight & gold', main: '#12246a', bright: '#3a55c4', pop: '#ffc233' },
  { id: 'mono', name: 'Black & white', main: '#111111', bright: '#4d4d4d', pop: '#c4c4c4' },
  { id: 'blackgold', name: 'Black & gold', main: '#17140f', bright: '#5e5036', pop: '#d4af62' },
  { id: 'navy', name: 'Navy & champagne', main: '#14233c', bright: '#3d587f', pop: '#dcc08a' },
  { id: 'emerald', name: 'Emerald & gold', main: '#0f3b2e', bright: '#2a6b55', pop: '#cfae62' },
  { id: 'bordeaux', name: 'Bordeaux & champagne', main: '#4a1220', bright: '#84384a', pop: '#dcbf95' },
  { id: 'espresso', name: 'Espresso & cream', main: '#33241b', bright: '#735541', pop: '#d8bd94' },
  { id: 'graphite', name: 'Graphite & silver', main: '#2a2e34', bright: '#5b636e', pop: '#b9c2cc' },
  { id: 'inkteal', name: 'Ink teal & brass', main: '#12363c', bright: '#356870', pop: '#d9b778' },
  { id: 'aubergine', name: 'Aubergine & rose gold', main: '#2e1a33', bright: '#674a70', pop: '#dba996' },
  { id: 'mistblue', name: 'Mist blue & silver', main: '#27415c', bright: '#50749a', pop: '#bccbd9' },
  { id: 'sage', name: 'Sage & linen', main: '#35443a', bright: '#617666', pop: '#d6c59c' },
];

const KEY = 'unino_accent';

const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
/** k = 1 gives a, k = 0 gives b */
const mix = (a: string, b: string, k: number) =>
  '#' + channels(a).map((v, i) => Math.round(v * k + channels(b)[i] * (1 - k)).toString(16).padStart(2, '0')).join('');
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map(c => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const W = '#ffffff', B = '#000000';
// Easy on the eyes: pages are never pure white or pure black, but soft paper and warm charcoal
const PAPER = '#f6f2e8', COAL = '#24221f';

/** All CSS variables of a theme. */
export function themeVars(a: Accent, dark: boolean): Record<string, string> {
  // The highlight as text on white: darkened until it is readable
  let popText = a.pop;
  while (1.05 / (luminance(popText) + 0.05) < 5.5) popText = mix(popText, B, 0.94);
  // The same for a big headline, which may stay closer to the real colour
  let popHead = a.pop;
  while (!dark && 1.05 / (luminance(popHead) + 0.05) < 3.8) popHead = mix(popHead, B, 0.96);
  const solid = dark ? a.bright : a.main;
  const soft = mix(a.bright, W, 0.42);
  const v: Record<string, string> = {
    '--color-indigo-50': mix(a.bright, W, 0.05), '--color-indigo-100': mix(a.bright, W, 0.11), '--color-indigo-200': mix(a.bright, W, 0.24),
    '--color-indigo-300': soft, '--color-indigo-400': mix(a.bright, W, 0.62), '--color-indigo-500': solid, '--color-indigo-600': solid,
    '--color-indigo-700': mix(a.main, B, 0.82), '--color-indigo-800': mix(a.main, B, 0.68), '--color-indigo-900': mix(a.main, B, 0.52),
    '--color-amber-50': mix(a.pop, W, 0.12), '--color-amber-100': mix(a.pop, W, 0.3), '--color-amber-200': mix(a.pop, W, 0.5),
    '--color-amber-300': mix(a.pop, W, 0.78), '--color-amber-400': a.pop, '--color-amber-500': mix(a.pop, B, 0.9),
    '--color-amber-600': popText, '--color-amber-700': mix(popText, B, 0.8),
    '--accent': solid, '--accent-hover': dark ? mix(a.bright, W, 0.88) : mix(a.main, B, 0.82),
    '--accent-rgb': channels(solid).join(', '), '--accent-soft-rgb': channels(soft).join(', '),
    '--accent-solid': a.bright,
    '--accent-fg': dark ? soft : a.main,
    '--accent-bg': `rgba(${channels(solid).join(', ')}, ${dark ? 0.22 : 0.08})`,
    '--accent-wash': `rgba(${channels(a.bright).join(', ')}, 0.10)`,
    '--pop': a.pop, '--pop-ink': mix(a.pop, B, 0.2),
    '--cp-live': dark ? a.pop : popText,
    '--cp-ink': dark ? '#f3eee6' : mix(a.main, B, 0.76),
    '--logo-1': a.main, '--logo-2': mix(a.main, B, 0.5), '--logo-3': a.bright,
    // The home page: soft paper with a breath of the theme, or warm charcoal in dark mode
    '--page-1': dark ? mix(a.main, COAL, 0.22) : mix(a.bright, PAPER, 0.025),
    '--page-2': dark ? mix(a.main, COAL, 0.42) : mix(a.bright, PAPER, 0.06),
    '--page-3': dark ? mix(a.bright, COAL, 0.34) : mix(a.bright, PAPER, 0.13),
    '--page-4': dark ? mix(a.pop, COAL, 0.1) : mix(a.pop, PAPER, 0.18),
    '--pop-head': popHead,
    '--page-ink': dark ? '#f6f4ef' : a.main,
  };
  return v;
}

export function applyAccent(id: string) {
  const a = ACCENTS.find(x => x.id === id) ?? ACCENTS[0];
  const root = document.documentElement;
  const vars = themeVars(a, root.getAttribute('data-theme') === 'dark');
  for (const k in vars) root.style.setProperty(k, vars[k]);
  root.setAttribute('data-accent', a.id);
}

/** The chosen theme; choices from the old single-colour list fall back to the default. */
export function savedAccent(): string {
  try { const id = localStorage.getItem(KEY); if (ACCENTS.some(a => a.id === id)) return id!; } catch {}
  return ACCENTS[0].id;
}

export function setAccent(id: string) {
  try { localStorage.setItem(KEY, id); } catch {}
  applyAccent(id);
}
