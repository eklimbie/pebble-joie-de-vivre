# Export formats

This document describes, field by field, the files Baseline exports from the phone: the **summary CSV** and the **full archive JSON**. It also covers the CSVs that `tools/decode_export.py` makes from the archive. It is written for someone who has the files and wants to read them in a spreadsheet or in code.

How the export is made and saved (the settings page, the folder, parts, the cursor) is in DESIGN.md §9.3. What each metric means is in §4. This document covers archive `schema_version` 3 with minute encoding `jdv-minute-v1`, as `src/pkjs/export.js` writes them. Schema 2 (app 0.3 and 0.4) is the same without the altitude: it has no `altitudes`, and no `altitude_m` or `position_acc_m` in the daily rows. Schema 1 (app 0.2) has no altitude either, and differs in three more ways: it has no `utc_offsets` and no `minutes.starts`, and every day has 1,440 minutes from local midnight. The decoder reads all three.

## The files

| File | Holds | Read it with |
| --- | --- | --- |
| `baseline-summary-YYYYMMDD.csv` | One row per day: the daily summary | A spreadsheet |
| `baseline-export-YYYYMMDD.json` | Everything the phone has: the same daily rows, the activity sessions, the sleep and worn bitmaps, every minute record, and every altitude try | `tools/decode_export.py`, or your own code |
| `baseline-export-YYYYMMDD-partN.json` | One part of an archive, made only when the archive is copied from the settings page without the plugin ([Parts](#parts)) | The same; give the decoder every part at once |

`YYYYMMDD` is the phone's local date at export. Saving again on the same day replaces the files of that name in the folder.

## What both files have in common

- **Days.** A date such as `2026-12-07` is the watch's local day as lived: from the moment its clock showed that date until it showed the next (D-111). Most days have 24 hours. The day daylight-saving time starts has 23, the day it ends 25, and a day with a time-zone change can have from 0 to 34 hours. The rows are in date order. They start at the first day with any data and run to the newest day on the phone. Days without data after that first day stay in, because they are real gaps (D-88).
- **The newest day.** The last row is usually today as of the last sync, so it is incomplete: its flags include 32 (partial). Every sync sends yesterday and today again (§6), so a day is complete in the export once the phone has synced on the following day.
- **Exact values.** The values are the stored ones. The watch rounds them for display and the Trends only setting hides them, but neither changes the export (D-46).
- **Empty values.** A value that does not apply is an empty cell in the CSV and `null` in the JSON, for example the sleep columns on a day without a main sleep. A `0` is a measured zero.
- **Algorithm version.** Every day carries `algo_version`: the version of the metric definitions it was derived with (D-11). When the definitions change, older days keep their version, so one file can hold days of both. §4 describes version 2 and how it differs from version 1.
- **Time zone.** Every day carries `utc_offset_min`, the watch's offset from UTC in minutes at the day's start, positive east of UTC (60 for CET, 120 for CEST). The archive also has the whole record of offsets (`utc_offsets`).

## Summary CSV

UTF-8 (in practice plain ASCII), comma-separated, with a header row and CRLF line breaks. No value contains a comma, so there are no quotes.

```text
date,steps,worn_hours,zone_low,zone_high,in_zone,long_still_spells,longest_still_min,still_min,sleep_start,sleep_end,time_in_bed_min,estimated_sleep_min,nap_min,resting_hr_bpm,rhr_samples,altitude_m,position_acc_m,sri_7d,utc_offset_min,flags,algo_version
2026-12-07,8214,22.75,7300,8300,1,2,94,412,2026-12-06T22:41,2026-12-07T07:12,511,463,0,54,47,128,6,81,60,15,2
2026-12-08,1840,10.12,7300,8300,0,0,0,38,2026-12-07T23:05,2026-12-08T06:48,463,431,0,55,41,,,79,60,46,2
```

| Column | Value | Empty when | Meaning |
| --- | --- | --- | --- |
| `date` | `YYYY-MM-DD` | never | The local day |
| `steps` | steps | never | Steps that day, as HealthService totals them (§4.1) |
| `worn_hours` | hours, at most 2 decimals | never | Minutes with a valid record (worn, §4), sleep included, ÷ 60 |
| `zone_low`, `zone_high` | steps | no zone that day | The step target zone that applied that day. The adaptive zone comes from the 10 valid days before it and needs at least 3 (§4.1); a fixed zone from the settings sets flag 64 |
| `in_zone` | 1 or 0 | no zone | 1 when `steps` ≥ `zone_low` |
| `long_still_spells` | count, at most 255 | never | Spells of 60 or more still minutes (§4.6) |
| `longest_still_min` | minutes | never | The longest of those spells; 0 when there is none |
| `still_min` | minutes | never | Still minutes: awake, worn and not moving (§4.6) |
| `sleep_start`, `sleep_end` | local time, `YYYY-MM-DDTHH:MM` | no main sleep | The main sleep: the longest sleep period that ended on this date (§4.2), as the watch's clock showed it. The start is usually on the date before |
| `time_in_bed_min` | minutes | no main sleep | The time from `sleep_start` to `sleep_end`. On a night with a daylight-saving change it is an hour more or less than the clock times differ |
| `estimated_sleep_min` | minutes | no main sleep | The minutes of sleep sessions inside the main sleep |
| `nap_min` | minutes, at most 255 | never | Sleep in the other periods that ended this day |
| `resting_hr_bpm` | bpm | no main sleep, or fewer than 12 samples | The night's resting heart rate: the 10th percentile of the heart-rate samples of worn minutes in the main sleep (§4.5) |
| `rhr_samples` | count, at most 255 | never | The number of samples it was taken from |
| `altitude_m` | metres above sea level, whole number | no main sleep, or no fresh altitude that night | The altitude where the phone was that night, with Record altitude on (§9.4): from the last [altitude try](#altitudes) that has a fresh position with an altitude, between 12 hours before `sleep_start` and `sleep_end`. Usually that is the daily save at 23:55 the evening before. Resting heart rate rises from about 1,600 m (brief §3.17) |
| `position_acc_m` | metres, whole number | as `altitude_m` | The accuracy of that position, as the phone gave it: its horizontal accuracy, the only margin of error the Pebble app passes on. The altitude is usually less accurate than this. A position of ±1,000 m or more is a rough one, and its altitude can be tens of metres off |
| `sri_7d` | −100 to 100, whole number | less than 120 h of comparable minutes | Sleep Regularity Index over this day and the 7 days before it (§4.4). Pebble's sleep detection differs from the published method, so compare values with each other, not with the literature |
| `utc_offset_min` | minutes | never | The watch's UTC offset at the day's start |
| `flags` | number | never | The sum of the day flags below |
| `algo_version` | number | never | The version the day was derived with |

**Day flags:**

| Value | Flag | Set when |
| --- | --- | --- |
| 1 | valid | The day has at least 600 worn minutes outside sleep (a valid day, §4). Step averages, the zone and still time use only valid days |
| 2 | main sleep | A sleep period ended this day: the sleep columns have values |
| 4 | RHR valid | `resting_hr_bpm` has a value |
| 8 | SRI valid | `sri_7d` has a value |
| 16 | paused | Pause insights was on when the day was read (§8) |
| 32 | partial | The day was not over when it was derived (today) |
| 64 | zone override | The zone is the fixed zone from the settings |
| 128 | travel | The day is more than an hour longer or shorter than 24 hours: the time zone changed (D-112). Step averages, the zone's history, days in zone, still time, the SRI and the wake-time spread leave it out; sleep duration and resting HR keep it (§4) |

For example, 15 is 1 + 2 + 4 + 8, and 46 is 2 + 4 + 8 + 32: a night with values, on a day that is still in progress and not yet valid.

## Full archive JSON

The archive is one JSON object on one line, in UTF-8. This is a shortened example, with line breaks added:

```json
{
  "format": "baseline-export", "schema_version": 2,
  "exported_at": "2026-12-08T10:15:42+01:00",
  "app_version": "0.2.1", "algo_version": 2,
  "watch": { "platform": "emery", "model": "…", "firmware": "4.9.0" },
  "settings": { "trends_only": false, "paused": false, "zone_fixed": false, "age60": false,
                "hide_nights": false, "rhr_note": false, "zone_low": 7000, "zone_high": 8000 },
  "part": { "index": 1, "count": 1, "from": "2026-10-25", "to": "2026-12-08" },
  "daily": [ { "date": "2026-12-07", "steps": 8214, "worn_hours": 22.75, "…": "…" } ],
  "sessions": [ { "type": "sleep", "start": "2026-12-06T21:41:00Z", "end": "2026-12-07T06:12:00Z" } ],
  "sleep_bitmaps": { "2026-12-07": "<base64, 180 bytes>" },
  "worn_bitmaps": { "2026-12-07": "<base64, 180 bytes>" },
  "bitmap_encoding": "bit i = clock minute i after local midnight (00:00 to 23:59), least significant bit first; a clock minute the day had twice or not at all is 0",
  "utc_offsets": [ { "from": "2026-08-30T10:00:00Z", "utc_offset_min": 120, "exact": true },
                   { "from": "2026-10-25T01:00:00Z", "utc_offset_min": 60, "exact": true } ],
  "minutes": {
    "encoding": "jdv-minute-v1", "record_bytes": 6,
    "layout": ["steps:u8", "vmc:u16le", "hr_bpm:u8", "orientation:u8", "flags:u8"],
    "flags": { "invalid": 1, "light_mask": 14, "missing": 16 },
    "starts": { "2026-12-07": "2026-12-06T23:00:00Z" },
    "days": { "2026-12-07": "<base64, 8640 bytes>" }
  }
}
```

| Field | Value | Meaning |
| --- | --- | --- |
| `format` | `"baseline-export"` | Identifies the file |
| `schema_version` | `3` | The archive's layout. A reader should refuse a value it does not know; the decoder reads 1, 2 and 3 |
| `exported_at` | text | The phone's local time at export, with its UTC offset |
| `app_version` | text or null | The watch app's version when the watch last connected: `major.minor.patch`, or `major.minor` from an app before 0.2.0. Null if the watch never connected |
| `algo_version` | number or null | The watch's algorithm version when it last connected. Each day in `daily` has its own |
| `watch` | object | `platform` (`"emery"`), `model`, and `firmware` (such as `"4.9.0"`, with `-suffix` if the firmware has one), as the phone last saw them. `model` and `firmware` are null when unknown |
| `settings` | object or null | The settings on the phone at export (§8): `trends_only`, `paused`, `zone_fixed`, `age60`, `hide_nights` and `rhr_note` as true or false; `zone_low` and `zone_high` (the fixed zone, in steps). An archive from an app with the daily save as a setting also has `wake_on` (true or false) and `wake_min` (its time, in minutes after midnight). These are today's settings: what applied on a given day is in that day's flags 16 and 64 |
| `part` | object | `index` and `count` of this part, and `from` and `to`: the first and last day of minute data in it (null when it has none) |
| `daily` | array | One object per day, with the summary CSV's columns as keys in the same order. The values are numbers and text, with `null` for an empty cell |
| `sessions` | array | The activity sessions ([below](#sessions)) |
| `sleep_bitmaps`, `worn_bitmaps` | object | Per date, one bit per clock minute ([below](#bitmaps)) |
| `bitmap_encoding` | text | The bitmaps' bit order, in words |
| `utc_offsets` | array | The watch's UTC offset over time (§4, D-111), oldest first. Each entry holds from `from` (UTC) until the next entry's `from`; the first also covers all earlier time. `utc_offset_min` is in minutes, positive east of UTC, daylight-saving time included. `exact` is true for a daylight-saving change, found to the second from the time zone's rules, and false for a change of time zone, which happened at or before `from`: the watch notices one only when the app runs. Empty when the phone has no record yet (it has not synced since app 0.3) |
| `altitudes` | array | Every altitude try, oldest first ([below](#altitudes)). Empty when Record altitude has never been on |
| `minutes` | object | The minute records and each day's start ([below](#minutes)) |

### Sessions

Each session is `{ "type", "start", "end" }`, as PebbleOS reported it, with the times in UTC to the second (`2026-12-06T21:41:00Z`). The list is grouped by the local day each session starts on, beginning with the day before the first daily row.

| `type` | Activity |
| --- | --- |
| `sleep` | Sleep. The app merges sleep sessions less than 60 minutes apart into sleep periods (§4.2) |
| `restful_sleep` | Restful (deeper) sleep. The app does not use it |
| `walk`, `run`, `workout` | Walks, runs and workouts, as PebbleOS recorded them |

A type the app does not know appears as its HealthActivity number, written as text.

### Altitudes

With Record altitude on (§9.4), the phone asks for its position each time Baseline opens on the watch, the daily save included, and keeps one try. The archive lists every try:

```json
{ "time": "2026-12-12T22:55:03Z", "source": "launch", "wait_ms": 2140,
  "altitude_m": 128, "position_acc_m": 6, "fresh": true, "error": null }
```

| Field | Value | Meaning |
| --- | --- | --- |
| `time` | UTC, to the second | When the try started |
| `source` | `launch`, `now` or `on` | What started it: Baseline opening on the watch, Record now on the settings page, or turning Record altitude on |
| `wait_ms` | milliseconds | How long this try's position took to come; without a position, how long the try waited (10,000 at most) |
| `altitude_m` | metres, whole number, or null | The position's altitude. Null when the position had none, or there was no position |
| `position_acc_m` | metres, whole number, or null | The position's horizontal accuracy (see `position_acc_m` in [the CSV](#summary-csv)) |
| `fresh` | true or false | True when the position came from the phone during the try. False when the only position was the one the Pebble app had kept from before: it comes at once, and its age is unknown, so it may be from another place |
| `error` | text or null | Why there is no position: `no answer` (nothing within 10 seconds), `no geolocation`, or the phone's message, such as `Location permission not granted` |

A try keeps no coordinates, only the altitude. The daily rows take only fresh tries; the archive keeps the others so you can see how often a fresh position came.

### Bitmaps

`sleep_bitmaps` and `worn_bitmaps` map a date to base64 of 180 bytes: 1,440 bits, one per clock minute (D-113). Bit *i* is clock minute *i* after local midnight, 00:00 to 23:59: byte *i* ÷ 8, bit *i* mod 8, least significant bit first. In Python, `(raw[i >> 3] >> (i & 7)) & 1`. On a day the clock changed, a clock minute the day had twice (the hour after daylight-saving time ends, or after a trip west) or not at all (the hour daylight-saving time skips, or a trip east) is 0 in both bitmaps, so the SRI leaves it out (§4.4).

- **Sleep:** the minute lies inside a `sleep` session. These are the sessions themselves, not the merged periods: the gaps between sessions are 0. This is the bitmap the SRI uses (§4.2).
- **Worn:** the minute has a record that is not invalid.

A day without any worn minute has no bitmaps (D-72).

### Minutes

`minutes.days` maps a date to base64 of 6 bytes per minute of the day, minute 0 first: 1,440 records (8,640 bytes) on most days, 1,380 on the day daylight-saving time starts, 1,500 on the day it ends, and up to 2,048 on a day with a time-zone change (minutes after the 2,048th are not kept, §4). `minutes.starts` maps the same dates to the day's first minute, in UTC: minute *i* starts *i* minutes after it. The clock time of a minute is its UTC time plus the `utc_offsets` entry in effect then. Every day has all its records.

| Byte | Field | Meaning |
| --- | --- | --- |
| 0 | `steps` (u8) | Steps in the minute |
| 1–2 | `vmc` (u16, little-endian) | Vector magnitude counts: PebbleOS's measure of how much the watch moved, in its own units. More vigorous movement gives higher values |
| 3 | `hr_bpm` (u8) | Heart rate in beats per minute. 0 means no sample in this minute |
| 4 | `orientation` (u8) | The average orientation, as PebbleOS reports it. The low 4 bits are the angle in the watch's x-y plane, in 16 steps of 22.5°; the high 4 bits are the angle to the z axis |
| 5 | flags (u8) | Bit 0 (1) `invalid`: PebbleOS marks the record as not real data, and the app counts the minute as not worn. Bits 1–3 (mask 14) the light level: 0 unknown, 1 very dark, 2 dark, 3 light, 4 very light. Bit 4 (16) `missing`: the phone has no record for this minute. Bits 5–7 are 0 |

A missing minute is five zero bytes and the flags 16: `00 00 00 00 00 10`, base64 `AAAAAAAQ`. A minute can be missing because PebbleOS returned no record for it or because the phone never received it.

For example, the record `0c 7b 01 48 25 06` (base64 `DHsBSCUG`) reads as 12 steps, vmc 379 (0x017b), 72 bpm, orientation 0x25 (x-y 5, z 2) and flags 0x06: light level 3, valid, present.

`minutes.days` holds only the days for which the phone has minutes. That is fewer days than `daily`: on its first launch the watch stores minutes only for the last 45 days, and it deletes minutes it could not sync within 45 days (§5). [Lost minutes](#lost-minutes) shows how to find the days that lost some.

In Python:

```python
import base64, json, struct

from datetime import datetime, timedelta

archive = json.load(open('baseline-export-20261208.json', encoding='utf-8'))
utc = lambda s: datetime.strptime(s, '%Y-%m-%dT%H:%M:%SZ')
for date, b64 in sorted(archive['minutes']['days'].items()):
    raw = base64.b64decode(b64)
    start = utc(archive['minutes']['starts'][date])
    for i in range(len(raw) // 6):
        steps, vmc, hr_bpm, orientation, flags = struct.unpack_from('<BHBBB', raw, 6 * i)
        if flags & 16:
            continue  # missing
        t = start + timedelta(minutes=i)  # the minute in UTC
        offset = [o['utc_offset_min'] for o in archive['utc_offsets'] if utc(o['from']) <= t]
        offset = offset[-1] if offset else archive['utc_offsets'][0]['utc_offset_min']
        clock = t + timedelta(minutes=offset)  # as the watch showed it
```

### Lost minutes

The archive has no list of gaps, because the daily rows show them (D-110). The watch derives each daily row while it still has the day's minutes, and keeps the row (400 days) longer than the minutes (§5). `round(worn_hours × 60)` gives back the day's exact number of worn minutes, so it can be compared with the minutes the archive holds for that day:

- **Fewer worn minutes than the daily row, or no minutes at all:** the phone lacks minutes the watch had. A worn minute is one that is neither invalid nor missing.
- **Worn bit 1 together with the `missing` flag** (on a day with bitmaps): that minute was on the watch and never reached the phone.
- **Not a loss:** the first launch derives up to 100 days back but stores minutes only for the last 45. If PebbleOS still had minute history for the older days (S4), they have worn time without minutes. These are the first days of the data.

In Python, continuing the example above:

```python
for row in archive['daily']:
    raw = base64.b64decode(archive['minutes']['days'].get(row['date'], ''))
    worn = sum(1 for i in range(5, len(raw), 6) if not raw[i] & (1 | 16))  # flags byte
    lost = round(row['worn_hours'] * 60) - worn  # > 0: worn minutes the phone lacks
```

### Parts

An archive saved through the plugin is always one file, with every day: `part` is `{ "index": 1, "count": 1 }`. An archive copied from the settings page without the plugin must fit in the page. If it does not, its minute days are split over parts, and the file names end in `-part1`, `-part2` and so on (§9.3). Every part holds the whole of `daily`, `sessions` and the bitmaps, plus the minute days from its `part.from` to its `part.to`. To join the parts, take one part's summaries and the union of every part's `minutes.days`. The parts can be saved on different days, so a later part can have more daily rows.

## Decoding with tools/decode_export.py

`tools/decode_export.py` is the reference decoder. It checks `format`, `schema_version` (1, 2 or 3) and the minute encoding, prints what the file holds, and joins the parts of one archive. When joining, it takes the summaries from the first file given.

```bash
python3 tools/decode_export.py baseline-export-20261208.json
python3 tools/decode_export.py EXPORT.json [PART2.json …] --minutes minutes.csv --daily daily.csv
```

Both CSVs it writes have a header row and CRLF line breaks.

- **`--daily`** writes `daily` as CSV, with the columns of that archive (no altitude columns from schema 1 or 2). The result is identical, byte for byte, to the summary CSV of the same export (`test/test_decode.py` tests this).
- **`--minutes`** writes one row per minute of every day in `minutes.days`:

| Column | Value |
| --- | --- |
| `date` | The local day |
| `minute` | From 0, the day's first minute: 0 to 1439 on a day of 24 hours |
| `utc` | The minute's start in UTC, `YYYY-MM-DDTHH:MM:SSZ`; empty in schema 1 |
| `time` | `HH:MM` of that minute on the watch's clock |
| `steps`, `vmc`, `orientation` | From the record; empty when the minute is missing |
| `hr_bpm` | From the record; empty when the minute is missing or has no sample |
| `invalid`, `missing` | 1 or 0 |
| `light` | 0 to 4 |
| `asleep`, `worn` | The bit of the minute's clock time in the sleep and worn bitmaps; empty when the day has no bitmaps, and for a clock minute the day had twice or not at all |

```text
date,minute,utc,time,steps,vmc,hr_bpm,orientation,invalid,light,missing,asleep,worn
2026-12-07,0,2026-12-06T23:00:00Z,00:00,0,0,58,37,0,1,0,1,1
2026-12-07,1,2026-12-06T23:01:00Z,00:01,,,,,0,0,1,1,0
```
