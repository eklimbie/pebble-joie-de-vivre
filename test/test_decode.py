#!/usr/bin/env python3
"""tools/decode_export.py on the archive test_pkjs.js writes (build/export.json),
which holds the store test_sync.c fills: days 2434..2533 (2026-08-31..2026-12-08),
minutes on the last 45 days; in a day d, blocks < 8 and (d + block) % 11 == 0 are
empty, other minutes have steps = d & 0xff and vmc = the minute; sleep bitmaps are
bytes of d & 0xff and worn bitmaps 0x0f (none on days d % 5 == 0). The clock is
UTC+1, and +2 from 01:00 UTC on SPRING (23 hours) to 01:00 UTC on AUTUMN (25 hours).
Run: make -C test (after test_pkjs.js)."""
import contextlib
import datetime
import importlib.util
import io
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('decode_export', os.path.join(HERE, '..', 'tools', 'decode_export.py'))
dec = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dec)

TODAY = 2533
TODAY_DATE = datetime.date(2026, 12, 8)
SPRING, AUTUMN = TODAY - 30, TODAY - 10  # 2026-11-08, 2026-11-28
checks = failures = 0


def check(cond, what):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print('FAIL ' + what)


def eq(a, b, what):
    check(a == b, '%s: %r != %r' % (what, a, b))


def day_index(date):
    return TODAY - (TODAY_DATE - datetime.date.fromisoformat(date)).days


def clock(d, i):
    """Minute i of day d on the clock (test_sync.c's offset log)."""
    if d == SPRING:
        return i if i < 120 else i + 60
    if d == AUTUMN:
        return i if i < 180 else i - 60
    return i


path = os.path.join(HERE, 'build', 'export.json')
archive = dec.load(path)

out = io.StringIO()
dec.describe(archive, out)
check('minute data: 45 days, 2026-10-25 to 2026-12-08' in out.getvalue(), 'describe: ' + out.getvalue())

# Every minute where it belongs.
rows = list(dec.minute_rows(archive))
eq(len(rows), 43 * 1440 + 1380 + 1500, 'a row per minute of 45 days, two of them 23 and 25 hours')
eq(rows[0]['date'], '2026-10-25', 'first day')
eq(rows[-1]['time'], '23:59', 'last minute')
bad = []
for r in rows:
    d, i = day_index(r['date']), r['minute']
    c = clock(d, i)
    twice = d == AUTUMN and 120 <= c < 180
    empty = i // 42 < 8 or (d + i // 42) % 11 == 0 or (d == TODAY and i >= 630)  # today: stored up to 10:00
    if empty:
        ok = r['missing'] == 1 and r['steps'] == '' and r['vmc'] == ''
    else:
        ok = (r['missing'] == 0 and r['steps'] == d & 0xff and r['vmc'] == i and r['hr_bpm'] == ''
              and r['orientation'] == 0 and r['invalid'] == 0 and r['light'] == 0)
    ok = ok and r['time'] == '%02d:%02d' % divmod(c, 60)
    bitmaps = r['date'] in archive['sleep_bitmaps']
    if bitmaps and not twice:
        ok = ok and r['asleep'] == ((d & 0xff) >> (c & 7)) & 1
        ok = ok and r['worn'] == ((c & 7) < 4 if d % 5 else 0)
    else:
        ok = ok and r['asleep'] == '' and r['worn'] == ''
    if not ok:
        bad.append(r)
check(not bad, 'minutes decode as test_sync.c wrote them; first wrong: %r' % (bad[:1],))
eq(rows[(44 * 1440) + 600]['time'], '10:00', 'minute 600 is 10:00')
eq(rows[(44 * 1440) + 600]['utc'], '2026-12-08T09:00:00Z', 'minute 600 is 09:00 UTC')
autumn = [r for r in rows if r['date'] == '2026-11-28']
eq(len(autumn), 1500, 'the autumn day: 1,500 minutes')
eq((autumn[179]['time'], autumn[179]['utc']), ('02:59', '2026-11-28T00:59:00Z'), 'the last minute of summer time')
eq((autumn[180]['time'], autumn[180]['utc']), ('02:00', '2026-11-28T01:00:00Z'), '02:00 again')
eq(autumn[150]['worn'], '', 'a clock minute the day had twice: no bitmap')
eq(autumn[1499]['time'], '23:59', 'the autumn day ends at midnight')
spring = [r for r in rows if r['date'] == '2026-11-08']
eq(len(spring), 1380, 'the spring day: 1,380 minutes')
eq((spring[120]['time'], spring[120]['utc']), ('03:00', '2026-11-08T01:00:00Z'), '02:00 is 03:00')

# Schema 1: days of 1,440 minutes from local midnight, no UTC times.
one = json.loads(json.dumps(archive))
one['schema_version'] = 1
del one['utc_offsets'], one['minutes']['starts']
for k in ('2026-11-08', '2026-11-28'):
    del one['minutes']['days'][k]
r1 = list(dec.minute_rows(one))
eq(len(r1), 43 * 1440, 'schema 1: 1,440 rows a day')
eq((r1[600]['time'], r1[600]['utc']), ('10:00', ''), 'schema 1: clock time from the minute, no UTC')
eq(len(archive['sleep_bitmaps']), 24, 'bitmaps of the last 24 days')
check(all(day_index(k) > TODAY - 30 for k in archive['sleep_bitmaps']), 'bitmaps only where stored')

# A wrong length is refused.
try:
    dec.minutes('AAAA')
    check(False, 'short day refused')
except ValueError:
    check(True, 'short day refused')

# Not an archive: refused.
with tempfile.TemporaryDirectory() as tmp:
    other = os.path.join(tmp, 'other.json')
    with open(other, 'w') as f:
        json.dump({'format': 'something-else'}, f)
    try:
        dec.load(other)
        check(False, 'other files refused')
    except SystemExit:
        check(True, 'other files refused')

    # Two parts merge into the whole.
    days = sorted(archive['minutes']['days'])
    parts = []
    for n, chunk in enumerate((days[:20], days[20:])):
        a = json.loads(json.dumps(archive))
        a['minutes']['days'] = {k: archive['minutes']['days'][k] for k in chunk}
        a['part'] = {'index': n + 1, 'count': 2, 'from': chunk[0], 'to': chunk[-1]}
        p = os.path.join(tmp, 'part%d.json' % (n + 1))
        with open(p, 'w') as f:
            json.dump(a, f)
        parts.append(p)

    # The command line: both parts, minute and daily CSV.
    mins, daily = os.path.join(tmp, 'm.csv'), os.path.join(tmp, 'd.csv')
    with contextlib.redirect_stdout(io.StringIO()) as said:
        dec.main(parts + ['--minutes', mins, '--daily', daily])
    check('wrote 64800 minutes' in said.getvalue(), 'main: ' + said.getvalue())  # 43 x 1,440 + 1,380 + 1,500
    check('parts 1, 2 of 2' in said.getvalue(), 'main names the parts: ' + said.getvalue())
    with open(mins, newline='') as f:
        lines = f.read().split('\r\n')
    eq(lines[0], ','.join(dec.MINUTE_COLUMNS), 'minute CSV header')
    eq(len(lines), 64802, 'minute CSV: header, rows, final line break')
    d0 = day_index('2026-12-07')
    eq(lines[1 + 43 * 1440 + 498],
       '2026-12-07,498,2026-12-07T07:18:00Z,08:18,%d,498,,0,0,0,0,%d,1' % (d0 & 0xff, (d0 & 0xff) >> 2 & 1),
       'a minute row')
    eq(lines[1 + 43 * 1440 + 400], '2026-12-07,400,2026-12-07T05:40:00Z,06:40,,,,,0,0,1,%d,1' % ((d0 & 0xff) & 1),
       'a missing minute row')

    # Parts of different archives are refused.
    with open(parts[1]) as f:
        a = json.load(f)
    a['part']['count'] = 3
    with open(parts[1], 'w') as f:
        json.dump(a, f)
    try:
        dec.main(parts)
        check(False, 'parts of different archives refused')
    except SystemExit:
        check(True, 'parts of different archives refused')
    # The daily CSV is the summary CSV the settings page saves.
    with open(daily, 'rb') as f, open(os.path.join(HERE, 'build', 'summary.csv'), 'rb') as g:
        eq(f.read(), g.read(), 'daily CSV from the archive == the summary CSV')

# Schema 3: the altitudes (test_pkjs.js writes an archive with nights at altitude).
alt = dec.load(os.path.join(HERE, 'build', 'export-altitude.json'))
eq(alt['schema_version'], 3, 'schema 3 read')
out = io.StringIO()
dec.describe(alt, out)
check('altitude tries: 11, 9 of them fresh; nights with an altitude: 3' in out.getvalue(), 'describe: ' + out.getvalue())
with tempfile.TemporaryDirectory() as tmp:
    daily = os.path.join(tmp, 'd.csv')
    with contextlib.redirect_stdout(io.StringIO()):
        dec.main([os.path.join(HERE, 'build', 'export-altitude.json'), '--daily', daily])
    with open(daily, 'rb') as f, open(os.path.join(HERE, 'build', 'summary-altitude.csv'), 'rb') as g:
        eq(f.read(), g.read(), 'schema 3: daily CSV from the archive == the summary CSV, altitudes included')
out = io.StringIO()
dec.describe(archive, out)
check('altitude tries: 0, 0 of them fresh' in out.getvalue(), 'describe: no tries')

print('decode: %d checks, %d failures' % (checks, failures))
sys.exit(1 if failures else 0)
