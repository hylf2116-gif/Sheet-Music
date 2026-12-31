"""
Recognizes a PDF score with homr (an AI music reader) and prints one JSON line per page:
  {"page": k, "xml": "<score-partwise ...>", "measures": [{"x","y","w","h"}...], "staffHeight": h}
Boxes are 0..1 of the page, one per bar, in reading order, and their count always matches the
bars in that page's MusicXML (so highlighting, "click to play" and the playback line line up).
At the end it prints {"done": true}. Errors on a page print {"page": k, "error": "..."}.

Usage: python homr_runner.py <file.pdf> <work dir> [first page] [last page]   (pages are 1-based)
Runs in its own Python (see INSTALL notes in DEPLOY.md); homr downloads its models on first use.
"""
import json
import os
import sys
import traceback
import xml.etree.ElementTree as ET

import cv2
import numpy as np
import pypdfium2 as pdfium

from homr import main as hm
from homr import staff_parsing as hsp
from homr.model import MultiStaff, Staff, StaffPoint
from homr.music_xml_generator import XmlGeneratorArguments, generate_xml
from homr.staff_parsing import parse_staffs
from homr.system_repair import repair_systems
from homr.transformer.configs import Config
from homr.transformer.vocabulary import EncodedSymbol
from homr.transformer.vocabulary import empty as EMPTY

DPI = 300


def say(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def config():
    return hm.ProcessingConfig(
        enable_debug=False, enable_cache=False, write_staff_positions=False, read_staff_positions=False,
        selected_staff=-1, transformer_use_gpu=False,
        # Apple's CoreML (Mac) / CUDA speed up the first stage; HOMR_GPU=0 turns it off
        segnet_use_gpu=os.environ.get("HOMR_GPU", "1") != "0" and (hm.coreml_available() or hm.cuda_available()),
        coreml_encoder=False, title_detection=False,
    )


def even_light(gray):
    """Photos of a book have shadows (the fold, a hand), and a shadow can look like printed ink.
    Divide by the brightness of the paper around each spot. A clean scan stays as it is.
    Returns the picture and whether the light was bad (then the AI should read the even one too)."""
    h, w = gray.shape
    small = cv2.resize(gray, (max(1, w // 4), max(1, h // 4)), interpolation=cv2.INTER_AREA)
    paper = cv2.medianBlur(cv2.dilate(small, np.ones((9, 9), np.uint8)), 61)
    if paper.min() >= 250:
        return gray, False
    dark, bright = np.percentile(paper, (5, 95))
    paper = cv2.resize(paper, (w, h)).astype(np.float32)
    even = np.clip(gray / np.maximum(paper, 1) * 255, 0, 255).astype(np.uint8)
    return even, bool(dark < 0.45 * bright)


BAR_SYMBOLS = ("barline", "repeatEnd", "repeatStart", "repeatEndStart", "bolddoublebarline", "doublebarline")


def is_bar(rhythm):
    return rhythm.startswith("barline") or rhythm in BAR_SYMBOLS


def snap_to_line(gray, x, y0, y1, reach):
    """Move x to the nearest vertical line that crosses the whole staff (a real bar line)."""
    h, w = gray.shape
    lo, hi = max(0, int(x - reach)), min(w - 1, int(x + reach))
    ys0, ys1 = max(0, int(y0)), min(h, int(y1))
    if hi <= lo or ys1 - ys0 < 5:
        return x
    band = gray[ys0:ys1, lo:hi + 1] < 128              # dark pixels
    cover = band.mean(axis=0)                         # how much of the staff height each column covers
    best = int(cover.argmax())
    if cover[best] < 0.85:
        return x
    # among good columns, take the one nearest the estimate
    good = [i for i, c in enumerate(cover) if c >= 0.85]
    best = min(good, key=lambda i: abs(lo + i - x))
    return float(lo + best)


def find_bar_lines(gray, x0, x1, ytop, ybot, unit):
    """Vertical lines that cross a staff band from top to bottom: bar lines (and some stems).
    Only used as candidates: the boxes take the ones nearest to where the AI put its bar lines."""
    h, w = gray.shape
    lo, hi = max(0, int(x0 + 1.5 * unit)), min(w, int(x1 - 0.8 * unit))
    ya, yb = max(0, int(ytop + 1)), min(h, int(ybot - 1))
    if hi - lo < 10 or yb - ya < 5:
        return []
    good = (gray[ya:yb, lo:hi] < 140).mean(axis=0) >= 0.86
    runs, i = [], 0
    while i < len(good):
        if good[i]:
            j = i
            while j + 1 < len(good) and good[j + 1]:
                j += 1
            runs.append((lo + i, lo + j))
            i = j + 1
        else:
            i += 1
    runs = [r for r in runs if r[1] - r[0] <= max(3, 0.9 * unit)]
    xs = []
    for a_, b_ in runs:
        c = (a_ + b_) / 2
        if xs and c - xs[-1] < 1.2 * unit:
            xs[-1] = max(xs[-1], c)
        else:
            xs.append(c)
    return [x for x in xs if x < x1 - 1.0 * unit]


def leaning_bar_lines(gray, staff, to_input):
    """Bar lines of one staff on a photographed page, where the staff bends and the bar lines lean.
    The staff is pulled straight first, then the lean that shows the clearest lines is used."""
    pts = [(to_input((float(p.x), float(p.y[0]))), to_input((float(p.x), float(p.y[-1])))) for p in staff.grid]
    pts.sort(key=lambda p: p[0][0])
    xs = np.array([p[0][0] for p in pts]); tops = np.array([p[0][1] for p in pts]); bots = np.array([p[1][1] for p in pts])
    height = int(np.median(bots - tops))
    first = staff.grid[0]
    unit = max(3.0, (to_input((float(first.x), float(first.y[4])))[1] - to_input((float(first.x), float(first.y[0])))[1]) / 4)
    if len(xs) < 2 or height < 4 or xs[-1] - xs[0] < 10 * unit:
        return []
    x0, x1 = int(xs[0]), int(xs[-1])
    cols = np.arange(x0, x1)
    depth = (np.arange(height) + 0.5) / height
    best, found = -1.0, []
    for lean in np.arange(-0.10, 0.101, 0.01):
        mx = cols[None, :] + (depth[:, None] - 0.5) * height * lean
        top, bot = np.interp(mx, xs, tops), np.interp(mx, xs, bots)
        my = top + (bot - top) * depth[:, None]
        flat = cv2.remap(gray, mx.astype(np.float32), my.astype(np.float32), cv2.INTER_LINEAR, borderValue=255)
        flat = cv2.erode(flat, np.ones((1, 3), np.uint8))   # a pixel of play to each side
        flat = np.where(flat < 170, 0, 255).astype(np.uint8)
        lines = find_bar_lines(flat, 0, flat.shape[1], 0, height, unit)
        dark = (flat == 0).mean(axis=0)
        score = sum(float(dark[max(0, int(x) - 2):int(x) + 3].max()) ** 8 for x in lines)
        if score > best + 1e-6:
            best, found = score, [x0 + x for x in lines]
    return found


def choose(cands, est):
    """Pick len(est) of the candidate x positions, in order, closest to the estimates (DP)."""
    n, m = len(est), len(cands)
    INF = float("inf")
    dp = [[INF] * (m + 1) for _ in range(n + 1)]
    take = [[False] * (m + 1) for _ in range(n + 1)]
    for j in range(m + 1):
        dp[0][j] = 0
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            skip = dp[i][j - 1]
            use = dp[i - 1][j - 1] + abs(cands[j - 1] - est[i - 1])
            if use <= skip:
                dp[i][j], take[i][j] = use, True
            else:
                dp[i][j] = skip
    out, i, j = [], n, m
    while i > 0 and j > 0:
        if take[i][j]:
            out.append(cands[j - 1]); i -= 1; j -= 1
        else:
            j -= 1
    return out[::-1]


def measure_boxes(multi_staffs, voices, to_input, gray, voted=None):
    """One box per bar. The AI says how many bars each system has; the bar lines printed on
    the page say where they are (found in the image). AI positions only break ties."""
    height, width = gray.shape
    systems, bars, xs, has_notes = [], 0, [], False
    for s in (voices[0] if voices else []):
        if s.rhythm == "newline":
            systems.append((bars + (1 if has_notes else 0), xs))
            bars, xs, has_notes = 0, [], False
        elif is_bar(s.rhythm):
            if has_notes:
                bars += 1
                xs.append(s.image_coordinates[0] if s.image_coordinates else None)
            has_notes = False
        else:
            has_notes = has_notes or is_music(s)   # an ending bracket or a clef alone is not a bar
    if bars or has_notes:
        systems.append((bars + (1 if has_notes else 0), xs))
    if voted:
        systems = voted   # full score: what the parts agreed on, not just the top one

    boxes, staff_h, checks = [], [], []
    for row, (n, bar_xs) in zip(multi_staffs, systems):
        if n <= 0:
            continue
        top, bottom = row.staffs[0], row.staffs[-1]
        x0, y0 = to_input((float(top.min_x), float(top.min_y)))
        x1, y1 = to_input((float(top.max_x), float(bottom.max_y)))
        if len(row.staffs) >= FULL_SCORE_STAVES:   # one badly cut staff must not set the edges
            x0, _ = to_input((float(np.median([q.min_x for q in row.staffs])), 0.0))
            x1, _ = to_input((float(np.median([q.max_x for q in row.staffs])), 0.0))
        _, sy1 = to_input((0.0, float(top.max_y)))
        staff_h.append((sy1 - y0) / height)
        unit = (sy1 - y0) / 4
        # where the AI thinks the bar lines are (or an even split where it doesn't say)
        est = [x for x in bar_xs[:n - 1]]
        est = [e if e is not None else x0 + (x1 - x0) * (k + 1) / n for k, e in enumerate(est)]
        while len(est) < n - 1:
            est.append(x0 + (x1 - x0) * (len(est) + 1) / n)
        # vertical lines on the page (bar lines, plus some stems): across the whole system, and
        # if that finds too few (staves not joined), the top staff and the bottom staff as well
        lines = find_bar_lines(gray, x0, x1, y0, y1, unit)
        if len(lines) < n - 1 and len(row.staffs) > 1:
            _, by0 = to_input((0.0, float(bottom.min_y)))
            more = find_bar_lines(gray, x0, x1, y0, sy1, unit) + find_bar_lines(gray, x0, x1, by0, y1, unit)
            lines = sorted(set(lines) | set(more))
        if len(lines) < n - 1:   # a photo: bent staves and leaning lines
            tall = max(row.staffs, key=lambda q: (len(q.grid[0].y), q.max_y))
            lines = leaning_bar_lines(gray, tall, to_input)
            if len(lines) < n - 1 and tall is not top:
                lines = sorted(set(lines) | set(leaning_bar_lines(gray, top, to_input)))
        if len(lines) >= n - 1:
            inner = choose(lines, sorted(est))
            checks.append(1.0)
        else:
            # not enough printed lines found: use the ones found, estimates for the rest
            extra = [e for e in sorted(est) if all(abs(e - l) > 2 * unit for l in lines)]
            inner = sorted(lines + extra)
            inner = choose(inner, sorted(est)) if len(inner) >= n - 1 else inner
            checks.append(len(lines) / max(1, n - 1))
        edges = [x0] + sorted(inner) + [x1]
        if len(edges) != n + 1 or any(b - a < unit for a, b in zip(edges, edges[1:])):
            edges = [x0 + (x1 - x0) * i / n for i in range(n + 1)]
        for i in range(n):
            boxes.append({"x": edges[i] / width, "y": y0 / height,
                          "w": (edges[i + 1] - edges[i]) / width, "h": (y1 - y0) / height})
    staff_height = sorted(staff_h)[len(staff_h) // 2] if staff_h else None
    sys.stderr.write(f"bar lines found on the page for {sum(1 for c in checks if c >= 1)}/{len(checks)} systems\n")
    return boxes, staff_height


_ocr = None


def part_labels(multi_staffs, to_input, gray, n_parts):
    """Instrument names printed left of the first full line of music (e.g. "Bassoon I",
    "Violoncello", "Basso continuo"), one per part, top to bottom. Empty strings where none."""
    global _ocr
    if not multi_staffs or n_parts <= 0:
        return []
    row = max(multi_staffs[:3], key=lambda r: len(r.staffs))   # first systems usually carry full names
    staffs = row.staffs
    # parts take consecutive staves; when there are fewer parts than staves, the lowest part
    # (piano / continuo with two staves) takes the extra ones
    spans, k = [], 0
    for i in range(n_parts):
        take = 1 + (len(staffs) - n_parts if i == n_parts - 1 else 0)
        group = staffs[k:k + max(1, take)]
        k += max(1, take)
        if not group:
            break
        _, ya = to_input((0.0, float(group[0].min_y)))
        _, yb = to_input((0.0, float(group[-1].max_y)))
        spans.append((ya, yb))
    left, _ = to_input((float(min(s.min_x for s in staffs)), 0.0))
    if left < 40 or not spans:
        return [""] * n_parts
    top = max(0, int(spans[0][0] - (spans[0][1] - spans[0][0]))); bot = min(gray.shape[0], int(spans[-1][1] + 20))
    crop = gray[top:bot, 0:int(left - 4)]
    try:
        if _ocr is None:
            from rapidocr import RapidOCR
            _ocr = RapidOCR()
        res = _ocr(np.stack([crop] * 3, axis=-1))
    except Exception as e:  # text reading is a bonus: never let it break recognition
        sys.stderr.write(f"part names: OCR failed ({e})\n")
        return [""] * n_parts
    if not res or res.txts is None:
        return [""] * n_parts
    names = [[] for _ in spans]
    for box, txt in zip(res.boxes, res.txts):
        cy = top + (box[0][1] + box[2][1]) / 2
        best = min(range(len(spans)), key=lambda i: 0 if spans[i][0] - 15 <= cy <= spans[i][1] + 15 else min(abs(cy - spans[i][0]), abs(cy - spans[i][1])))
        names[best].append((cy, txt.strip()))
    return [" ".join(t for _, t in sorted(n)).strip() for n in names] + [""] * (n_parts - len(spans))


def fit_box_count(boxes, want):
    """Split the widest boxes / merge the narrowest neighbours until there are `want` boxes."""
    boxes = [dict(b) for b in boxes]
    if not boxes or want <= 0:
        return boxes
    while len(boxes) < want:
        i = max(range(len(boxes)), key=lambda k: boxes[k]["w"])
        b = boxes[i]
        half = dict(b, w=b["w"] / 2)
        boxes[i:i + 1] = [half, dict(b, x=b["x"] + b["w"] / 2, w=b["w"] / 2)]
    while len(boxes) > want:
        # merge the narrowest box into its neighbour on the same line
        i = min(range(len(boxes)), key=lambda k: boxes[k]["w"])
        j = i - 1 if i > 0 and abs(boxes[i - 1]["y"] - boxes[i]["y"]) < 1e-6 else i + 1
        if j >= len(boxes):
            j = i - 1
        a, b = sorted((i, j))
        x0 = min(boxes[a]["x"], boxes[b]["x"])
        x1 = max(boxes[a]["x"] + boxes[a]["w"], boxes[b]["x"] + boxes[b]["w"])
        boxes[a:b + 1] = [dict(boxes[a], x=x0, w=x1 - x0)]
    return boxes


# -- Full scores (band, orchestra) ------------------------------------------------
# homr joins staves into a system by the marks between them, and misses some when the staves are
# small (a percussion line, a gap between instrument families). It then reads every staff as a
# line of its own and counts each bar once per instrument. These helpers fix that. They only act
# on systems with many staves, so solo, piano and quartet scores are read exactly as before.
FULL_SCORE_STAVES = 5


def joined_at_left(gray, upper, lower, to_input):
    """True if one printed line at the left edge runs through the whole gap between two staves."""
    u, l = upper.grid[0], lower.grid[0]   # heights at the start of the line: the page may be tilted
    ux, uy = to_input((float(u.x), float(u.y[-1])))
    lx, ly = to_input((float(l.x), float(l.y[0])))
    unit = max(3.0, (to_input((float(u.x), float(u.y[4])))[1] - to_input((float(u.x), float(u.y[0])))[1]) / 4)
    ya, yb = int(uy + 0.3 * unit), int(ly - 0.3 * unit)
    x0, x1 = max(0, int(min(ux, lx) - 3 * unit)), min(gray.shape[1], int(max(ux, lx) + 2 * unit))
    if yb - ya < unit or x1 <= x0:
        return False
    # The real line touches the staves: their lines start on it. The edge of the paper, a fold or a
    # shadow runs past them with a gap in between. On a photo the line leans, so try a few slants.
    dark = np.pad(gray[ya:yb, x0:x1] < 150, 1)
    dark = dark[1:-1, 1:-1] | dark[1:-1, :-2] | dark[1:-1, 2:]   # one pixel of play to each side
    h, w = dark.shape
    down = np.arange(h)
    for lean in sorted(np.arange(-0.10, 0.101, 0.01), key=abs):
        cols = np.arange(w)[None, :] + np.round((down - h / 2) * lean).astype(int)[:, None]
        hit = dark[down[:, None], np.clip(cols, 0, w - 1)] & (cols >= 0) & (cols < w)
        for k in np.flatnonzero(hit.mean(axis=0) >= 0.95):
            at = x0 + int(k)
            if touches(gray, int(at - h / 2 * lean), uy, unit) and touches(gray, int(at + h / 2 * lean), ly, unit):
                return True
    return False


def touches(gray, x, y, unit):
    """True if a staff line at height y starts at x (dark without a gap to the right)."""
    strip = gray[max(0, int(y - 1.2 * unit)):int(y + 1.2 * unit), x:int(x + 2.5 * unit)] < 205   # staff lines are faint in a blurred photo
    if not strip.size:
        return False
    strip = strip[:, int(np.argmax(strip.any(axis=0))) if strip[:, :3].any() else 0:]   # up to 2 pixels beside it
    # follow the line pixel by pixel, one row up or down at a time (photos lean and bend)
    reach = strip[:, 0].copy()
    for c in range(1, strip.shape[1]):
        near = reach.copy()
        near[1:] |= reach[:-1]
        near[:-1] |= reach[1:]
        reach = near & strip[:, c]
        if not reach.any():
            return False
    return True


def join_full_score(multi_staffs, to_input, gray):
    """Put staves joined by the printed left line into one system. Returns (systems, changed)."""
    rows = sorted(multi_staffs, key=lambda r: r.staffs[0].min_y)
    out = []
    for row in rows:
        if out and joined_at_left(gray, out[-1].staffs[-1], row.staffs[0], to_input):
            out[-1] = MultiStaff(out[-1].staffs + row.staffs, out[-1].connections + row.connections)
        else:
            out.append(row)
    if len(out) == len(rows) or max(len(r.staffs) for r in out) < FULL_SCORE_STAVES:
        return multi_staffs, False
    sys.stderr.write(f"full score: systems {[len(r.staffs) for r in rows]} joined to {[len(r.staffs) for r in out]}\n")
    return out, True


_assign_parts = hsp._assign_parts


def assign_parts(staffs):
    """homr gives up when a system hides some staves and it can't tell which ones. In a full score
    a guess is far better: keep the order and line the staves up from the bottom (the strings or
    low parts are nearly always printed)."""
    result = _assign_parts(staffs)
    size = max(len(r.staffs) for r in staffs)
    if result is not None or size < FULL_SCORE_STAVES:
        return result
    layout = next(hsp._layout(r) for r in staffs if len(r.staffs) == size)
    result = []
    for row in staffs:
        kinds, slots, j = hsp._layout(row), [], size - 1
        for i in range(len(kinds) - 1, -1, -1):
            while j > i and layout[j] != kinds[i]:
                j -= 1
            slots.append(j)
            j -= 1
        if min(slots) < 0:
            return None
        result.append(tuple(reversed(slots)))
    return result


hsp._assign_parts = assign_parts


def missed_staves(row, to_input, gray):
    """Places (index in the system) where a staff is printed but was not detected: a gap that holds
    five long horizontal lines. Without this, every part below it would get its neighbour's notes."""
    out, w = [], gray.shape[1]
    for k, (a, b) in enumerate(zip(row.staffs, row.staffs[1:])):
        x0, ya = to_input((float(max(a.min_x, b.min_x)), float(a.max_y)))
        x1, yb = to_input((float(min(a.max_x, b.max_x)), float(b.min_y)))
        _, yt = to_input((0.0, float(a.min_y)))
        unit = max(3.0, (ya - yt) / 4)
        y0, y1 = int(ya + unit), int(yb - unit)
        if y1 - y0 < 4 * unit or x1 - x0 < w * 0.2:
            continue
        rows = (gray[y0:y1, int(x0):int(x1)] < 150).mean(axis=1) > 0.6
        lines = int(rows[0]) + int(np.sum(rows[1:] & ~rows[:-1]))
        out += [k + 1] * (lines // 5)
    return out


# -- Small staves -----------------------------------------------------------------------
# In accompanied music the solo line is often printed smaller than the piano, and homr can overlook
# it: the pupil's own melody would be missing. Look for it in the white space next to each system.

def five_lines(dark, unit):
    """dark: how much of the width each row covers. Rows of five even lines, or None."""
    on = dark > 0.6
    peaks, i = [], 0
    while i < len(on):
        if on[i]:
            j = i
            while j + 1 < len(on) and on[j + 1]:
                j += 1
            if j - i < 0.45 * unit:   # a thick bar is no staff line
                peaks.append((i + j) / 2)
            i = j + 1
        else:
            i += 1
    if len(peaks) != 5:   # six lines are guitar tablature; fewer are something else
        return None
    gaps = np.diff(peaks)
    gap = float(gaps.mean())
    if not 0.4 * unit <= gap <= 1.15 * unit or np.abs(gaps - gap).max() > max(1.5, 0.2 * gap):
        return None
    return peaks


def small_staff_beside(gray, to_input, staff, room, above):
    """A printed staff in the `room` pixels above (or below) a known one, as a Staff, or None."""
    line = 0 if above else -1
    pts = [(p, to_input((float(p.x), float(p.y[line])))) for p in staff.grid]
    first = staff.grid[0]
    unit = max(3.0, (to_input((float(first.x), float(first.y[4])))[1] - to_input((float(first.x), float(first.y[0])))[1]) / 4)
    if room < 5 * unit or len(pts) < 2:
        return None
    xs = np.array([q[0] for _, q in pts])
    ys = np.array([q[1] for _, q in pts])
    if (np.diff(xs) <= 0).any():
        return None
    cols = np.arange(int(xs[0] + 2 * unit), int(xs[-1] - unit))
    away = np.arange(int(1.2 * unit), int(min(room, 22 * unit)))
    if len(cols) < 20 * unit or len(away) < 3 * unit:
        return None
    # the white space, pulled straight along the known staff
    base = np.interp(cols, xs, ys)
    my = (base[None, :] - away[:, None]) if above else (base[None, :] + away[:, None])
    flat = cv2.remap(gray, np.broadcast_to(cols, my.shape).astype(np.float32), my.astype(np.float32),
                     cv2.INTER_LINEAR, borderValue=255)
    ink = cv2.erode(flat, np.ones((3, 1), np.uint8)) < 170   # a pixel of play up and down
    at = five_lines(ink.mean(axis=1), unit)
    if at is None:
        return None
    dist = [away[0] + a for a in at]
    lines = [-d for d in reversed(dist)] if above else dist
    grid = []
    for (p, (x, y)) in pts:
        scale = (to_input((float(p.x), float(p.y[line]) + 100))[1] - y) / 100
        grid.append(StaffPoint(p.x, [float(p.y[line] + d / scale) for d in lines], p.angle))
    return Staff(grid)


def add_small_staves(multi_staffs, to_input, gray):
    rows = sorted(multi_staffs, key=lambda r: r.staffs[0].min_y)
    added = 0
    for k, row in enumerate(rows):
        for above in (True, False):
            edge = row.staffs[0] if above else row.staffs[-1]
            _, here = to_input((0.0, float(edge.min_y if above else edge.max_y)))
            if above:
                room = here - (to_input((0.0, float(rows[k - 1].staffs[-1].max_y)))[1] if k else 0)
            else:
                room = (to_input((0.0, float(rows[k + 1].staffs[0].min_y)))[1] if k + 1 < len(rows) else gray.shape[0]) - here
            new = small_staff_beside(gray, to_input, edge, room, above)
            # only a staff joined to this system by the printed line at the left belongs to it
            if new is None or not joined_at_left(gray, *((new, edge) if above else (edge, new)), to_input):
                continue
            row.staffs.insert(0 if above else len(row.staffs), new)
            added += 1
    if added:
        sys.stderr.write(f"small staves added: {added}\n")
    # a solo line that was found, but as a system of its own: join it if all systems then look alike
    joined = []
    for row in rows:
        if joined and joined_at_left(gray, joined[-1].staffs[-1], row.staffs[0], to_input):
            joined[-1] = MultiStaff(joined[-1].staffs + row.staffs, joined[-1].connections + row.connections)
        else:
            joined.append(row)
    if 1 < len(joined) < len(rows) and len({hsp._layout(r) for r in joined}) == 1:
        sys.stderr.write(f"systems joined: {len(rows)} to {len(joined)}\n")
        return joined
    return rows


def is_music(sym):
    return sym.rhythm.startswith(("note", "rest")) or sym.rhythm == "measureRest"


def split_bars(symbols):
    """One line of one part as bars: [(symbols with the closing bar line, x of that line or None)]."""
    bars, cur, music = [], [], False
    for s in symbols:
        multi = s.rhythm.startswith("rest_") and s.rhythm.endswith("m")
        # a "rest for n bars" sign can't be right in a full score: other parts play there
        cur.append(EncodedSymbol("measureRest", position="upper") if multi else s)
        music = music or is_music(s)
        if is_bar(s.rhythm) and music:
            bars.append((cur, s.image_coordinates[0] if s.image_coordinates else None))
            cur, music = [], False
    if music:
        bars.append((cur + [EncodedSymbol("barline")], None))
    return bars


def vote_bars(multi_staffs, voices):
    """All parts of a full score have the same bars in a system. Take the count most parts agree
    on and correct the others, so one misread part can't shift the rest. Returns the corrected voices
    and, per system, (bars, x of the bar lines between them)."""
    lines = []
    for v in voices:
        rows, cur = [], []
        for s in v:
            if s.rhythm == "newline":
                rows.append(cur)
                cur = []
            else:
                cur.append(s)
        if cur:
            rows.append(cur)
        lines.append(rows)
    n_sys = len(multi_staffs)
    # a part whose staff gave nothing has fewer lines: we can't tell which, so it rests on this page
    lines = [r if len(r) == n_sys else [[] for _ in range(n_sys)] for r in lines]
    both = [any(s.position == "lower" for row in r for s in row) for r in lines]
    counts = []
    for k in range(n_sys):
        split = [split_bars(r[k]) for r in lines]
        tally = {}
        for b in split:
            if b:
                tally[len(b)] = tally.get(len(b), 0) + 1
        if not tally:
            counts.append((0, []))
            continue
        want = max(tally, key=lambda n: (tally[n], n == len(split[0])))
        # where the agreed bar lines are: the middle value over the parts that have the right count
        good = [[x for _, x in b[:-1]] for b in split if len(b) == want]
        good = [g for g in good if all(x is not None for x in g)]
        at = [float(np.median(c)) for c in zip(*good)] if good else []
        counts.append((want, at + [None] * (want - 1 - len(at))))
        for i, b in enumerate(split):
            if len(b) != want:
                b = fit_bars(b, want, at, both[i])
            row = [s for syms, _ in b for s in syms]
            lines[i][k] = row
        sys.stderr.write(f"full score: system {k + 1} has {want} bars ({tally})\n")
    out = []
    for rows in lines:
        v = []
        for row in rows:
            v.extend(row)
            v.append(EncodedSymbol("newline"))
        out.append(v)
    return out, counts


def rest_bar(both):
    bar = [EncodedSymbol("measureRest", position="upper")]
    if both:
        bar += [EncodedSymbol("chord"), EncodedSymbol("measureRest", position="lower")]
    return bar + [EncodedSymbol("barline")]


def fit_bars(bars, want, at, both):
    """Give one part `want` bars: sort its bars into the agreed places by their bar lines."""
    slots = [[] for _ in range(want)]
    for i, (syms, x) in enumerate(bars):
        if i == len(bars) - 1:
            k = want - 1
        elif x is not None and at:
            k = min(range(len(at)), key=lambda j: abs(at[j] - x))
        else:
            k = min(i, want - 1)
        slots[k].append(syms)
    out = []
    for group in slots:
        if not group:
            out.append((rest_bar(both), None))
            continue
        # several bars in one place: a stem was taken for a bar line, so drop the lines in between
        merged = [s for g in group[:-1] for s in g if not is_bar(s.rhythm)] + group[-1]
        out.append((merged, None))
    return out


# -- Clefs ---------------------------------------------------------------------------
# A wrong clef moves every note of the line. Two causes, both checked against the printed page:
# the staff was found only from the time signature on (its clef was cut off, so homr guessed),
# or an alto clef was taken for a tenor clef.

def printed_left_end(gray, x, ys, unit):
    """Follow the printed staff lines to the left from x. Returns where they end."""
    tol, step = max(1, int(round(0.25 * unit))), max(4, int(unit))
    x = int(x)
    while x - step >= 0:
        on = 0
        for y in ys:
            a = max(0, int(round(y)) - tol)
            on += bool((gray[a:int(round(y)) + tol + 1, x - step:x] < 150).any(axis=0).mean() > 0.9)
        if on < len(ys) * 0.8:
            break
        x -= step
    return x


def fit_lines(gray, x0, x1, ys, unit):
    """The five printed lines near ys between x0 and x1, or None. homr's guess can be a little off."""
    x0, x1 = max(0, int(x0)), int(x1)
    pad = int(2 * unit)
    y0 = max(0, int(ys[0]) - pad)
    dark = (gray[y0:int(ys[4]) + pad, x0:x1] < 150)
    if dark.shape[0] < 5 * unit or dark.shape[1] < 2:
        return None
    rows = dark.mean(axis=1)
    rows = np.maximum(rows, np.maximum(np.append(rows[1:], 0), np.insert(rows[:-1], 0, 0)))   # +-1 pixel
    best, at = 0.0, None
    for gap in np.arange(0.8 * unit, 1.2 * unit, 0.1):
        for top in np.arange(0, len(rows) - 4 * gap - 1, 0.5):
            line = top + gap * np.arange(5)
            score = rows[np.round(line).astype(int)]
            if score.min() > 0.8 and score.mean() - 0.002 * abs(y0 + top - ys[0]) > best:
                best, at = score.mean() - 0.002 * abs(y0 + top - ys[0]), y0 + line
    return at


def extend_cut_staves(multi_staffs, to_input, gray):
    """A staff found too far to the right starts again where its printed lines start."""
    for row in multi_staffs:
        for i, st in enumerate(row.staffs):
            first = st.grid[0]
            if len(first.y) != 5:
                continue
            pts = [to_input((float(first.x), float(y))) for y in first.y]
            x, unit = pts[0][0], max(3.0, (pts[4][1] - pts[0][1]) / 4)
            ys = fit_lines(gray, x - 3 * unit, x + 3 * unit, [p[1] for p in pts], unit)
            if ys is None:
                continue
            unit = (ys[4] - ys[0]) / 4
            end = printed_left_end(gray, x, ys, unit)
            if x - end < 4 * unit:   # less than a clef's width: nothing was cut off
                continue
            scale = (to_input((float(first.x) + 100, float(first.y[0])))[0] - x) / 100
            grid = []
            for pt in st.grid:   # put the staff on its printed lines all along
                at = [to_input((float(pt.x), float(y))) for y in pt.y]
                fit = fit_lines(gray, at[0][0] - 2 * unit, at[0][0] + 2 * unit, [q[1] for q in at], unit)
                y = pt.y if fit is None else [float(pt.y[0] + (v - at[0][1]) / scale) for v in fit]
                grid.append(StaffPoint(pt.x, y, pt.angle))
            start = [float(first.y[0] + (v - pts[0][1]) / scale) for v in ys]
            grid.insert(0, StaffPoint(float(first.x - (x - end) / scale), start, first.angle))
            longer = Staff(grid)
            longer.symbols, longer.is_grandstaff = st.symbols, st.is_grandstaff
            row.staffs[i] = longer
            sys.stderr.write(f"staff start moved left by {(x - end) / unit:.0f} spaces\n")


CLEF_BOTTOM = {"clef_C3": 24, "clef_C4": 22}   # note on the lowest line


def printed_c_clef(gray, staff, to_input, x_clef):
    """Alto or tenor clef, by its place: a tenor clef sticks out above the staff and leaves the
    bottom space free, an alto clef fills exactly the staff. None = not sure."""
    first = staff.grid[0]
    pts = [to_input((float(first.x), float(y))) for y in first.y]
    top, unit = pts[0][1], max(3.0, (pts[4][1] - pts[0][1]) / 4)
    x0, x1 = int(x_clef - 1.1 * unit), int(x_clef + 1.3 * unit)

    def ink(a, b):
        part = gray[max(0, int(top + a * unit)):int(top + b * unit), max(0, x0):x1]
        return float((part < 150).mean()) if part.size else 0.0
    above, high, low = ink(-0.8, -0.25), ink(0.25, 0.75), ink(3.25, 3.75)
    if above > 0.06 and low < 0.05:
        return "clef_C4"
    if above < 0.02 and high > 0.15 and low > 0.2:
        return "clef_C3"
    return None


def key_alter(step, fifths):
    if fifths > 0 and step in "FCGDAEB"[:fifths]:
        return "#"
    if fifths < 0 and step in "BEADGCF"[:-fifths]:
        return "b"
    return ""


def move_note(s, steps, fifths):
    """The same printed note under another clef: other name, and the key signature applies anew."""
    if not (len(s.pitch) == 2 and s.pitch[0] in "CDEFGAB" and s.pitch[1].isdigit()):
        return
    n = "CDEFGAB".index(s.pitch[0]) + 7 * int(s.pitch[1]) + steps
    if n < 0:
        return
    old, new = s.pitch[0], "CDEFGAB"[n % 7]
    s.pitch = f"{new}{n // 7}"
    from_key = s.lift not in ("#", "b", "##", "bb", "N") or s.lift == key_alter(old, fifths)
    if from_key:
        s.lift = key_alter(new, fifths) or EMPTY


def fix_clefs(multi_staffs, voices, to_input, gray):
    """Correct the clef at the start of a line where the printed shape clearly says otherwise."""
    if len({len(r.staffs) for r in multi_staffs}) > 1:
        return   # hidden staves: a line can't be matched to its staff for sure
    for i, v in enumerate(voices):
        row, started, steps, fifths = 0, False, 0, 0
        for s in v:
            if s.rhythm == "newline":
                row, started = row + 1, False
            elif s.rhythm.startswith("keySignature_"):
                fifths = int(s.rhythm.split("_")[1])
            elif s.rhythm.startswith("clef_"):
                steps = 0
                if started or s.rhythm not in CLEF_BOTTOM or not s.image_coordinates \
                        or row >= len(multi_staffs) or i >= len(multi_staffs[row].staffs):
                    continue
                staff = multi_staffs[row].staffs[i]
                if staff.is_grandstaff:
                    continue
                seen = printed_c_clef(gray, staff, to_input, s.image_coordinates[0])
                if seen and seen != s.rhythm:
                    sys.stderr.write(f"clef corrected: part {i + 1} line {row + 1} {s.rhythm} -> {seen}\n")
                    steps = CLEF_BOTTOM[seen] - CLEF_BOTTOM[s.rhythm]
                    s.rhythm = seen
            elif s.rhythm.startswith("note"):
                started = True
                if steps:
                    move_note(s, steps, fifths)


# -- Changing time signatures ----------------------------------------------------------
def bar_length(measure, divisions):
    """(length of the bar in quarter notes, divisions from here on)"""
    at = longest = 0.0
    for e in measure:
        if e.tag == "attributes" and e.findtext("divisions"):
            divisions = int(e.findtext("divisions"))
        elif e.tag == "note" and e.find("chord") is None and e.find("grace") is None:
            at += int(e.findtext("duration") or 0) / divisions
        elif e.tag == "backup":
            at -= int(e.findtext("duration") or 0) / divisions
        elif e.tag == "forward":
            at += int(e.findtext("duration") or 0) / divisions
        longest = max(longest, at)
    return round(longest, 4), divisions


def drop_empty_bars(root):
    """The end of a first or second ending, or a clef after the last bar line, comes out as a bar
    without a single note or rest. That is no bar: its signs belong to the bars next to it."""
    parts = [p.findall("measure") for p in root.findall("part")]
    if not parts or len({len(p) for p in parts}) != 1:
        return
    empty = [k for k in range(len(parts[0])) if all(p[k].find("note") is None for p in parts)]
    if not empty or len(empty) == len(parts[0]):
        return
    for part, bars in zip(root.findall("part"), parts):
        for k in empty:
            before = next((bars[i] for i in range(k - 1, -1, -1) if i not in empty), None)
            after = next((bars[i] for i in range(k + 1, len(bars)) if i not in empty), None)
            for e in list(bars[k]):
                if e.tag == "barline" and before is not None:
                    before.append(e)
                elif e.tag == "attributes" and after is not None:
                    after.insert(0, e)
            part.remove(bars[k])
        for n, bar in enumerate(part.findall("measure"), 1):
            bar.set("number", str(n))
    sys.stderr.write(f"bars without notes removed: {[k + 1 for k in empty]}\n")


def write_time_changes(root):
    """Music that changes its beat (7/8 5/8 3/8 ...) often has signs homr skips, or two in one place,
    and players then fill the short bars with silence. Where all parts agree on the length of the
    bars, that length says the time signature. One misread part or bar changes nothing."""
    parts = [p.findall("measure") for p in root.findall("part")]
    if len(parts) < 2 or len({len(p) for p in parts}) != 1 or not parts[0]:
        return
    lengths = []
    for p in parts:
        div, row = 1, []
        for m in p:
            length, div = bar_length(m, div)
            row.append(length)
        lengths.append(row)
    n = len(parts[0])
    agreed = [r[0] if len(set(r)) == 1 and r[0] > 0 else None for r in zip(*lengths)]
    seen = [a for a in agreed if a]
    if n < 4 or len(seen) < 0.9 * n:
        return
    usual = max(set(seen), key=seen.count)
    inner = agreed[1:-1]   # the first and the last bar may be short on purpose (upbeat)
    if sum(1 for a in inner if a and a != usual) < 3:
        return
    first = parts[0][0].find("attributes/time/beat-type")
    printed = int(first.text) if first is not None else 4
    now = None
    for k, length in enumerate(agreed):
        if length is None or length == now:
            continue
        kind = next((d for d in (printed, 8, 16) if abs(length * d / 4 - round(length * d / 4)) < 1e-3), None)
        if kind is None:
            continue
        now = length
        for p in parts:
            attrs = p[k].find("attributes")
            if attrs is None:
                attrs = ET.Element("attributes")
                p[k].insert(0, attrs)
            for block in p[k].findall("attributes"):
                for old in block.findall("time"):
                    block.remove(old)
            time = ET.Element("time")
            ET.SubElement(time, "beats").text = str(round(length * kind / 4))
            ET.SubElement(time, "beat-type").text = str(kind)
            # MusicXML wants: divisions, key, time, then the rest
            at = sum(1 for e in attrs if e.tag in ("divisions", "key"))
            attrs.insert(at, time)
    sys.stderr.write(f"time changes written from the bar lengths: {[a for a in agreed]}\n")


def recognize_page(png_path, gray):
    cfg = config()
    gray, bad_light = even_light(gray)
    if bad_light:
        cv2.imwrite(png_path, gray)
    multi_staffs, image, debug, _title, _n, to_input = hm.detect_staffs_in_image(png_path, cfg)
    multi_staffs, joined = join_full_score(multi_staffs, to_input, gray)
    if not joined:
        multi_staffs = repair_systems(debug, multi_staffs)
    elif len({hsp._layout(r) for r in multi_staffs}) > 1:   # e.g. the piano's two staves apart in one system
        repaired = repair_systems(debug, multi_staffs)
        if len({hsp._layout(r) for r in repaired}) == 1:
            multi_staffs = repaired
    multi_staffs = add_small_staves(multi_staffs, to_input, gray)
    extend_cut_staves(multi_staffs, to_input, gray)
    tcfg = Config()
    tcfg.use_gpu_inference = False
    voices = parse_staffs(debug, multi_staffs, image, config=tcfg, page_to_input_image=to_input)
    fix_clefs(multi_staffs, voices, to_input, gray)
    voted = None
    if min(len(r.staffs) for r in multi_staffs) >= FULL_SCORE_STAVES:
        voices, voted = vote_bars(multi_staffs, voices)
    boxes, staff_height = measure_boxes(multi_staffs, voices, to_input, gray, voted)
    missed = missed_staves(multi_staffs[0], to_input, gray) if voted and len(multi_staffs) == 1 else []
    for k in reversed(missed):   # a printed staff that was not read: its part rests here
        rests = [s for _ in range(voted[0][0]) for s in rest_bar(False)]
        voices.insert(k, rests + [EncodedSymbol("newline")])
    if missed:
        sys.stderr.write(f"full score: staves not read, left as rests: {missed}\n")
    root = generate_xml(XmlGeneratorArguments(), voices, "")
    drop_empty_bars(root)
    write_time_changes(root)
    xml = ET.tostring(root, encoding="unicode")
    # The boxes must match the bars in the MusicXML one to one (highlighting depends on it).
    part = root.find("part")
    want = len(part.findall("measure")) if part is not None else len(boxes)
    boxes = fit_box_count(boxes, want)
    n_parts = len(root.findall("part"))
    labels = [""] * n_parts if missed else part_labels(multi_staffs, to_input, gray, n_parts)
    try:
        debug.clean_debug_files_from_previous_runs()
    except Exception:
        pass
    return xml, boxes, staff_height, labels


def main():
    pdf_path, work = sys.argv[1], sys.argv[2]
    os.makedirs(work, exist_ok=True)
    pdf = pdfium.PdfDocument(pdf_path)
    first = int(sys.argv[3]) if len(sys.argv) > 3 else 1
    last = int(sys.argv[4]) if len(sys.argv) > 4 else len(pdf)
    for k in range(first, min(last, len(pdf)) + 1):
        try:
            img = pdf[k - 1].render(scale=DPI / 72).to_pil().convert("L")
            png = os.path.join(work, f"page{k}.png")
            img.save(png)
            xml, boxes, staff_height, labels = recognize_page(png, np.asarray(img))
            say({"page": k, "xml": xml, "measures": boxes, "staffHeight": staff_height, "labels": labels})
        except Exception as e:  # one bad page must not stop the rest
            say({"page": k, "error": str(e) or e.__class__.__name__, "trace": traceback.format_exc()[-800:]})
    say({"done": True})


if __name__ == "__main__":
    main()
