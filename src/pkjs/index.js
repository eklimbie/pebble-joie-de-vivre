// index.js: the phone side of sync (DESIGN.md §6, §9.1), protocol 4, and the
// settings page (§8, §9.2).
//
// Runs in the Pebble app (iOS JavaScriptCore / Android) while Baseline is
// open on the watch. The watch drives: after JS says HELLO, the watch sends
// META; the reply carries this phone's cursor; the watch then streams day
// records, bitmaps, sessions and minute blocks, one message at a time, and
// each is acknowledged only after localStorage.setItem() has succeeded.
//
// META also carries the watch's settings, which the settings page shows, and
// its offset log, which says where each local day starts and how many
// minutes it has (D-111). The page's settings go to the watch as SETTINGS;
// when the watch cannot be reached they wait ("pending") and go first on the
// next connection.
//
// The settings page carries the export files (§9.3, export.js); the phone
// plugin (src/plugin) saves them in a folder. With Record altitude on
// (altitude.js), a position comes first, then HELLO.
//
// In a launch (§3): step 3, on the phone. The Pebble app starts this script
// when the watch app opens ('ready', then HELLO); 'appmessage' handles each
// message; 'showConfiguration' and 'webviewclosed' run the settings page.
// Spec: §6, §8, §9.1 (localStorage layout), §9.2, §9.4; D-38, D-41, D-42, D-65,
// D-71, D-76, D-81, D-82, D-85, D-86, D-111, D-120.

var settingsPage = require('./settings_page');
var exporter = require('./export');
var altitude = require('./altitude');

var PROTOCOL = 4;
var CMD = { HELLO: 1, ACK: 2, SETTINGS: 3, META: 10, DAY: 11, BMP: 12, SES: 13, MIN: 14, DONE: 15 };
var ACK_OK = 0, ACK_FULL = 1, ACK_ERROR = 2;
var WATCH_SOURCE = 2;  // only this watch's own data is stored (no demo data)

// ------------------------------------------------------------ bytes

function u16(a, i) { return a[i] | (a[i + 1] << 8); }
function i16(a, i) { var v = u16(a, i); return v >= 0x8000 ? v - 0x10000 : v; }
function i8(a, i) { return a[i] >= 0x80 ? a[i] - 0x100 : a[i]; }
function u32(a, i) { return (a[i] | (a[i + 1] << 8) | (a[i + 2] << 16)) + a[i + 3] * 16777216; }

var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// JS: localStorage holds text only, so binary records (bitmaps, minute
// blocks) are kept as base64 text, 4 characters for every 3 bytes. By hand,
// because btoa() is not available everywhere the Pebble app runs JS.
function base64(a, from, to) {
  var out = '';
  for (var i = from; i < to; i += 3) {
    var n = to - i;
    var v = (a[i] << 16) | ((n > 1 ? a[i + 1] : 0) << 8) | (n > 2 ? a[i + 2] : 0);
    out += B64.charAt((v >> 18) & 63) + B64.charAt((v >> 12) & 63) +
           (n > 1 ? B64.charAt((v >> 6) & 63) : '=') + (n > 2 ? B64.charAt(v & 63) : '=');
  }
  return out;
}

// Local date of a day index (days since 2020-01-01), as YYYY-MM-DD.
function dateOf(day) {
  return new Date(Date.UTC(2020, 0, 1) + day * 86400000).toISOString().slice(0, 10);
}

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

// The 32-byte daily summary (§5).
function decodeDay(a, i) {
  return {
    day: u16(a, i), algo: a[i + 2], flags: a[i + 3], steps: u32(a, i + 4),
    worn_min: u16(a, i + 8), zone_low: u16(a, i + 10), zone_high: u16(a, i + 12),
    still_min: u16(a, i + 14), long_still_spells: a[i + 16], utc_offset_min: i8(a, i + 17) * 15,
    longest_still_min: u16(a, i + 18), sleep_start: i16(a, i + 20), sleep_end: i16(a, i + 22),
    time_in_bed_min: u16(a, i + 24), est_sleep_min: u16(a, i + 26), rhr_bpm: a[i + 28],
    rhr_samples: a[i + 29], sri_7d: i8(a, i + 30) === 127 ? null : i8(a, i + 30), nap_min: a[i + 31],
  };
}

// ------------------------------------------------------------ storage (§9.1)

function readJSON(key, fallback) {
  try {
    var v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch (e) {
    return fallback;
  }
}

// Values read back are checked (F-10): a value of the wrong shape would
// otherwise throw later, in a sync, where any error is taken for a full
// storage. A wrong value takes the default, with a log line.
function isWhole(v) { return typeof v === 'number' && v >= 0 && Math.floor(v) === v; }
function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isDate(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v); }
function isDateList(v) { return Array.isArray(v) && v.every(isDate); }

function isStored(key) {
  try { return localStorage.getItem(key) !== null; } catch (e) { return false; }
}

// A stored value that passes ok(), else null (logged if one was stored).
function readChecked(key, ok) {
  var v = readJSON(key, null);
  if (v !== null && ok(v)) return v;
  if (isStored(key)) console.log(key + ': the stored value is not valid; using the default');
  return null;
}

// A field of a stored object: kept if it passes ok(), else set to def
// (logged unless it was missing).
function checkField(key, obj, field, def, ok) {
  if (ok(obj[field])) return;
  if (obj[field] !== undefined) console.log(key + '.' + field + ': not valid; set to ' + JSON.stringify(def));
  obj[field] = def;
}

var meta = readChecked('meta', isObject) || {};
checkField('meta', meta, 'schema', 1, isWhole);
checkField('meta', meta, 'sync_day', 0, isWhole);
checkField('meta', meta, 'last_sync', 0, isWhole);
checkField('meta', meta, 'chars_stored', 0, function (v) { return typeof v === 'number' && isFinite(v); });
checkField('meta', meta, 'storage_full', false, function (v) { return typeof v === 'boolean'; });
checkField('meta', meta, 'watch', null, function (v) { return v === null || isObject(v); });

// The days with a summary. A damaged list starts again empty, and the cursor
// goes to 0, so the next sync brings back every day the watch still has.
var storedIdx = readChecked('idx', Array.isArray);
var idx = storedIdx ? storedIdx.filter(isDate) : [];
if (isStored('idx') && (!storedIdx || idx.length !== storedIdx.length)) {
  console.log('idx: damaged; the next sync sends everything again');
  meta.sync_day = 0;
}
var session = null;  // what this sync has received so far

// The watch's offset log, as [[at, utc_offset_min, flags], ...] (export.js
// checkLog); null until the watch has synced: days of 24 hours.
var tzLog = exporter.checkLog(readJSON('z', null));
if (!tzLog && isStored('z')) console.log('z: the stored value is not valid; days of 24 hours until the next sync');

// JS: setItem() only, never localStorage[key] = value: on Android a value
// assigned as a property is kept only when the JS stops, so an ack could go
// out before its data is safe (D-42). Throws when storage is full; the
// caller then answers FULL or ERROR, never OK.
function put(key, value) {
  var old = localStorage.getItem(key);
  localStorage.setItem(key, value);
  meta.chars_stored += key.length + value.length - (old === null ? 0 : key.length + old.length);
}

function saveMeta() { put('meta', JSON.stringify(meta)); }

// Removes a key put() stored, tracking its size.
function drop(key) {
  var old = localStorage.getItem(key);
  if (old === null) return;
  localStorage.removeItem(key);
  meta.chars_stored -= key.length + old.length;
}

// The prototype's tests S1 and S2 (D-80) kept their results in 'tests', and S2 filled the
// storage with 's2:N' keys. Both are removed once, on the first start without the tests.
if (localStorage.getItem('tests') !== null) {
  drop('tests');
  for (var s2 = 0; s2 < 2000; s2++) localStorage.removeItem('s2:' + s2);
  delete meta.capacity_chars;
  saveMeta();
}

// ------------------------------------------------------------ settings (§8)

// The settings bytes (sync_pack.h, D-119): u8 flags, u16 zone low, u16 zone high.
var SETTINGS_SIZE = 5;
var META_SIZE = 18 + SETTINGS_SIZE + 2;  // META before the offset log (§6)
var FLAGS = [['trends_only', 1], ['paused', 2], ['zone_fixed', 4], ['age60', 8],
             ['hide_nights', 16], ['rhr_note', 32]];
var DEFAULTS = settingsPage.DEFAULTS;  // with the page's Restore defaults

function zoneOk(lo, hi) { return lo >= settingsPage.ZONE_MIN && hi <= settingsPage.ZONE_MAX && lo < hi; }

function packSettings(v) {
  var f = 0;
  for (var i = 0; i < FLAGS.length; i++) if (v[FLAGS[i][0]]) f |= FLAGS[i][1];
  return [f, v.zone_low & 255, v.zone_low >> 8, v.zone_high & 255, v.zone_high >> 8];
}

// null when short or out of range
function unpackSettings(a, i) {
  if (a.length < i + SETTINGS_SIZE) return null;
  var v = { zone_low: u16(a, i + 1), zone_high: u16(a, i + 3) };
  for (var k = 0; k < FLAGS.length; k++) v[FLAGS[k][0]] = (a[i] & FLAGS[k][1]) !== 0;
  return zoneOk(v.zone_low, v.zone_high) ? v : null;
}

// The page's answer, checked: anything missing or out of range keeps base's value.
function cleanSettings(v, base) {
  var out = {};
  for (var i = 0; i < FLAGS.length; i++) {
    var k = FLAGS[i][0];
    out[k] = typeof v[k] === 'boolean' ? v[k] : base[k];
  }
  var lo = Math.round(Number(v.zone_low)), hi = Math.round(Number(v.zone_high));
  out.zone_low = zoneOk(lo, hi) ? lo : base.zone_low;
  out.zone_high = zoneOk(lo, hi) ? hi : base.zone_high;
  return out;
}

// values: what the page shows; pending: saved on the page, not yet on the watch.
// The stored values go through cleanSettings, since the page puts them into
// its HTML (F-33).
var settings = readChecked('settings', function (v) { return isObject(v) && isObject(v.values); }) ||
               { values: {}, pending: false };
settings = { values: cleanSettings(settings.values, DEFAULTS), pending: settings.pending === true };

// Saves a phone-only value (not part of a sync), tracking its size.
function store(key, value) {
  try {
    put(key, JSON.stringify(value));
    saveMeta();
  } catch (e) {
    console.log(key + ': not saved on the phone: ' + e);
  }
}

function saveSettings() { store('settings', settings); }

// Record altitude (§9.4, D-120): off unless the settings page turned it on.
var alt = altitude.create(readJSON('alt', null), function (k) { return localStorage.getItem(k); }, store,
                          typeof navigator !== 'undefined' && navigator.geolocation ? navigator.geolocation : null,
                          setTimeout, function () { return Date.now(); });

function sameSettings(a, b) {
  for (var k in DEFAULTS) if (a[k] !== b[k]) return false;
  return true;
}

// The page's settings: sent to the watch when they changed (or are still pending).
function applySettings(v) {
  var clean = cleanSettings(v, settings.values);
  if (sameSettings(clean, settings.values) && !settings.pending) return;
  settings.values = clean;
  settings.pending = true;
  saveSettings();
  sendSettings(0, function () {});
}

// Sends the page's settings to the watch (3 tries), then calls then().
function sendSettings(tries, then) {
  var sent = JSON.stringify(settings.values);
  Pebble.sendAppMessage({ Cmd: CMD.SETTINGS, Data: packSettings(settings.values) }, function () {
    if (JSON.stringify(settings.values) === sent) {  // not changed again meanwhile
      settings.pending = false;
      saveSettings();
    }
    console.log('settings: sent to the watch');
    then();
  }, function () {
    if (tries < 2) {
      setTimeout(function () { sendSettings(tries + 1, then); }, 1000);
    } else {
      console.log('settings: the watch did not answer; they go when Baseline opens on it');
      then();
    }
  });
}

// What the settings page shows.
// ------------------------------------------------------------ export (§9.3)

var PAGE_LIMIT = 9500000;  // characters of the page's data: URL; 10 MB opened on the iPhone (S1, D-81)
var PER_DAY = 12600;       // a day of minutes in the URL: 11,520 base64 characters and its key, encoded

// next: the first day of minutes the next part starts with (null: a new archive); done: parts
// saved of the archive in progress; months: when each month's last day of minutes was saved.
var exportState = readChecked('export', isObject) || {};
checkField('export', exportState, 'next', null, function (v) { return v === null || isDate(v); });
checkField('export', exportState, 'done', 0, isWhole);
checkField('export', exportState, 'last_full', 0, isWhole);
checkField('export', exportState, 'last_csv', 0, isWhole);
checkField('export', exportState, 'months', {}, isObject);
for (var mk in exportState.months) {
  if (!/^\d{4}-\d{2}$/.test(mk) || !isWhole(exportState.months[mk])) delete exportState.months[mk];
}

// The days that have minute blocks (sorted), kept next to idx; null: found
// again from idx (also when the stored list is damaged).
var midx = readChecked('midx', isDateList);

function minuteDates() {
  if (!midx) {  // stored before midx existed: find them once
    midx = [];
    var get = function (k) { return localStorage.getItem(k); };
    for (var i = 0; i < idx.length; i++) if (exporter.hasMinutes(get, idx[i])) midx.push(idx[i]);
    put('midx', JSON.stringify(midx));
  }
  return midx;
}

function addMinuteDates(dates) {
  var list = minuteDates(), seen = {}, changed = false;
  for (var i = 0; i < list.length; i++) seen[list[i]] = true;
  for (var j = 0; j < dates.length; j++) {
    if (!seen[dates[j]]) { list.push(dates[j]); seen[dates[j]] = true; changed = true; }
  }
  if (changed) { list.sort(); put('midx', JSON.stringify(list)); }
}

// The days the page shows and the export holds (D-88).
function dataDates() {
  return exporter.dataDates(function (k) { return localStorage.getItem(k); }, idx, minuteDates());
}

function watchInfo() {
  try {
    var w = Pebble.getActiveWatchInfo ? Pebble.getActiveWatchInfo() : null;
    if (w) {
      var f = w.firmware || {};
      return { platform: w.platform || 'emery', model: w.model || null,
               firmware: f.major === undefined ? null : f.major + '.' + f.minor + '.' + f.patch + (f.suffix ? '-' + f.suffix : '') };
    }
  } catch (e) { /* not available */ }
  return { platform: 'emery', model: null, firmware: null };
}

// An archive part as pageUrl gives it to the page: { index, count, from, to, next }.
function partOk(p) {
  var dateOrNone = function (v) { return v === null || v === undefined || isDate(v); };
  return isObject(p) && isWhole(p.index) && p.index >= 1 && isWhole(p.count) && p.count >= p.index &&
         dateOrNone(p.from) && dateOrNone(p.to) && dateOrNone(p.next);
}

// A saved export: the summary's time; for an archive part, the cursor moves on (D-82); a
// complete archive saved by the plugin (D-86) completes the archive and every month.
function noteSaved(saved, now) {
  var x = exportState;
  if (saved.csv) x.last_csv = now;
  if (saved.full === true) {
    var days = minuteDates();
    for (var j = 0; j < days.length; j++) x.months[days[j].slice(0, 7)] = now;
    x.next = null;
    x.done = 0;
    x.last_full = now;
    console.log('export: complete archive saved in a folder');
  }
  var p = saved.full === true ? null : saved.archive;
  if (p && !partOk(p)) {  // the page echoes the part it was given; anything else is ignored (F-35)
    console.log('export: the page reported a part that is not valid; not counted');
    p = null;
  }
  if (p && typeof p === 'object' && p.index === (x.done || 0) + 1) {
    var all = minuteDates();
    for (var i = 0; i < all.length; i++) {
      var d = all[i];
      if (p.from && d >= p.from && d <= p.to && (i + 1 === all.length || all[i + 1].slice(0, 7) !== d.slice(0, 7))) {
        x.months[d.slice(0, 7)] = now;  // the month's last day of minutes so far
      }
    }
    if (p.next) {
      x.next = p.next;
      x.done = p.index;
    } else {
      x.next = null;
      x.done = 0;
      x.last_full = now;
    }
    console.log('export: archive part ' + p.index + ' of ' + p.count + ' saved');
  }
  if (saved.csv) console.log('export: summary saved');
  store('export', x);
}

// ------------------------------------------------------------ the settings page (§9.2)

function pageState(now, dates) {
  return {
    values: settings.values, pending: settings.pending, watch_seen: !!meta.watch,
    demo: !!meta.watch && meta.watch.source !== WATCH_SOURCE, days: dates.length,
    first: dates[0] || null, last: dates[dates.length - 1] || null, chars: meta.chars_stored,
    full: !!meta.storage_full, last_sync: meta.last_sync, now: now, export: exportState,
    alt: alt.page(),
  };
}

// The page with the summary and the next archive part, as large as the limit allows: whole
// months of minutes while they fit (export.plan), checked against the real URL length.
function pageUrl(now) {
  var dates = dataDates(), st = pageState(now, dates);
  var get = function (k) { return localStorage.getItem(k); };
  var info = exporter.info(now, meta, settings.values);
  st.csv = dates.length ? { name: exporter.fileName('summary', now), text: exporter.csv(get, dates) } : null;
  var all = minuteDates(), done = exportState.done || 0;
  var rest = exportState.next ? all.filter(function (d) { return d >= exportState.next; }) : all;
  if (!rest.length && done) { done = 0; rest = all; }  // the rest is gone: start a new archive
  function make(days, count) {
    st.archive = null;
    if (dates.length) {
      var part = { index: done + 1, count: count, from: days[0] || null, to: days[days.length - 1] || null,
                   next: days.length < rest.length ? rest[days.length] : null };
      st.archive = { name: exporter.fileName('export', now, count > 1 ? part.index : 0),
                     text: JSON.stringify(exporter.archive(get, dates, days, part, info)), part: part };
    }
    return settingsPage.url(st);
  }
  var limit = PAGE_LIMIT, base = make([], done + 1).length, perDay = PER_DAY, url;
  for (var tries = 0; ; tries++) {
    var chunks = exporter.plan(rest, limit - base, perDay);
    url = make(chunks[0] || [], done + Math.max(1, chunks.length));
    if (url.length <= limit || tries >= 4 || !chunks.length || chunks[0].length <= 1) break;
    perDay = Math.ceil((url.length - base) / chunks[0].length * 1.02);  // measured: plan again
  }
  if (url.length > limit && dates.length) {  // the summaries alone are too big: never a page that cannot open (D-85)
    console.log('export: the page would be ' + url.length + ' characters, the limit is ' + limit + '; archive left out');
    st.archive = null;
    st.too_big = true;
    url = settingsPage.url(st);
    if (url.length > limit) { st.csv = null; url = settingsPage.url(st); }
  }
  return url;
}

// The page without the export files, for when building them failed (F-12):
// the settings stay reachable, and the Export section says it failed.
function plainPageUrl(now) {
  var dates = [];
  try { dates = dataDates(); } catch (e) { /* the page then counts no days */ }
  var st = pageState(now, dates);
  st.csv = null;
  st.archive = null;
  st.export_failed = true;
  return settingsPage.url(st);
}

// e.response is the URI-encoded JSON (some versions of the app decode it first).
function parseResponse(r) {
  if (!r) return null;
  var v = null;
  try { v = JSON.parse(decodeURIComponent(r)); } catch (e) {
    try { v = JSON.parse(r); } catch (e2) { v = null; }
  }
  return v && typeof v === 'object' ? v : null;
}

function addDates(dates) {
  if (!dates.length) return;
  var seen = {};
  for (var i = 0; i < idx.length; i++) seen[idx[i]] = true;
  var changed = false;
  for (var j = 0; j < dates.length; j++) {
    if (!seen[dates[j]]) { idx.push(dates[j]); seen[dates[j]] = true; changed = true; }
  }
  if (changed) { idx.sort(); put('idx', JSON.stringify(idx)); }
}

// ------------------------------------------------------------ messages

function storeDays(a) {
  var dates = [];
  for (var i = 0; i + 32 <= a.length; i += 32) {
    var d = decodeDay(a, i);
    var date = dateOf(d.day);
    put('d:' + date, JSON.stringify(d));
    dates.push(date);
  }
  addDates(dates);
  return dates.length;
}

function storeBitmaps(a) {
  var n = 0;
  for (var i = 0; i + 362 <= a.length; i += 362, n++) {
    put('b:' + dateOf(u16(a, i)), base64(a, i + 2, i + 362));  // sleep then worn
  }
  return n;
}

function storeSessions(a) {
  var n = 0;
  for (var i = 0; i + 3 <= a.length; n++) {
    var day = u16(a, i), count = a[i + 2], list = [];
    i += 3;
    for (var k = 0; k < count; k++, i += 10) list.push([a[i], u32(a, i + 2), u32(a, i + 6)]);
    put('s:' + dateOf(day), JSON.stringify(list));  // [type, start, end] (UTC seconds)
  }
  return n;
}

function storeMinutes(a) {
  var n = 0, dates = [];
  for (var i = 0; i + 4 <= a.length; n++) {
    var day = u16(a, i), block = a[i + 2], minutes = a[i + 3], date = dateOf(day);
    put('m:' + date + ':' + pad2(block), base64(a, i + 4, i + 4 + minutes * 6));
    if (dates[dates.length - 1] !== date) dates.push(date);
    i += 4 + minutes * 6;
  }
  addMinuteDates(dates);
  return n;
}

// Whether every record fits the message's data, as sync_pack.h lays them out
// (F-11). A short or garbled message is answered ERROR and nothing of it is
// stored: the watch sends it again, then stops, and the cursor stays (§6).
function wellFormed(cmd, a) {
  if (!Array.isArray(a)) return false;
  var i = 0;
  // This phone's protocol only (another lays META out differently); then the offset log: u8 count, count x 6 B
  if (cmd === CMD.META) {
    return a.length > META_SIZE && a[0] === PROTOCOL && a[META_SIZE] <= 41 &&
           a.length === META_SIZE + 1 + a[META_SIZE] * 6;
  }
  if (cmd === CMD.DAY) return a.length % 32 === 0;
  if (cmd === CMD.BMP) return a.length % 362 === 0;
  if (cmd === CMD.SES) {  // u16 day, u8 count (at most 50), count x 10 B
    while (i < a.length) {
      if (i + 3 > a.length || a[i + 2] > 50) return false;
      i += 3 + a[i + 2] * 10;
    }
    return i === a.length;
  }
  if (cmd === CMD.MIN) {  // u16 day, u8 block, u8 minutes (42; fewer in the day's last block), minutes x 6 B
    while (i < a.length) {
      if (i + 4 > a.length) return false;
      var n = tzLog ? exporter.dayMinutes(tzLog, u16(a, i)) : 1440;
      if (a[i + 3] === 0 || a[i + 3] !== exporter.blockMinutes(n, a[i + 2])) return false;
      i += 4 + a[i + 3] * 6;
    }
    return i === a.length;
  }
  return true;  // DONE: counts only
}

// The log from META: [[at, utc_offset_min, flags], ...]. The watch's log
// replaces the phone's from its first entry on; the phone keeps the entries
// before it, which the watch dropped (a full log, JDV_TZ_MAX) and its days
// still need.
function watchLog(a) {
  var list = [];
  for (var k = 0, i = META_SIZE + 1; k < a[META_SIZE]; k++, i += 6) list.push([u32(a, i), i8(a, i + 4) * 15, a[i + 5]]);
  return exporter.checkLog(list);
}

function mergeLog(phone, watch) {
  var keep = (phone || []).filter(function (e) { return e[0] < watch[0][0]; });
  return keep.concat(watch);
}

function ack(seq, status, cursor, then) {
  var msg = { Cmd: CMD.ACK, Seq: seq, Status: status };
  if (cursor !== undefined) msg.Cursor = cursor;
  Pebble.sendAppMessage(msg, function () { if (then) then(); }, function () {
    console.log('sync: ack ' + seq + ' not delivered (the watch will resend)');
  });
}

function onMessage(p) {
  var cmd = p.Cmd, seq = p.Seq, data = p.Data || [];
  if (!wellFormed(cmd, data)) {
    console.log('sync: message ' + seq + ' (command ' + cmd + ', ' + data.length + ' B' +
                (cmd === CMD.META ? ', protocol ' + data[0] : '') + ') is not well formed');
    ack(seq, ACK_ERROR);
    return;
  }
  if (cmd === CMD.META) {
    session = null;
    var log = watchLog(data);
    if (data[3] === WATCH_SOURCE && !log) {  // the watch's own days need its offset log (D-111)
      console.log('sync: the watch sent no valid offset log; nothing is stored');
      ack(seq, ACK_ERROR);
      return;
    }
    meta.watch = { protocol: data[0], algo: data[1], schema: data[2], source: data[3],
                   today: dateOf(u16(data, 4)), utc_offset_min: i16(data, 6), persist_max: u32(data, 12),
                   app: u16(data, 16), app_patch: u16(data, 18 + SETTINGS_SIZE) };
    // The watch's settings, unless the page's are still on their way (they go after this ack).
    var watchSettings = unpackSettings(data, 18);
    if (watchSettings && !settings.pending) settings.values = watchSettings;
    saveSettings();
    var then = settings.pending ? function () { sendSettings(0, function () {}); } : undefined;
    if (data[3] !== WATCH_SOURCE) {
      console.log('sync: the watch shows demo data; only its settings are stored');
      ack(seq, ACK_OK, undefined, then);
      return;
    }
    try {
      var merged = mergeLog(tzLog, log);
      if (JSON.stringify(merged) !== JSON.stringify(tzLog)) put('z', JSON.stringify(merged));
      tzLog = merged;
      saveMeta();
    } catch (e) {
      console.log('sync: storing the offset log failed: ' + e);
      ack(seq, ACK_ERROR);
      return;
    }
    session = { started: Date.now(), days: 0, bitmaps: 0, sessions: 0, blocks: 0 };
    ack(seq, ACK_OK, meta.sync_day || 0, then);
    return;
  }
  if (!session) { ack(seq, ACK_ERROR); return; }
  try {
    if (cmd === CMD.DAY) session.days += storeDays(data);
    else if (cmd === CMD.BMP) session.bitmaps += storeBitmaps(data);
    else if (cmd === CMD.SES) session.sessions += storeSessions(data);
    else if (cmd === CMD.MIN) {
      if (meta.storage_full) { ack(seq, ACK_FULL); return; }
      session.blocks += storeMinutes(data);
    } else if (cmd === CMD.DONE) {
      if (!isWhole(p.Cursor) || p.Cursor > 65535) {  // a day index (F-34)
        console.log('sync: DONE without a valid cursor (' + p.Cursor + ')');
        ack(seq, ACK_ERROR);
        return;
      }
      meta.sync_day = p.Cursor;
      meta.last_sync = Date.now();
      saveMeta();
      console.log('sync: done in ' + (Date.now() - session.started) + ' ms: ' + session.days +
                  ' days, ' + session.bitmaps + ' bitmaps, ' + session.sessions + ' session days, ' +
                  session.blocks + ' minute blocks; ' + meta.chars_stored + ' characters stored');
      session = null;
      ack(seq, ACK_OK);
      return;
    } else {
      console.log('sync: unknown command ' + cmd);  // F-34
      ack(seq, ACK_ERROR);
      return;
    }
    saveMeta();
    ack(seq, ACK_OK);
  } catch (e) {
    // Storage full (§9.1, D-41): stop minute data, keep the rest.
    console.log('sync: storing failed: ' + e);
    meta.storage_full = true;
    try { saveMeta(); } catch (e2) { /* nothing more to do */ }
    ack(seq, cmd === CMD.MIN ? ACK_FULL : ACK_ERROR);
  }
}

function hello(tries) {
  Pebble.sendAppMessage({ Cmd: CMD.HELLO, Seq: PROTOCOL }, function () {}, function () {
    if (tries < 5) setTimeout(function () { hello(tries + 1); }, 1000);
  });
}

Pebble.addEventListener('ready', function () {
  console.log('sync: ready; ' + idx.length + ' days stored, cursor ' + meta.sync_day);
  var wi = watchInfo();  // for the plugin's archive, which cannot ask (D-86)
  if (JSON.stringify(wi) !== JSON.stringify(meta.watch_info)) { meta.watch_info = wi; saveMeta(); }
  var start = function () {
    if (settings.pending) sendSettings(0, function () { hello(0); });  // before META reports the old ones
    else hello(0);
  };
  if (!alt.on()) { start(); return; }
  // Record altitude (§9.4): the position first, as the script stops when the watch app exits.
  alt.take('launch', function (e) {
    console.log('altitude: ' + altitude.describe(e));
    start();
  });
});

Pebble.addEventListener('appmessage', function (e) { onMessage(e.payload); });

Pebble.addEventListener('showConfiguration', function () {
  var now = Date.now(), url;
  try {
    url = pageUrl(now);
  } catch (e) {
    console.log('settings page: the export files could not be built (' + e + '); opened without them');
    url = plainPageUrl(now);
  }
  Pebble.openURL(url);
});

// The settings page, while open (Pebble app 2.0+): it reports a save to a folder right away,
// so it counts even if the page is then closed without a button.
Pebble.addEventListener('configmessage', function (e) {
  var m = e && e.data;
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch (x) { m = null; } }
  if (m && m.type === 'saved' && m.saved && typeof m.saved === 'object') {
    noteSaved(m.saved, Date.now());
    if (e.respond) e.respond({ ok: true });
  } else if (m && m.type === 'alt_try') {  // Record altitude turned on (§9.4): answered when the try is over
    alt.take('on', function (entry) {
      console.log('altitude: ' + altitude.describe(entry));
      if (e.respond) e.respond({ entry: entry });
    });
  } else if (e && e.respond) {
    e.respond({ error: 'unknown message' });
  }
});

Pebble.addEventListener('webviewclosed', function (e) {
  var r = parseResponse(e && e.response);
  if (!r) {
    console.log('settings: page closed without saving');
    return;
  }
  applySettings(r.settings && typeof r.settings === 'object' ? r.settings : r);  // version 1: the settings alone
  if (r.saved && typeof r.saved === 'object') noteSaved(r.saved, Date.now());
  // Record altitude (§9.4): the page sends alt_on only when its switch changed, and alt_tried
  // when it already had a try made as the switch was turned on.
  if (typeof r.alt_on === 'boolean' && r.alt_on !== alt.on()) {
    alt.setOn(r.alt_on);
    console.log('altitude: recording ' + (r.alt_on ? 'on' : 'off'));
    // While the Pebble app is still in front, so it can ask for the permission.
    if (r.alt_on && r.alt_tried !== true) {
      alt.take('on', function (en) { console.log('altitude: ' + altitude.describe(en)); });
    }
  }
});
