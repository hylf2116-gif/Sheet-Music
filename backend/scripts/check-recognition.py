"""
Exam for the score reader. Run it after every change to homr_runner.py:
    ~/homr-env/bin/python backend/scripts/check-recognition.py [name ...]
Scores and right answers live in backend/data/recognition-tests (not in git: the scores are not ours
to publish). cases.json: [{"name", "file", "page", "rows": [bars per line], "staves": staves per line,
"eighths": [length of each bar in eighth notes, optional]}]. "rows"/"staves" must be counted on the
printed page by a person, never copied from what the reader said.
When a teacher reports a wrong reading: add that page here first, then fix the reader.

What earlier mistakes taught us
- A shadow (book fold, hand) is not ink: even out the light before looking for printed lines.
- Staves are one system only if a thin printed line joins them; guessing glues lines together.
- On a photo the staves bend and the bar lines lean: look for them along the staff, not straight down.
- Music can change its beat in every bar: what all parts agree on beats a missed time signature.
- One misread part must not shift the others: let the parts vote.
- The edge of the paper can look like the line that joins staves. The real one touches the staves.
- A "bar" without any note or rest is no bar (it was the end of a 1st/2nd ending).
- The solo line above a piano is often printed small, and the AI overlooks it: search for it.
"""
import json
import os
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
TESTS = os.path.join(HERE, "..", "data", "recognition-tests")


def read(case):
    from homr_runner import bar_length
    page = str(case.get("page", 1))
    with tempfile.TemporaryDirectory() as work:
        out = subprocess.run([sys.executable, os.path.join(HERE, "..", "homr_runner.py"),
                              os.path.join(TESTS, case["file"]), work, page, page], capture_output=True, text=True).stdout
    got = next((json.loads(l) for l in out.splitlines() if l.startswith('{"page"')), {"error": "nothing read"})
    if "error" in got:
        return [got["error"]]
    rows, last = [], None
    for b in got["measures"]:
        if last is None or abs(b["y"] - last) > 1e-6:
            rows.append(0)
        rows[-1] += 1
        last = b["y"]
    parts = ET.fromstring(got["xml"]).findall("part")
    wrong = []
    if rows != case["rows"]:
        wrong.append(f"bars per line {rows}, should be {case['rows']}")
    staves = sum(max([int(e.text) for e in p.iter("staves")] or [1]) for p in parts)   # printed staves in one line
    if staves != case["staves"]:
        wrong.append(f"{staves} staves, should be {case['staves']}")
    for i, p in enumerate(parts if "eighths" in case else []):
        div, lengths = 1, []
        for m in p.findall("measure"):
            n, div = bar_length(m, div)
            lengths.append(round(n * 2, 2))
        off = [k + 1 for k, (a, b) in enumerate(zip(lengths, case["eighths"])) if a != b]
        if off or len(lengths) != len(case["eighths"]):
            wrong.append(f"part {i + 1}: length wrong in bars {off}")
    return wrong


def main():
    cases = json.load(open(os.path.join(TESTS, "cases.json")))
    cases = [c for c in cases if len(sys.argv) < 2 or c["name"] in sys.argv[1:]]
    with ThreadPoolExecutor(3) as pool:   # about 2 GB of memory each
        results = list(pool.map(read, cases))
    for c, wrong in zip(cases, results):
        print("ok   " if not wrong else "WRONG", c["name"], "; ".join(wrong))
    sys.exit(any(results))


if __name__ == "__main__":
    main()
