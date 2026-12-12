// Feeds the messages test_sync wrote (build/sync_dump.json) to the phone side
// (src/pkjs/index.js) with a fake Pebble and localStorage, and checks what it
// stores (DESIGN.md §9.1) and acknowledges.
// Run: make -C test (needs node)
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var failures = 0, checks = 0;
function check(cond, what) {
  checks++;
  if (!cond) { failures++; console.log('FAIL ' + what); }
}
function eq(a, b, what) { check(a === b, what + ': ' + JSON.stringify(a) + ' !== ' + JSON.stringify(b)); }

var code = fs.readFileSync(path.join(__dirname, '../src/pkjs/index.js'), 'utf8');
var MODULES = {
  './settings_page': fs.readFileSync(path.join(__dirname, '../src/pkjs/settings_page.js'), 'utf8'),
  './export': fs.readFileSync(path.join(__dirname, '../src/pkjs/export.js'), 'utf8'),
  './altitude': fs.readFileSync(path.join(__dirname, '../src/pkjs/altitude.js'), 'utf8'),
};
function load(name) {
  if (!MODULES[name]) throw new Error('no module ' + name);
  var mod = { exports: {} };
  vm.runInNewContext(MODULES[name], { module: mod, exports: mod.exports, require: load });
  return mod.exports;
}
var exporter = load('./export');
var msgs = JSON.parse(fs.readFileSync(process.argv[2] || path.join(__dirname, 'build/sync_dump.json'), 'utf8'));

// A phone: localStorage with a size limit (characters), and the Pebble object.
// opts: offline (the watch cannot be reached), pageLimit (the settings page's limit, characters),
// geo (a fake navigator.geolocation), onCreate(phone) (called before 'ready').
function phone(quota, store, opts) {
  var data = store || {};
  var used = function () {
    var n = 0;
    for (var k in data) n += k.length + data[k].length;
    return n;
  };
  var localStorage = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem: function (k, v) {
      v = String(v);
      var old = this.getItem(k);
      if (quota && used() - (old === null ? 0 : k.length + old.length) + k.length + v.length > quota) {
        throw new Error('QuotaExceededError');
      }
      data[k] = v;
    },
    removeItem: function (k) { delete data[k]; },
  };
  var listeners = {}, sent = [], logs = [], timers = [], urls = [];
  var self = {
    data: data, sent: sent, logs: logs, urls: urls,
    reachable: true,  // false: every sendAppMessage fails (the watch app is closed)
    send: function (payload) { listeners.appmessage({ payload: payload }); return sent[sent.length - 1]; },
    flush: function () { while (timers.length) timers.shift()(); },  // run the retries
    emit: function (ev, e) { listeners[ev](e || {}); },
  };
  var Pebble = {
    addEventListener: function (ev, fn) { listeners[ev] = fn; },
    sendAppMessage: function (m, ok, fail) {
      if (!self.reachable) { if (fail) fail({}); return; }
      sent.push(m);
      if (ok) ok();
    },
    openURL: function (u) { urls.push(u); },
  };
  var console_ = { log: function (s) { logs.push(s); } };
  var ctx = vm.createContext({
    Pebble: Pebble, localStorage: localStorage, Date: Date, JSON: JSON, console: console_,
    setTimeout: function (fn) { timers.push(fn); },
    require: load,
    navigator: opts && opts.geo ? { geolocation: opts.geo } : undefined,
  });
  var src = code;
  if (opts && opts.pageLimit) {
    src = code.replace(/var PAGE_LIMIT = \d+;/, 'var PAGE_LIMIT = ' + opts.pageLimit + ';');
    if (src === code) throw new Error('no PAGE_LIMIT in index.js');
  }
  vm.runInContext(src, ctx);
  if (opts && opts.offline) self.reachable = false;
  if (opts && opts.onCreate) opts.onCreate(self);
  listeners.ready({});
  self.flush();
  return self;
}

function bytesOf(b64) { return Array.from(Buffer.from(b64, 'base64')); }
function u16(a, i) { return a[i] | (a[i + 1] << 8); }
function dateOf(day) { return new Date(Date.UTC(2020, 0, 1) + day * 86400000).toISOString().slice(0, 10); }

// Sends META and every message like the watch; returns the phone.
function sync(p, list, cursor) {
  var seq = 1, acks = [];
  list.forEach(function (m) {
    var payload = { Cmd: m.cmd, Seq: seq++, Data: m.data };
    if (m.cmd === 15) payload.Cursor = cursor;
    acks.push(p.send(payload));
  });
  return acks;
}

// ------------------------------------------------------------ a full sync

var p = phone(0);
eq(p.sent[0].Cmd, 1, 'HELLO first');
eq(p.sent[0].Seq, 4, 'HELLO carries the protocol');
var acks = sync(p, msgs, 2532);
eq(acks[0].Cursor, 0, 'META ack: an empty phone starts at 0');
check(acks.every(function (a, i) { return a.Cmd === 2 && a.Seq === i + 1 && a.Status === 0; }), 'every message acked OK');

var meta = JSON.parse(p.data.meta);
eq(meta.sync_day, 2532, 'cursor saved on DONE');
check(meta.last_sync > 0, 'last_sync saved');
eq(meta.watch.today, '2026-12-08', 'META today');
eq(meta.watch.utc_offset_min, 60, 'META UTC offset');
eq(meta.watch.persist_max, 1048576, 'META persist max');
eq(meta.watch.app, 11 << 8 | 19, 'META app version 11.19');
eq(meta.watch.app_patch, 6, 'META app patch (F-23)');
eq(exporter.info(0, meta, null).app_version, '11.19.6', 'archive app version: major.minor.patch');
// A META of another protocol lays its bytes out differently: refused, and nothing of it stored.
// The watch's own data needs its offset log (D-111); demo data is taken without one.
var pOldWatch = phone(0);
var otherProtocol = msgs[0].data.slice();
otherProtocol[0] = 3;
eq(pOldWatch.send({ Cmd: 10, Seq: 1, Data: otherProtocol }).Status, 2, 'a META of protocol 3 is refused');
check(pOldWatch.logs.some(function (l) { return /protocol 3\) is not well formed/.test(l); }), 'its protocol logged');
eq(pOldWatch.send({ Cmd: 10, Seq: 2, Data: msgs[0].data.slice(0, 25) }).Status, 2, 'a META without the log count is refused');
var noLog = msgs[0].data.slice(0, 25).concat([0]);
eq(pOldWatch.send({ Cmd: 10, Seq: 3, Data: noLog }).Status, 2, 'the watch\'s own data without a log is refused');
eq(pOldWatch.data.z, undefined, 'no log stored');
check(!pOldWatch.data.meta || !JSON.parse(pOldWatch.data.meta).watch, 'nothing of it stored');
var demoNoLog = noLog.slice();
demoNoLog[3] = 0;
eq(pOldWatch.send({ Cmd: 10, Seq: 4, Data: demoNoLog }).Status, 0, 'demo data: its settings are taken without a log');
var badCount = msgs[0].data.slice();
badCount[25] += 1;
eq(phone(0).send({ Cmd: 10, Seq: 1, Data: badCount }).Status, 2, 'a log count that does not fit is refused');
// A META without the patch (before F-23): "major.minor" as before.
var noPatch = JSON.parse(JSON.stringify(meta));
noPatch.watch.app_patch = null;
eq(exporter.info(0, noPatch, null).app_version, '11.19', 'archive app version without a patch');
// meta stored by an older phone script has no app_patch at all.
var storedOld = JSON.parse(JSON.stringify(meta));
delete storedOld.watch.app_patch;
eq(exporter.info(0, storedOld, null).app_version, '11.19', 'stored meta without app_patch');
eq(meta.watch.source, 2, 'META source');
// The watch's settings in META (test_sync.c SET).
var set = JSON.parse(p.data.settings);
eq(set.pending, false, 'settings from the watch are not pending');
eq(JSON.stringify(set.values), JSON.stringify({ zone_low: 6500, zone_high: 7500,
  trends_only: true, paused: false, zone_fixed: false, age60: true, hide_nights: false,
  rhr_note: false }), 'settings from META');

var idx = JSON.parse(p.data.idx);
eq(idx.length, 100, 'idx holds every day');
eq(idx[0], dateOf(2434), 'idx sorted, first');
eq(idx[99], '2026-12-08', 'idx last');

var d = JSON.parse(p.data['d:2026-12-08']);
eq(d.day, 2533, 'day index');
eq(d.steps, 2533 * 3, 'steps');
eq(d.utc_offset_min, 60, 'day UTC offset');
eq(d.sleep_start, -90, 'negative sleep start');
eq(d.sri_7d, null, 'no SRI');
eq(d.algo, 1, 'day algorithm version');

// Bitmaps: 360 bytes, sleep then worn.
var bkeys = Object.keys(p.data).filter(function (k) { return k.indexOf('b:') === 0; });
var b = bytesOf(p.data['b:2026-12-07']);
eq(b.length, 360, 'bitmap length');
eq(b[0], 2532 & 0xff, 'sleep bitmap');
eq(b[180], 0x0f, 'worn bitmap');

// Sessions per start day.
var s = JSON.parse(p.data['s:2026-12-08']);
eq(s.length, 2533 % 7 === 1 ? 30 : 2533 % 3, 'sessions of today');
var sKeys = Object.keys(p.data).filter(function (k) { return k.indexOf('s:') === 0; });

// Minute blocks: 42 × 6 bytes, the last 12 × 6.
var mkeys = Object.keys(p.data).filter(function (k) { return k.indexOf('m:') === 0; });
var m = bytesOf(p.data['m:2026-12-07:21']);
eq(m.length, 252, 'minute block length');
eq(m[0], 2532 & 0xff, 'minute steps');
eq(u16(m, 1), 21 * 42, 'minute vmc');
var last = bytesOf(p.data['m:2026-12-07:34']);
eq(last.length, 72, 'last block length');

// Days as lived (D-111): the watch's offset log, stored as "z". UTC+1, and +2 from the
// spring change of SPRING to the autumn change of AUTUMN (test_sync.c).
var SPRING = 2533 - 30, AUTUMN = 2533 - 10;
function L(day) { return (day + 18262) * 86400; }
var z = JSON.parse(p.data.z);
eq(JSON.stringify(z), JSON.stringify([[0, 60, 1], [L(SPRING) + 3600, 120, 1], [L(AUTUMN) + 3600, 60, 1]]), 'offset log stored');
eq(exporter.dayStart(z, 2533), 1796684400, 'today starts at local midnight, UTC+1');
eq(exporter.dayMinutes(z, SPRING), 1380, 'the spring day: 23 hours');
eq(exporter.dayMinutes(z, AUTUMN), 1500, 'the autumn day: 25 hours');
eq(exporter.dayStart(z, AUTUMN), L(AUTUMN) - 7200, 'the autumn day starts in summer time');
eq(exporter.dayIndex('2026-12-08'), 2533, 'day index of a date');
eq(bytesOf(p.data['m:' + dateOf(AUTUMN) + ':34']).length, 252, 'the autumn day: block 34 is whole');
eq(bytesOf(p.data['m:' + dateOf(AUTUMN) + ':35']).length, 180, 'the autumn day: block 35, 30 minutes');
eq(bytesOf(p.data['m:' + dateOf(SPRING) + ':32']).length, 216, 'the spring day: block 32, 36 minutes');
eq(p.data['m:' + dateOf(SPRING) + ':33'], undefined, 'the spring day: no block 33');

// The counts DONE reports match what was stored.
var done = msgs[msgs.length - 1].data;
eq(bkeys.length, u16(done, 2), 'bitmaps stored');
eq(sKeys.length, u16(done, 4), 'session days stored');
eq(mkeys.length, u16(done, 6), 'minute blocks stored');

var chars = 0;
for (var k in p.data) if (k !== 'meta') chars += k.length + p.data[k].length;
check(Math.abs(meta.chars_stored - chars - 'meta'.length - p.data.meta.length) < 50, 'chars_stored tracks storage (' + meta.chars_stored + ' vs ' + chars + ')');
console.log('  full sync: ' + msgs.length + ' messages, ' + Object.keys(p.data).length + ' keys, ' + chars + ' characters');

// ------------------------------------------------------------ the next sync

// Restarted JS (same storage): the META ack carries the stored cursor; a
// resent day overwrites, the index does not grow.
var p2 = phone(0, p.data);
var a2 = sync(p2, [msgs[0], msgs[1], { cmd: 15, data: [0, 0, 0, 0, 0, 0, 0, 0] }], 2532);
eq(a2[0].Cursor, 2532, 'second sync starts at the stored cursor');
eq(JSON.parse(p2.data.idx).length, 100, 'idx unchanged');

// ------------------------------------------------------------ storage full

var p3 = phone(150000);
var a3 = sync(p3, msgs, 2532);
var full = a3.filter(function (a) { return a.Status === 1; }).length;
var err = a3.filter(function (a) { return a.Status === 2; }).length;
check(full > 0, 'minute blocks refused with FULL once storage is full');
eq(err, 0, 'no ERROR acks for summaries');
check(JSON.parse(p3.data.meta).storage_full, 'storage_full saved');
eq(JSON.parse(p3.data.idx).length, 100, 'every day summary stored');
check(p3.logs.some(function (l) { return /storing failed/.test(l); }), 'logged');

// ------------------------------------------------------------ demo data

var p4 = phone(0);
var demoMeta = msgs[0].data.slice();
demoMeta[3] = 0;
var demoAck = p4.send({ Cmd: 10, Seq: 1, Data: demoMeta });
eq(demoAck.Status, 0, 'demo META acknowledged (its settings are kept)');
eq(demoAck.Cursor, undefined, 'no cursor: no records follow');
eq(p4.send({ Cmd: 11, Seq: 2, Data: msgs[1].data }).Status, 2, 'no session, no storing');
eq(Object.keys(p4.data).sort().join(), 'meta,settings', 'only meta and settings stored');
eq(JSON.parse(p4.data.meta).watch.source, 0, 'demo source noted for the page');

// ------------------------------------------------------------ settings page (§8, §9.2)

function page(ph) {
  ph.urls.length = 0;
  ph.emit('showConfiguration');
  eq(ph.urls.length, 1, 'showConfiguration opens one page');
  var u = ph.urls[0];
  check(u.indexOf('data:text/html;charset=utf-8,') === 0, 'a data: URL');
  return decodeURIComponent(u.slice(u.indexOf(',') + 1));
}
function closePage(ph, values) {
  ph.emit('webviewclosed', { response: values === null ? '' : encodeURIComponent(JSON.stringify(values)) });
  ph.flush();
}
function lastSettingsMsg(ph) {
  var l = ph.sent.filter(function (m) { return m.Cmd === 3; });
  return l[l.length - 1];
}

// The page shows the stored settings and the phone's data.
var html = page(p);
check(/<input class="sw" type="checkbox" id="trends_only" checked>/.test(html), 'page: Trends only on');
check(/id="paused">/.test(html), 'page: Pause insights off');
check(/id="daily_save">Every day at 23:55 /.test(html), 'page: the daily save, not a setting');
check(html.indexOf('wake_') < 0, 'page: no wakeup setting');
check(/Never rises above <span id="cap">8,000<\/span>/.test(html), 'page: the 60+ cap');
check(/100 days stored<\/span><span class="val">31 Aug – 8 Dec 2026/.test(html), 'page: days stored');
check(/Last sync<\/span><span class="val">Today \d\d:\d\d/.test(html), 'page: last sync');
check(html.indexOf('demo data') < 0 && html.indexOf('reach the watch') < 0, 'page: no notes');
check(/demo data/.test(page(p4)), 'page: the demo note');
check(/Nothing from the watch yet/.test(page(phone(0))), 'page: never connected');
check(/is full/.test(page(p3)), 'page: storage full note');

// Saving sends SETTINGS with the packed bytes.
var mine = { trends_only: false, paused: true, zone_fixed: true, zone_low: 5000, zone_high: 6200,
             age60: false, hide_nights: true, rhr_note: true };
closePage(p, mine);
var sm = lastSettingsMsg(p);
eq(JSON.stringify(sm.Data), JSON.stringify([2 | 4 | 16 | 32, 5000 & 255, 5000 >> 8, 6200 & 255, 6200 >> 8]),
   'SETTINGS bytes');
eq(JSON.parse(p.data.settings).pending, false, 'delivered: not pending');
eq(JSON.parse(p.data.settings).values.zone_low, 5000, 'saved on the phone');
check(/id="zone_low"[^>]*value="5000"/.test(page(p)), 'page shows the saved values');

// Cancelled or broken answers change nothing.
var before = p.data.settings, nSent = p.sent.length;
closePage(p, null);
p.emit('webviewclosed', { response: 'CANCELLED' });
eq(p.data.settings, before, 'cancel: settings unchanged');
eq(p.sent.length, nSent, 'cancel: nothing sent');
// Out of range values keep the old ones; an already decoded answer is accepted.
p.emit('webviewclosed', { response: JSON.stringify({ zone_fixed: true, zone_low: 9000, zone_high: 8000, trends_only: 'yes' }) });
p.flush();
var cv = JSON.parse(p.data.settings).values;
eq(cv.zone_low + '-' + cv.zone_high, '5000-6200', 'bad zone keeps the old one');
eq(cv.trends_only, false, 'not a boolean keeps the old value');

// The watch app is closed: the settings wait and go first on the next start.
var p5 = phone(0, JSON.parse(JSON.stringify(p.data)));
p5.reachable = false;
closePage(p5, { trends_only: true, paused: false, zone_fixed: false, zone_low: 5500, zone_high: 6500,
                age60: true, hide_nights: false, rhr_note: false });
eq(JSON.parse(p5.data.settings).pending, true, 'unreachable: pending');
check(p5.logs.some(function (l) { return /did not answer/.test(l); }), 'unreachable: logged');
check(/reach the watch the next time/.test(page(p5)), 'page: the pending note');
var p6 = phone(0, JSON.parse(JSON.stringify(p5.data)));  // the app opens on the watch: JS starts again
eq(p6.sent[0].Cmd, 3, 'pending SETTINGS go before HELLO');
eq(p6.sent[0].Data[1] | p6.sent[0].Data[2] << 8, 5500, 'the pending values');
eq(p6.sent[1].Cmd, 1, 'then HELLO');
eq(JSON.parse(p6.data.settings).pending, false, 'delivered');
// META then reports the watch's settings again.
var meta2 = msgs[0].data.slice();
meta2[18] = 1;  // the watch's menu: Trends only, nothing else
p6.send({ Cmd: 10, Seq: 50, Data: meta2 });
eq(JSON.parse(p6.data.settings).values.age60, false, 'META settings replace the shown ones');

// META while settings are pending: they are kept and sent after the ack.
var p7 = phone(0, JSON.parse(JSON.stringify(p5.data)), { offline: true });
p7.reachable = true;
var n7 = p7.sent.length;
p7.send({ Cmd: 10, Seq: 1, Data: msgs[0].data });
eq(p7.sent[n7].Cmd, 2, 'META acked first');
eq(p7.sent[n7 + 1].Cmd, 3, 'then the pending SETTINGS');
eq(JSON.parse(p7.data.settings).values.zone_low, 5500, 'pending values not replaced by META');
eq(JSON.parse(p7.data.settings).pending, false, 'and delivered');

// ------------------------------------------------------------ the page's answer (version 2)

function answer(ph, r) {
  ph.emit('webviewclosed', { response: encodeURIComponent(JSON.stringify(r)) });
  ph.flush();
}
var cur = JSON.parse(p.data.settings).values;
nSent = p.sent.length;
answer(p, { v: 2, settings: cur });
eq(p.sent.length, nSent, 'unchanged settings are not sent again');
answer(p, { v: 2, settings: Object.assign({}, cur, { trends_only: true }) });
eq(lastSettingsMsg(p).Data[0] & 1, 1, 'a changed setting is sent');

// ------------------------------------------------------------ export (§9.3)

function embedded(html, id) {
  var m = new RegExp('<script type="[a-z/]+" id="' + id + '">([\\s\\S]*?)</script>').exec(html);
  return m ? m[1] : null;
}
var TODAY = 2533;
function sesCount(d) { return d % 7 === 0 ? 0 : d % 7 === 1 ? 30 : d % 3; }  // as test_sync.c

// The days with minutes (midx), kept on sync and found once on older storage.
var midxList = JSON.parse(p.data.midx);
eq(midxList.length, 45, 'midx: 45 days of minutes');
eq(midxList[0], dateOf(TODAY - 44), 'midx first');
var old = JSON.parse(JSON.stringify(p.data));
delete old.midx;
var pOld = phone(0, old);
page(pOld);
eq(pOld.data.midx, p.data.midx, 'midx rebuilt from the minute keys');

html = page(p);
var csvText = JSON.parse(embedded(html, 'csv_data'));
fs.writeFileSync(path.join(__dirname, 'build', 'summary.csv'), csvText);  // test_decode.py compares
var lines = csvText.split('\r\n');
eq(lines[0], exporter.COLUMNS.join(','), 'CSV header');
eq(lines.length, 102, 'CSV: a row per day and a final line break');
var last = lines[100].split(',');
eq(last[0], '2026-12-08', 'CSV last day');
eq(last[1], String(TODAY * 3), 'CSV steps');
eq(last[9], '', 'CSV: no main sleep, no sleep start');
eq(last[exporter.COLUMNS.indexOf('sri_7d')], '', 'CSV: no SRI');
eq(last[exporter.COLUMNS.indexOf('utc_offset_min')], '60', 'CSV UTC offset');
eq(last[exporter.COLUMNS.indexOf('altitude_m')], '', 'CSV: no altitude');
var AV = exporter.COLUMNS.indexOf('algo_version');
eq(AV, exporter.COLUMNS.length - 1, 'CSV: algo_version is the last column');
eq(last[AV], '1', 'CSV algorithm version');
// Each day keeps the version it was derived with: a version 2 day next to a version 1 day (F-05).
var d2 = JSON.parse(p.data['d:2026-12-08']);
d2.algo = 2;
var mixed = exporter.csv(function (k) { return k === 'd:2026-12-08' ? JSON.stringify(d2) : p.data[k]; },
                         ['2026-12-07', '2026-12-08']).split('\r\n');
eq(mixed[1].split(',')[AV], '1', 'CSV: a version 1 day');
eq(mixed[2].split(',')[AV], '2', 'CSV: a version 2 day');
eq(exporter.localTime('2026-12-08', -90), '2026-12-07T22:30', 'sleep start the evening before');
eq(exporter.localTime('2026-12-08', 1500), '2026-12-09T01:00', 'past midnight');
eq(exporter.fileName('export', Date.UTC(2026, 11, 9, 12), 2), 'baseline-export-20261209-part2.json', 'archive file name');

var arc = JSON.parse(embedded(html, 'archive_data'));
eq(arc.format, 'baseline-export', 'archive format');
eq(arc.schema_version, 3, 'archive schema 3: days as lived, altitudes');
eq(JSON.stringify(arc.altitudes), '[]', 'archive: no altitude tries');
eq(arc.utc_offsets.length, 3, 'archive: the offset log');
eq(JSON.stringify(arc.utc_offsets[1]), JSON.stringify({ from: '2026-11-08T01:00:00Z', utc_offset_min: 120, exact: true }), 'archive: an offset change');
eq(arc.minutes.starts['2026-12-08'], '2026-12-07T23:00:00Z', 'archive: the day starts at local midnight');
eq(arc.minutes.starts[dateOf(AUTUMN)], '2026-11-27T22:00:00Z', 'archive: the autumn day starts in summer time');
eq(Buffer.from(arc.minutes.days[dateOf(AUTUMN)], 'base64').length, 1500 * 6, 'archive: the autumn day has 1,500 minutes');
eq(Buffer.from(arc.minutes.days[dateOf(SPRING)], 'base64').length, 1380 * 6, 'archive: the spring day has 1,380 minutes');
var ma = Buffer.from(arc.minutes.days[dateOf(AUTUMN)], 'base64');
eq(u16(ma, 1499 * 6 + 1), 1499, 'archive: the autumn day\'s last minute');
eq(arc.app_version, '11.19.6', 'archive header app version (F-23)');
eq(arc.part.index + '/' + arc.part.count, '1/1', 'one part with the default limit');
eq(arc.daily.length, 100, 'archive daily');
eq(arc.daily[99].steps, TODAY * 3, 'archive daily steps');
eq(arc.daily[99].algo_version, 1, 'archive daily algorithm version');
var nSes = 0;
for (var dd = TODAY - 89; dd <= TODAY; dd++) nSes += sesCount(dd);
eq(arc.sessions.length, nSes, 'archive sessions');
eq(arc.sessions[0].type, 'walk', 'session type name');
eq(Object.keys(arc.sleep_bitmaps).length, bkeys.length, 'sleep bitmaps');
eq(Buffer.from(arc.sleep_bitmaps['2026-12-07'], 'base64')[0], (TODAY - 1) & 0xff, 'sleep bitmap bytes');
eq(Buffer.from(arc.worn_bitmaps['2026-12-07'], 'base64')[0], 0x0f, 'worn bitmap bytes');
eq(Object.keys(arc.minutes.days).length, 45, 'minute days');
var md = Buffer.from(arc.minutes.days['2026-12-07'], 'base64');
eq(md.length, 8640, 'a day of minutes: 8,640 bytes');
// test_sync.c: blocks < 8 and (day + block) % 11 == 0 are empty; else steps = day, vmc = minute.
var okMin = true;
for (var mi = 0; mi < 1440; mi++) {
  var blk = Math.floor(mi / 42), empty = blk < 8 || (TODAY - 1 + blk) % 11 === 0, o = mi * 6;
  if (empty ? md[o + 5] !== 0x10 : md[o] !== ((TODAY - 1) & 0xff) || u16(md, o + 1) !== mi || md[o + 5] !== 0) okMin = false;
}
check(okMin, 'every minute of a day where it belongs; empty blocks marked missing');
var mt = Buffer.from(arc.minutes.days['2026-12-08'], 'base64');
eq(mt[(600 + 42) * 6 + 5], 0x10, 'today after the last stored block: missing');
fs.writeFileSync(path.join(__dirname, 'build', 'export.json'), JSON.stringify(arc));
check(/Last full archive<\/span><span class="val" id="last_full">Not yet/.test(html), 'page: no archive yet');

// Saving the summary and the archive's only part.
answer(p, { v: 2, settings: JSON.parse(p.data.settings).values, saved: { csv: true, archive: arc.part ? Object.assign({ next: null }, arc.part) : null } });
var xs = JSON.parse(p.data['export']);
check(xs.last_csv > 0 && xs.last_full > 0, 'summary and archive saved');
eq(xs.done, 0, 'archive complete');
check(xs.months['2026-10'] > 0 && xs.months['2026-12'] > 0, 'months noted');

// A small page limit: the archive comes in parts, whole months while they fit.
var pp = phone(0, JSON.parse(JSON.stringify(p.data)), { pageLimit: 285000 });
var seenDays = [], partsSeen = [], guard = 0;
do {
  var ph = page(pp), u = pp.urls[0];
  check(u.length <= 285000, 'part ' + (partsSeen.length + 1) + ' fits the limit (' + u.length + ')');
  var a = JSON.parse(embedded(ph, 'archive_data'));
  partsSeen.push(a.part);
  seenDays = seenDays.concat(Object.keys(a.minutes.days).sort());
  var m2 = /data-v="0"/.test(ph) && /part (\d) of (\d)/.exec(ph);
  check(m2 && +m2[1] === a.part.index, 'page labels part ' + a.part.index);
  answer(pp, { v: 2, settings: JSON.parse(pp.data.settings).values, saved: { archive: JSON.parse(embedded(ph, 'archive_data')).part && cfgPart(ph) } });
} while (JSON.parse(pp.data['export']).done && ++guard < 10);
function cfgPart(h) {  // the part as the page returns it (with next)
  var m3 = /"part":(\{[^}]*\})/.exec(h.slice(h.lastIndexOf('<script>')));
  return JSON.parse(m3[1]);
}
check(partsSeen.length > 1, 'several parts (' + partsSeen.length + ')');
console.log('  archive parts at a 285,000-character limit: ' + partsSeen.map(function (x) { return x.from.slice(5) + '..' + x.to.slice(5); }).join(', '));
eq(partsSeen[0].to, '2026-10-31', 'part 1: October alone (November does not fit with it)');
eq(seenDays.join(), midxList.join(), 'every day of minutes exactly once, in order');
check(partsSeen.every(function (x) { return x.count === partsSeen.length; }), 'part count stable');
check(JSON.parse(pp.data['export']).last_full > 0, 'last part completes the archive');
eq(JSON.parse(embedded(page(pp), 'archive_data')).part.index, 1, 'then a new archive starts at part 1');

// A limit below the summaries alone: the archive is left out, the page stays under the limit (D-85).
var pt = phone(0, JSON.parse(JSON.stringify(p.data)), { pageLimit: 114000 });
var htb = page(pt);
check(pt.urls[0].length <= 114000, 'too big: the page stays under the limit (' + pt.urls[0].length + ')');
check(embedded(htb, 'archive_data') === null, 'too big: no archive');
eq(JSON.parse(embedded(htb, 'csv_data')), csvText, 'too big: the summary still there');
check(/The full archive has grown too big for this page/.test(htb), 'too big: the page says so');
// Below even the summary: neither.
pt = phone(0, pt.data, { pageLimit: 1 });
htb = page(pt);
check(embedded(htb, 'csv_data') === null && embedded(htb, 'archive_data') === null, 'far too big: no data');
check(/Your data has grown too big to export from this page/.test(htb), 'far too big: the page says so');

// ------------------------------------------------------------ the prototype's tests, removed (D-80)

// A phone that ran S1 and S2: their results and any S2 keys go on the next start.
var pc = JSON.parse(JSON.stringify(p.data));
var tk = JSON.stringify({ s1: [{ method: 'copy', size: 100000, result: 'copied' }], s2_running: true,
                          embed: { ok: 10000000, failed: 0, trying: 0, next: 0 } });
pc.tests = tk;
pc['s2:3'] = 'xxx';
var pcMeta = JSON.parse(pc.meta);
pcMeta.chars_stored += 'tests'.length + tk.length;
pcMeta.capacity_chars = 50101418;
pc.meta = JSON.stringify(pcMeta);
var pcp = phone(0, pc);
check(!('tests' in pcp.data) && !('s2:3' in pcp.data), 'test results and keys removed');
var pcm = JSON.parse(pcp.data.meta);
eq(pcm.capacity_chars, undefined, 'no capacity in meta');
var pcDrop = pcMeta.chars_stored - pcm.chars_stored, tkLen = 'tests'.length + tk.length;
check(Math.abs(pcDrop - tkLen) < 60, 'the space used drops by the tests\' key (' + pcDrop + ' of ' + tkLen + ')');
var pcPage = page(pcp);
check(!/Tests|of the limit|Measure/.test(pcPage), 'the page has no tests');
check(/<span class="k">Space used<\/span><span class="val">[\d,]+ characters<\/span>/.test(pcPage), 'space used: characters alone');
eq(phone(0, pcp.data).data.meta, pcp.data.meta, 'removed once: the next start changes nothing');

// ------------------------------------------------------------ the first day with data (D-88)

// As on the iPhone: the watch's first launch read back 100 days, its data begins later.
var de = JSON.parse(JSON.stringify(p.data)), idxAll = JSON.parse(de.idx);
function emptyDay(date) {
  var d = JSON.parse(de['d:' + date]);
  d.steps = 0; d.worn_min = 0; d.nap_min = 0; d.rhr_samples = 0; d.flags = 0; d.still_min = 0;
  de['d:' + date] = JSON.stringify(d);
}
for (var ei = 0; ei < 50; ei++) emptyDay(idxAll[ei]);
emptyDay(idxAll[70]);  // a day without data later on (the watch was off)
var getE = function (k) { return Object.prototype.hasOwnProperty.call(de, k) ? de[k] : null; };
var dd = exporter.dataDates(getE, idxAll, JSON.parse(de.midx));
eq(dd[0], idxAll[50], 'data days start at the first day with data');
eq(dd.length, 50, 'and run to the last day');
check(dd.indexOf(idxAll[70]) >= 0, 'a day without data later on stays');
eq(exporter.dataDates(getE, idxAll.slice(0, 50), []).length, 0, 'only empty days: none');
var b0 = JSON.parse(JSON.stringify(de));
b0['b:' + idxAll[10]] = 'A'.repeat(480);
eq(exporter.dataDates(function (k) { return b0[k] === undefined ? null : b0[k]; }, idxAll, [])[0], idxAll[10],
   'a day with bitmaps has data');
var pE = phone(0, de), hE = page(pE);
check(/<span class="k">50 days stored<\/span><span class="val">/.test(hE), 'page: 50 days stored');
var csvE = JSON.parse(embedded(hE, 'csv_data')).split('\r\n');
eq(csvE[1].split(',')[0], idxAll[50], 'CSV starts at the first day with data');
eq(csvE.length, 52, 'CSV: those 50 days');
check(csvE.some(function (l) { return l.indexOf(idxAll[70] + ',0,0,') === 0; }), 'CSV keeps the empty day later on');
var arcE = JSON.parse(embedded(hE, 'archive_data'));
eq(arcE.daily[0].date, idxAll[50], 'archive daily starts there too');
eq(Object.keys(arcE.minutes.days).length, 45, 'archive minutes unchanged');
var allEmpty = JSON.parse(JSON.stringify(de));
for (var ej = 50; ej < idxAll.length; ej++) {
  var dx = JSON.parse(allEmpty['d:' + idxAll[ej]]);
  dx.steps = 0; dx.worn_min = 0; dx.nap_min = 0; dx.rhr_samples = 0; dx.flags = 0;
  allEmpty['d:' + idxAll[ej]] = JSON.stringify(dx);
  delete allEmpty['b:' + idxAll[ej]];
}
allEmpty.midx = '[]';
Object.keys(allEmpty).forEach(function (k) { if (k.indexOf('m:') === 0) delete allEmpty[k]; });
var hN = page(phone(0, allEmpty));
check(/<span class="k">0 days stored<\/span>/.test(hN) && /Nothing to export yet\./.test(hN), 'only empty days: nothing to show');

// ------------------------------------------------------------ the page's messages (Pebble app 2.0+)

// A save in a folder is noted at once, through a config message.
var dm = JSON.parse(JSON.stringify(p.data));
delete dm['export'];
var pm = phone(0, dm), reply = null;
pm.emit('configmessage', { data: JSON.stringify({ type: 'saved', saved: { csv: true, full: true } }),
                           respond: function (r) { reply = r; } });
eq(JSON.stringify(reply), '{"ok":true}', 'config message answered');
var xm = JSON.parse(pm.data['export']);
check(xm.last_full > 0 && xm.last_csv > 0 && xm.done === 0 && xm.next === null, 'complete archive noted');
eq(Object.keys(xm.months).sort().join(), '2026-10,2026-11,2026-12', 'every month noted');
check(/Last full archive<\/span><span class="val" id="last_full">\d+ Dec 2026/.test(page(pm)), 'page: the date of the archive');
pm.emit('configmessage', { data: { type: 'nonsense' }, respond: function (r) { reply = r; } });
check(reply && reply.error, 'unknown config message refused');

// ------------------------------------------------------------ fixture 13: damaged input

// Short or garbled messages are answered ERROR and store nothing; storage_full stays off (F-11).
// Unknown commands and a DONE without a valid cursor are refused too (F-34).
var pg = phone(0);
eq(pg.send({ Cmd: 10, Seq: 1, Data: msgs[0].data.slice(0, 20) }).Status, 2, 'F-11: short META refused');
eq(pg.send({ Cmd: 10, Seq: 2, Data: msgs[0].data }).Status, 0, 'F-11: a whole META is fine');
var sesMsg = msgs.filter(function (m) { return m.cmd === 13; })[0];
var minMsg = msgs.filter(function (m) { return m.cmd === 14; })[0];
var keysBefore = Object.keys(pg.data).sort().join();
eq(pg.send({ Cmd: 11, Seq: 3, Data: msgs[1].data.slice(0, 33) }).Status, 2, 'F-11: DAY not a whole number of records');
eq(pg.send({ Cmd: 12, Seq: 4, Data: [1, 2, 3] }).Status, 2, 'F-11: BMP not a whole number of records');
eq(pg.send({ Cmd: 13, Seq: 5, Data: sesMsg.data.slice(0, sesMsg.data.length - 5) }).Status, 2, 'F-11: truncated SES');
eq(pg.send({ Cmd: 14, Seq: 6, Data: minMsg.data.slice(0, minMsg.data.length - 1) }).Status, 2, 'F-11: truncated MIN');
var block35 = minMsg.data.slice(0, 4 + 42 * 6);
block35[2] = 35;
eq(pg.send({ Cmd: 14, Seq: 7, Data: block35 }).Status, 2, 'F-11: MIN block 35 of a 24-hour day');
var short34 = minMsg.data.slice(0, 4 + 42 * 6);
short34[2] = 34;  // block 34 holds 12 minutes, not 42
eq(pg.send({ Cmd: 14, Seq: 8, Data: short34 }).Status, 2, 'F-11: MIN block 34 with 42 minutes');
eq(pg.send({ Cmd: 13, Seq: 9, Data: 'abc' }).Status, 2, 'F-11: Data that is not bytes');
eq(Object.keys(pg.data).sort().join(), keysBefore, 'F-11: nothing stored from them');
check(!JSON.parse(pg.data.meta).storage_full, 'F-11: storage_full stays off');
eq(pg.send({ Cmd: 42, Seq: 10, Data: [] }).Status, 2, 'F-34: unknown command refused');
var counts = [0, 0, 0, 0, 0, 0, 0, 0];
eq(pg.send({ Cmd: 15, Seq: 11, Data: counts, Cursor: -3 }).Status, 2, 'F-34: DONE with a negative cursor');
eq(pg.send({ Cmd: 15, Seq: 12, Data: counts, Cursor: 1.5 }).Status, 2, 'F-34: DONE with a fraction');
eq(pg.send({ Cmd: 15, Seq: 13, Data: counts }).Status, 2, 'F-34: DONE without a cursor');
eq(JSON.parse(pg.data.meta).sync_day, 0, 'F-34: no cursor stored');
eq(pg.send({ Cmd: 15, Seq: 14, Data: counts, Cursor: 2532 }).Status, 0, 'F-34: a valid DONE');
eq(JSON.parse(pg.data.meta).sync_day, 2532, 'F-34: its cursor stored');

// Minute blocks follow the day's length in the log (D-111): block 35 of the autumn day holds
// 30 minutes; 42 there, or block 36, is refused.
var pz = phone(0);
pz.send({ Cmd: 10, Seq: 1, Data: msgs[0].data });
function minBlock(day, block, n) {
  var a = [day & 255, day >> 8, block, n];
  for (var i = 0; i < n * 6; i++) a.push(i % 6 === 5 ? 0 : 1);
  return a;
}
eq(pz.send({ Cmd: 14, Seq: 2, Data: minBlock(AUTUMN, 35, 30) }).Status, 0, 'MIN: block 35 of the autumn day');
eq(pz.send({ Cmd: 14, Seq: 3, Data: minBlock(AUTUMN, 35, 42) }).Status, 2, 'MIN: 42 minutes in its block 35');
eq(pz.send({ Cmd: 14, Seq: 4, Data: minBlock(AUTUMN, 36, 1) }).Status, 2, 'MIN: block 36 of the autumn day');
eq(pz.send({ Cmd: 14, Seq: 5, Data: minBlock(SPRING, 32, 36) }).Status, 0, 'MIN: block 32 of the spring day');
eq(pz.send({ Cmd: 14, Seq: 6, Data: minBlock(SPRING, 33, 12) }).Status, 2, 'MIN: block 33 of the spring day');
eq(pz.send({ Cmd: 14, Seq: 7, Data: minBlock(SPRING, 32, 0) }).Status, 2, 'MIN: an empty block');

// A watch whose log dropped its oldest entries (a full log): the phone keeps its own before
// the watch's first entry. A trip to New York (UTC-5) since.
var trip = msgs[0].data.slice(0, 25), tripAt = L(AUTUMN + 5) + 7 * 3600;
trip.push(2);
[[L(AUTUMN) + 3600, 4, 1], [tripAt, -20, 0]].forEach(function (e) {
  trip.push(e[0] & 255, (e[0] >> 8) & 255, (e[0] >> 16) & 255, (e[0] >>> 24) & 255, e[1] & 255, e[2]);
});
eq(pz.send({ Cmd: 10, Seq: 8, Data: trip }).Status, 0, 'META with a later log');
var zm = JSON.parse(pz.data.z);
eq(zm.length, 4, 'logs merged: the phone\'s first two and the watch\'s two');
eq(zm[1][1], 120, 'the phone\'s summer time kept');
eq(JSON.stringify(zm[3]), JSON.stringify([tripAt, -300, 0]), 'the trip, from when the watch saw it');
eq(exporter.dayMinutes(zm, AUTUMN + 5), 30 * 60, 'the day of the trip: from midnight at UTC+1 to midnight at UTC-5');
eq(pz.send({ Cmd: 10, Seq: 9, Data: msgs[0].data }).Status, 0, 'the first log again');
eq(JSON.parse(pz.data.z).length, 3, 'a log from 0 replaces all of the phone\'s');
// A damaged "z" is not used: days of 24 hours until the next sync.
var zd = JSON.parse(JSON.stringify(pz.data));
zd.z = '[[5,60,1],[3,60,1]]';
var pzd = phone(0, zd);
check(pzd.logs.some(function (l) { return /^z: the stored value is not valid/.test(l); }), 'damaged z logged');
eq(exporter.checkLog([[0, 60, 1], [100, 61, 0]]), null, 'an offset that is not quarter-hours');

// Values of the wrong shape read back take their defaults (F-10), and settings are cleaned
// before the page shows them (F-33). A damaged index asks the watch for everything again.
var dmg = JSON.parse(JSON.stringify(p.data));
dmg.idx = '{"a":1}';
dmg.midx = '{"b":2}';
dmg.meta = JSON.stringify({ schema: 1, sync_day: 'x', last_sync: 0, chars_stored: 5, storage_full: 'yes', watch: 7 });
dmg.export = '[1,2]';
dmg.settings = JSON.stringify({ values: { zone_low: '"><b>x', zone_high: 8000, trends_only: 'yes' }, pending: 1 });
var pd = phone(0, dmg);
['idx: damaged', 'midx: the stored value', 'meta.sync_day', 'meta.storage_full', 'meta.watch', 'export: the stored value']
  .forEach(function (w) { check(pd.logs.some(function (l) { return l.indexOf(w) === 0; }), 'F-10: logged: ' + w); });
var hd = page(pd);
check(hd.indexOf('<b>x') < 0, 'F-33: stored settings are cleaned before the page shows them');
check(/id="trends_only">/.test(hd), 'F-33: a flag that is not a boolean takes the default');
var ad = sync(pd, msgs, 2532);
eq(ad[0].Cursor, 0, 'F-10: a damaged idx asks for everything again');
check(ad.every(function (a) { return a.Status === 0; }), 'F-10: every message acked OK');
eq(JSON.parse(pd.data.idx).length, 100, 'F-10: idx rebuilt');
eq(JSON.parse(pd.data.midx).length, 45, 'F-10: midx rebuilt');
check(!JSON.parse(pd.data.meta).storage_full, 'F-10: storage_full stays off');

// A record that makes building the export throw: the page still opens, without the files (F-12).
var bad = JSON.parse(JSON.stringify(p.data));
bad['s:' + dateOf(TODAY - 3)] = '[[1,"x",2]]';  // a start that is not a number: isoUtc throws
var pb = phone(0, bad);
var hb = page(pb);
check(pb.logs.some(function (l) { return /could not be built/.test(l); }), 'F-12: logged');
check(embedded(hb, 'csv_data') === null && embedded(hb, 'archive_data') === null, 'F-12: no export files');
check(/id="trends_only"/.test(hb), 'F-12: the settings are there');
check(/100 days stored/.test(hb), 'F-12: the days are counted');
check(/The export could not be prepared\. Your data is still on this phone\./.test(hb), 'F-12: the page says the export failed');
check(!/Nothing to export yet/.test(hb), 'F-12: not "nothing to export"');
fs.writeFileSync(path.join(__dirname, 'build', 'page-export-failed.html'), hb);  // for a look in a browser

// A saved part the phone did not offer is not counted (F-35).
var pn = phone(0, JSON.parse(JSON.stringify(p.data)));
var exportBefore = pn.data.export;
[{ index: 1, count: 1, from: 'x', to: null }, { index: '1', count: 1 }, { index: 2, count: 3 }].forEach(function (part) {
  pn.emit('configmessage', { data: { type: 'saved', saved: { archive: part } }, respond: function () {} });
});
check(pn.logs.filter(function (l) { return /not valid; not counted/.test(l); }).length === 2, 'F-35: bad parts logged');
var exportAfter = JSON.parse(pn.data.export);
eq(exportAfter.done, exportBefore ? JSON.parse(exportBefore).done : 0, 'F-35: archive cursor unchanged');
eq(exportAfter.next, exportBefore ? JSON.parse(exportBefore).next : null, 'F-35: next unchanged');

// ------------------------------------------------------------ Record altitude (§9.4, D-120)

var altMod = load('./altitude');
// A fake navigator.geolocation: onWatch(ok, fail) runs when a position is watched (none: no
// answer); g.ok and g.fail answer later.
function fakeGeo(onWatch) {
  var g = { calls: [], cleared: [], ok: null, fail: null };
  g.watchPosition = function (ok, fail, o) {
    g.calls.push(o);
    g.ok = ok;
    g.fail = fail;
    if (onWatch) onWatch(ok, fail);
    return 7;
  };
  g.clearWatch = function (id) { g.cleared.push(id); };
  return g;
}
function pos(alt, acc) { return { coords: { latitude: 46.80123, longitude: 9.83456, altitude: alt, accuracy: acc } }; }
function altOn() { return { alt: JSON.stringify({ on: true, months: [] }) }; }
function tries(ph) { return exporter.altitudes(function (k) { return ph.data[k] === undefined ? null : ph.data[k]; }); }
function hellos(ph) { return ph.sent.filter(function (m) { return m.Cmd === 1; }).length; }

// Off (the default): no position, HELLO at once.
var g0 = fakeGeo(function (ok) { ok(pos(2590.4, 35.2)); });
var a0 = phone(0, {}, { geo: g0 });
eq(g0.calls.length, 0, 'alt off: no position asked for');
eq(hellos(a0), 1, 'alt off: HELLO');
eq(a0.data.alt, undefined, 'alt off: nothing stored');

// On: the Pebble app's kept position comes at once and is set aside; a fresh one within 50 m
// ends the try; then HELLO. Only the altitude and the accuracy are kept.
var a1, helloFirst = null;
var g1 = fakeGeo(function (ok) { helloFirst = hellos(a1) > 0; ok(pos(128, 6)); ok(pos(2590.4, 35.2)); });
a1 = phone(0, altOn(), { geo: g1, onCreate: function (ph) { a1 = ph; } });
eq(helloFirst, false, 'alt on: no HELLO before the position');
eq(hellos(a1), 1, 'alt on: HELLO after it');
eq(g1.calls.length, 1, 'alt on: one watch');
eq(JSON.stringify(g1.calls[0]), '{"enableHighAccuracy":true,"maximumAge":0,"timeout":10000}', 'alt on: options');
eq(JSON.stringify(g1.cleared), '[7]', 'alt on: the watch stopped');
var t1 = tries(a1);
eq(t1.length, 1, 'alt on: one try');
eq(JSON.stringify([t1[0].src, t1[0].alt, t1[0].acc, t1[0].fresh, t1[0].err]), '["launch",2590,35,true,null]',
   'alt on: the fresh position kept, not the cached one');
var m1 = exporter.altMonth(t1[0].t);
check(typeof a1.data['a:' + m1] === 'string', 'alt on: kept under its month');
eq(JSON.stringify(JSON.parse(a1.data.alt)), JSON.stringify({ on: true, months: [m1] }), 'alt on: the month listed');
check(!/46\.8|9\.83|latitude|longitude/.test(a1.data['a:' + m1]), 'alt on: no coordinates stored');
check(!a1.logs.some(function (l) { return /2590/.test(l); }), 'alt on: no altitude in the log');
check(a1.logs.some(function (l) { return /altitude: a fresh position after/.test(l); }), 'alt on: logged');
check(JSON.parse(a1.data.meta).chars_stored >= 'alt'.length + a1.data.alt.length + 7 + a1.data['a:' + m1].length,
      'alt on: counted in the space used');

// Only the kept position: the try waits its 10 s for a fresh one, then keeps it as not fresh.
var g2 = fakeGeo(function (ok) { ok(pos(128, 6)); });
var a2, hello2 = null;
a2 = phone(0, altOn(), { geo: g2, onCreate: function (ph) {
  a2 = ph;
  var orig = ph.flush;
  ph.flush = function () { hello2 = hellos(ph); orig(); };  // HELLO waits for the deadline
} });
eq(hello2, 0, 'alt cached only: no HELLO before the time is up');
eq(hellos(a2), 1, 'alt cached only: HELLO then');
eq(JSON.stringify([tries(a2)[0].alt, tries(a2)[0].fresh]), '[128,false]', 'alt cached only: kept, not fresh');
check(a2.logs.some(function (l) { return /no fresh position in 10000 ms/.test(l); }), 'alt cached only: logged');

// A permission error ends the try at once; HELLO goes on.
var g3 = fakeGeo(function (ok, fail) { fail({ code: 1, message: 'Location permission not granted' }); });
var a3 = phone(0, altOn(), { geo: g3, onCreate: function (ph) {
  var orig = ph.flush;
  ph.flush = function () { hello2 = hellos(ph); orig(); };
} });
eq(hello2, 1, 'alt permission error: HELLO at once');
eq(tries(a3)[0].err, 'Location permission not granted', 'alt permission error: kept');

// No answer: at 10 s the script goes on; an answer after that adds nothing.
var g4 = fakeGeo(null);
var a4 = phone(0, altOn(), { geo: g4 });
eq(tries(a4).length, 1, 'alt no answer: one try');
eq(JSON.stringify([tries(a4)[0].err, tries(a4)[0].fresh]), '["no answer",false]', 'alt no answer: said');
eq(hellos(a4), 1, 'alt no answer: HELLO');
eq(JSON.stringify(g4.cleared), '[7]', 'alt no answer: the watch stopped');
g4.ok(pos(500, 5));
eq(tries(a4).length, 1, 'alt late answer: ignored');
eq(hellos(a4), 1, 'alt late answer: no second HELLO');

// No geolocation in this phone app: said, and HELLO goes on.
var a5 = phone(0, altOn());
eq(tries(a5)[0].err, 'no geolocation', 'alt without geolocation: said');
eq(hellos(a5), 1, 'alt without geolocation: HELLO');

// The try itself, with a clock: which answer counts as fresh, and which fresh one is kept.
function altRig(geo, raw, data) {
  var rig = { data: data || {}, clock: Date.UTC(2026, 11, 12, 22, 55), timers: [], done: [] };
  rig.a = altMod.create(raw === undefined ? null : raw,
                        function (k) { return rig.data[k] === undefined ? null : rig.data[k]; },
                        function (k, v) { rig.data[k] = JSON.stringify(v); }, geo,
                        function (fn) { rig.timers.push(fn); }, function () { return rig.clock; });
  rig.take = function (src) { rig.a.take(src || 'launch', function (e) { rig.done.push(e); }); };
  rig.at = function (ms) { rig.clock = Date.UTC(2026, 11, 12, 22, 55) + ms; };
  rig.timeUp = function () { while (rig.timers.length) rig.timers.shift()(); };
  return rig;
}
var gr = fakeGeo(), r1 = altRig(gr, { on: true });
r1.take();
r1.at(900);
gr.ok(pos(130, 65));  // the first answer, but too late to be the kept one: fresh
eq(r1.done.length, 0, 'try: a fresh position over 50 m does not end it');
r1.at(1500);
gr.ok(pos(0, 20));    // exactly 0: no altitude
r1.at(2200);
gr.ok(pos(131.6, 90));
eq(r1.done.length, 0, 'try: still waiting');
r1.timeUp();
eq(JSON.stringify(r1.done[0]), JSON.stringify({ t: Date.UTC(2026, 11, 12, 22, 55), src: 'launch', ms: 900, alt: 130,
   acc: 65, fresh: true, err: null }), 'try: the most accurate fresh position with an altitude');
gr.ok(pos(140, 3));
eq(r1.done.length, 1, 'try: nothing after the end');
var gq = fakeGeo(), r2 = altRig(gq, { on: true });
r2.take('on');
r2.at(100);
gq.fail({ message: 'Location error: kCLErrorDomain error 0' });  // the kept answer can be an error
eq(r2.done.length, 0, 'try: another error does not end it');
r2.at(400);
gq.ok(pos(12, 48));
eq(JSON.stringify([r2.done.length, r2.done[0].alt, r2.done[0].fresh, r2.done[0].err]), '[1,12,true,null]',
   'try: a position after an error is fresh; within 50 m it ends the try');
var r3 = altRig(fakeGeo(), { on: true });
r3.take();
r3.at(10000);
r3.timeUp();
eq(JSON.stringify([r3.done[0].ms, r3.done[0].err]), '[10000,"no answer"]', 'try: no answer, the wait');
var gx = { watchPosition: function () { throw new Error('not here'); }, clearWatch: function () {} };
var r4 = altRig(gx, { on: true });
r4.take();
eq(r4.done[0].err, 'not here', 'try: watchPosition throws');
eq(altMod.describe({ err: 'no answer', ms: 10000 }), 'no answer after 10000 ms', 'log line: error');

// Months: a try in each of two months, kept apart and read back in order; the page's last altitude.
var r5 = altRig(fakeGeo(function (ok) { ok(pos(1, 1)); }), { on: true });
r5.clock = Date.UTC(2026, 10, 30, 23, 30);
for (var ri = 0; ri < 12; ri++) {
  r5.a.take('launch', function () {});
  r5.timeUp();
  r5.clock = Date.UTC(2026, 11, 1, 0, 30) + ri * 3600000;
}
eq(JSON.parse(r5.data.alt).months.join(), '2026-11,2026-12', 'months: both listed');
eq(JSON.parse(r5.data['a:2026-11']).length, 1, 'months: the first under November');
eq(exporter.altitudes(function (k) { return r5.data[k] || null; }).length, 12, 'months: all read back');
eq(r5.a.page().last.t, Date.UTC(2026, 11, 1, 10, 30), 'page: the last altitude');
var r5b = altRig(fakeGeo(), { on: true, months: ['2026-11'] }, { 'a:2026-11': r5.data['a:2026-11'] });
r5b.take();
r5b.timeUp();  // no answer: no altitude
eq(r5b.a.page().last.t, Date.UTC(2026, 10, 30, 23, 30), 'page: the last try with an altitude, months back');
eq(altRig(fakeGeo(), { on: true }).a.page().last, null, 'page: no altitude yet');

// The altitude test's tries (key "alt" with a log) are dropped; the switch stays as it was.
var r6 = altRig(fakeGeo(), { on: true, log: [{ t: 1, src: 'test', ms: 5, alt: 100, acc: 5, err: null }] });
eq(r6.data.alt, '{"on":true,"months":[]}', 'the test\'s tries dropped, still on');
var a6 = phone(0, { alt: '{"on":true,"log":[{"t":1765400000000,"src":"launch","ms":900,"alt":500,"acc":20,"err":null}]}' },
               { geo: fakeGeo(function (ok) { ok(pos(1, 1)); ok(pos(2, 2)); }) });
eq(JSON.parse(a6.data.alt).log, undefined, 'the test\'s tries dropped on the phone');
eq(tries(a6).length, 1, 'only the new try');
// Damaged: off.
var a7 = phone(0, { alt: '{"on":"yes","months":5}' }, { geo: fakeGeo(function (ok) { ok(pos(1, 1)); }) });
eq(hellos(a7), 1, 'alt damaged: off, HELLO at once');
eq(tries(a7).length, 0, 'alt damaged: no try');

// The page: Record altitude under Resting heart rate, with the last altitude; no list of tries.
var a8data = altOn(), a8t = Date.UTC(2026, 11, 12, 21, 0), a8m = exporter.altMonth(a8t);
a8data['a:' + a8m] = JSON.stringify([
  { t: a8t, src: 'on', ms: 1240, alt: 2590, acc: 35, fresh: true, err: null },
  { t: a8t + 60000, src: 'launch', ms: 2, alt: 444, acc: 65, fresh: false, err: null },
  { t: a8t + 120000, src: 'launch', ms: 10000, alt: null, acc: null, fresh: false, err: 'no answer' },
  { t: a8t + 180000, src: 'launch', ms: 3100, alt: null, acc: 1414, fresh: true, err: null },
  { t: a8t + 240000, src: 'now', ms: 3, alt: 1, acc: 1, fresh: true, err: null },  // not well formed
]);
a8data.alt = JSON.stringify({ on: true, months: [a8m] });
var a8 = phone(0, a8data, { geo: fakeGeo(null) });  // this launch's try: no answer
var h8 = page(a8);
var rhr8 = h8.indexOf('>Resting heart rate<'), restore8 = h8.indexOf('id="restore"');
check(rhr8 > 0 && h8.indexOf('Record altitude') > rhr8 && h8.indexOf('Record altitude') < restore8,
      'page: Record altitude under Resting heart rate');
check(/id="alt_on" checked/.test(h8), 'page: the switch is on');
var d8 = new Date(a8t + 60000);
check(h8.indexOf('Last altitude: 444 m on ' + d8.getDate() + ' Dec ' + ('0' + d8.getHours()).slice(-2) + ':' +
                 ('0' + d8.getMinutes()).slice(-2) + ', position ±65 m. Not fresh: the Pebble app’s last known position.') > 0,
      'page: the last altitude, past the tries without one');
check(!/Record now|Test now|Delete results|2590 m|<p class="lb">Altitude</.test(h8), 'page: no list, no button');
eq(tries(a8).length, 5, 'page: the try at this launch added, the one not well formed left out');
var pageMod = load('./settings_page');
eq(pageMod.altLast(null), 'No altitude yet.', 'page: no altitude yet');
check(/^Last altitude: 128 m on \d+ \w{3} \d\d:\d\d\.$/.test(
  pageMod.altLast({ t: a8t, src: 'on', ms: 900, alt: 128, acc: null, fresh: true, err: null })), 'page: fresh, no accuracy');

// The page turns it on (a try right away, unless the page made one) and off; the page's try.
var g9 = fakeGeo(function (ok) { ok(pos(1, 1)); ok(pos(2590.4, 35.2)); });
var a9 = phone(0, {}, { geo: g9 });
var cur9 = load('./settings_page').DEFAULTS;
answer(a9, { v: 2, settings: cur9, alt_on: true });
eq(JSON.parse(a9.data.alt).on, true, 'page: turned on');
eq(tries(a9)[0].src, 'on', 'page: a try when turned on');
answer(a9, { v: 2, settings: cur9, alt_on: false });
eq(JSON.parse(a9.data.alt).on, false, 'page: turned off');
eq(g9.calls.length, 1, 'page: no try when turned off');
answer(a9, { v: 2, settings: cur9, alt_on: true, alt_tried: true });
eq(JSON.parse(a9.data.alt).on, true, 'page: turned on again');
eq(g9.calls.length, 1, 'page: no second try when the page made one');
var reply9 = null;
a9.emit('configmessage', { data: JSON.stringify({ type: 'alt_try' }), respond: function (r) { reply9 = r; } });
check(reply9 && reply9.entry && reply9.entry.src === 'on' && reply9.entry.alt === 2590, 'page\'s try: answered');
eq(tries(a9).length, 2, 'page\'s try: kept');
var reply9b = null;
a9.emit('configmessage', { data: { type: 'alt_now' }, respond: function (r) { reply9b = r; } });
eq(JSON.stringify(reply9b), '{"error":"unknown message"}', 'page: Record now is gone');

// The export: each night's altitude, from the last fresh try with one from 12 hours before the
// main sleep started until it ended; every try in the archive. UTC+1, +2 from 28 March 2027.
var DST = Date.UTC(2027, 2, 28, 1) / 1000;
var night = { z: JSON.stringify([[1700000000, 60, 0], [DST, 120, 1]]) };
function nightDay(date, sleep) {
  night['d:' + date] = JSON.stringify({ day: exporter.dayIndex(date), algo: 2, flags: sleep ? 7 : 1, steps: 5000,
    worn_min: 900, zone_low: 0, zone_high: 0, still_min: 300, long_still_spells: 1, utc_offset_min: 60,
    longest_still_min: 70, sleep_start: -60, sleep_end: 420, time_in_bed_min: 480, est_sleep_min: 450, rhr_bpm: 52,
    rhr_samples: 40, sri_7d: null, nap_min: 0 });
}
function at(y, mo, d, h, mi) { return Date.UTC(y, mo - 1, d, h, mi); }
function nt(t, alt, acc, fresh) { return { t: t, src: 'launch', ms: 800, alt: alt, acc: acc, fresh: fresh, err: null }; }
['2026-12-01', '2026-12-10', '2026-12-11', '2027-03-28'].forEach(function (d) { nightDay(d, true); });
nightDay('2026-12-12', false);
night['a:2026-11'] = JSON.stringify([nt(at(2026, 11, 30, 22, 55), 7, 9, true)]);
night['a:2026-12'] = JSON.stringify([
  nt(at(2026, 12, 9, 9, 59), 300, 5, true),     // before the window of the night to 10 Dec
  nt(at(2026, 12, 9, 10, 0), 100, 5, true),     // its first moment: then later ones
  nt(at(2026, 12, 9, 22, 55), 2590, 12, true),  // the daily save: the night's altitude
  nt(at(2026, 12, 10, 3, 0), 999, 5, false),    // not fresh
  nt(at(2026, 12, 10, 6, 1), 130, 5, true),     // after the sleep ended (07:00 local)
  nt(at(2026, 12, 10, 22, 55), 555, 5, false),  // the night to 11 Dec: not fresh,
  nt(at(2026, 12, 10, 23, 30), null, 40, true), // fresh, without an altitude
  nt(at(2026, 12, 11, 22, 55), 40, 5, true),    // the night to 12 Dec: no main sleep
]);
night['a:2027-03'] = JSON.stringify([nt(at(2027, 3, 28, 4, 59), 800, 5, true), nt(at(2027, 3, 28, 5, 1), 801, 5, true)]);
night.alt = JSON.stringify({ on: true, months: ['2026-11', '2026-12', '2027-03', '2026-12'] });
function nget(k) { return night[k] === undefined ? null : night[k]; }
var ndates = ['2026-12-01', '2026-12-10', '2026-12-11', '2026-12-12', '2027-03-28'];
var ncsv = exporter.csv(nget, ndates).split('\r\n');
var AM = exporter.COLUMNS.indexOf('altitude_m');
eq(exporter.COLUMNS.slice(AM - 2, AM + 3).join(), 'resting_hr_bpm,rhr_samples,altitude_m,position_acc_m,sri_7d',
   'CSV: the altitude next to resting HR');
eq(ncsv[0].split(',').slice(AM, AM + 2).join(), 'altitude_m,position_acc_m', 'CSV header: the altitude');
eq(ncsv[1].split(',').slice(AM, AM + 2).join(), '7,9', 'night: the try before it, in the month before');
eq(ncsv[2].split(',').slice(AM, AM + 2).join(), '2590,12', 'night: the last fresh try before the sleep ended');
eq(ncsv[3].split(',').slice(AM, AM + 2).join(), ',', 'night: no fresh try with an altitude');
eq(ncsv[4].split(',').slice(AM, AM + 2).join(), ',', 'night: no main sleep');
eq(ncsv[5].split(',').slice(AM, AM + 2).join(), '800,5', 'night: the sleep ended at 07:00 summer time, 05:00 UTC');
eq(exporter.clockUtc(JSON.parse(night.z), '2027-03-28', -60, 60), Date.UTC(2027, 2, 27, 22) / 1000,
   'clock time before a DST change');
eq(exporter.clockUtc(null, '2026-12-10', 420, 60), Date.UTC(2026, 11, 10, 6) / 1000, 'clock time without a log');
var narc = exporter.archive(nget, ndates, [], { index: 1, count: 1, from: null, to: null }, exporter.info(0, {}, null));
eq(narc.altitudes.length, 11, 'archive: every try once, a month listed twice read once');
eq(JSON.stringify(narc.altitudes[0]), JSON.stringify({ time: '2026-11-30T22:55:00Z', source: 'launch', wait_ms: 800,
   altitude_m: 7, position_acc_m: 9, fresh: true, error: null }), 'archive: a try');
eq(narc.altitudes[8].fresh, true, 'archive: in time order');
eq(narc.daily[1].altitude_m, 2590, 'archive daily: the night\'s altitude');
fs.writeFileSync(path.join(__dirname, 'build', 'export-altitude.json'), JSON.stringify(narc));  // test_decode.py
fs.writeFileSync(path.join(__dirname, 'build', 'summary-altitude.csv'), exporter.csv(nget, ndates));

// ------------------------------------------------------------ the plugin (D-86)

function domError(name) { var e = new Error(name + ' (test)'); e.name = name; return e; }
function fakeDir() {
  var dir = { files: {}, writes: 0 };
  dir.getFileHandle = function (name, o) {
    if (!(o && o.create) && !(name in dir.files)) return Promise.reject(domError('NotFoundError'));
    return Promise.resolve({ createWritable: function () {
      var parts = [];
      return Promise.resolve({
        write: function (c) { dir.writes++; parts.push(c); return Promise.resolve(); },
        close: function () { dir.files[name] = parts.join(''); return Promise.resolve(); },
      });
    } });
  };
  return dir;
}
// The plugin as the Pebble app runs it: its own context, the app's localStorage, a file system.
function runPlugin(data, dirs) {
  var handler = null, logs = [];
  var storage = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem: function (k, v) { data[k] = String(v); },
    removeItem: function (k) { delete data[k]; },
  };
  var Pebble = {
    registerConfigHandler: function (fn) { handler = fn; },
    fileSystem: { getHandle: function (id) {
      return dirs[id] ? Promise.resolve(dirs[id]) : Promise.reject(domError('NotAllowedError'));
    } },
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'plugin', 'plugin.js'), 'utf8'),
                  vm.createContext({ Pebble: Pebble, localStorage: storage, Date: Date, JSON: JSON,
                                     console: { log: function (l) { logs.push(l); } } }));
  return {
    logs: logs,
    call: function (msg) { return new Promise(function (ok) { handler(JSON.parse(JSON.stringify(msg)), ok); }); },
  };
}

async function pluginTests() {
  var data = JSON.parse(JSON.stringify(p.data)), dir = fakeDir();
  var pl = runPlugin(data, { F1: dir });
  eq(JSON.stringify(await pl.call({ type: 'status' })), '{"folder":null}', 'plugin: no folder yet');
  eq((await pl.call({ type: 'export' })).code, 'NoFolder', 'plugin: export needs a folder');
  eq((await pl.call({ type: 'folder', name: 'x' })).code, 'BadRequest', 'plugin: folder needs an id');
  eq(JSON.stringify(await pl.call({ type: 'folder', id: 'F1', name: 'Baseline' })),
     '{"ok":true,"folder":"Baseline"}', 'plugin: folder kept');
  eq(JSON.parse(data.export_folder).id, 'F1', 'plugin: folder id in the shared storage');
  // A fresh start (as the app starts the plugin per request) still knows the folder.
  pl = runPlugin(data, { F1: dir });
  eq((await pl.call({ type: 'status' })).folder, 'Baseline', 'plugin: folder remembered');
  var now = Date.UTC(2026, 11, 10, 7);
  var r = await pl.call({ type: 'export', now: now });
  check(r.ok && r.folder === 'Baseline', 'plugin: saved ' + JSON.stringify(r).slice(0, 200));
  var names = Object.keys(dir.files).sort();
  eq(names.join(), 'baseline-export-20261210.json,baseline-summary-20261210.csv', 'plugin: two files');
  eq(dir.files['baseline-summary-20261210.csv'], csvText, 'plugin: the summary CSV the page offers');
  var pa = JSON.parse(dir.files['baseline-export-20261210.json']);
  eq(pa.part.index + '/' + pa.part.count, '1/1', 'plugin: one file, no parts');
  eq(Object.keys(pa.minutes.days).length, 45, 'plugin: every day of minutes');
  eq(r.files[1].chars, dir.files['baseline-export-20261210.json'].length, 'plugin: size reported');
  var same = JSON.parse(JSON.stringify(arc));
  delete same.exported_at;
  delete pa.exported_at;
  eq(JSON.stringify(pa), JSON.stringify(same), 'plugin: the same archive as the page (one part)');
  // Saving again the same day replaces the files.
  await pl.call({ type: 'export', now: now });
  eq(Object.keys(dir.files).length, 2, 'plugin: files replaced, not added');
  // A folder that can no longer be used.
  var gone = runPlugin(data, {});
  r = await gone.call({ type: 'export', now: now });
  eq(r.code, 'NotAllowedError', 'plugin: a folder withdrawn is reported');
  check(gone.logs.some(function (l) { return /failed/.test(l); }), 'plugin: failure logged');
  eq((await pl.call({ type: 'what' })).code, 'BadRequest', 'plugin: unknown message refused');
  // A damaged folder record counts as none (F-35).
  var dmgPl = runPlugin({ export_folder: '{"id":5}' }, {});
  eq(JSON.stringify(await dmgPl.call({ type: 'status' })), '{"folder":null}', 'plugin: a damaged folder record');
  eq((await dmgPl.call({ type: 'export' })).code, 'NoFolder', 'plugin: ... cannot be exported to');
  fs.writeFileSync(path.join(__dirname, 'build', 'plugin-export.json'), dir.files['baseline-export-20261210.json']);
  // The plugin's files start at the first day with data too.
  var dirE = fakeDir(), dataE = JSON.parse(JSON.stringify(de));
  var plE = runPlugin(dataE, { F2: dirE });
  await plE.call({ type: 'folder', id: 'F2', name: 'x' });
  await plE.call({ type: 'export', now: now });
  eq(dirE.files['baseline-summary-20261210.csv'].split('\r\n')[1].split(',')[0], idxAll[50],
     'plugin: CSV from the first day with data');
  eq(JSON.parse(dirE.files['baseline-export-20261210.json']).daily.length, 50, 'plugin: archive daily from there');
  // And the altitudes.
  var dirA = fakeDir(), dataA = JSON.parse(JSON.stringify(night));
  var plA = runPlugin(dataA, { F3: dirA });
  dataA.idx = JSON.stringify(ndates);
  await plA.call({ type: 'folder', id: 'F3', name: 'x' });
  await plA.call({ type: 'export', now: now });
  eq(JSON.parse(dirA.files['baseline-export-20261210.json']).altitudes.length, 11, 'plugin: the altitude tries');
  eq(dirA.files['baseline-summary-20261210.csv'], exporter.csv(nget, ndates), 'plugin: the nights\' altitudes');
}

pluginTests().then(function () {
  console.log('pkjs: ' + checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
}, function (e) { console.log('FAIL ' + e.stack); process.exit(1); });
