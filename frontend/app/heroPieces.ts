// The demo scores on the home page: one famous piece per instrument, with the marks a teacher (0)
// and a student (1) really write into it. The western scores are typeset by the Mutopia Project (credit.id), either in
// the public domain or CC BY-SA (credited in the footer), cut into three sheets of 1548 x 1180.
// Erhu and pipa come from Liu Tianhua's collected works (public domain, IMSLP), in his own numbered notation.
import type { SymbolId } from './symbols';
import type { MyInstrument } from '../lib/instruments';

export type Who = 0 | 1;
export interface Mark { who: Who; from: number; to: number; d?: string; hl?: number; stamp?: SymbolId; text?: string; x?: number; y?: number }
type Draft = Omit<Mark, 'from' | 'to'>;
export interface Piece {
  title: [en: string, zh: string];
  credit: { id?: number; url?: string; by: string; license?: '3.0' | '4.0' };   // no license = public domain
  pages: Mark[][];
}
export const STAY = 7;   // seconds a page stays in front

// ── Kinds of marks ──
const sym = (who: Who, stamp: SymbolId, x: number, y: number): Draft => ({ who, stamp, x, y });
// Written notes are English for western instruments and Chinese for Chinese ones, whatever the page's language
const note = (who: Who, text: string, x: number, y: number): Draft => ({ who, text, x, y });
// A quick ring drawn by hand: it starts at the top and overshoots a little
const ring = (who: Who, x: number, y: number, a: number, b: number): Draft => ({ who,
  d: `M${x + a * 0.35} ${y - b * 1.05}C${x - a * 0.6} ${y - b * 1.35} ${x - a * 1.3} ${y - b * 0.4} ${x - a} ${y + b * 0.35}C${x - a * 0.7} ${y + b * 1.3} ${x + a * 0.9} ${y + b * 1.25} ${x + a} ${y + b * 0.1}C${x + a * 1.05} ${y - b * 0.7} ${x + a * 0.3} ${y - b * 1.2} ${x - a * 0.45} ${y - b * 0.95}` });
const glow = (who: Who, x1: number, x2: number, y: number, h: number): Draft => ({ who, hl: h, d: `M${x1} ${y}H${x2}` });
const louder = (who: Who, x1: number, x2: number, y: number): Draft => ({ who, d: `M${x2} ${y - 13}L${x1} ${y}L${x2} ${y + 13}` });
const softer = (who: Who, x1: number, x2: number, y: number): Draft => ({ who, d: `M${x1} ${y - 13}L${x2} ${y}L${x1} ${y + 13}` });
const phrase = (who: Who, x1: number, x2: number, y: number, up: number): Draft => ({ who, d: `M${x1} ${y}C${x1 + 80} ${y - up} ${x2 - 80} ${y - up} ${x2} ${y}` });

// Both people work at the same time, each one mark after the other
function timed(drafts: Draft[]): Mark[] {
  const next = [0.9, 1.4];
  return drafts.map(m => {
    const from = next[m.who], to = from + (m.stamp ? 0.2 : 0.8);
    next[m.who] = to + 0.5;
    return { ...m, from, to };
  });
}
const piece = (title: Piece['title'], credit: Piece['credit'], ...pages: Draft[][]): Piece => ({ title, credit, pages: pages.map(timed) });

const LIU = { url: 'https://imslp.org/wiki/Collections_of_Erhu_and_Pipa_Works_(Liu,_Tianhua)', by: '刘育和编, IMSLP' };

export const PIECES: Partial<Record<MyInstrument, Piece>> = {
  violin: piece(['Paganini · Caprice No. 24', '帕格尼尼 · 第 24 首随想曲'], { id: 2000, by: 'Samuel Rummel', license: '4.0' },
    [ring(0, 1092, 450, 42, 38), note(0, 'ricochet', 66, 592), sym(1, 'finger3', 145, 925), sym(1, 'finger2', 187, 925), glow(0, 274, 562, 836, 104), note(0, 'wrist only', 1000, 912), louder(1, 128, 344, 402)],
    [ring(0, 376, 152, 40, 36), sym(1, 'finger1', 445, 284), sym(1, 'finger3', 445, 322), note(0, 'keep the hand shape', 720, 318), glow(0, 1212, 1466, 390, 170), louder(1, 985, 1236, 628)],
    [sym(1, 'finger4', 417, 966), glow(0, 608, 1054, 1062, 170), note(0, 'one bow', 560, 968), sym(1, 'finger4', 860, 954), louder(1, 145, 400, 762), ring(0, 1322, 1142, 52, 28)]),

  viola: piece(['Bach · Cello Suite No. 1, for viola', '巴赫 · 第一组曲（中提琴版）'], { id: 517, by: 'Andreas Scherer' },
    [sym(0, 'downBow', 312, 208), sym(1, 'finger0', 322, 336), sym(1, 'finger0', 364, 328), note(0, 'warm: weight into the string', 470, 366), ring(0, 181, 470, 32, 26), sym(1, 'downBow', 172, 584), sym(1, 'upBow', 296, 570)],
    [glow(0, 165, 810, 598, 120), note(0, 'lighter, like an echo', 560, 520), sym(1, 'downBow', 830, 715), louder(1, 840, 1440, 900), ring(0, 852, 1040, 36, 28)],
    [ring(0, 1097, 126, 38, 28), note(0, 'take time', 1170, 96), sym(1, 'downBow', 178, 1006), louder(1, 230, 900, 1146), glow(0, 1046, 1472, 1056, 110)]),

  cello: piece(['Bach · Cello Suite No. 1', '巴赫 · 第一大提琴组曲'], { id: 517, by: 'Andreas Scherer' },
    [sym(0, 'downBow', 312, 160), sym(1, 'finger0', 322, 292), sym(1, 'finger0', 364, 284), sym(1, 'finger1', 403, 142), note(0, 'let the open strings ring', 460, 322), ring(0, 181, 436, 32, 26)],
    [ring(0, 181, 825, 32, 26), sym(1, 'downBow', 176, 544), sym(1, 'upBow', 298, 528), ring(0, 838, 825, 32, 26), note(0, 'connect the bass notes', 380, 908), louder(1, 1000, 1440, 900)],
    [ring(0, 1097, 128, 38, 28), note(0, 'hold, breathe', 1170, 96), sym(1, 'downBow', 178, 1004), louder(1, 230, 900, 1142), glow(0, 1046, 1472, 1046, 110), note(0, 'loose wrist', 1080, 950)]),

  piano: piece(['Chopin · Nocturne Op. 9 No. 2', '肖邦 · 夜曲 Op. 9 No. 2'], { id: 1590, by: 'Renato Biolcati Rinaldi', license: '3.0' },
    [note(0, 'cantabile', 560, 374), ring(1, 834, 398, 50, 44), ring(0, 372, 683, 32, 26), note(0, 'deep bass, soft chords', 440, 800), note(1, 'rubato', 1140, 402)],
    [glow(0, 975, 1275, 246, 110), ring(1, 215, 648, 66, 24), note(0, 'don’t rush', 1080, 148), note(1, 'easy, not fast', 250, 584), note(0, 'half pedal', 700, 1004)],
    [glow(0, 636, 990, 738, 120), ring(1, 176, 684, 36, 26), note(0, 'light, in one breath', 700, 606), note(1, 'new colour', 1180, 646)]),

  guitar: piece(['Tárrega · Recuerdos de la Alhambra', '塔雷加 · 阿尔罕布拉宫的回忆'], { id: 810, by: 'Stewart Holmes', license: '3.0' },
    [note(0, 'p-a-m-i, all even', 480, 208), glow(1, 120, 580, 748, 46), ring(0, 186, 358, 36, 26), note(1, 'barre early', 140, 960), note(0, 'the thumb sings', 440, 394)],
    [glow(0, 120, 800, 440, 46), ring(1, 342, 722, 48, 28), note(0, 'slide up, stay on the string', 130, 402), note(1, 'hammer-on, pull-off', 300, 676)],
    [glow(0, 122, 790, 66, 46), ring(1, 350, 384, 48, 26), note(0, 'nails close to the strings', 830, 334), louder(1, 160, 760, 890), ring(0, 156, 1110, 36, 26)]),

  flute: piece(['Bach · Partita in A minor', '巴赫 · a 小调无伴奏组曲'], { id: 1528, by: 'Jacob Shapiro' },
    [sym(0, 'breathMark', 910, 214), note(0, 'breathe after the A', 920, 346), sym(1, 'breathMark', 852, 376), louder(1, 150, 500, 500), glow(0, 300, 470, 880, 120)],
    [ring(0, 320, 545, 32, 26), ring(0, 1000, 540, 32, 26), sym(1, 'breathMark', 848, 456), note(0, 'low notes: a second voice', 850, 624), glow(1, 150, 790, 680, 120), louder(1, 830, 1440, 1112)],
    [sym(0, 'breathMark', 850, 344), note(0, 'plan your breath here', 890, 336), louder(1, 155, 440, 972), sym(1, 'breathMark', 832, 1012), ring(0, 1370, 512, 32, 26)]),

  clarinet: piece(['Mozart · Clarinet Quintet K. 581', '莫扎特 · 单簧管五重奏'], { id: 337, by: 'Maurizio Tomasi' },
    [ring(0, 575, 320, 32, 26), note(0, 'soft, low register', 640, 374), sym(1, 'breathMark', 530, 214), sym(1, 'breathMark', 1158, 430), note(0, 'smooth over the break', 480, 574), louder(1, 1000, 1112, 872)],
    [ring(0, 1330, 234, 36, 26), note(0, 'trill from above', 1080, 172), sym(1, 'breathMark', 906, 676), glow(0, 480, 895, 250, 120), louder(1, 340, 620, 846)],
    [glow(0, 140, 700, 238, 150), sym(1, 'breathMark', 676, 640), note(0, 'same sound, low to high', 150, 370), softer(1, 720, 980, 768), ring(0, 708, 872, 36, 26)]),

  horn: piece(['Mozart · Horn Concerto No. 3', '莫扎特 · 第三圆号协奏曲'], { id: 25, by: 'Han-Wen Nienhuys' },
    [glow(0, 374, 578, 122, 84), note(0, 'hunting horn', 400, 48), note(1, 'light tongue', 400, 186), sym(1, 'breathMark', 732, 54), ring(0, 698, 384, 40, 32), louder(1, 190, 440, 618)],
    [glow(0, 1060, 1450, 828, 100), ring(1, 278, 744, 34, 26), note(0, 'relax the lips', 1100, 908), note(1, 'more air', 610, 728)],
    [glow(0, 880, 1472, 396, 100), ring(1, 760, 640, 36, 26), note(0, 'right hand open', 1000, 486), sym(1, 'breathMark', 906, 660), sym(1, 'accent', 902, 786), note(0, 'bright to the end', 960, 940)]),

  harp: piece(['Mozart · Concerto for Flute and Harp', '莫扎特 · 长笛与竖琴协奏曲'], { id: 1026, by: 'César Penagos' },
    [ring(0, 412, 194, 42, 66), note(0, 'roll from the bottom up', 400, 104), note(1, 'pedal: B♮', 1220, 762), glow(1, 1078, 1462, 158, 120), note(0, 'hand to hand, no gap', 470, 752)],
    [note(0, 'pedal: F♯', 170, 478), note(1, 'pedal: F♮', 1150, 482), glow(1, 890, 1010, 202, 84), ring(0, 594, 176, 32, 26), note(0, 'damp the strings', 900, 742)],
    [ring(0, 280, 262, 36, 26), glow(1, 328, 830, 566, 120), note(0, 'trill with 2 and 3', 120, 196), note(1, 'even triplets', 330, 502), ring(0, 1038, 262, 36, 26)]),

  voice: piece(['Schubert · Ave Maria', '舒伯特 · 圣母颂'], { id: 1054, by: 'Ph. Raynaud' },
    [ring(0, 340, 584, 38, 26), note(1, 'count two bars', 420, 752), note(0, 'breathe with the piano', 570, 408)],
    [phrase(0, 205, 1372, 150, 60), note(1, 'open vowel', 60, 106), note(0, 'one breath', 640, 80), sym(1, 'breathMark', 430, 640), ring(0, 1084, 652, 40, 36)],
    [ring(0, 1030, 234, 54, 46), sym(1, 'breathMark', 440, 196), note(0, 'clear words, no force', 640, 152), glow(1, 1115, 1432, 738, 120), note(1, 'light triplets', 1090, 640)]),

  trumpet: piece(['Tchaikovsky · Neapolitan Dance', '柴可夫斯基 · 那不勒斯舞曲'], { id: 896, by: 'Laurence Sardain' },
    [glow(0, 620, 776, 350, 90), note(0, 'short, clean', 790, 284), ring(1, 902, 330, 36, 34), sym(1, 'breathMark', 1258, 694)],
    [ring(0, 550, 202, 36, 34), note(0, 'lean, then let go', 600, 162), sym(1, 'breathMark', 620, 562), glow(1, 1190, 1356, 610, 90)],
    [glow(0, 476, 612, 256, 90), sym(1, 'breathMark', 902, 218), note(0, 'slur 2, tongue 2', 420, 190), sym(1, 'finger1', 338, 178), note(1, '1+3', 1056, 200), ring(1, 1330, 776, 34, 28)]),

  // His signs: 卜 slide up into the note, シ slide down into it, 内/外 inner/outer string, 一 to 四 fingers
  erhu: piece(['Liu Tianhua · Birds Calling in the Empty Mountain', '刘天华 · 空山鸟语'], LIU,
    [note(0, '像远处的鸟叫，要空', 480, 268), sym(1, 'downBow', 104, 610), sym(1, 'upBow', 172, 610), note(1, '换弦要干净', 440, 622), ring(0, 350, 467, 30, 28), louder(1, 760, 1430, 752), glow(0, 650, 916, 1024, 96), note(0, '尾音轻轻带上去', 640, 1122)],
    [glow(0, 345, 640, 512, 104), note(0, '散板：由慢渐快', 430, 434), ring(1, 302, 452, 32, 26), note(1, '颤音要密', 110, 418), glow(1, 178, 540, 686, 84), note(1, '空弦当伴奏，轻', 460, 774), note(0, '大滑音，学鸟叫', 470, 936), ring(0, 200, 978, 28, 30)],
    [glow(1, 350, 592, 196, 100), note(0, '同音换指，像小鸟对答', 230, 278), ring(0, 965, 478, 30, 30), note(0, '上滑、下滑都要准', 330, 626), ring(1, 262, 668, 24, 26), glow(1, 82, 312, 1042, 96), note(1, '倚音要脆，像啄食', 90, 1136), softer(1, 860, 1430, 1122)]),

  // His signs: 八 both strings at once, 丁 left hand taps, 連合 long tremolo roll, 〇 harmonic
  pipa: piece(['Liu Tianhua · Song and Dance Prelude', '刘天华 · 歌舞引'], LIU,
    [ring(0, 218, 318, 28, 24), note(0, '分：两根弦一起响', 420, 272), note(1, '一点点加快', 250, 522), ring(1, 498, 547, 24, 22), note(1, '左手打弦', 940, 742), ring(0, 700, 801, 24, 22), note(0, '泛音要透亮', 620, 1022), louder(1, 100, 500, 1010)],
    [glow(0, 505, 640, 246, 84), note(0, '弹挑交替，手腕放松', 480, 354), ring(1, 445, 528, 46, 26), note(1, '勾搭要匀', 500, 596), ring(0, 105, 710, 42, 104), note(0, '四根弦一起扫', 170, 846), louder(1, 800, 1290, 832)],
    [ring(0, 212, 200, 44, 24), note(0, '长轮不断，像唱歌', 420, 98), glow(1, 935, 1156, 468, 104), note(1, '泛音：轻点即离', 880, 566), ring(1, 104, 658, 26, 22), note(1, '吟，余音别断', 330, 606), ring(0, 930, 643, 30, 22), louder(0, 910, 1430, 1010)]),
};
