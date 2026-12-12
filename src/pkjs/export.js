// export.js: the export files (DESIGN.md §9.3): the summary CSV and the full
// archive JSON, split into parts by days of minute data.
//
// Pure: reads the phone's keys (§9.1) through get(key), so test/test_pkjs.js
// runs it on the messages test_sync.c packs. Values are exact (D-46).
//
// Days are local days as lived (D-111): each starts and ends where the
// watch's offset log (key "z", tz.c) says, so a day of minutes holds 1,380 to
// 2,048 of them; dayStart() and dayMinutes() are tz.c's, in JS.
//
// The altitude tries (§9.4) are read here too, for altitude.js, which keeps
// them, and for the export: each night's altitude in the daily rows, and every
// try in the archive (D-120).
//
// In a launch (§3): when the settings page opens (index.js builds the files
// into it), when the plugin saves to a folder, in sync (index.js checks each
// minute block's length with dayMinutes), and when altitude.js keeps a try.
// Spec: §9.3, §9.4; D-45, D-46, D-83, D-84, D-88, D-111, D-113, D-120. The
// formats, field by field: docs/user/EXPORT-FORMATS.md (change it with this file).

var DF = { VALID: 1, MAIN_SLEEP: 2, RHR_VALID: 4, SRI_VALID: 8, PAUSED: 16, PARTIAL: 32, ZONE_OVERRIDE: 64,
           TRAVEL: 128 };
var SESSION_TYPES = { 1: 'sleep', 2: 'restful_sleep', 4: 'walk', 8: 'run', 16: 'workout' };

var COLUMNS = ['date', 'steps', 'worn_hours', 'zone_low', 'zone_high', 'in_zone', 'long_still_spells',
               'longest_still_min', 'still_min', 'sleep_start', 'sleep_end', 'time_in_bed_min',
               'estimated_sleep_min', 'nap_min', 'resting_hr_bpm', 'rhr_samples', 'altitude_m',
               'position_acc_m', 'sri_7d', 'utc_offset_min', 'flags', 'algo_version'];

// Minute blocks (§5): 42 minutes each, the last one shorter; 35 for a day of 24 hours, at most
// 49 (2,048 minutes). 6 bytes a minute, a multiple of 3, so a day's base64 is its blocks'
// base64 joined.
var PER_BLOCK = 42, MIN_PER_DAY = 1440, MAX_DAY_MIN = 2048;
var MAX_BLOCKS = Math.ceil(MAX_DAY_MIN / PER_BLOCK);
var MISSING = 'AAAAAAAQ';  // base64 of one minute with only the "missing" flag (0x10)
var DAY_B64 = MIN_PER_DAY * 8;  // base64 characters of a 24-hour day (8,640 bytes)
var EPOCH_DAYS_1970 = 18262;  // days from 1970-01-01 to 2020-01-01 (day index 0)

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function repeat(s, n) {
  var out = '';
  for (var i = 0; i < n; i++) out += s;
  return out;
}

// ------------------------------------------------------------ local days (D-111)

// "2026-12-08" as a day index (days since 2020-01-01).
function dayIndex(date) {
  return Math.round(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 86400000) -
         EPOCH_DAYS_1970;
}

// A list read back from key "z": [[at, utc_offset_min, flags], ...], at in UTC seconds and
// increasing; null if it is not one.
function checkLog(v) {
  if (!Array.isArray(v) || !v.length) return null;
  for (var i = 0; i < v.length; i++) {
    var e = v[i];
    if (!Array.isArray(e) || e.length !== 3 || typeof e[0] !== 'number' || e[0] < 0 ||
        Math.floor(e[0]) !== e[0] || (i && e[0] <= v[i - 1][0]) || typeof e[1] !== 'number' ||
        e[1] % 15 !== 0 || Math.abs(e[1]) > 1920 || typeof e[2] !== 'number') {
      return null;
    }
  }
  return v;
}

// When local day `day` starts, UTC seconds (tz_day_start in tz.c): the first moment whose
// local date, in the offset of that moment, is `day` or later. The first entry also covers
// every earlier time.
function dayStart(log, day) {
  var midnight = (day + EPOCH_DAYS_1970) * 86400;
  for (var i = 0; i < log.length; i++) {
    var c = midnight - log[i][1] * 60;
    if (i > 0 && c < log[i][0]) c = log[i][0];
    if (i + 1 === log.length || c < log[i + 1][0]) return c < 0 ? 0 : c;
  }
  return midnight;
}

// Minutes in the day, at most 2,048 (tz_day_min).
function dayMinutes(log, day) {
  var a = dayStart(log, day), b = dayStart(log, day + 1);
  var n = b > a ? Math.floor((b - a) / 60) : 0;
  return n > MAX_DAY_MIN ? MAX_DAY_MIN : n;
}

// The minutes in a stored block of a day of n minutes (0: the day has no such block).
function blockMinutes(n, block) {
  var left = n - block * PER_BLOCK;
  return left <= 0 ? 0 : left < PER_BLOCK ? left : PER_BLOCK;
}

// The UTC offset (minutes) at UTC second t: the last change at or before t; the first entry
// also covers every earlier time.
function offsetAt(log, t) {
  var off = log[0][1];
  for (var i = 0; i < log.length && log[i][0] <= t; i++) off = log[i][1];
  return off;
}

// A clock time on the watch, in minutes from the local midnight of date, as UTC seconds.
// dayOffset: the day's UTC offset at its start, which alone counts without a log. Near a change
// of offset the clock time may have happened twice or not at all; then within an hour.
function clockUtc(log, date, min, dayOffset) {
  var t = (dayIndex(date) + EPOCH_DAYS_1970) * 86400 + min * 60;
  return t - (log ? offsetAt(log, t - dayOffset * 60) : dayOffset) * 60;
}

// "2026-12-08" plus n days
function addDays(date, n) {
  var t = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

// Local date and time of a minute relative to the local midnight of date: "2026-12-07T22:41".
function localTime(date, min) {
  var day = Math.floor(min / 1440), m = min - day * 1440;
  return addDays(date, day) + 'T' + pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
}

function isoUtc(sec) { return new Date(sec * 1000).toISOString().replace('.000Z', 'Z'); }

// Local time with its UTC offset: "2026-12-09T10:15:00+01:00".
function isoLocal(ms) {
  var t = new Date(ms), off = -t.getTimezoneOffset(), a = Math.abs(off);
  return t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate()) + 'T' +
         pad2(t.getHours()) + ':' + pad2(t.getMinutes()) + ':' + pad2(t.getSeconds()) +
         (off < 0 ? '-' : '+') + pad2(Math.floor(a / 60)) + ':' + pad2(a % 60);
}

function compactDate(ms) {
  var t = new Date(ms);
  return t.getFullYear() + pad2(t.getMonth() + 1) + pad2(t.getDate());
}

// baseline-summary-20261209.csv, baseline-export-20261209-part2.json
function fileName(kind, ms, part) {
  return 'baseline-' + kind + '-' + compactDate(ms) + (part ? '-part' + part : '') +
         (kind === 'summary' ? '.csv' : '.json');
}

// One day as the CSV and the archive's "daily" list have it (null = none). night: the try that
// gives the night's altitude (nightAltitude), or null.
function dailyRow(date, d, night) {
  var sleep = (d.flags & DF.MAIN_SLEEP) !== 0;
  return {
    date: date,
    steps: d.steps,
    worn_hours: Math.round(d.worn_min / 60 * 100) / 100,
    zone_low: d.zone_low || null,
    zone_high: d.zone_high || null,
    in_zone: d.zone_low ? (d.steps >= d.zone_low ? 1 : 0) : null,
    long_still_spells: d.long_still_spells,
    longest_still_min: d.longest_still_min,
    still_min: d.still_min,
    sleep_start: sleep ? localTime(date, d.sleep_start) : null,
    sleep_end: sleep ? localTime(date, d.sleep_end) : null,
    time_in_bed_min: sleep ? d.time_in_bed_min : null,
    estimated_sleep_min: sleep ? d.est_sleep_min : null,
    nap_min: d.nap_min,
    resting_hr_bpm: (d.flags & DF.RHR_VALID) ? d.rhr_bpm : null,
    rhr_samples: d.rhr_samples,
    altitude_m: night ? night.alt : null,
    position_acc_m: night ? night.acc : null,
    sri_7d: d.sri_7d === undefined ? null : d.sri_7d,
    utc_offset_min: d.utc_offset_min,
    flags: d.flags,
    // The version this day was derived with (D-11): older days keep theirs
    // when the algorithm changes, so one export can hold both (F-05).
    algo_version: d.algo === undefined ? null : d.algo,
  };
}

function readJSON(get, key) {
  var v = get(key);
  if (v === null || v === undefined) return null;
  try { return JSON.parse(v); } catch (e) { return null; }
}

// ------------------------------------------------------------ altitude (§9.4, D-120)

// A try as altitude.js keeps it: t (ms), src, ms (the wait), alt and acc (whole metres or null),
// fresh, err (text or null).
var ALT_SOURCES = ['launch', 'now', 'on'];
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function isNumOrNull(v) { return v === null || isNum(v); }
function okTry(e) {
  return e !== null && typeof e === 'object' && isNum(e.t) && ALT_SOURCES.indexOf(e.src) >= 0 && isNum(e.ms) &&
         isNumOrNull(e.alt) && isNumOrNull(e.acc) && typeof e.fresh === 'boolean' &&
         (e.err === null || typeof e.err === 'string');
}

// The month a try is kept under (key "a:YYYY-MM"), in UTC.
function altMonth(t) { return new Date(t).toISOString().slice(0, 7); }

// The tries kept for one month, oldest first; those not well formed are left out.
function altTries(get, month) {
  var v = readJSON(get, 'a:' + month);
  return Array.isArray(v) ? v.filter(okTry) : [];
}

// Every try, oldest first: the months listed in key "alt".
function altitudes(get) {
  var st = readJSON(get, 'alt'), out = [], seen = {};
  var months = st && Array.isArray(st.months) ? st.months : [];
  for (var i = 0; i < months.length; i++) {
    var m = months[i];
    if (typeof m !== 'string' || !/^\d{4}-\d{2}$/.test(m) || seen[m]) continue;
    seen[m] = true;
    out = out.concat(altTries(get, m));
  }
  return out.sort(function (a, b) { return a.t - b.t; });
}

var NIGHT_BEFORE = 12 * 3600;  // a night's tries start this long before its main sleep (s)

// The try that gives the altitude of the night that ended on date: the last fresh one with an
// altitude from 12 hours before the main sleep started until it ended, usually the daily save
// at 23:55 the evening before. null without a main sleep or such a try. tries: oldest first.
function nightAltitude(tries, log, date, d) {
  if (!tries.length || !(d.flags & DF.MAIN_SLEEP)) return null;
  var from = (clockUtc(log, date, d.sleep_start, d.utc_offset_min) - NIGHT_BEFORE) * 1000;
  var to = clockUtc(log, date, d.sleep_end, d.utc_offset_min) * 1000;
  for (var i = tries.length - 1; i >= 0 && tries[i].t >= from; i--) {
    var e = tries[i];
    if (e.t <= to && e.fresh && e.alt !== null) return e;
  }
  return null;
}

// ------------------------------------------------------------ the files

// The days to show and export: idx from the first day with any data on (D-88). A watch's first
// launch reads back 100 days, and the days before its health data began come out empty; days
// without data after that stay, as the gaps they are. minuteDates: the days with minutes (midx).
function dataDates(get, idx, minuteDates) {
  var withMinutes = {};
  for (var i = 0; i < (minuteDates || []).length; i++) withMinutes[minuteDates[i]] = true;
  for (var j = 0; j < idx.length; j++) {
    var date = idx[j], d = readJSON(get, 'd:' + date);
    if (withMinutes[date] || get('b:' + date) ||
        (d && (d.steps > 0 || d.worn_min > 0 || d.nap_min > 0 || d.rhr_samples > 0 ||
               (d.flags & (DF.MAIN_SLEEP | DF.RHR_VALID))))) {
      return j ? idx.slice(j) : idx;
    }
  }
  return [];
}

// dates: the days with a summary (idx), in order; tries: altitudes(get), read here if not given.
function rows(get, dates, tries) {
  var out = [], log = checkLog(readJSON(get, 'z'));
  if (!tries) tries = altitudes(get);
  for (var i = 0; i < dates.length; i++) {
    var d = readJSON(get, 'd:' + dates[i]);
    if (d) out.push(dailyRow(dates[i], d, nightAltitude(tries, log, dates[i], d)));
  }
  return out;
}

function csv(get, dates) {
  var lines = [COLUMNS.join(',')], list = rows(get, dates);
  for (var i = 0; i < list.length; i++) {
    var r = list[i], cells = [];
    for (var k = 0; k < COLUMNS.length; k++) {
      var v = r[COLUMNS[k]];
      cells.push(v === null ? '' : String(v));
    }
    lines.push(cells.join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

// A day's n minute records (24 hours unless given) as base64 of 6 × n bytes (minute 0 = the
// day's start), or null when no block is stored. A block of another length is missing.
function minuteDay(get, date, n) {
  if (n === undefined) n = MIN_PER_DAY;
  var out = '', any = false;
  for (var b = 0; blockMinutes(n, b) > 0; b++) {
    var v = get('m:' + date + ':' + pad2(b)), len = blockMinutes(n, b);
    if (v && v.length === len * 8) {
      out += v;
      any = true;
    } else {
      out += repeat(MISSING, len);
    }
  }
  return any ? out : null;
}

function hasMinutes(get, date) {
  for (var b = 0; b < MAX_BLOCKS; b++) if (get('m:' + date + ':' + pad2(b))) return true;
  return false;
}

// Splits the days of minute data into parts of at most `budget` characters, `perDay` each:
// whole months while they fit; a month that alone is too big is split by days.
function plan(dates, budget, perDay) {
  var cap = Math.max(1, Math.floor(budget / perDay));  // days per part
  var parts = [], cur = [];
  var i = 0;
  while (i < dates.length) {
    var month = dates[i].slice(0, 7), j = i;
    while (j < dates.length && dates[j].slice(0, 7) === month) j++;
    var m = dates.slice(i, j);
    if (cur.length + m.length <= cap) {
      cur = cur.concat(m);
    } else if (cur.length) {
      parts.push(cur);
      cur = [];
      continue;  // the month again, into an empty part
    } else {
      for (var k = 0; k < m.length; k += cap) {
        var piece = m.slice(k, k + cap);
        if (piece.length === cap) parts.push(piece);
        else cur = piece;
      }
    }
    i = j;
  }
  if (cur.length) parts.push(cur);
  return parts;
}

// The archive's header fields from the phone's keys: meta (the watch's last META and the
// watch info the phone script saw) and the settings values.
function info(now, meta, settingsValues) {
  var w = meta && meta.watch;
  // "major.minor.patch"; "major.minor" from a watch whose META had no patch (before F-23).
  var app = w ? (w.app >> 8) + '.' + (w.app & 255) + (typeof w.app_patch === 'number' ? '.' + w.app_patch : '') : null;
  return { now: now, app_version: app, algo_version: w ? w.algo : null,
           watch: (meta && meta.watch_info) || { platform: 'emery', model: null, firmware: null },
           settings: settingsValues || null };
}

// One part of the full archive as an object (JSON.stringify it to save).
//   dates: the days with a summary (all, always complete); minuteDates: this part's minutes;
//   part: { index, count, from, to }; info: { now, app_version, algo_version, watch, settings }.
function archive(get, dates, minuteDates, part, info) {
  var sessions = [], sleep = {}, worn = {}, days = {}, starts = {};
  var log = checkLog(readJSON(get, 'z')), tries = altitudes(get);
  if (dates.length) {
    // Sessions are kept per start day, which can be the day before the first summary.
    for (var d = addDays(dates[0], -1); d <= dates[dates.length - 1]; d = addDays(d, 1)) {
      var list = readJSON(get, 's:' + d) || [];
      for (var i = 0; i < list.length; i++) {
        sessions.push({ type: SESSION_TYPES[list[i][0]] || String(list[i][0]),
                        start: isoUtc(list[i][1]), end: isoUtc(list[i][2]) });
      }
    }
  }
  for (var j = 0; j < dates.length; j++) {
    var b = get('b:' + dates[j]);  // 360 bytes: sleep, then worn (180 bytes = 240 characters each)
    if (b && b.length >= 480) {
      sleep[dates[j]] = b.slice(0, 240);
      worn[dates[j]] = b.slice(240, 480);
    }
  }
  for (var k = 0; k < minuteDates.length; k++) {
    var date = minuteDates[k], day = dayIndex(date);
    var m = minuteDay(get, date, log ? dayMinutes(log, day) : MIN_PER_DAY);
    if (!m) continue;
    days[date] = m;
    // Without a log (a phone that has not synced since protocol 3): midnight in the day's offset.
    var rec = log ? null : readJSON(get, 'd:' + date);
    starts[date] = log ? isoUtc(dayStart(log, day))
                       : rec ? isoUtc((day + EPOCH_DAYS_1970) * 86400 - rec.utc_offset_min * 60) : null;
  }
  var offsets = [];
  for (var z = 0; log && z < log.length; z++) {
    offsets.push({ from: isoUtc(log[z][0]), utc_offset_min: log[z][1], exact: (log[z][2] & 1) === 1 });
  }
  return {
    format: 'baseline-export',
    schema_version: 3,
    exported_at: isoLocal(info.now),
    app_version: info.app_version,
    algo_version: info.algo_version,
    watch: info.watch,
    settings: info.settings,
    part: { index: part.index, count: part.count, from: part.from, to: part.to },
    daily: rows(get, dates, tries),
    sessions: sessions,
    sleep_bitmaps: sleep,
    worn_bitmaps: worn,
    bitmap_encoding: 'bit i = clock minute i after local midnight (00:00 to 23:59), least significant ' +
                     'bit first; a clock minute the day had twice or not at all is 0',
    utc_offsets: offsets,
    altitudes: tries.map(function (e) {
      return { time: isoUtc(Math.floor(e.t / 1000)), source: e.src, wait_ms: e.ms, altitude_m: e.alt,
               position_acc_m: e.acc, fresh: e.fresh, error: e.err };
    }),
    minutes: {
      encoding: 'jdv-minute-v1',
      record_bytes: 6,
      layout: ['steps:u8', 'vmc:u16le', 'hr_bpm:u8', 'orientation:u8', 'flags:u8'],
      flags: { invalid: 1, light_mask: 14, missing: 16 },
      starts: starts,
      days: days,
    },
  };
}

module.exports = {
  COLUMNS: COLUMNS, DAY_B64: DAY_B64, csv: csv, archive: archive, plan: plan, minuteDay: minuteDay,
  hasMinutes: hasMinutes, fileName: fileName, isoLocal: isoLocal, localTime: localTime, addDays: addDays,
  info: info, dataDates: dataDates, dayIndex: dayIndex, dayStart: dayStart, dayMinutes: dayMinutes,
  blockMinutes: blockMinutes, checkLog: checkLog, MAX_BLOCKS: MAX_BLOCKS,
  altMonth: altMonth, altTries: altTries, altitudes: altitudes, nightAltitude: nightAltitude, clockUtc: clockUtc,
};
