// Opens the settings page (src/pkjs/settings_page.js) in headless Chrome,
// screenshots it, works its controls and checks the JSON it returns to
// return_to, as the Pebble app (pebblejs://close#) or the emulator would
// receive it: the settings and what was exported (copied, or saved in a
// folder through a fake of the Pebble app's page API and plugin).
// Run: make -C test page (needs google-chrome and node 22). Screenshots: test/build/page-*.png
'use strict';
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var spawn = require('child_process').spawn;

var page = require('../src/pkjs/settings_page.js');

var failures = 0, checks = 0;
function check(cond, what) {
  checks++;
  if (!cond) { failures++; console.log('FAIL ' + what); }
}
function eq(a, b, what) { check(a === b, what + ': ' + JSON.stringify(a) + ' !== ' + JSON.stringify(b)); }

var NOW = Date.now();
var CSV = 'date,steps\r\n2026-12-07,8123\r\n2026-12-08,4410\r\n';
// "</script>" in a value: the page must not end its data early.
var ARCHIVE = { format: 'baseline-export', schema_version: 1, note: 'a < b </script> c',
                part: { index: 1, count: 2, from: '2026-10-25', to: '2026-11-30' }, minutes: { days: {} } };
var DEFAULTS = { trends_only: false, paused: false, zone_fixed: false, zone_low: 7000, zone_high: 8000, age60: false,
                 hide_nights: false, rhr_note: false };
var STATES = {
  settings: {
    values: DEFAULTS, pending: false, watch_seen: true, demo: false, days: 312, first: '2025-12-02',
    last: '2026-12-08', chars: 3412345, full: false, last_sync: NOW - 3600 * 1000, now: NOW,
    csv: { name: 'baseline-summary-20261209.csv', text: CSV },
    archive: { name: 'baseline-export-20261209-part1.json', text: JSON.stringify(ARCHIVE),
               part: { index: 1, count: 2, from: '2026-10-25', to: '2026-11-30', next: '2026-12-01' } },
    export: { last_full: 0, last_csv: 0 },
  },
  notes: {
    values: { trends_only: true, paused: false, zone_fixed: true, zone_low: 6000, zone_high: 7200, age60: true,
              hide_nights: true, rhr_note: false },
    pending: true, watch_seen: true, demo: true, days: 0, first: null, last: null,
    chars: 812, full: true, last_sync: 0, now: NOW, csv: null, archive: null,
    export: { last_full: NOW - 86400000 * 3 },
  },
};

// The summaries alone are too big for the page: the summary only (D-85).
STATES.toobig = Object.assign({}, STATES.settings, { archive: null, too_big: true });

// Record altitude (§9.4) on, with a try of each kind, newest first.
STATES.alt = Object.assign({}, STATES.settings, { alt: { on: true, recent: [
  { t: NOW - 60000, src: 'launch', ms: 3100, alt: null, acc: 1414, fresh: true, err: null },
  { t: NOW - 3600000, src: 'launch', ms: 10000, alt: null, acc: null, fresh: false, err: 'no answer' },
  { t: NOW - 86400000, src: 'launch', ms: 2, alt: 2590, acc: 35, fresh: false, err: null },
  { t: NOW - 86400000 * 2, src: 'on', ms: 1240, alt: 2590, acc: 35, fresh: true, err: null },
] } });

// The Pebble app's page API (2.0+, D-86) as a fake: ?api=plugin (plugin ready at once), late (ready
// after 1.5 s), noplugin (only the phone script); &pick=ok|abort|denied; &export=ok|gone.
var FAKE_API = '(' + function () {
  var q = location.search, m = /[?&]api=(\w+)/.exec(q);
  if (!m) return;
  var mode = m[1], pick = (/[?&]pick=(\w+)/.exec(q) || [0, 'ok'])[1], exp = (/[?&]export=(\w+)/.exec(q) || [0, 'ok'])[1];
  var calls = window.__calls = [], folder = null, ready = mode === 'plugin' ? ['pkjs', 'plugin'] : ['pkjs'];
  function err(name) { var e = new Error(name + ' (fake)'); e.name = name; return e; }
  window.Pebble = {
    sendMessage: function (target, msg) {
      calls.push({ target: target, msg: msg });
      if (target === 'pkjs' && msg.type === 'alt_now') {  // Record now (§9.4)
        return Promise.resolve({ entry: { t: Date.now(), src: 'now', ms: 1800, alt: 512, acc: 20, fresh: true, err: null } });
      }
      if (target === 'pkjs') return Promise.resolve({ ok: true });
      if (msg.type === 'status') return Promise.resolve({ folder: folder });
      if (msg.type === 'folder') { folder = msg.name; return Promise.resolve({ ok: true, folder: folder }); }
      if (msg.type === 'export') {
        return Promise.resolve(exp === 'ok' ? { ok: true, folder: folder, files: [
          { name: 'baseline-summary-20261210.csv', chars: 4271 },
          { name: 'baseline-export-20261210.json', chars: 2345678 }] } : { error: 'gone (fake)', code: 'NotAllowedError' });
      }
      return Promise.resolve({ error: 'unknown' });
    },
    showDirectoryPicker: function (o) {
      calls.push({ picker: o });
      if (pick === 'ok') return Promise.resolve({ id: 'F1', kind: 'directory', name: 'Baseline', mode: 'readwrite' });
      return Promise.reject(err(pick === 'abort' ? 'AbortError' : 'NotAllowedError'));
    },
    readyTargets: function () { return ready.slice(); },
    addEventListener: function (t, cb) {
      if (t !== 'ready') return;
      ready.forEach(function (x) { cb({ type: 'ready', target: x }); });
      if (mode === 'late') setTimeout(function () { ready.push('plugin'); cb({ type: 'ready', target: 'plugin' }); }, 1500);
    },
  };
}.toString() + ')();';

function serve() {
  return new Promise(function (resolve) {
    var got = [];
    var server = http.createServer(function (req, res) {
      var u = req.url;
      if (u.indexOf('/page/') === 0) {
        var name = u.slice(6).split('?')[0];
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(page.html(STATES[name]));
      } else if (u.indexOf('/close?') === 0) {
        got.push(JSON.parse(decodeURIComponent(u.slice(7))));
        res.end('OK');
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    server.listen(0, '127.0.0.1', function () { resolve({ server: server, port: server.address().port, got: got }); });
  });
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

// A minimal Chrome DevTools Protocol client over node's WebSocket.
function cdp(wsUrl) {
  return new Promise(function (resolve, reject) {
    var ws = new WebSocket(wsUrl), id = 0, waiting = {}, events = [];
    ws.onopen = function () {
      resolve({
        send: function (method, params) {
          return new Promise(function (ok, fail) {
            var n = ++id;
            waiting[n] = { ok: ok, fail: fail };
            ws.send(JSON.stringify({ id: n, method: method, params: params || {} }));
          });
        },
        events: events,
        close: function () { ws.close(); },
      });
    };
    ws.onerror = reject;
    ws.onmessage = function (m) {
      var msg = JSON.parse(m.data);
      if (msg.id && waiting[msg.id]) {
        if (msg.error) waiting[msg.id].fail(new Error(JSON.stringify(msg.error)));
        else waiting[msg.id].ok(msg.result);
        delete waiting[msg.id];
      } else if (msg.method) {
        events.push(msg.method);
      }
    };
  });
}

async function main() {
  var srv = await serve();
  var profile = fs.mkdtempSync(path.join(os.tmpdir(), 'jdv-chrome-'));
  var downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'jdv-dl-'));
  var chrome = spawn('google-chrome', ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
                                       '--no-first-run', '--no-default-browser-check', 'about:blank'],
                     { stdio: 'ignore' });
  try {
    var portFile = path.join(profile, 'DevToolsActivePort');
    for (var i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
    var port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
    var version = await (await fetch('http://127.0.0.1:' + port + '/json/version')).json();
    var browser = await cdp(version.webSocketDebuggerUrl);
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    var targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    var c = await cdp(targets.filter(function (t) { return t.type === 'page'; })[0].webSocketDebuggerUrl);
    await c.send('Page.enable');
    await c.send('Runtime.enable');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });  // the clipboard needs a focused page
    var origin = 'http://127.0.0.1:' + srv.port;
    await browser.send('Browser.grantPermissions', { origin: origin,
      permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
    var ret = encodeURIComponent(origin + '/close?');
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_API });

    async function open(name, query) {
      await c.send('Page.navigate', { url: origin + '/page/' + name + '?' + (query ? query + '&' : '') + 'return_to=' + ret });
      await sleep(600);
    }
    function clipboard() { return js('navigator.clipboard.readText()'); }
    async function js(expr) {
      var r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true,
                                                 userGesture: true });
      if (r.exceptionDetails) throw new Error(expr + ': ' + JSON.stringify(r.exceptionDetails));
      return r.result.value;
    }
    function click(id) { return js('document.getElementById(' + JSON.stringify(id) + ').click()'); }
    function text(id) { return js('document.getElementById(' + JSON.stringify(id) + ').textContent'); }
    function shown(id) { return js('getComputedStyle(document.getElementById(' + JSON.stringify(id) + ')).display'); }
    async function shot(file) {
      var h = await js('document.documentElement.scrollHeight');
      var r = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
                                                        clip: { x: 0, y: 0, width: 390, height: h, scale: 1 } });
      fs.writeFileSync(path.join(__dirname, 'build', file), Buffer.from(r.data, 'base64'));
    }
    // The answer of the next button that closes the page.
    async function answer(n) {
      for (var k = 0; k < 30 && srv.got.length < n; k++) await sleep(100);
      eq(srv.got.length, n, 'answer ' + n + ' returned');
      return srv.got[n - 1] || {};
    }

    // 1. As opened: the defaults, no notes, the export.
    await open('settings');
    await shot('page-settings.png');
    eq(await shown('fixed_row'), 'none', 'adaptive: no zone fields');
    eq(await text('cap'), '10,000', 'cap under 60');
    eq(await text('exp_json'), 'Copy full archive (JSON) · part 1 of 2', 'archive button names the part (and copies)');
    eq(await text('exp_csv'), 'Copy summary (CSV)', 'the summary button copies');
    var body = await js('document.body.innerText');
    check(/Last full archive\s+Not yet/.test(body), 'no archive yet');
    check(!/Tests|Measure|This page:/.test(body), 'no tests on the page');
    check(/Space used\s+3,412,345 characters\n/.test(body), 'space used: characters alone');
    check(/Last sync\s+Today \d\d:\d\d\s+Every day at 23:55 Baseline opens on the watch/.test(body), 'the daily save, under Last sync');
    check(!/Wake once a day/.test(body), 'the daily save is not a setting');
    eq(await shown('exp_fs'), 'none', 'no app API: no folder');
    eq(await shown('exp_web_note'), 'block', 'no file sharing: the buttons copy, said so');
    eq(await js('JSON.parse(document.getElementById("archive_data").textContent).note'), ARCHIVE.note,
       'archive data intact');
    // Save unchanged: the same values come back, nothing else.
    await click('save');
    var a = await answer(1);
    eq(a.v, 2, 'answer version');
    eq(JSON.stringify(a.settings), JSON.stringify(DEFAULTS), 'unchanged values round-trip');
    eq(Object.keys(a).sort().join(), 'settings,v', 'nothing else: ' + JSON.stringify(a));

    // 2. Change everything through the controls.
    await open('settings');
    await click('trends_only');
    await js('document.querySelector("#zone_mode [data-v=\\"1\\"]").click()');
    eq(await shown('fixed_row'), 'flex', 'fixed: zone fields shown');
    eq(await shown('zone_help_a'), 'none', 'fixed: adaptive help hidden');
    await js('document.querySelector("#age [data-v=\\"1\\"]").click()');
    eq(await text('cap'), '8,000', 'cap 60+');
    await click('hide_nights');
    // An empty zone is refused with a message; nothing is returned.
    await js('document.getElementById("zone_low").value = "9000"; document.getElementById("zone_high").value = "8000"');
    await click('save');
    await sleep(300);
    eq(srv.got.length, 1, 'bad zone: not saved');
    eq(await shown('zone_err'), 'block', 'bad zone: message');
    await shot('page-zone-error.png');
    await js('document.getElementById("zone_low").value = "6000"; document.getElementById("zone_high").value = "7200"');
    await click('save');
    a = await answer(2);
    eq(JSON.stringify(a.settings), JSON.stringify({ trends_only: true, paused: false, zone_fixed: true, zone_low: 6000,
      zone_high: 7200, age60: true, hide_nights: true, rhr_note: false }),
       'changed values');

    // 3. Export without the app's API: no file sharing here, so both files are copied as embedded
    // (no download: S1); Save notes what was saved.
    await open('settings');
    await click('exp_csv');
    await sleep(300);
    eq(await clipboard(), CSV, 'summary CSV copied');
    check(/^Copied baseline-summary-20261209\.csv to the clipboard/.test(await text('exp_status')),
          'copy status: ' + await text('exp_status'));
    await click('exp_json');
    await sleep(300);
    var arc = await clipboard();
    eq(arc && JSON.stringify(JSON.parse(arc)), JSON.stringify(ARCHIVE), 'archive copied, same JSON');
    check(/open this page again for part 2\.$/.test(await text('exp_status')), 'next part: ' + await text('exp_status'));
    check(!fs.readdirSync(downloads).length, 'nothing downloaded');
    await click('exp_text');
    eq(await js('document.getElementById("csv_text").value'), CSV.replace(/\r\n/g, '\n'),
       'summary as text (a text box keeps LF)');
    await shot('page-export.png');
    await click('save');
    a = await answer(3);
    eq(JSON.stringify(a.saved), JSON.stringify({ csv: true, archive: STATES.settings.archive.part }), 'saved noted');

    // 4. Too big for the archive: the summary still saves; the page script runs to the end.
    await open('toobig');
    eq(await js('!!document.getElementById("exp_json")'), false, 'too big: no archive button');
    check(/The full archive has grown too big for this page/.test(await js('document.body.innerText')), 'too big: said');
    eq(await text('exp_csv'), 'Copy summary (CSV)', 'too big: the page script ran');
    await js('navigator.clipboard.writeText("")');
    await click('exp_csv');
    await sleep(300);
    eq(await clipboard(), CSV, 'too big: summary CSV copied');
    await click('save');
    a = await answer(4);
    eq(JSON.stringify(a.saved), JSON.stringify({ csv: true }), 'too big: summary saved, no archive');

    // 5. The app's API with the plugin: one button saves both files in a folder picked once (D-86).
    await open('settings', 'api=plugin');
    eq(await shown('exp_fs'), 'flex', 'plugin: folder export shown');
    eq(await shown('exp_web'), 'none', 'plugin: the page\'s own buttons hidden');
    eq(await text('exp_folder'), 'Not chosen', 'plugin: no folder yet');
    await click('exp_save');
    await sleep(300);
    eq(await text('exp_folder'), 'Baseline', 'plugin: folder picked on the first save');
    eq(await text('exp_status'), 'Saved baseline-summary-20261210.csv (4 KB) and baseline-export-20261210.json ' +
       '(2.3 MB) in “Baseline”.', 'plugin: saved');
    var calls = await js('window.__calls');
    eq(await text('last_full'), 'Today', 'plugin: the archive row follows');
    eq(JSON.stringify(calls.filter(function (x) { return x.picker; })[0].picker), '{"mode":"readwrite"}',
       'plugin: a read-write folder asked for');
    check(calls.some(function (x) { return x.target === 'plugin' && x.msg.type === 'folder' && x.msg.id === 'F1'; }),
          'plugin: the folder id handed to the plugin');
    check(calls.some(function (x) { return x.target === 'pkjs' && x.msg.type === 'saved' && x.msg.saved.full; }),
          'plugin: the phone script told at once');
    await shot('page-folder.png');
    // Saving again does not ask for the folder again.
    await click('exp_save');
    await sleep(300);
    eq((await js('window.__calls')).filter(function (x) { return x.picker; }).length, 1, 'plugin: folder kept');
    await click('save');
    a = await answer(5);
    eq(JSON.stringify(a.saved), '{"csv":true,"full":true}', 'plugin: complete archive in the answer');
    eq(Object.keys(a).sort().join(), 'saved,settings,v', 'plugin: nothing else in the answer');

    // The plugin answers late: the folder export appears then.
    await open('settings', 'api=late');
    eq(await shown('exp_fs'), 'none', 'late: not yet');
    await sleep(1200);
    eq(await shown('exp_fs'), 'flex', 'late: shown when the plugin is ready');
    // Cancelled and refused picks; a folder that was withdrawn.
    await open('settings', 'api=plugin&pick=abort');
    await click('exp_save');
    await sleep(300);
    eq(await text('exp_status'), 'No folder chosen.', 'pick cancelled');
    eq(await js('document.getElementById("exp_save").disabled'), false, 'button usable again');
    await open('settings', 'api=plugin&pick=denied');
    await click('exp_save');
    await sleep(300);
    check(/allow “Write files” on its page in the Pebble app/.test(await text('exp_status')), 'pick refused: ' +
          await text('exp_status'));
    await open('settings', 'api=plugin&export=gone');
    await click('exp_save');
    await sleep(300);
    eq(await text('exp_status'), 'The folder can no longer be used. Tap Save again to choose one.', 'folder withdrawn');
    eq(await text('exp_folder'), 'Not chosen', 'withdrawn folder forgotten');
    // The app's API without a plugin: the page's own buttons.
    await open('settings', 'api=noplugin');
    await sleep(300);
    eq(await shown('exp_fs'), 'none', 'no plugin: no folder');
    eq(await shown('exp_web'), 'flex', 'no plugin: the page\'s own buttons');
    eq(await text('exp_csv'), 'Copy summary (CSV)', 'no plugin: the summary button copies');
    await click('save');
    a = await answer(6);

    // 6. Pending, demo, storage full, nothing to export: the notes.
    await open('notes');
    await shot('page-notes.png');
    eq(await js('document.querySelectorAll(".note").length'), 3, 'three notes');
    body = await js('document.body.innerText');
    check(/Nothing to export yet\./.test(body), 'nothing to export');
    check(/Space used\s+812 characters\n/.test(body), 'space used');
    check(/Last full archive\s+\d+ \w{3} 2026/.test(body), 'last full archive: its day');
    await click('save');
    a = await answer(7);
    eq(Object.keys(a).sort().join(), 'settings,v', 'notes: the settings alone');

    // 7. Restore defaults: from changed values and a zone that is not valid, the controls only;
    // Save settings returns the defaults.
    eq(JSON.stringify(page.DEFAULTS), JSON.stringify(DEFAULTS), 'the page\'s defaults are §8\'s');
    await open('notes');
    await js('document.getElementById("zone_low").value = "9000"');
    await click('save');
    await sleep(300);
    eq(await shown('zone_err'), 'block', 'restore: the zone message as before');
    await click('restore');
    await sleep(300);
    eq(srv.got.length, 7, 'restore: the page stays open');
    eq(await shown('zone_err'), 'none', 'restore: the zone message gone');
    eq(await shown('fixed_row'), 'none', 'restore: adaptive, no zone fields');
    eq(await shown('zone_help_a'), 'block', 'restore: adaptive help');
    eq(await text('cap'), '10,000', 'restore: cap under 60');
    eq(await js('document.querySelector("#age .on").textContent'), 'Under 60', 'restore: age group');
    eq(await js('["trends_only","paused","hide_nights","rhr_note"].map(function (k) {' +
                ' return document.getElementById(k).checked; }).join()'),
       'false,false,false,false', 'restore: the switches');
    eq(await text('restore_help'), 'Defaults restored. Tap Save settings to send them to the watch.', 'restore: said');
    await shot('page-restore.png');
    await click('save');
    a = await answer(8);
    eq(JSON.stringify(a.settings), JSON.stringify(DEFAULTS), 'restore: the defaults saved');

    // 8. Record altitude (§9.4, D-120). Off and empty on a page without tries.
    await open('settings');
    eq(await js('document.getElementById("alt_on").checked'), false, 'alt: off by default');
    eq(await text('alt_log'), 'No altitudes yet.', 'alt: no tries yet');
    // Without the app's API: no Record now; the switch goes in the answer only when it changed.
    await open('alt');
    await shot('page-alt.png');
    eq(await shown('alt_now'), 'none', 'alt: no API, no Record now');
    eq(await shown('alt_perm'), 'none', 'alt: no API, the permission comes on Save only');
    body = await js('document.getElementById("alt_log").innerText');
    check(/No altitude · position ±1414 m · 3\.1 s/.test(body), 'alt: no altitude');
    check(/No answer · 10 s/.test(body), 'alt: no answer');
    check(/2590 m · position ±35 m · not fresh: the Pebble app’s last known position/.test(body), 'alt: not fresh');
    check(/Turned on\s+2590 m · position ±35 m · 1\.2 s/.test(body), 'alt: fresh');
    check(body.indexOf('No altitude') < body.indexOf('No answer'), 'alt: newest first');
    await click('save');
    a = await answer(9);
    eq(Object.keys(a).sort().join(), 'settings,v', 'alt: unchanged, not in the answer');
    await open('alt');
    await click('alt_on');
    await click('save');
    a = await answer(10);
    eq(a.alt_on, false, 'alt: turned off in the answer');
    // With the app's API: Record now puts its try first.
    await open('alt', 'api=noplugin');
    check(await shown('alt_now') !== 'none', 'alt: Record now shown');
    check(await shown('alt_perm') !== 'none', 'alt: the permission also comes on Record now');
    await click('alt_now');
    await sleep(300);
    eq(await text('alt_status'), 'Done: the first try below.', 'alt: Record now done');
    check(/^\d+ \w{3} \d\d:\d\d · Record now512 m · position ±20 m · 1\.8 s$/.test(
      await js('document.querySelector("#alt_log .al").textContent')), 'alt: Record now try first');
    await shot('page-alt-now.png');
    var altCalls = (await js('window.__calls')).filter(function (x) { return x.target === 'pkjs'; });
    eq(altCalls.map(function (x) { return x.msg.type; }).join(), 'alt_now', 'alt: the phone script asked');
    await click('save');
    a = await answer(11);
    eq(Object.keys(a).sort().join(), 'settings,v', 'alt: nothing else in the answer');
    c.close();
    browser.close();
  } finally {
    chrome.kill();
    srv.server.close();
    await sleep(200);
    fs.rmSync(profile, { recursive: true, force: true });
    fs.rmSync(downloads, { recursive: true, force: true });
  }
  console.log('page: ' + checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
}

main().catch(function (e) { console.log('FAIL ' + e.stack); process.exit(1); });
