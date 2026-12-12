// altitude.js: Record altitude (DESIGN.md §9.4, D-120): the phone's altitude at each launch.
//
// Altitude raises resting heart rate (brief §3.17), and the watch cannot measure it. Off by
// default. When it is on, every start of the phone script (each launch of Baseline on the
// watch, the daily save at 23:55 included) asks the Pebble app for this phone's position
// before it says HELLO, and keeps one try: when, what started it, how long the position took,
// the altitude and the position's accuracy in whole metres, whether the position was fresh,
// or the error. Never the coordinates. The tries are kept for good, one key per month, and
// export.js puts them into the export.
//
// Why HELLO waits: the phone script stops when the watch app exits, and the daily save exits
// as soon as its sync is done. The watch waits 15 s for HELLO (§7.11); a try takes at most WAIT.
//
// What the Pebble app does (coredevices/mobileapp, 12 Dec 2026): it keeps the last position it
// had and gives it at once to each new request, without its age, so getCurrentPosition returns
// only that one. watchPosition gives it too, then goes on with positions from the phone. So a
// first answer within CACHED_MS is the kept position, and only a later one counts as fresh. The
// app passes the altitude on unchecked (a position without one gives exactly 0, kept here as
// none) and passes no vertical accuracy: the horizontal accuracy is the only margin of error.
//
// In a launch (§3): step 3, on the phone: index.js takes a try on 'ready', before HELLO, and
// when the settings page asks for one.
// Spec: §9.1, §9.4; D-120; S21.

var exporter = require('./export');

var WAIT = 10000;     // a try ends after this long (ms)
var CACHED_MS = 300;  // a first answer within this long is the Pebble app's kept position
var GOOD_M = 50;      // a fresh position this accurate, with an altitude, ends the try at once
var RECENT = 10;      // the tries the settings page shows

function isNum(v) { return typeof v === 'number' && isFinite(v); }
function whole(v) { return isNum(v) ? Math.round(v) : null; }

// The stored switch and the months that have tries: { on, months }. Anything else is
// dropped, the altitude test's tries ('log') included.
function clean(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return { on: false, months: [] };
  var months = Array.isArray(v.months) ? v.months.filter(function (m, i, all) {
    return typeof m === 'string' && /^\d{4}-\d{2}$/.test(m) && all.indexOf(m) === i;
  }).sort() : [];
  return { on: v.on === true, months: months };
}

// Whether position a is better than b: one with an altitude first, then the more accurate.
function better(a, b) {
  if (!b) return true;
  if ((a.alt === null) !== (b.alt === null)) return a.alt !== null;
  return (a.acc === null ? Infinity : a.acc) < (b.acc === null ? Infinity : b.acc);
}

// raw: the stored 'alt' value, parsed; get(key): localStorage.getItem; keep(key, value): stores
// the value as JSON and counts its size; geo: navigator.geolocation or null; later(fn, ms):
// setTimeout; now(): Date.now().
function create(raw, get, keep, geo, later, now) {
  var st = clean(raw);
  if (raw && typeof raw === 'object' && raw.log !== undefined) keep('alt', st);  // the test's tries go

  function add(e) {
    var month = exporter.altMonth(e.t), list = exporter.altTries(get, month);
    list.push(e);
    keep('a:' + month, list);
    if (st.months.indexOf(month) < 0) {
      st.months.push(month);
      st.months.sort();
      keep('alt', st);
    }
  }

  // Watches the position until a fresh, accurate one comes or WAIT is over, keeps the try,
  // then calls done(entry), exactly once.
  function take(src, done) {
    var t0 = now(), over = false, id = null, answers = 0, kept = null, fresh = null, err = null;
    function finish() {
      if (over) return;
      over = true;
      if (id !== null) { try { geo.clearWatch(id); } catch (x) { /* nothing to stop */ } }
      var p = fresh || kept;
      var e = { t: t0, src: src, ms: p ? p.ms : now() - t0, alt: p ? p.alt : null, acc: p ? p.acc : null,
                fresh: fresh !== null, err: p ? null : err || 'no answer' };
      try { add(e); } catch (x) { /* not kept; the sync goes on all the same */ }
      done(e);
    }
    function onPosition(pos) {
      if (over) return;
      var c = (pos && pos.coords) || {}, ms = now() - t0;
      var f = { ms: ms, alt: c.altitude === 0 ? null : whole(c.altitude), acc: whole(c.accuracy) };
      if (answers++ === 0 && ms < CACHED_MS) { kept = f; return; }
      if (better(f, fresh)) fresh = f;
      if (fresh.alt !== null && fresh.acc !== null && fresh.acc <= GOOD_M) finish();
    }
    function onError(er) {
      if (over) return;
      answers++;
      err = String((er && er.message) || 'error').slice(0, 80);
      if (/permission|denied/i.test(err)) finish();  // no position will come
    }
    later(finish, WAIT);
    if (!geo || typeof geo.watchPosition !== 'function') {
      err = 'no geolocation';
      finish();
      return;
    }
    try {
      var w = geo.watchPosition(onPosition, onError, { enableHighAccuracy: true, maximumAge: 0, timeout: WAIT });
      if (!over) id = w;
      else { try { geo.clearWatch(w); } catch (x) { /* nothing to stop */ } }
    } catch (x) {
      err = String((x && x.message) || x).slice(0, 80);
      finish();
    }
  }

  // The last RECENT tries, newest first.
  function recent() {
    var out = [];
    for (var i = st.months.length - 1; i >= 0 && out.length < RECENT; i--) {
      var list = exporter.altTries(get, st.months[i]);
      for (var j = list.length - 1; j >= 0 && out.length < RECENT; j--) out.push(list[j]);
    }
    return out;
  }

  return {
    on: function () { return st.on; },
    setOn: function (on) { st.on = on === true; keep('alt', st); },
    take: take,
    page: function () { return { on: st.on, recent: recent() }; },  // for the settings page
  };
}

// For the phone log: no altitude (D-103's rule for health values, applied here).
function describe(e) {
  if (e.err) return e.err + ' after ' + e.ms + ' ms';
  return (e.fresh ? 'a fresh position after ' + e.ms + ' ms'
                  : 'no fresh position in ' + WAIT + ' ms; kept the Pebble app\'s last known one') +
         (e.alt === null ? ', without an altitude' : '');
}

module.exports = {
  clean: clean, create: create, describe: describe,
  WAIT: WAIT, CACHED_MS: CACHED_MS, GOOD_M: GOOD_M, RECENT: RECENT,
};
