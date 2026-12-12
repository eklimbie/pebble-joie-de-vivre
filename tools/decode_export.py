#!/usr/bin/env python3
"""Reference decoder for the Baseline full archive (docs/user/EXPORT-FORMATS.md).

    python3 tools/decode_export.py baseline-export-20261209.json
    python3 tools/decode_export.py EXPORT.json --minutes minutes.csv --daily daily.csv

Without options it prints what the file holds. --minutes writes one row per
minute of every day with minute data: the 6-byte records ("jdv-minute-v1",
little-endian: steps u8, vmc u16, hr_bpm u8, orientation u8, flags u8;
minute 0 = the day's start) with the minute's UTC time, its local clock time,
and the sleep and worn bitmaps of that day at that clock time.
--daily writes the daily summaries, the same columns as the summary CSV.
Several parts of one archive can be given at once; their minute days are merged.

Schema 2 has days as lived (DESIGN.md §9.3, D-111): a day starts at
minutes.starts[date] and has 1,380 to 2,048 minutes; utc_offsets says which
UTC offset the clock had when. Schema 1 has days of 1,440 minutes from local
midnight and no UTC times. Schema 3 adds the altitude (§9.4, D-120): each
night's in the daily summaries, and every try in altitudes.
"""
import argparse
import base64
import csv
import datetime
import json
import struct
import sys

RECORD = struct.Struct('<BHBBB')  # steps, vmc, hr_bpm, orientation, flags
MIN_PER_DAY = 1440
MAX_DAY_MIN = 2048
FLAG_INVALID = 0x01
FLAG_LIGHT_MASK = 0x0E
FLAG_MISSING = 0x10
SCHEMAS = (1, 2, 3)
UTC = datetime.timezone.utc

MINUTE_COLUMNS = ['date', 'minute', 'utc', 'time', 'steps', 'vmc', 'hr_bpm', 'orientation', 'invalid',
                  'light', 'missing', 'asleep', 'worn']


def load(path):
    with open(path, encoding='utf-8') as f:
        archive = json.load(f)
    if archive.get('format') != 'baseline-export' or archive.get('schema_version') not in SCHEMAS:
        raise SystemExit('%s: not a Baseline archive (schema 1, 2 or 3)' % path)
    if archive['minutes'].get('encoding') != 'jdv-minute-v1':
        raise SystemExit('%s: unknown minute encoding %r' % (path, archive['minutes'].get('encoding')))
    return archive


def bit(bitmap, i):
    """Bit i of a bitmap (bit i = clock minute i after local midnight, least significant bit first)."""
    return (bitmap[i >> 3] >> (i & 7)) & 1 if bitmap else None


def minutes(day_b64):
    """The records of one day as tuples (steps, vmc, hr_bpm, orientation, flags): 1,440 for a
    day of 24 hours, 1,380 to 2,048 on a day the clock changed (schema 2)."""
    raw = base64.b64decode(day_b64)
    n, rest = divmod(len(raw), RECORD.size)
    if rest or not 0 < n <= MAX_DAY_MIN:
        raise ValueError('a day of minutes has %d bytes, not up to %d records of %d'
                         % (len(raw), MAX_DAY_MIN, RECORD.size))
    return [RECORD.unpack_from(raw, i * RECORD.size) for i in range(n)]


def utc_seconds(iso):
    """'2026-12-07T23:00:00Z' as seconds since 1970."""
    return int(datetime.datetime.strptime(iso, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=UTC).timestamp())


def iso_utc(sec):
    return datetime.datetime.fromtimestamp(sec, UTC).strftime('%Y-%m-%dT%H:%M:%SZ')


def offset_at(changes, t):
    """The UTC offset (minutes) at UTC second t: the last change at or before t; the first
    one also covers every earlier time. None without changes."""
    off = changes[0][1] if changes else None
    for at, minutes_east in changes:
        if at > t:
            break
        off = minutes_east
    return off


def clock_minutes(archive, date, n):
    """Each minute's clock minute after the date's local midnight, and its UTC second (None
    in schema 1, which has no times: minute i is clock minute i)."""
    start = (archive['minutes'].get('starts') or {}).get(date)
    if start is None:
        return [i for i in range(n)], [None] * n
    changes = [(utc_seconds(o['from']), o['utc_offset_min']) for o in archive.get('utc_offsets') or []]
    midnight = (datetime.date.fromisoformat(date) - datetime.date(1970, 1, 1)).days * 86400
    t0, clock, utc = utc_seconds(start), [], []
    for i in range(n):
        t = t0 + 60 * i
        off = offset_at(changes, t)
        clock.append(i if off is None else (t + off * 60 - midnight) // 60)
        utc.append(t)
    return clock, utc


def minute_rows(archive):
    """One dict per minute, days in order. A clock minute the day had twice or not at all
    has no bitmap bits (they are 0 there): asleep and worn are empty."""
    sleep = archive.get('sleep_bitmaps', {})
    worn = archive.get('worn_bitmaps', {})
    for date in sorted(archive['minutes']['days']):
        s = base64.b64decode(sleep[date]) if date in sleep else None
        w = base64.b64decode(worn[date]) if date in worn else None
        recs = minutes(archive['minutes']['days'][date])
        clock, utc = clock_minutes(archive, date, len(recs))
        seen = {}
        for c in clock:
            seen[c] = seen.get(c, 0) + 1
        for i, (steps, vmc, hr, orientation, flags) in enumerate(recs):
            missing = bool(flags & FLAG_MISSING)
            c = clock[i]
            on_bitmap = 0 <= c < MIN_PER_DAY and seen[c] == 1
            yield {
                'date': date, 'minute': i, 'utc': '' if utc[i] is None else iso_utc(utc[i]),
                'time': '%02d:%02d' % divmod(c % MIN_PER_DAY, 60),
                'steps': '' if missing else steps, 'vmc': '' if missing else vmc,
                'hr_bpm': '' if missing or hr == 0 else hr, 'orientation': '' if missing else orientation,
                'invalid': int(bool(flags & FLAG_INVALID)), 'light': (flags & FLAG_LIGHT_MASK) >> 1,
                'missing': int(missing),
                'asleep': bit(s, c) if s is not None and on_bitmap else '',
                'worn': bit(w, c) if w is not None and on_bitmap else '',
            }


def merge(archives):
    """Parts of one archive: the first part's summaries, every part's minute days."""
    counts = set((a.get('part') or {}).get('count') for a in archives)
    indexes = [(a.get('part') or {}).get('index') for a in archives]
    if len(archives) > 1 and (len(counts) != 1 or len(set(indexes)) != len(indexes)):
        raise SystemExit('these files are not different parts of one archive')
    base = dict(archives[0])
    base['minutes'] = dict(base['minutes'])
    days, starts = {}, {}
    for a in archives:
        days.update(a['minutes']['days'])
        starts.update(a['minutes'].get('starts') or {})
    base['minutes']['days'] = days
    if starts:
        base['minutes']['starts'] = starts
    base['parts'] = sorted(i for i in indexes if i is not None)
    return base


def describe(archive, out=None):
    out = out or sys.stdout
    part = archive.get('part') or {}
    parts = archive.get('parts') or [part.get('index')]
    days = sorted(archive['minutes']['days'])
    present = missing = 0
    for date in days:
        for rec in minutes(archive['minutes']['days'][date]):
            if rec[4] & FLAG_MISSING:
                missing += 1
            else:
                present += 1
    daily = archive.get('daily', [])
    print('exported %s by app %s (algorithm %s), part%s %s of %s' % (
        archive.get('exported_at'), archive.get('app_version'), archive.get('algo_version'),
        's' if len(parts) > 1 else '', ', '.join(str(i) for i in parts), part.get('count')), file=out)
    if daily:
        print('daily summaries: %d, %s to %s' % (len(daily), daily[0]['date'], daily[-1]['date']), file=out)
    print('sessions: %d; sleep bitmaps: %d; worn bitmaps: %d' % (
        len(archive.get('sessions', [])), len(archive.get('sleep_bitmaps', {})),
        len(archive.get('worn_bitmaps', {}))), file=out)
    if 'altitudes' in archive:
        tries = archive['altitudes']
        print('altitude tries: %d, %d of them fresh; nights with an altitude: %d' % (
            len(tries), sum(1 for t in tries if t.get('fresh')),
            sum(1 for d in daily if d.get('altitude_m') is not None)), file=out)
    if days:
        print('minute data: %d days, %s to %s; %d minutes recorded, %d missing' % (
            len(days), days[0], days[-1], present, missing), file=out)
    else:
        print('minute data: none in this part', file=out)


def write_csv(path, columns, rows):
    with open(path, 'w', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, fieldnames=columns, extrasaction='ignore')
        w.writeheader()
        n = 0
        for row in rows:
            w.writerow({k: ('' if v is None else v) for k, v in row.items()})
            n += 1
    return n


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('archive', nargs='+', help='baseline-export-*.json (all parts of one archive)')
    ap.add_argument('--minutes', metavar='CSV', help='write one row per minute')
    ap.add_argument('--daily', metavar='CSV', help='write the daily summaries')
    args = ap.parse_args(argv)
    archive = merge([load(p) for p in args.archive])
    describe(archive)
    if args.minutes:
        n = write_csv(args.minutes, MINUTE_COLUMNS, minute_rows(archive))
        print('wrote %d minutes to %s' % (n, args.minutes))
    if args.daily and archive.get('daily'):
        n = write_csv(args.daily, list(archive['daily'][0].keys()), archive['daily'])
        print('wrote %d days to %s' % (n, args.daily))


if __name__ == '__main__':
    main()
