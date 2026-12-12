// settings_page.js: the phone settings page (DESIGN.md §8, §9.2, §9.3).
//
// One self-contained HTML page (inline CSS and script, no network), opened
// with Pebble.openURL() as a data: URL. It carries the export files (built by
// export.js) and saves them from the page (D-44). Closing it with a button
// returns one JSON answer to pebblejs://close# (or to the emulator's
// return_to address); index.js receives it in 'webviewclosed':
//   { v: 2, settings, saved?: { csv?, archive?: part, full? }, alt_on? }
// Saving in a folder goes through the phone plugin (§9.3), which tells index.js itself.
// Record altitude (§9.4) sends alt_on only when its switch changed; Record now asks
// index.js directly.
//
// In a launch (§3): only when the user opens the app's settings in the Pebble
// app; index.js builds the page.
// Spec: §8, §9.2, §9.3, §9.4; D-43, D-44, D-78, D-86, D-120.

var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var ZONE_MIN = 1000, ZONE_MAX = 30000;  // as the watch accepts (sync_pack.h)
// The settings a new watch starts with (model.c settings_defaults, §8): what Restore defaults
// puts on the page, and what index.js takes for a stored value that is missing or not valid.
var DEFAULTS = { trends_only: false, paused: false, zone_fixed: false, zone_low: 7000, zone_high: 8000,
                 age60: false, hide_nights: false, rhr_note: false };

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function esc(s) {
  return String(s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}

// 12345 → "12,345"
function num(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }


// "2026-12-03" → { d: 3, m: 11, y: 2026 }
function parts(iso) {
  return { d: +iso.slice(8, 10), m: +iso.slice(5, 7) - 1, y: +iso.slice(0, 4) };
}

// The days stored: "3 Dec 2026", "3–9 Dec 2026", "28 Nov – 9 Dec 2026", "30 Dec 2025 – 2 Jan 2026".
function dateRange(first, last) {
  var a = parts(first), b = parts(last);
  var tail = b.d + ' ' + MONTHS[b.m] + ' ' + b.y;
  if (first === last) return tail;
  if (a.y !== b.y) return a.d + ' ' + MONTHS[a.m] + ' ' + a.y + ' – ' + tail;
  if (a.m !== b.m) return a.d + ' ' + MONTHS[a.m] + ' – ' + tail;
  return a.d + '–' + tail;
}

function dayOf(ms) {
  var t = new Date(ms);
  return t.getDate() + ' ' + MONTHS[t.getMonth()] + ' ' + t.getFullYear();
}

// A moment in the phone's local time: "Today 04:01", "Yesterday 21:30", "3 Dec 2026, 10:00".
function syncTime(ms, now) {
  if (!ms) return 'Not yet';
  var t = new Date(ms), n = new Date(now);
  var clock = pad2(t.getHours()) + ':' + pad2(t.getMinutes());
  var day = function (d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  var diff = Math.round((day(n) - day(t)) / 86400000);
  if (diff === 0) return 'Today ' + clock;
  if (diff === 1) return 'Yesterday ' + clock;
  return dayOf(ms) + ', ' + clock;
}

var CSS = [
  ':root{color-scheme:light}',
  '*{box-sizing:border-box}',
  'body{margin:0;background:#F2F2F7;color:#141414;font-family:-apple-system,system-ui,"Segoe UI",Roboto,sans-serif;-webkit-text-size-adjust:100%}',
  'main{max-width:480px;margin:0 auto;padding:20px 16px 32px;display:flex;flex-direction:column;gap:16px}',
  'h1{margin:0;font-size:28px;line-height:34px;font-weight:600}',
  '.sub{font-size:15px;line-height:20px;color:#6C6C70}',
  '.lb{margin:0 0 8px 4px;font-size:13px;line-height:16px;font-weight:600;color:#6C6C70;text-transform:uppercase;letter-spacing:.04em}',
  '.cd{background:#FFFFFF;border-radius:14px;overflow:hidden}',
  '.pad{padding:12px;display:flex;flex-direction:column;gap:10px}',
  '.rw{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:52px;padding:0 16px;font-size:16px}',
  '.sep{border-top:1px solid #E5E5EA}',
  '.hp{margin:0;padding:0 16px 12px;font-size:13px;line-height:18px;color:#6C6C70}',
  '.sm{margin:0;font-size:13px;line-height:18px;color:#6C6C70}',
  '.val{color:#6C6C70;text-align:right;padding:6px 0}',
  '.k{flex:none}',
  'input.sw{-webkit-appearance:none;appearance:none;width:51px;height:31px;border-radius:16px;background:#D1D1D6;position:relative;margin:0;flex:none;transition:background .2s}',
  'input.sw::after{content:"";position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#FFFFFF;box-shadow:0 1px 3px rgba(0,0,0,.3);transition:left .2s}',
  'input.sw:checked{background:#0A7A3E}',
  'input.sw:checked::after{left:22px}',
  '.sg{display:flex;background:#E3E3E8;border-radius:9px;padding:2px;gap:2px;flex:none}',
  '.sg button{border:0;background:transparent;border-radius:7px;padding:7px 14px;font:inherit;font-size:14px;color:#141414}',
  '.sg button.on{background:#FFFFFF;box-shadow:0 1px 2px rgba(0,0,0,.15)}',
  '.fld{font:inherit;font-size:16px;border:0;background:#F2F2F7;border-radius:8px;padding:6px 10px;color:#141414}',
  '.fld:disabled{color:#AEAEB2}',
  'input.n{width:84px;text-align:right}',
  '.note{margin:12px 12px 0;padding:10px 12px;border-radius:10px;background:#FFF4E0;color:#6B4100;font-size:13px;line-height:18px}',
  '.err{margin:0;padding:0 16px 12px;font-size:13px;line-height:18px;color:#B3261E}',
  '.b1,.b2{border-radius:12px;font:inherit;font-size:16px;font-weight:600;width:100%}',
  '.b1{border:0;padding:15px;color:#FFFFFF;background:#0A7A3E}',
  '.b2{border:1.5px solid #0A7A3E;padding:14px;color:#0A7A3E;background:#FFFFFF}',
  '.lk{border:0;background:transparent;font:inherit;font-size:15px;color:#0A7A3E;padding:0;text-align:left}',
  '.rb{border:0;background:transparent;font:inherit;font-size:16px;color:#0A7A3E;width:100%;text-align:left}',
  'textarea{width:100%;height:160px;font:12px/1.4 ui-monospace,Menlo,monospace;border:1px solid #E5E5EA;border-radius:8px;padding:8px}',
  'summary{list-style:none;cursor:pointer}',
  'summary::-webkit-details-marker{display:none}',
  'summary::after{content:"›";color:#AEAEB2;font-size:22px;transition:transform .2s}',
  'details[open] summary::after{transform:rotate(90deg)}',
  '.about p{margin:0 0 10px;font-size:15px;line-height:21px}',
  '.save{border:0;border-radius:12px;padding:15px;font:inherit;font-size:17px;font-weight:600;color:#FFFFFF;background:#141414;width:100%}',
  '.al{font-size:15px;line-height:20px}',
  '.al+.al{border-top:1px solid #E5E5EA;padding-top:8px}',
].join('\n');

function sw(id, label, on, help, first) {
  return '<label class="rw' + (first ? '' : ' sep') + '"><span>' + label + '</span>' +
         '<input class="sw" type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + '></label>' +
         (help ? '<p class="hp">' + help + '</p>' : '');
}

function seg(id, options, value) {
  var out = '<div class="sg" id="' + id + '">';
  for (var i = 0; i < options.length; i++) {
    out += '<button type="button" data-v="' + i + '"' + (i === value ? ' class="on"' : '') + '>' +
           options[i] + '</button>';
  }
  return out + '</div>';
}

function section(label, body) {
  return '<section><p class="lb">' + label + '</p><div class="cd">' + body + '</div></section>';
}

function hide(cond) { return cond ? ' style="display:none"' : ''; }

// One altitude try (altitude.js), newest first on the page. Used both here and in the
// page's script, so it needs nothing from outside.
function altRow(e) {
  var M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function p2(n) { return n < 10 ? '0' + n : '' + n; }
  function x(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  var d = new Date(e.t);
  var when = d.getDate() + ' ' + M[d.getMonth()] + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  var src = e.src === 'now' ? 'Record now' : e.src === 'on' ? 'Turned on' : 'Baseline started';
  var wait = Math.round(e.ms / 100) / 10 + ' s';
  var what = e.err === 'no answer' ? 'No answer · ' + wait : e.err ? 'Error: ' + x(e.err) + ' · ' + wait
           : (e.alt === null ? 'No altitude' : e.alt + ' m') + (e.acc === null ? '' : ' · position ±' + e.acc + ' m') +
             (e.fresh ? ' · ' + wait : ' · not fresh: the Pebble app’s last known position');
  return '<div class="al"><div>' + when + ' · ' + src + '</div><div class="sm">' + what + '</div></div>';
}

function altSection(st) {
  var a = st.alt || { on: false, recent: [] }, rows = '';
  for (var i = 0; i < a.recent.length; i++) rows += altRow(a.recent[i]);
  return section('Altitude',
    sw('alt_on', 'Record altitude', a.on,
       'Altitude raises resting heart rate, and the watch can’t measure it. Each time Baseline opens on the ' +
       'watch, the nightly save included, this phone asks the Pebble app for its position and keeps the ' +
       'altitude and how accurate the position was: never where you were. They stay on this phone and go ' +
       'into the export, next to each night’s resting heart rate. ' +
       'The Pebble app asks for your permission to use your location the first time: when you save with ' +
       'this turned on<span id="alt_perm" style="display:none">, or when you tap Record now</span>. ' +
       'While it is on, each sync starts up to 10 seconds later.', true) +
    '<div class="pad sep">' +
      '<button type="button" class="b2" id="alt_now" style="display:none">Record now</button>' +
      '<p class="sm" id="alt_status" style="display:none" aria-live="polite"></p>' +
      '<div class="pad" id="alt_log" style="padding:0;gap:8px">' + (rows || '<p class="sm">No altitudes yet.</p>') + '</div>' +
    '</div>');
}

// The watch's texts (src/c/text.c: jdv_about_text, jdv_accuracy_text), for the phone.
var ABOUT = [
  'Four things that matter for your health over the years, each compared with your personal baseline.',
  '<b>Steps:</b> a weekly average and a zone that adapts to you. Wrist step counts can be about 10% off, ' +
    'more when you push a pram or carry bags. Most of the benefit comes from moving out of the very low ' +
    'range, not from chasing 12k or more.',
  '<b>Sleep:</b> how long, and how regular. Wrist trackers overestimate sleep and miss time awake, especially ' +
    'on restless nights. This shows timing and trends, not sleep quality. Deep sleep isn’t shown: the ' +
    'wrist can’t measure it reliably.',
  '<b>Resting heart rate:</b> from your lowest heart rates during sleep, so it is lower than a resting ' +
    'heart rate taken at a clinic. Compare it with your own trend, not with charts online.',
  '<b>Still time:</b> long spells of sitting still, estimated from wrist movement. Typing can look ' +
    'active, and pushing a trolley can look still. A long still spell is context, not a goal.',
  'No scores, no streaks, no alerts. The watch rounds values because wrist sensors only give estimates; exports ' +
    'keep the exact values.',
];

// The script that runs in the page. It is serialized with toString(), so it uses only
// its argument and the browser (ES5 syntax and Promises: older web views).
function pageMain(cfg) {
  var $ = function (id) { return document.getElementById(id); };
  var fixed = cfg.values.zone_fixed, age60 = cfg.values.age60;
  var saved = {};

  function show(id, on) { var e = $(id); if (e) e.style.display = on ? '' : 'none'; }
  function seg(id, v) {
    var b = $(id).getElementsByTagName('button');
    for (var i = 0; i < b.length; i++) b[i].className = b[i].getAttribute('data-v') === String(v) ? 'on' : '';
  }
  function update() {
    seg('zone_mode', fixed ? 1 : 0);
    seg('age', age60 ? 1 : 0);
    show('zone_help_a', !fixed);
    show('zone_help_f', fixed);
    show('fixed_row', fixed);
    $('cap').textContent = age60 ? '8,000' : '10,000';
  }
  function pick(id, fn) {
    $(id).onclick = function (e) {
      var v = e.target.getAttribute('data-v');
      if (v !== null) { fn(+v); update(); }
    };
  }
  pick('zone_mode', function (v) { fixed = v === 1; show('zone_err', false); });
  pick('age', function (v) { age60 = v === 1; });

  // Restore defaults: the controls only; like any change, it goes to the watch with Save settings.
  function setControls(v) {
    var sws = ['trends_only', 'paused', 'hide_nights', 'rhr_note'];
    for (var i = 0; i < sws.length; i++) $(sws[i]).checked = v[sws[i]];
    fixed = v.zone_fixed;
    age60 = v.age60;
    $('zone_low').value = v.zone_low;
    $('zone_high').value = v.zone_high;
    show('zone_err', false);
    update();
  }
  $('restore').onclick = function () {
    setControls(cfg.defaults);
    $('restore_help').textContent = 'Defaults restored. Tap Save settings to send them to the watch.';
  };

  function readSettings() {
    var lo = parseInt($('zone_low').value, 10), hi = parseInt($('zone_high').value, 10);
    var ok = lo >= cfg.zmin && hi <= cfg.zmax && lo < hi;
    if (fixed && !ok) { show('zone_err', true); $('zone_low').focus(); return null; }
    return {
      trends_only: $('trends_only').checked, paused: $('paused').checked, zone_fixed: fixed,
      zone_low: ok ? lo : cfg.values.zone_low, zone_high: ok ? hi : cfg.values.zone_high, age60: age60,
      hide_nights: $('hide_nights').checked, rhr_note: $('rhr_note').checked,
    };
  }

  // Every button that closes the page sends the whole answer.
  function close(extra) {
    var v = readSettings();
    if (!v) return;
    var r = { v: 2, settings: v };
    if (saved.csv || saved.archive) r.saved = saved;
    if ($('alt_on') && $('alt_on').checked !== cfg.altOn) r.alt_on = $('alt_on').checked;
    for (var k in extra) r[k] = extra[k];
    var m = /[?&]return_to=([^&]*)/.exec(location.search);
    location.href = (m ? decodeURIComponent(m[1]) : 'pebblejs://close#') + encodeURIComponent(JSON.stringify(r));
  }
  $('save').onclick = function () { close({}); };

  // ---------------------------------------------------------- saving a file (D-44)
  function fileOf(name, text, type) {
    try { return new File([text], name, { type: type }); } catch (e) { return null; }
  }
  function canShareFiles(f) {
    try { return !!(f && navigator.share && navigator.canShare && navigator.canShare({ files: [f] })); } catch (e) { return false; }
  }
  function copyOld(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    if (!ok) throw new Error('copy failed');
    return 'copied (older method)';
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return 'copied'; },
                                                      function () { return copyOld(text); });
    }
    return new Promise(function (ok) { ok(copyOld(text)); });
  }
  // Share as a file, else copy. Resolves with 'shared' or 'copied…'. No download: in the Pebble
  // app on the iPhone it shows the file in the page with no way to save it (S1, D-86). In that
  // app the page cannot share files either (not a secure context): there it copies.
  function saveFile(name, text, type) {
    var f = fileOf(name, text, type);
    if (canShareFiles(f)) {
      return navigator.share({ files: [f] }).then(function () { return 'shared'; }, function (e) {
        if (e && e.name === 'AbortError') throw e;  // cancelled in the share sheet
        return copyText(text);
      });
    }
    return copyText(text);
  }

  function csvText() { return JSON.parse($('csv_data').textContent); }
  function status(msg) { $('exp_status').textContent = msg; show('exp_status', true); }
  function mark(kind) { if (kind === 'csv') saved.csv = true; else saved.archive = cfg.part; }
  function after(kind) {
    if (kind !== 'archive') return '';
    if (cfg.part.index < cfg.part.count) {
      return ' Tap Save settings below, then open this page again for part ' + (cfg.part.index + 1) + '.';
    }
    return ' Tap Save settings below to mark it as saved.';
  }
  function exportFile(kind) {
    var csv = kind === 'csv';
    var f = { name: csv ? cfg.csvName : cfg.archiveName,
              text: csv ? csvText() : $('archive_data').textContent,
              type: csv ? 'text/csv' : 'application/json' };
    saveFile(f.name, f.text, f.type).then(function (how) {
      mark(kind);
      if (how === 'shared') status('Saved ' + f.name + '.' + after(kind));
      else status('Copied ' + f.name + ' to the clipboard: paste it into a note or a file.' + after(kind));
    }, function (e) {
      if (e && e.name === 'AbortError') { status('Not saved.'); return; }
      status('Could not save or copy the file (' + ((e && (e.name || e.message)) || e) + ').' +
             (kind === 'csv' ? ' Use Show summary as text.' : ''));
    });
  }
  if ($('exp_csv')) {
    if (!canShareFiles(fileOf('x.txt', 'x', 'text/plain'))) {  // the buttons copy: say so on them
      show('exp_web_note', true);
      $('exp_csv').textContent = $('exp_csv').textContent.replace(/^Save/, 'Copy');
      if ($('exp_json')) $('exp_json').textContent = $('exp_json').textContent.replace(/^Save/, 'Copy');
    }
    $('exp_csv').onclick = function () { exportFile('csv'); };
    if ($('exp_json')) $('exp_json').onclick = function () { exportFile('archive'); };
    $('exp_text').onclick = function () {
      var ta = $('csv_text');
      ta.value = csvText();
      show('csv_text', true);
      ta.focus();
      ta.select();
    };
  }

  // ---------------------------------------------------------- a folder, through the plugin (D-86)
  // The Pebble app (2.0+) gives settings pages a Pebble object: messages to this app's phone
  // script ('pkjs') and plugin ('plugin'), and a folder picker for the plugin.
  var PB = window.Pebble, folderName = null, busy = false;
  var hasBridge = !!(PB && typeof PB.sendMessage === 'function' && typeof PB.showDirectoryPicker === 'function');
  var pluginReady = false;
  function setFolder(name) {
    folderName = name || null;
    $('exp_folder').textContent = folderName || 'Not chosen';
    show('exp_pick', !!folderName);
  }
  function onReady(target) {
    if (target !== 'plugin' || pluginReady) return;
    pluginReady = true;
    if (!$('exp_fs')) return;
    show('exp_fs', true);
    show('exp_web', false);
    setFolder(null);
    PB.sendMessage('plugin', { type: 'status' }).then(function (r) { if (r && !r.error) setFolder(r.folder); },
                                                       function () {});
  }
  function sizeOf(n) { return n >= 1e6 ? Math.round(n / 1e5) / 10 + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB'; }
  function folderError(e) {
    if (e && e.name === 'AbortError') return 'No folder chosen.';
    if (e && e.name === 'NotAllowedError') {
      return 'Baseline isn’t allowed to save files: allow “Write files” on its page in the Pebble app, then try again.';
    }
    return 'Could not use that folder (' + ((e && (e.message || e.name)) || e) + ').';
  }
  function pickFolder() {
    return PB.showDirectoryPicker({ mode: 'readwrite' }).then(function (h) {
      return PB.sendMessage('plugin', { type: 'folder', id: h.id, name: h.name }).then(function (r) {
        if (!r || r.error) throw new Error((r && r.error) || 'no answer');
        setFolder(h.name);
        return h.name;
      });
    });
  }
  function saveInFolder() {
    if (busy) return;
    busy = true;
    $('exp_save').disabled = true;
    (folderName ? Promise.resolve(folderName) : pickFolder()).then(function () {
      status('Saving…');
      return PB.sendMessage('plugin', { type: 'export', now: Date.now() });
    }).then(function (r) {
      if (!r || r.error) {
        var gone = r && (r.code === 'NotAllowedError' || r.code === 'NotFoundError' || r.code === 'NoFolder');
        if (gone) setFolder(null);
        status(gone ? 'The folder can no longer be used. Tap Save again to choose one.'
                    : 'Could not save (' + ((r && r.error) || 'no answer') + ').');
        return;
      }
      saved.csv = true;
      saved.full = true;
      if ($('last_full')) $('last_full').textContent = 'Today';
      PB.sendMessage('pkjs', { type: 'saved', saved: { csv: true, full: true } }).then(null, function () {});
      var names = [];
      for (var i = 0; i < r.files.length; i++) names.push(r.files[i].name + ' (' + sizeOf(r.files[i].chars) + ')');
      status('Saved ' + names.join(' and ') + ' in “' + r.folder + '”.');
    }, function (e) {
      status(folderError(e));
    }).then(function () {
      busy = false;
      $('exp_save').disabled = false;
    });
  }
  if ($('exp_save')) {
    $('exp_save').onclick = saveInFolder;
    $('exp_pick').onclick = function () {
      pickFolder().then(function (n) { status('Files will be saved in “' + n + '”.'); },
                        function (e) { status(folderError(e)); });
    };
  }

  // ---------------------------------------------------------- Record altitude (§9.4, D-120)
  // Record now asks index.js, which answers once the try is over (at most 10 s).
  function altStatus(msg) { $('alt_status').textContent = msg; show('alt_status', true); }
  if ($('alt_now') && PB && typeof PB.sendMessage === 'function') {
    show('alt_now', true);
    show('alt_perm', true);
    $('alt_now').onclick = function () {
      $('alt_now').disabled = true;
      altStatus('Asking the Pebble app for this phone’s position (up to 10 seconds)…');
      var timer;
      var wait = new Promise(function (ok) { timer = setTimeout(function () { ok(null); }, 20000); });
      Promise.race([PB.sendMessage('pkjs', { type: 'alt_now' }), wait]).then(function (r) {
        clearTimeout(timer);
        if (!r || !r.entry) {
          altStatus('No answer from Baseline on this phone (' + ((r && r.error) || 'no reply') + ').');
          return;
        }
        var log = $('alt_log');
        if (!log.querySelector('.al')) log.innerHTML = '';
        log.insertAdjacentHTML('afterbegin', altRow(r.entry));
        altStatus(r.entry.err ? 'No position: see the first try below.'
                  : r.entry.fresh ? 'Done: the first try below.' : 'No fresh position: see the first try below.');
      }, function (e) {
        clearTimeout(timer);
        altStatus('Could not ask (' + ((e && (e.message || e.name)) || e) + ').');
      }).then(function () { $('alt_now').disabled = false; });
    };
  }

  // The plugin may start after the page: listen for it as well.
  if (hasBridge) {
    if (PB.readyTargets) PB.readyTargets().forEach(onReady);
    if (PB.addEventListener) PB.addEventListener('ready', function (e) { onReady(e && e.target); });
  }
  update();
}

function dataSection(st) {
  var out = '';
  if (!st.watch_seen) {
    out += '<div class="note">Nothing from the watch yet. Open Baseline on the watch with this phone nearby.</div>';
  } else if (st.demo) {
    out += '<div class="note">The watch shows demo data, which is not sent to this phone. To send your own data, ' +
           'choose “Data: This watch” in the app’s menu on the watch (hold Select).</div>';
  }
  if (st.full) {
    out += '<div class="note">The space for this app on the phone is full. New minute data now stays on the ' +
           'watch, for up to 45 days.</div>';
  }
  var space = num(st.chars) + ' characters';
  var ex = st.export || {}, part = st.archive && st.archive.part;
  var archived = part && part.index > 1 ? (part.index - 1) + ' of ' + part.count + ' parts saved'
               : ex.last_full ? dayOf(ex.last_full) : 'Not yet';
  out += '<div class="rw"><span class="k">' + num(st.days) + (st.days === 1 ? ' day' : ' days') +
         ' stored</span><span class="val">' + (st.days ? esc(dateRange(st.first, st.last)) : '') + '</span></div>' +
         '<div class="rw sep"><span class="k">Space used</span><span class="val">' + space + '</span></div>' +
         '<div class="rw sep"><span class="k">Last sync</span><span class="val">' + esc(syncTime(st.last_sync, st.now)) + '</span></div>' +
         '<p class="hp" id="daily_save">Every day at 23:55 Baseline opens on the watch for a moment to save the day, ' +
         'and sends it here when this phone is in reach. Opening Baseline sends it too.</p>' +
         '<div class="rw sep"><span class="k">Last full archive</span><span class="val" id="last_full">' + archived +
         '</span></div>';
  return out;
}

function exportSection(st) {
  if (!st.csv) {
    return section('Export', '<div class="pad"><p class="sm">' + (st.export_failed
      ? 'The export could not be prepared. Your data is still on this phone.'
      : st.too_big ? 'Your data has grown too big to export from this page.' : 'Nothing to export yet.') +
      '</p></div>');
  }
  var json = '';
  if (st.archive) {
    var p = st.archive.part;
    json = '<button type="button" class="b2" id="exp_json">Save full archive (JSON)' +
           (p.count > 1 ? ' · part ' + p.index + ' of ' + p.count : '') + '</button>' +
           (p.count > 1 ? '<p class="sm">The archive is too big for one file. After saving part ' + p.index +
                          ', tap the settings gear again for part ' + Math.min(p.index + 1, p.count) + '.</p>' : '');
  } else if (st.too_big) {
    json = '<p class="sm">The full archive has grown too big for this page. The summary still works.</p>';
  }
  // A folder through the phone plugin (D-86), shown once the plugin answers; else the page's own ways.
  return section('Export', '<div class="pad">' +
    '<div id="exp_fs" class="pad" style="display:none;padding:0">' +
      '<div class="rw" style="padding:0;min-height:40px"><span class="k">Folder</span>' +
        '<span class="val" id="exp_folder">Not chosen</span></div>' +
      '<button type="button" class="b1" id="exp_save">Save summary and archive</button>' +
      '<button type="button" class="lk" id="exp_pick">Choose another folder</button></div>' +
    '<div id="exp_web" class="pad" style="padding:0">' +
      '<p class="sm" id="exp_web_note" style="display:none">The Pebble app cannot save files from this page: ' +
        'copy them instead, and paste them into a note or a file.</p>' +
      '<button type="button" class="b1" id="exp_csv">Save summary (CSV)</button>' + json + '</div>' +
    '<p class="sm" id="exp_status" style="display:none" aria-live="polite"></p>' +
    '<button type="button" class="lk" id="exp_text">Show summary as text</button>' +
    '<textarea id="csv_text" readonly style="display:none"></textarea></div>');
}

function aboutSection() {
  return '<section><div class="cd"><details><summary class="rw"><span>About these metrics</span></summary>' +
         '<div class="hp about"><p>' + ABOUT.join('</p><p>') + '</p></div></details></div></section>';
}

// st: { values (the settings), pending, watch_seen, demo, days, first, last, chars, full,
//       last_sync (ms), now (ms), csv: { name, text }, archive: { name, text, part }, too_big,
//       export_failed (building the files threw, F-12),
//       export: { last_full, last_csv } }
function html(st) {
  var v = st.values;
  var notes = '';
  if (st.pending) notes += '<div class="note">Your latest changes will reach the watch the next time you open Baseline on it.</div>';

  var zoneHelpA = 'Sits just above a typical day of your last 10 days, so it stays within reach and rises as you do. ' +
                  'Never rises above ' +
                  '<span id="cap">' + (v.age60 ? '8,000' : '10,000') + '</span>.';
  var zoneHelpF = 'The same zone every day. A day counts once it reaches the lower number.';

  var body =
    '<header><h1>Baseline</h1><div class="sub">Settings for your Pebble Time 2</div></header>' +
    notes +
    section('Display',
      sw('trends_only', 'Trends only', v.trends_only,
         'Shows how you compare with your baseline instead of numbers, on every watch screen. Exports keep exact values.', true) +
      sw('paused', 'Pause insights', v.paused, 'Hides insights on the watch; data is still saved.')) +
    section('Steps target',
      '<div class="rw"><span>Target zone</span>' + seg('zone_mode', ['Adaptive', 'Fixed'], v.zone_fixed ? 1 : 0) + '</div>' +
      '<p class="hp" id="zone_help_a"' + hide(v.zone_fixed) + '>' + zoneHelpA + '</p>' +
      '<p class="hp" id="zone_help_f"' + hide(!v.zone_fixed) + '>' + zoneHelpF + '</p>' +
      '<div class="rw" id="fixed_row"' + hide(!v.zone_fixed) + '><span>Steps</span><span>' +
        '<input class="fld n" id="zone_low" type="number" inputmode="numeric" min="' + ZONE_MIN + '" max="' + ZONE_MAX +
        '" step="100" value="' + v.zone_low + '" aria-label="Lowest"> – ' +
        '<input class="fld n" id="zone_high" type="number" inputmode="numeric" min="' + ZONE_MIN + '" max="' + ZONE_MAX +
        '" step="100" value="' + v.zone_high + '" aria-label="Highest"></span></div>' +
      '<p class="err" id="zone_err" style="display:none">Choose a lower and a higher number between ' +
        num(ZONE_MIN) + ' and ' + num(ZONE_MAX) + '.</p>' +
      '<div class="rw sep"><span>Age group</span>' + seg('age', ['Under 60', '60+'], v.age60 ? 1 : 0) + '</div>') +
    section('Sleep',
      sw('hide_nights', 'Hide individual nights', v.hide_nights, 'Weekly averages only, never last night alone.', true)) +
    section('Resting heart rate',
      sw('rhr_note', 'Note when higher than usual', v.rhr_note,
         'After 3 nights at 5+ bpm above your baseline. A line of text on the watch; no alerts.', true)) +
    '<section><div class="cd"><button type="button" class="rw rb" id="restore">Restore defaults</button>' +
      '<p class="hp" id="restore_help" aria-live="polite">Sets every setting above to its default. ' +
      'Nothing changes on the watch until you tap Save settings.</p></div></section>' +
    section('Data on this phone', dataSection(st)) +
    exportSection(st) +
    aboutSection() +
    altSection(st) +
    '<button type="button" class="save" id="save">Save settings</button>';

  var cfg = {
    values: v, defaults: DEFAULTS, zmin: ZONE_MIN, zmax: ZONE_MAX,
    csvName: st.csv ? st.csv.name : '', archiveName: st.archive ? st.archive.name : '',
    part: st.archive ? st.archive.part : null,
    altOn: !!(st.alt && st.alt.on),
  };
  // The CSV as a JSON string: HTML parsing would turn its CRLF line breaks into LF.
  var data = (st.csv ? '<script type="application/json" id="csv_data">' +
                       JSON.stringify(st.csv.text).replace(/</g, '\\u003c') + '</script>' : '') +
             (st.archive ? '<script type="application/json" id="archive_data">' +
                           st.archive.text.replace(/</g, '\\u003c') + '</script>' : '');
  return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">' +
         '<meta name="viewport" content="width=device-width,initial-scale=1">' +
         '<title>Baseline settings</title><style>' + CSS + '</style></head>' +
         '<body><main>' + body + '</main>' + data +
         '<script>var altRow = ' + altRow.toString() + ';\n' +
         '(' + pageMain.toString() + ')(' + JSON.stringify(cfg).replace(/</g, '\\u003c') + ');</script>' +
         '</body></html>';
}

// The page as a data: URL.
function url(st) {
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html(st));
}

module.exports = {
  html: html, url: url, dateRange: dateRange, syncTime: syncTime, altRow: altRow,
  ZONE_MIN: ZONE_MIN, ZONE_MAX: ZONE_MAX, DEFAULTS: DEFAULTS,
};
