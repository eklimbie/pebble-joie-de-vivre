#!/usr/bin/env python3
"""Check that the IDs the code and the docs cite exist (run by `make -C test`).

- D-numbers must be rows of docs/decisions.md; S-numbers rows of docs/spikes.md;
  F-numbers findings in docs/CODE-REVIEW.md; § numbers headings of DESIGN.md
  ("brief §3.5" headings of the evidence brief, "CODE-REVIEW.md §11" headings of the review).
- No ID is defined twice.
- The code and the living docs that describe the app as it is (DESIGN.md, STATUS.md,
  READING-THE-CODE.md, the user docs) cite no decision that is under "No longer in effect", except
  those in STILL_CITED below.

The closed reviews are not checked: they are frozen and cite DESIGN.md as it was then.
"""
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

DESIGN = "DESIGN.md"
DECISIONS = "docs/decisions.md"
SPIKES = "docs/spikes.md"
REVIEW = "docs/CODE-REVIEW.md"
BRIEF = "docs/user/pebble-health-evidence-brief.md"

# Docs whose citations are checked. The closed reviews are left out (see above).
LIVING_DOCS = [DESIGN, DECISIONS, SPIKES, "docs/STATUS.md", "docs/READING-THE-CODE.md",
               "docs/user/EXPORT-FORMATS.md", "docs/user/METRICS.md", "README.md", "AGENTS.md",
               "spikes/probe/README.md"]
# Docs that describe the app as it is now: they may not cite a decision no longer in effect.
CURRENT_DOCS = [DESIGN, "docs/STATUS.md", "docs/READING-THE-CODE.md", "docs/user/EXPORT-FORMATS.md",
                "docs/user/METRICS.md"]
CODE_SUFFIXES = (".c", ".h", ".js", ".py", "Makefile", "wscript")
GENERATED = {"src/plugin/plugin.js"}  # joined from export.js and main.js, which are checked

# Decisions no longer in effect that code may still cite, and why.
STILL_CITED = {
    "D-80": "the phone deletes the leftovers of the removed tests section once",
}

SECTION = re.compile(r'(brief |CODE-REVIEW\.md )?§(\d+(?:\.\d+)?)', re.I)
LIST_GAP = re.compile(r'\s*(?:,|and|or|to|–|-)\s*')
DECISION = re.compile(r'\bD-(\d+)\b')
SPIKE = re.compile(r'\bS(\d+[a-z]?)\b')
FINDING = re.compile(r'\bF-(\d+[a-z]?)\b')


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


def headings(rel):
    """§ numbers of a document: '## 4. Metric' -> 4, '### 4.7 Trends' -> 4.7."""
    return re.findall(r'^#{2,3} (\d+(?:\.\d+)?)[. ]', read(rel), re.M)


def defined():
    """Every defined ID, and the problems found while reading the definitions."""
    problems = []

    def once(kind, ids, where):
        for k, n in Counter(ids).items():
            if n > 1:
                problems.append(f"{where}: {kind}{k} is defined {n} times")
        return set(ids)

    text = read(DECISIONS)
    cut = text.index("\n## No longer in effect")
    active = re.findall(r'^\| D-(\d+) \|', text[:cut], re.M)
    old = re.findall(r'^\| D-(\d+) \|', text[cut:], re.M)
    decisions = once("D-", active + old, DECISIONS)

    text = read(SPIKES)
    questions = re.findall(r'^\| \*\*S(\d+[a-z]?)\*\* \|', text, re.M)
    results = re.findall(r'^\| (S[^|]+?) \|', text, re.M)
    spikes = once("S", questions, SPIKES)
    for cell in results:
        spikes |= {s.strip()[1:] for s in cell.split(",") if re.fullmatch(r'S\d+[a-z]?', s.strip())}

    text = read(REVIEW)
    findings = once("F-", re.findall(r'^### F-(\d+[a-z]?) ', text, re.M), REVIEW)
    findings |= set(re.findall(r'^\| F-(\d+[a-z]?) \|', text, re.M))

    sections = {
        "": once("§", headings(DESIGN), DESIGN),
        "brief ": set(headings(BRIEF)),
        "code-review.md ": set(headings(REVIEW)),
    }
    return decisions, {f"D-{n}" for n in old}, spikes, findings, sections, problems


def files_to_check():
    tracked = subprocess.run(["git", "ls-files", "-co", "--exclude-standard"], cwd=ROOT,
                             capture_output=True, text=True, check=True).stdout.split()
    code = [f for f in tracked
            if f.startswith(("src/", "test/", "tools/", "spikes/")) or f == "wscript"]
    code = [f for f in code if f.endswith(CODE_SUFFIXES) and f not in GENERATED
            and f != "tools/check_doc_refs.py" and (ROOT / f).exists()]  # deleted, not yet committed
    return code + LIVING_DOCS


def main():
    decisions, old, spikes, findings, sections, problems = defined()
    checked = 0
    for rel in files_to_check():
        current = rel in CURRENT_DOCS or not rel.endswith(".md")
        for no, line in enumerate(read(rel).split("\n"), 1):
            where = f"{rel}:{no}"
            prev_end, prev_doc = None, ""
            for m in SECTION.finditer(line):
                checked += 1
                doc = (m.group(1) or "").lower()
                # "brief §3.1, §6.1" and "§7.3–§7.6": a § right after another in a list
                # belongs to the same document.
                if not doc and prev_end is not None and LIST_GAP.fullmatch(line[prev_end:m.start()]):
                    doc = prev_doc
                prev_end, prev_doc = m.end(), doc
                if m.group(2) not in sections[doc]:
                    target = {"": DESIGN, "brief ": BRIEF, "code-review.md ": REVIEW}[doc]
                    problems.append(f"{where}: §{m.group(2)} is not a section of {target}")
            for m in DECISION.finditer(line):
                checked += 1
                d = f"D-{m.group(1)}"
                if m.group(1) not in decisions:
                    problems.append(f"{where}: {d} is not in {DECISIONS}")
                elif current and d in old and d not in STILL_CITED:
                    problems.append(f"{where}: {d} is no longer in effect ({DECISIONS})")
            for m in SPIKE.finditer(line):
                checked += 1
                if m.group(1) not in spikes:
                    problems.append(f"{where}: S{m.group(1)} is not in {SPIKES}")
            for m in FINDING.finditer(line):
                checked += 1
                if m.group(1) not in findings:
                    problems.append(f"{where}: F-{m.group(1)} is not in {REVIEW}")
    for p in problems:
        print(p)
    print(f"doc refs: {checked} checks, {len(problems)} failures")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
