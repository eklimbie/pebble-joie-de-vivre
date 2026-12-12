# DESIGN.md — Baseline (Pebble health app, v1)

| | |
|---|---|
| **Version** | 1.29, 12 December 2026. What changed and when: `git log -p DESIGN.md` (until v1.19 this file also had a revisions table, the decision log, the spikes and the status) |
| **Evidence base** | `docs/user/pebble-health-evidence-brief.md` v1.2. Section references like "brief §3.10" point there |
| **SDK checked** | Pebble SDK 4.44 docs (HealthService, Preferences, PebbleKit JS, Storage, Wakeup, Background Worker, AppMessage), 8 December 2026 |
| **Name** | "Baseline" (D-109). Code identifiers: project `baseline`, prefix `jdv` |
| **Mockup** | Canvas (private, claude.ai): https://claude.ai/artifact/VrZ7o2tojYXpWVbnEynYdZ. It shows the design of v1.2; §7 is the spec |

This is the spec: what the app does, as it is now. The decisions behind it are in [docs/decisions.md](docs/decisions.md) (D-numbers), what was measured on the watch and the phone in [docs/spikes.md](docs/spikes.md) (S-numbers), and where the build stands and what comes next in [docs/STATUS.md](docs/STATUS.md). For users, [docs/user/METRICS.md](docs/user/METRICS.md) explains §4 and §7 in plain words: what each value, word and message means and when it shows.

---

## 1. Goal and scope

Build a Pebble Time 2 watch app that shows **only the four core metrics** from the evidence brief, in a way that does not undermine mental health:

1. **Daily steps** with an adaptive personal target zone (brief §3.1, §6.1)
2. **Sleep duration** and **sleep regularity** (brief §3.9, §3.10)
3. **Resting heart rate** as a personal trend (brief §3.5)
4. **Sedentary time**: long uninterrupted still spells (brief §3.4)

The watch captures atomic data (per-minute records and activity sessions) and derived data (daily summaries, sleep/wake bitmaps), and syncs both to the phone. In v1 the phone side only **hosts settings** and **exports all data to a file**. It shows no charts.

**Out of scope for v1:** calories, sleep stages / "restful sleep" display, readiness scores, HR zones, cadence and MVPA views, light exposure, HRV, notifications and vibrations (including sedentary nudges), dark mode, any network access, phone-side charts or computation. See D-21, D-22, D-29, D-48.

## 2. Platform constraints (verified against SDK 4.44 docs, 8 Dec 2026)

| Constraint | Consequence for the design |
|---|---|
| Target is `emery` (Pebble Time 2): 200×228 px, 64 colours, HR sensor | One layout. The SDK docs name only the Time 2 as having an HR monitor |
| HealthService metrics: steps, active seconds, distance, sleep, restful sleep, resting/active kcal, HR (filtered and raw). Activities: sleep, restful sleep, walk, run, open workout | Enough for all four core metrics |
| `health_service_get_minute_history()` returns per-minute `steps`, `orientation`, `vmc`, `is_invalid`, `light`, `heart_rate_bpm`. Max records per call is not fixed; it may return fewer than requested | Ingest in a loop until caught up |
| OS retention of minute history is **not documented** | The app copies minute data into its own storage (D-07) and wakes daily at 23:55 (D-118) |
| Measured on the Time 2 (S4): one `health_service_get_minute_history()` call returns a whole day (1,440 records) in ≈ 280 ms; a call for a range without data ≈ 7 ms | Re-reading history on every launch costs ≈ 0.3 s per day (100 days ≈ 30 s), so the store (D-07) is required. The first-run backfill runs in the background with a progress screen |
| Measured on the Time 2 (probe v3): for a range without data the call returns the next stored records after the requested start, up to `max_records`, even past the requested end (asked for 1 Dec 12:00–13:00, got 3 Dec 12:23–13:23, the watch's oldest data). A call for today returned records up to the current minute (no lag; probe v2's empty last 45 minutes did not recur) | Ingest places every record by the `time_start` the call returns, drops records outside the day, and advances its cursor to the returned `time_end`, never to "now" (D-58) |
| Measured on the Time 2: AppMessage inbox and outbox maximum are 8,200 B; watch → phone throughput 6 KB/s with 226-B messages, 13 KB/s with 482 B, 21 KB/s with 994 B, 52 KB/s with 8,170 B, no retries | Sync fills each message up to the outbox maximum (D-64): 45 days of minutes (≈ 400 KB) in ≈ 8 s |
| Measured on the Time 2 and the emulator: for HR, `health_service_metric_accessible()` returns "not supported" (it checks whether a metric can be summed; HR is an instantaneous value); the averaged check (`HealthAggregationAvg`) returns "not supported" over today or last night and "available" only for "now"; `health_service_peek_current_value()` gives the current HR | The first-run check leaves HR out (it tests steps only); HR presence is read from the minute records (§7.9, D-57) |
| New in the API: `health_service_peek_hrv_ppi_ms()`, `health_service_set_hrv_sample_period()` | Out of scope for v1 (D-22). The evidence brief §0.1 says HRV is unavailable and needs an update |
| Persistent storage on Pebble 2 Duo / Time 2 / Round 2: 1 MB per app, 256 bytes per value. Call `persist_get_max_size()` at runtime | Room for ~45 days of minute data plus long derived history (§5) |
| Preferences API offers `preferred_result_display_duration()`, `preferred_content_size()` and `quiet_time_is_active()`; there is **no app-facing dark mode or theme setting**: SDK 4.44 has no `dark_mode_service` (a system dark mode is only a PebbleOS pull request) | No dark mode in v1 (D-48). Colours are theme tokens so it can be added later |
| `preferred_content_size()` returns the user's Text Size; emery offers Medium, Large (the default) and ExtraLarge. Apps cannot read the system's own font scale, and the largest app font is Gothic 28 (no 36) | A type scale per size, read once at launch; every layout from measured text (§7.13, D-90, D-91) |
| Measured on the emulator (v1.13): a Gothic line is as tall as the font size; capitals start 5, 7, 10 and 10 px below the top of the line at 14, 18, 24 and 28, and descenders reach 2, 3, 4 and 4 px below it | Text that ends at a clipping edge (a list cell, a layer) keeps room for its descenders (§7.13) |
| SDK 4.44 (app API 5.110) has touch: `app_touch_navigation_enable()`, and tap and swipe recognizers attached to a window. MenuLayer and ScrollLayer take touch through the system's touch bridge; a window's own recognizers get touches only with `window_set_touch_bridge_disabled(window, true)`. The emulator has no touch input (`emu-tap` is the accelerometer) | Touch on, with a tap recognizer on the paused and health-off screens (D-98); checked on the watch (S10) |
| SDK 4.44 has ScrollLayer paging (`scroll_layer_set_paging`) with a ContentIndicator, and system motion for window push and pop and for MenuLayer. It has no custom interpolation (`animation_set_custom_interpolation`) and no action-bar orientation API (`action_bar_layer_set_follows_orientation`) | Motion is the system's only (§7.12, D-94, D-96); no action bar, so Left-Handed Mode does not apply (D-97) |
| Datalogging cannot be received by PebbleKit JS | Sync uses AppMessage (D-35) |
| PebbleKit JS runs only while the watch app runs, one app at a time; a fresh context on each launch | Sync only happens while the app is open (user or wakeup launch) |
| On iOS, PebbleKit JS runs in JavaScriptCore: `XMLHttpRequest`, `localStorage`, `atob`/`btoa`, timers; no `fetch`, `Blob` or DOM. On Android it runs in a hidden WebView | Phone code must stick to that subset (D-42) |
| `localStorage` size limit is not documented | Storage warning needs a measured capacity (S2, D-41) |
| `Pebble.openURL()` is honoured only in response to `showConfiguration`, within 10 s. The page opens in a WebView inside the Pebble app; `data:` URLs are accepted. It returns data via `pebblejs://close#…` | Settings page is a generated `data:` URL; the export payload must be embedded in it (D-43, D-45) |
| `Pebble.appGlanceReload()` (JS) is not supported in the mobile app | App Glance is set from C (D-34) |
| Wakeups: max 8 per app; not within 30 s of now; not within 1 min of another app's wakeup. Launch detected via `launch_reason() == APP_LAUNCH_WAKEUP` | One daily wakeup, rescheduled each run (D-37) |
| Health data is only available while Pebble Health is enabled in the mobile app | First-run check and message (§7.9) |
| PebbleOS keeps one time zone, the current one, with its current and previous DST period (S19). `localtime()` reads any time in it, so after a flight last week reads in the new zone; `time_start_of_today()` uses the current offset, an hour off on a DST day after the change. Minute records and sessions are in UTC. `health_service_sum()` maps a range onto the OS's daily totals in the current zone and scales the partial days | The app keeps its own record of the UTC offset (the offset log) and takes every day from it (§4, D-111); the OS's day total only where the OS's day is the app's (§4.1, D-114) |
| SDK 4.44 builds `manifestVersion` 2. The Pebble app gives a version-2 app only what `usesPermissions` declares and lists it before install ("uses no permissions" when empty). The health guide asks for the `health` capability; newer SDKs (that stamp SDK 5.113) refuse to build a health app without `Health` in `usesPermissions`, and the watch can then refuse health data to an app the user has not allowed | `package.json` declares `capabilities: ["health", "configurable"]` and `usesPermissions: ["Health"]` (D-73) |
| The Pebble app (2.0; 1.16–1.18 as a preview) gives settings pages a `Pebble` object: `sendMessage('pkjs' or 'plugin', …)` answered by the phone script's `configmessage` event or the plugin's `registerConfigHandler`; `showDirectoryPicker` / `showOpenFilePicker` for the app's **plugin**; `openUrl` for a link in the browser, after asking. A plugin is a second phone script in the pbw (`pebble.plugin.script`); it shares `localStorage` with the phone script (same uuid), runs while the settings page is open (config requests time out after 5 min), and can write files in a folder the user picked, with the `WriteFiles` permission (checked in the app's source, coredevices/mobileapp, and developer.repebble.com/guides/plugins/preview, 10 Dec 2026). SDK 4.44 bundles the script into the pbw as it is | The export saves through a plugin (D-86); the page falls back to copying where there is none |
| The launcher icon is a PNG resource of at most 25×25 with `menuIcon: true`; the App Glance uses it. The Pebble phone app does not show it: for a store app it shows the listing's icon (80×80 and 144×144 uploaded with the submission); for a sideloaded pbw it shows the image at the http(s) URL in appinfo `images.list` (`images.listTintable` for a single-colour image), which the SDK copies from `package.json` (checked in a build); without one, a placeholder. Source: `coredevices/mobileapp`, `libpebble3/.../appinfo/Images.kt` | One drawing at both sizes (D-77), centred; the store icons are full squares, which the store and the phone app round (D-117); the phone icon needs a public URL or a store listing (D-79) |

## 3. Architecture

```
┌──────────────────────────── Watch (C, emery) ────────────────────────────┐
│ HealthService ──► ingest ──► store (persist, 1 MB) ──► derive ──► UI     │
│                     ▲             │                      │      Glance  │
│        launch / wakeup            └──── sync (AppMessage) ◄┘              │
└───────────────────────────────────────┬──────────────────────────────────┘
                                        │ atomic + derived records, settings
┌──────────────────── Phone (PebbleKit JS in Pebble app) ──────────────────┐
│ index.js: sync receiver ──► localStorage (forever)                       │
│ showConfiguration ──► settings_page.js builds data: URL page             │
│                         (settings + storage status + export payload)     │
└──────────────────────────────────────────────────────────────────────────┘
```

**Run sequence on every launch** (user launch or wakeup):

0. Schedule the next daily wakeup, before the build, so a run cut short still leaves one (D-118).
1. `ingest`: bring the offset log up to date (§4, D-111); read minute history and activity sessions since the stored cursor; append to the watch store. HealthService has only today's sessions (S18): for a day before today, the stored sessions the OS has deleted are kept and merged with what it still returns (D-106).
2. `derive`: recompute the derived records for every day touched by new data, plus always the last 2 days (late sleep sessions, partial today) (D-10).
3. `sync`: once the build has finished and the phone's JS has sent `HELLO`, stream everything from the phone's cursor on (§6, D-66).
4. User launch: show UI. Wakeup launch: show the "Saving data" screen, exit when done or after 60 s (D-37).
5. As the app closes: update the App Glance, once the build has finished; before that the last line stays (§7.10).

### Code layout

The map of the code, with the files that must stay pure (no Pebble API calls, so the host tests compile them), is in AGENTS.md.

## 4. Metric definitions (watch-side, algorithm version 2)

Version 2 (v1.16, F-05): still time, the valid day and the still-time timeline leave out every minute of a sleep period (§4.2). Version 1 left out sleep-session minutes only, so an awake gap of up to 60 minutes inside a period counted as still time and toward the valid day. Every DAY record keeps the version it was derived with (D-11): a launch re-derives the last 8 days, so older records stay version 1, on the watch and on the phone.

General rules:
- **Local day** = a day as lived on the watch's clock (D-111): from the moment the clock's date becomes that date until it becomes the next. Day index = days since 2020-01-01 (local). A day usually has 1,440 minutes; the day DST starts 1,380 and the day it ends 1,500; a time-zone change gives other lengths. Dates never go back: after a trip west the day goes on until the new zone's midnight, so it can last up to 34 h 8 min (2,048 minutes; minutes after that are not kept). After a trip east across the date line a date can have no minutes at all. The UTC offset at the day's start is stored per day.
- **Offset log** (D-111): the watch's UTC offset over time, DST included, as a list of changes. Every day's start and length come from it, never from the zone the watch has now, so a stored day keeps its start. Each launch brings it up to date before it reads any day: if the current zone gives the offset the log has for the last launch, the zone is the same, and the DST changes since then are added at the second they happened (from the zone's rules). Otherwise the zone changed at a moment the watch does not know: the change counts from the launch that sees it, or from the old zone's midnight if the old zone has passed midnight and the watch's clock has not (a trip west), so the app's date is the watch's. A new log starts with the current zone's offsets for the 101 days the model holds; its first change also covers the time before, and the phone keeps its own record of that time (§9.1).
- **Travel day** = a day more than an hour longer or shorter than 24 h (D-112). It is left out of the steps weekly value, the target zone's history, the days in zone, the 12-week steps, still time, the SRI's day pairs and the wake-time spread; sleep duration and resting HR keep it. A DST day is not a travel day: every metric keeps it.
- **Worn minute** = record present, `is_invalid == false`.
- **Valid day** (for step averages, the target zone and still time) = ≥ 600 worn minutes outside sleep periods (§4.2) (≥ 10 h), the usual accelerometry wear rule.
- **Last 7 days** = the 7 most recent complete local days (today excluded). Today appears only as a partial value inside detail screens (D-12).
- **Your baseline** (for trends, §4.7) = the 28 days before the last 7 days. Needs ≥ 14 valid days (or nights) in that window, else the trend shows "learning your baseline".
- **12-week trends** use ISO weeks (Mon–Sun).

### 4.1 Steps
- Daily total = `health_service_sum(HealthMetricStepCount, day_start, day_end)` when the OS's own day is this day: it starts at a local midnight of the watch's current zone and ends 24 clock hours later (every day without a time-zone change, DST days included). Otherwise (the day of a trip and every day before it, read after the trip) the OS would mix two of its days, and the daily total is the sum of the day's minute steps (D-114). Store the exact value; round only for display.
- **Weekly value** = mean steps over valid days in the last 7 days, travel days left out. Needs ≥ 4 valid days, else "learning your baseline".
- **Adaptive target zone** (D-13), recomputed daily:
  - `goal = P60(steps of the last 10 valid days that are not travel days)` (nearest-rank). Adams et al. 2017 used the 60th percentile of the previous ~9–10 days.
  - Cap: `goal = min(goal, band_top)` where `band_top = 10,000` (or 8,000 if age group "60+" is set).
  - `zone = [goal − 500, goal + 500]`, rounded to 100.
  - Fewer than 3 valid days → no zone; show "learning your baseline".
  - User override in settings: fixed zone (low, high).
  - **In plain words** (used on the phone settings page): the zone sits just above a typical day from your last 10 days, so it stays within reach and rises as you move more; it never goes above 10,000. Someone whose days hover around 5,600 steps gets a zone of about 5,500–6,500, not 10,000. If nothing changes, the goal is met on about 4 of 10 days.
- **Consistency** = number of the last 7 days with `steps ≥ zone.low` → "5 of 7 days in your zone" (D-14); travel days are left out of both numbers ("4 of 6 days"). No streaks.

### 4.2 Sleep periods
- Source: `HealthActivitySleep` sessions from `health_service_activities_iterate()`, which returns only the sessions PebbleOS still keeps: last night's and today's (S18). A night is read on the day it ends and kept in the store; deriving that day again later takes it from there (D-106).
- **Merge** sessions whose gap is ≤ 60 min into one sleep period (D-15).
- A period belongs to the **local date on which it ends** (wake date).
- **Main sleep** for a date = the longest period ending on that date. Other periods are **naps**.
- `time_in_bed` = main period end − start, elapsed time. `estimated_sleep` = sum of sleep-session minutes inside it. The period's start and end are stored as clock times (minutes after the wake date's local midnight), so a night across a DST change wakes at the clock time it did.
- **Sleep/wake bitmap** per local day: 1440 bits (180 bytes) by clock minute (D-113); bit *i* = clock minute *i* after local midnight lies inside any sleep session (main or nap). Sessions, not periods: SRI (§4.4) uses this bitmap, so it did not change with algorithm version 2. A clock minute the day has twice (DST ends, a trip west) or not at all (DST starts, a trip east) is 0 in the sleep bitmap and in the worn bitmap.

### 4.3 Sleep duration
- **Weekly value** = mean `estimated_sleep` of main sleep over the last 7 nights that have one, travel days included. Needs ≥ 4 nights.
- Displayed rounded to 15 min ("≈7 h 15 m"), with `time_in_bed` beside it so the overestimation bias is visible (brief §3.9). Reference band 7–9 h.

### 4.4 Sleep regularity (SRI)
- Window = last 8 local days → 7 day-pairs. For each clock minute *i* and pair (*d*, *d+1*), the pair is valid if both minutes are worn and neither falls in a DST-skipped or duplicated hour (they are not worn in the bitmaps, §4.2). A travel day pairs with neither neighbour (D-112).
- `SRI = −100 + 200 × agreements / valid_pairs`.
- Valid only if `valid_pairs ≥ 7,200` (120 h, the Windred et al. 2024 minimum).
- **Bands** (D-17, provisional), from the Windred 2024 UK Biobank quintiles (Q1 < 71.6; Q2 71.6–78.6; Q3 78.6–83.2; Q4 83.2–87.3; Q5 ≥ 87.3; median 81.0):
  - `SRI < 71.6` → "variable"
  - `71.6 ≤ SRI < 83.2` → "fairly consistent"
  - `SRI ≥ 83.2` → "very consistent"
  - The bands apply to the SRI as stored, rounded to a whole number (D-17, F-03): `< 72` variable, `72–83` fairly consistent, `≥ 84` very consistent.
- Pebble's sleep detection is not GGIR (the method Windred used), so absolute SRI values are not directly comparable. The bands are a starting point to recalibrate after S9.
- The SRI number is **not shown on the watch**; it is stored and exported.
- **Wake-time spread** = standard deviation of main-sleep end times (clock times) over the last 7 nights, travel days left out (needs ≥ 4 such nights), rounded to 5 min from the exact value (halves up, F-04) → "Wake time varied ±40 min". Trends only, on the rounded value: ≤ 30 min "a little", 35–60 min "somewhat", > 60 min "a lot" (§4.7).

### 4.5 Resting heart rate
- **Nightly RHR** = 10th percentile (nearest-rank) of `heart_rate_bpm > 0` samples from worn minutes inside the main sleep period. Needs ≥ 12 samples, else no value for that night (D-18).
- **Displayed value** = median of the valid nightly values among the last 7 nights, rounded to 1 bpm. Needs ≥ 3 valid nights; before that, "learning your baseline".
- **Usual range** = P10–P90 of the 28 valid nights before the last 7. Needs ≥ 14 such nights, else "range in N nights".
- Trend word: "usual" if the displayed value is inside the usual range; otherwise "lower than usual" or "higher than usual" (§4.7).
- **Elevation note** (opt-in, off by default, D-19): if each of the last 3 consecutive nights is ≥ baseline median + 5 bpm, the RHR screen shows: "Higher than your baseline for 3 nights. This often happens with illness, alcohol, short sleep, stress or altitude." Altitude is named because it raises resting HR and the watch cannot detect it (D-115, brief §3.17). Text only: no vibration, no colour change. In Trends only the wording is the same (it contains no measurement).
- Wearable nightly RHR is lower than clinic RHR, so no population thresholds are shown (brief §3.5).

### 4.6 Still time (sedentary)
- **Still minute** = awake (outside all sleep periods), worn, `steps == 0` and `vmc ≤ VMC_STILL`. `VMC_STILL` comes from calibration (S6). Until it is calibrated, use `steps == 0` alone.
- **Long still spell** = ≥ 60 consecutive still minutes. A single non-still minute with < 10 steps does not end a spell; two consecutive non-still minutes, any minute with ≥ 10 steps, sleep, or a non-worn minute does (D-20).
- Daily values: `still_minutes`, `long_still_spells`, `longest_spell_min`.
- **Weekly value** = mean long spells per day over the last 7 days with ≥ 10 h worn, travel days left out. Needs ≥ 4 such days. Shown as "1.4 spells a day" (D-50).
- No goal and no judgement: it is shown as context.

### 4.7 Trends and their wording (D-49)

Every metric has a **trend** that compares the last 7 days with your baseline (§4 general rules). The standard home shows it as the qualifier beside the label; **Trends only** (D-26) shows it instead of the measurement, on home, detail screens and the glance.

| Metric | Rule | Standard home qualifier | Trends only: home value | Trends only: detail headline / sub |
|---|---|---|---|---|
| Steps | Days in zone (D-14); weekly mean vs baseline: within ±10% → "around your baseline", else "more than usual" / "less than usual" | "5 of 7 in zone" | "5 of 7 days in zone" | "5 of 7 days" / "in zone · around your baseline" |
| Sleep | Length: 7-night mean vs baseline, within ±20 min → usual, else shorter / longer. Timing: SRI band (§4.4); "consistent" = fairly or very consistent | Timing band: "fairly consistent" | "Usual · consistent" (e.g. "Shorter · variable", "Longer · consistent") | "Usual duration" (or "Shorter than usual", "Longer than usual") / "Fairly consistent timing" |
| Resting HR | 7-night median vs usual range (§4.5) | "usual" / "lower than usual" / "higher than usual" | "Usual range" / "Lower than usual" / "Higher than usual" | same as home value / "vs the 4 weeks before" |
| Still time | Weekly mean spells/day vs baseline: within ±20% or ±0.3 spells/day (whichever is larger) → usual, else fewer / more | "usual" / "fewer than usual" / "more than usual" | "Usual" / "Fewer than usual" / "More than usual" | same as home value / "long still spells (60+ min)" |

Thresholds are provisional (Claude) and live in one table in `derive.c` (`jdv_t`) so they can be tuned. Before the baseline exists, every trend shows "learning your baseline".

Words are decided on the values as stored and shown, so a word never contradicts the number beside it (D-49, F-03): the SRI band on the whole-number SRI (§4.4), the wake-time words on the spread rounded to 5 min, and still time on the weekly mean and the baseline mean, each rounded to 0.1 spells a day. The still-time tolerance is 20 % of the rounded baseline, rounded down to 0.1, or 0.3, whichever is larger; a difference equal to the tolerance is "usual".

## 5. Watch storage layout (persist, algorithm v2, store schema v1)

Key = `uint32 (kind << 24) | (day_index << 8) | block`, where `day_index` is days since 2020-01-01.

| Kind | Content | Record | Per 256-B value | Retention on watch |
|---|---|---|---|---|
| `0x01` MIN | Minute records, from the day's start (§4) | 6 B | 42 minutes (252 B) → 35 values for a day of 24 h, 33 to 49 for other lengths, the last one shorter (D-113); a block whose minutes are all missing is not stored | Unsynced: up to 45 days, then dropped (D-110). Synced (days before `synced_day`): 14 days (D-69) |
| `0x02` SES | Activity sessions (all types), keyed by the local day they start on (D-60) | 10 B | 25 sessions; block 1 only while block 0 is full | Synced and > 90 days: pruned |
| `0x03` DAY | Daily summary | 32 B | 8 days; the key's day is the group's first day (day_index rounded down to a multiple of 8) | 400 days |
| `0x04` BMP | Sleep bitmap (block 0) and worn bitmap (block 1) (D-59) | 180 B | 1 bitmap | 30 days |
| `0x10` | Settings (§8) | 14 B | 1 value | — |
| `0x11` | State: ingest cursor (`min_end`, D-58), oldest and newest stored day per kind, sync cursor and last sync, hashes of the newest source day (D-100) | 46 B | 1 value | — |
| `0x12` | The last wakeup run (D-89): start time (u32), seconds it ran (u16), outcome (u8), test or daily (u8) | 8 B | 1 value | Replaced by the next run; kept when the data source changes |
| `0x13` | The offset log (§4, D-111): u32 `seen_at` (UTC of the last launch), u8 count, u8 reserved, then per change u32 `at` (UTC, a whole minute: the offset applies from it on; the first change also covers all earlier time), i8 offset (quarter-hours, east positive, DST included), u8 flags (bit0 exact: the moment comes from the zone's DST rules; else a time-zone change, counted from when a launch saw it) | 6 B | 41 changes (252 B); when full, the oldest goes | Kept when the data source changes: it describes the clock, not the data |

Worst case ≈ 45 × 8.6 KB + 18 KB + 13 KB + 10.8 KB ≈ 435 KB (a day of another length takes up to 12.3 KB), below the 1 MB limit. Confirm the limit with `persist_get_max_size()` (S8).

**Persist cost grows with the store** (S8b): on the watch a write takes ≈ 1 ms in an empty store and ≈ 8 ms with 805 values stored (the emulator is ≈ 4× faster); a lookup of a key that does not exist is slow; reads of existing keys stay fast. So the store never looks up a key it can rule out (D-61): the state records the oldest and newest stored day per kind and the ingest cursor; minute blocks after the cursor are not looked up; a write first compares with the stored value only when that value can exist, and skips the write if nothing changed. Ingest merges: a minute the source did not return keeps its stored record (D-62), and so does a session the OS has deleted (D-106).

**Failed writes** (F-01): every store write is checked. If a write of a day's minutes, sessions or bitmaps fails, the ingest cursor moves back to that day's start (for a failed DAY group, to the first re-derived day's start) and the state's hashes are dropped, so the next launch reads from there again and writes it all; sync holds the phone's cursor at that day (§6). An ingest cursor more than a minute in the future (the clock was ahead and has been corrected) moves back to yesterday's start (F-09).

**Build on launch** (`store.c`, `model.c`): days before the cursor's day are already ingested; the cursor's day, yesterday and today are read again from HealthService and merged into the store. Sessions of a day before today merge too (D-106): HealthService no longer returns the ones PebbleOS deleted at midnight (S18), so the stored sessions of that day and the day before that the OS has deleted are added to what it returns, unless a returned session of the same type overlaps them, and the day is derived and stored from that list; for the sessions the OS still keeps, its copy replaces the stored one. The last 8 days are re-derived (the still-time timelines need their minutes) and older days load from their DAY records. An empty store reads up to 100 days back: DAY records for all of them, minutes for the last 45 (D-63).

**Minute record (6 bytes, little-endian):**

| Byte | Field |
|---|---|
| 0 | `steps` (u8) |
| 1–2 | `vmc` (u16) |
| 3 | `heart_rate_bpm` (u8, 0 = no sample) |
| 4 | `orientation` (u8, raw) |
| 5 | flags: bit0 `is_invalid`, bits1–3 `light` (AmbientLightLevel), bit4 `missing` (the OS returned no record for this minute), bits5–7 reserved |

**Days of other lengths** (D-111, D-113): minute *i* of a day is the UTC minute that starts *i* minutes after the day's start; block *b* holds minutes 42*b* to 42*b* + 41, and the day's last block is shorter. The day's start and length come from the offset log, which only gains changes after the last launch, so a stored day never changes start or length. Bitmaps (§4.2) and the still-time timelines are by clock minute (1,440 of them) on every day.

**Session record (10 bytes):** u8 `type` (HealthActivity), u8 reserved, u32 `start` (UTC epoch), u32 `end`.

**State (46 bytes, schema version 1):** u8 version, u8 source (prototype: demo or watch data), u16 `synced_day` (the phone has every day before it; 0 = never synced), u32 `min_end` (UTC end of the newest minute ingested; 0 = none), u16 oldest[5] and u16 newest[5] (stored days per kind, index = kind; 0xFFFF = none), u32 `last_sync` (UTC; 0 = never), then u16 `hash_day` and u32 hashes of that day's stored sessions, sleep bitmap and worn bitmap (D-100; 0xFFFF = none). The first 28 bytes are the layout before sync and the first 32 the layout before the hashes; a shorter state still reads, with the new fields 0 and no hashes.

**Daily summary (32 bytes):**

| Offset | Type | Field |
|---|---|---|
| 0 | u16 | day_index |
| 2 | u8 | algo_version (= 2; 1 for days derived before v1.16, §4) |
| 3 | u8 | flags: bit0 valid_day, bit1 has_main_sleep, bit2 rhr_valid, bit3 sri_valid, bit4 insights_paused, bit5 partial (today), bit6 zone_overridden, bit7 travel (more than an hour off 24 h, D-112) |
| 4 | u32 | steps |
| 8 | u16 | worn_minutes |
| 10 | u16 | zone_low (0 = none) |
| 12 | u16 | zone_high |
| 14 | u16 | still_minutes |
| 16 | u8 | long_still_spells |
| 17 | i8 | utc_offset (quarter-hours, at the day's start) |
| 18 | u16 | longest_spell_min |
| 20 | i16 | sleep_start (clock minutes after local midnight of the wake date; negative = previous evening) |
| 22 | i16 | sleep_end |
| 24 | u16 | time_in_bed_min |
| 26 | u16 | est_sleep_min |
| 28 | u8 | rhr_bpm (0 = none) |
| 29 | u8 | rhr_samples |
| 30 | i8 | sri_7d (rounded, 127 = n/a) |
| 31 | u8 | nap_min (capped at 255) |

Trends (§4.7) are computed when displayed, from these records; they are not stored.

## 6. Sync protocol (watch ⇄ PebbleKit JS)

Protocol 4, as built (`sync.c`, `sync_pack.c`, `src/pkjs/index.js`). Each protocol lays `META` out differently, so the phone answers `ERROR` to a `META` of another protocol and stores nothing of it (D-119). For the watch's own data the phone needs the offset log: a `META` whose log is empty or not valid is answered `ERROR` and nothing of it is stored (D-111).

- Transport: AppMessage. Message keys: `Cmd`, `Seq`, `Data` (byte array), `Cursor`, `Status`. All integers in `Data` are little-endian.
- **Start:** on `ready`, JS sends `HELLO` (retried every second, 5 times); with Record altitude on, only once its try is over, at most 10 s (§9.4). The watch starts once it has `HELLO` **and** its build has finished (D-66): it sends `META`; the phone's `ACK` carries its `Cursor`, the day index from which it wants everything again (0 = everything). A build that starts during a sync stops it (D-66).
- **Settings (D-75, D-76, D-119):** `META` ends with the watch's settings (the 5 bytes of §8), so the settings page shows what the watch uses. With demo data or an empty store the watch sends `META` alone: the phone stores the settings and acknowledges without a cursor, and nothing else follows (D-67, D-75). A setting changed in the watch menu sends `META` alone right away when the phone is connected and no sync is running (after the running one otherwise). The page's settings go to the watch as `SETTINGS`; the watch applies and saves them, and redraws. If the watch cannot be reached (3 tries), the phone keeps them as pending and sends them before `HELLO` on the next start; while they are pending, `META` does not replace them on the phone, and they are sent again after its ack.
- **One message in flight:** the watch packs the next message only after the phone has acknowledged the previous one. The phone replies `ACK` with `Seq` and `Status` only after `localStorage.setItem()` has succeeded. All phone writes are upserts keyed by date (and block), so resends are harmless.
- **Order:** `META` → `DAY` → `BMP` → `SES` → `MIN` → `DONE`, each over the days from the cursor to today that the store holds. `DONE` carries the new cursor: yesterday (D-65), so yesterday and today are always sent again (D-10); unchanged if the phone ran out of space. If a store write failed (§5, F-01), the cursor is held at the first day with a failed write, and no minute block from that day on is sent until a later build has written it.
- **Watch cursor:** on the `DONE` ack the watch saves `synced_day` = that cursor and `last_sync` (§5); minutes before `synced_day` are pruned after 14 days instead of 45 (D-69). A phone whose cursor is lower than `synced_day` (a new phone, or cleared storage) lowers it. A phone cursor after today (a clock fixed by more than a day, or damaged phone storage) is treated as 0: everything is sent again (F-15).
- **Message size:** filled up to `app_message_outbox_size_maximum()` minus 48 B for the dictionary (8,200 B on the Time 2; S3: 52 KB/s, against 21 KB/s with 1-KB messages) (D-64). Packing a message does at most 50 store lookups (D-68); if they run out before anything is packed, the watch yields to the UI and continues.
- **Failure:** a message not delivered, not acknowledged within 10 s, or acknowledged with `ERROR` is resent after 0.5, 1 and 2 s; then the session stops and the menu says "Phone did not answer". The next launch starts again from the phone's cursor. A `HELLO` during a session (the phone's JS restarted) starts a new session. The phone answers `ERROR`, and stores nothing of the message, when its records do not fit its length (a minute block must hold exactly its minutes, as the day's length in the offset log gives them; a session record at most 50 sessions, F-11), when records come without a session, for a `DONE` without a valid cursor, and for an unknown command (F-34).
- **Phone storage full:** a failed `setItem` sets `storage_full` on the phone; minute blocks are then answered `FULL` (summaries still `ERROR` if they fail). On `FULL` the watch sends no more `MIN` in this session and the cursor does not advance, so minutes stay on the watch for up to 45 days; older ones are dropped, and the export shows which days lost minutes (D-110).

| Cmd | Direction | Payload |
|---|---|---|
| 1 `HELLO` | phone → watch | `Seq` = protocol version (3) |
| 2 `ACK` | phone → watch | `Seq` of the message, `Status` (0 ok, 1 full, 2 error); the `META` ack also carries `Cursor` when records follow |
| 3 `SETTINGS` | phone → watch | `Data` = the 5 settings bytes (§8); delivery is confirmed by AppMessage itself, no `ACK` |
| 10 `META` | watch → phone | u8 protocol, u8 algo version, u8 store schema, u8 source, u16 today, i16 UTC offset (minutes), u32 `min_end`, u32 persist max size (`persist_get_max_size()`), u16 app version (major × 256 + minor), the 5 settings bytes, then u16 app patch. The version comes from `package.json` (the wscript passes it to the build). Then the offset log (D-111): u8 count, count × (u32 at, i8 offset in quarter-hours, u8 flags) as stored (§5); 26 to 272 B in all |
| 11 `DAY` | watch → phone | n × 32-B daily summaries (§5) |
| 12 `BMP` | watch → phone | n × (u16 day, 180-B sleep bitmap, 180-B worn bitmap); days without any worn minute are not sent (D-72) |
| 13 `SES` | watch → phone | n × (u16 day, u8 count, count × 10-B sessions starting on that day) |
| 14 `MIN` | watch → phone | n × (u16 day, u8 block, u8 minutes, minutes × 6 B); 42 minutes per block, the day's last block shorter (12 in block 34 of a 24-hour day, §5) |
| 15 `DONE` | watch → phone | 4 × u16: day records, bitmaps, session days and minute blocks sent; `Cursor` = the phone's new cursor |

## 7. Watch UI

Display 200×228, light theme only (D-48), system Gothic fonts in a type scale that follows the Text Size (§7.13). Colour tokens (D-31, D-102): background white, all text black (size and weight carry the hierarchy), `GColorDarkGray` only for marks that are not text (the "asleep" stretches of the still-time timeline, the pause icon), bands and separators `GColorLightGray`, accent **`GColorJaegerGreen` (#00AA55)** for data marks and the selected row, with **black text on the accent**. The accent is used the same way for every value; no colour signals good or bad. The design principles behind every screen: weekly first, daily on request; no scores; rounded values with "≈"; neutral words (brief §6).

### 7.1 Navigation
- **Home**: Up/Down move the selection through the four metric rows and "Options" below them (the list scrolls when the rows do not fit); Select opens a metric's detail, or the menu from Options; a long press on Select opens the menu from any row (D-93); Back exits. On the paused and health-off screens, Select, a long press or a tap opens the menu ("Select: options").
- **Detail**: the pages (week → longer trend → "How accurate is this?") are one screen each. Up/Down move one page with the system's motion, and a held button repeats (D-94). Nothing happens past the first or the last page. While a page follows, an arrow shows at the bottom right. Back returns home.
- **Menu and About**: Up/Down move or scroll; Back returns. With touch on, lists and pages also follow swipes and taps (D-98, S10).

**Detail page layout** (D-95): every page is one screen. A page has the header (the metric, and the period on its right or on a line below), the text (headline and sub), the chart, and at the bottom the chart's axis and the footer. The pages in §7.3 to §7.6 are numbered as designed. When a chart would be lower than its minimum (steps 70 px, sleep 84 or 60 with Hide nights, resting HR 60, today's still time its whole block, the still-time week 98, the 12-week charts 60), its page becomes a text page and a chart page under the same header. "How accurate is this?" is laid out by paragraph: the title is on its first page only, and a paragraph longer than a page breaks at a space with at least two lines carried over. Footers stay clear of the arrow and wrap into even lines. Screens per detail at Medium / Large / ExtraLarge with the demo data: steps 3 / 4 / 4, sleep 3 / 4 / 6, resting HR 2 / 2 / 4, still time 3 / 3 / 6.

### 7.2 Home ("Last 7 days")
Header: "Last 7 days" and the date range ("1–7 Dec"), in both modes; the range takes a line of its own when the two do not fit on one. Below it a list (D-92): the four metric rows, then "Options" (D-93). Each row is as tall as its text (§7.13): at Medium and Large the header and the four metric rows fill the screen and Options is one press below; at ExtraLarge the list scrolls. A light-grey rule separates the rows, and the header from the list, except next to the selected row. The selected row is the accent colour with black text, as in Pebble menus. When the rows return after loading, a pause or Pebble Health being off, the first row is selected.

- **Standard**: line 1 = label (left) and the trend qualifier (right; under the value when the two do not fit side by side); line 2 = the rounded weekly value in bold.
- **Trends only** (D-26): line 1 = label only, no qualifier; line 2 = the trend in bold, wrapping when long.

| Row | Standard: qualifier / value | Trends only: value |
|---|---|---|
| Steps | 5 of 7 in zone / ≈7.4k a day | 5 of 7 days in zone |
| Sleep | fairly consistent / ≈7 h 15 m | Usual · consistent |
| Resting HR | usual / 54 bpm | Usual range |
| Still time | fewer than usual / 1.4 spells a day | Fewer than usual |

### 7.3 Steps detail
- Page 1: 7 vertical bars (last 7 days, single-letter day labels) with the target zone as a grey band; today shown as an outlined partial bar. A travel day's bar is dark grey instead of green: it counts in no average (D-112). Header "≈7.4k a day", sub "5 of 7 days in your zone", footer "Your zone: 7.0–8.0k".
- Page 2: 12-week line of weekly averages with the 7–10k reference band (6–8k with age group 60+).
- Page 3: "How accurate is this?": wrist step counts can be about 10% off; most benefit comes from moving out of the very low range, not from chasing 12k+.
- Trends only: headline "5 of 7 days", sub "in zone · around your baseline", footer "Grey band: your zone"; page 2 keeps the line and band without number labels.

### 7.4 Sleep detail
- Page 1: sleep timing chart: 7 horizontal bars (main sleep per night, labelled by wake day) on a 22:00–10:00 axis, so consistent timing looks aligned. Nights that fall outside the axis are clipped at its edges. Header "≈7 h 15 m a night", sub "Fairly consistent timing", footer "Wake time varied ±40 min". With "Hide individual nights" on (D-28), only the weekly average window and the spread are drawn.
- Page 2: "Time in bed ≈7 h 30 m · estimated sleep ≈7 h 15 m" and a 12-week trend of weekly average sleep with the 7–9 h band.
- Page 3: accuracy: wrist trackers overestimate sleep and miss time awake; this shows timing and trends, not sleep quality; deep sleep is not shown because the wrist cannot measure it reliably.
- Trends only: headline "Usual duration", sub "Fairly consistent timing", footer "Wake time varied somewhat". Clock times stay on the axis (they place the nights; they are not measurements). Page 2 shows "Time in bed is longer than estimated sleep, as is usual for wrist trackers" and the trend bars without hour labels.

### 7.5 Resting HR detail
- Page 1: header "54 bpm", sub "In your usual range · 51–57"; 90 nightly dots with the usual range as a grey band; the last 7 nights drawn larger in the accent colour. The opt-in elevation note appears here as text.
- Page 2: accuracy: measured from the lowest heart rates during sleep, so it is lower than a clinic resting HR; compare with your own trend, not with charts online.
- Trends only: headline "Usual range", sub "vs the 4 weeks before", footer "Grey band: your usual range"; no bpm values.

### 7.6 Still time detail
- Page 1: today's timeline (06:00–24:00): moving, still, long spells (accent), sleep and no-data segments; black line = now. Header "2 long spells", sub "60+ min · longest 1 h 40 m", footer "This week: 1.4 spells a day".
- Page 2: the last 7 days as small timelines, with the average spells per day.
- Page 3: accuracy: estimated from wrist movement; typing can look active and pushing a trolley can look still.
- Trends only: header right "Last 7 days", headline "Fewer than usual", sub "long still spells (60+ min)"; today's timeline stays as a picture labelled "Today so far", without counts or durations.

### 7.7 Menu (Options, or long-press Select)
"Trends only" (sub "Show trends, hide numbers"), "Pause insights" (sub "Data is still saved"), "Sync" (status only: "Last synced 2 h ago", "Sending to phone… 40%", "Phone did not answer", "Not synced yet", or "Demo data is not sent" in the prototype; syncing happens automatically), "About" (these metrics and their limits). Each row is as tall as its title and subtitle (at most two lines, §7.13); a toggle's checkbox is centred on the title's capitals.

### 7.8 States
- **Learning** (D-33): the qualifier says "learning your baseline" and the value line says "N more days" / "N more nights". Resting HR shows its value after 3 valid nights, with the qualifier "range in N nights" until the usual range exists (Trends only: the value "Range in N nights", as on its detail screen). The header's right side says "N days so far".
- **Insights paused** (D-27): home shows "Insights paused. Your data is still being saved." and the hint "Select: options" (D-93). No reminder to resume.
- **Not synced for > 14 days**: a single quiet line in the menu ("Last synced 16 days ago"). No home-screen warning.
- **Saving (wakeup launch)**: "Saving today's data…", then exit.

### 7.9 First run
Check `health_service_metric_accessible()` for steps only (D-57). Not sleep: on a new watch sleep may not be available before the first night (S17). Not HR: the accessibility calls do not report HR history as available even when minute records carry HR samples. If health is unavailable: "Turn on Pebble Health in the Pebble app to use Baseline.", with the hint "Select: options" (D-93). Then show the Learning state.

### 7.10 App Glance (D-34)
- **Steps and sleep are shown only when** learning is done, Trends only is off and insights are not paused: "≈7.4k steps · ≈7 h 15 m" (last 7 days; "sleep" is dropped so the line fits the 200 px launcher row).
- Learning: "Learning your baseline".
- Insights paused: "Insights paused".
- Trends only: no second line (app name only).
- These hold in this order, also with Pebble Health off, which reads as "Learning your baseline" (F-07). The glance is set as the app closes, once its build has finished; an app closed earlier (a long first read, a wakeup run that ran out of time) leaves the last line as it was.
- **At ExtraLarge** (D-99) the launcher's larger font cut the line to "≈7.4k steps · ≈7 h …"; there sleep is rounded to half hours, "≈7.4k steps · ≈7.5 h", which fits (checked in the emulator's launcher, selected and not). The app reads the Text Size when it starts, so after a size change the glance follows at the next launch.

### 7.11 Daily save (D-37, D-118)
The daily save is not a setting: it runs every day. Every launch cancels the app's wakeups and, before its build, schedules the next one at 23:55 on the watch's clock, in the zone it has now, whatever the day's length (also on a DST day, D-111; retried a minute earlier up to 10 times if another app's wakeup is within a minute, never less than a minute from now). PebbleOS keeps a wakeup as a UTC time (S19): one set before a trip runs at 23:55 of the old zone (after a trip 6 hours east, at 05:55 the next morning), and that run, like any launch, sets the next one in the new zone. 23:55 because PebbleOS deletes the day's walks and the night before's sleep sessions at midnight (S18): the run saves them on days the app was not opened after waking, so the day keeps its night. A wakeup launch shows "Saving today's data…" with a progress bar (build to 60 %, then the sync) and "Back to your watch face in a moment.", builds (which copies the day's minutes and sessions into the store), syncs if the phone's JS said `HELLO` within 15 s, and exits as soon as the sync is done or failed, without a phone after 15 s, or after 60 s. The sync has no time of its own: the phone gets the data at this run and at every app open (§6). A wakeup while the app is open only schedules the next one. Each run keeps how it ended (D-89): sent to phone (the sync finished), phone not reached (no `HELLO` in 15 s), sync interrupted (the phone stopped answering), out of time (60 s), demo, not sent, or closed early (Back); the log says the same with the seconds it ran. The prototype menu has "Test wakeup" (in 90 s) and "Last wakeup" ("Today 23:55 · sent to phone", "Yesterday 23:55 · phone not reached", or "8 Dec 23:55 · …"; "None yet").

### 7.12 Motion and transitions (D-96)
The app sets no durations or curves: every motion is a system component's. Nothing moves on data, and nothing animates while idle. There is no slow-motion debug flag, because there is no app animation to slow.

| Interaction | Mechanism | Motion | A press during the motion |
|---|---|---|---|
| Home: Up/Down | MenuLayer | the system's: the highlight moves, the list scrolls when needed; a held button repeats | redirects it; presses do not queue (checked with presses 50 ms apart) |
| Home → detail, Options → menu, menu → About | `window_stack_push(w, true)` | the system's slide | — |
| Back | the system's pop | the system's slide | — |
| Detail: Up/Down | ScrollLayer with paging; one 228-px layer per page | one page per press | redirects it: 8 Downs 50 ms apart went from page 1 to page 6 of 6 without stopping between, 3 Ups back to page 3; every settled screen is a whole page |
| Detail: Up on the first page, Down on the last | the ScrollLayer stops | none | — |
| "More below" arrow | the ScrollLayer's ContentIndicator, no time-out | shows and hides with the page | — |
| About: Up/Down | ScrollLayer without paging | the system's scroll | — |
| Menu toggle | the checkbox redraws | none | — |
| Values and charts | drawn from data computed once when the detail opens (or the data or settings change) | none | — |
| Loading and saving | the progress bar redraws on progress | none | — |
| Wakeup launch | the Saving window is pushed without animation | none | — |

### 7.13 Type scale and Text Size (D-90, D-91)
The app reads `preferred_content_size()` once when it starts (the setting does not change while an app runs); Small, which emery does not offer, counts as Medium. Each text role has a Gothic font per size (B = bold):

| Role | Where | Medium | Large | ExtraLarge |
|---|---|---|---|---|
| Title | "Last 7 days", detail titles, menu headers, "How accurate is this?", About | 18B | 24B | 28B |
| Meta | the period beside a title | 18 | 18 | 24 |
| Label | home row label and qualifier | 18 | 18 | 24 |
| Value | home row value, numbers | 24B | 28B | 28B |
| Words | home row value in words (Trends only, learning) | 24B | 24B | 28B |
| Headline | detail headline, numbers | 28B | 28B | 28B |
| Headline, words | detail headline in words; Saving, Paused and health-off titles | 24B | 28B | 28B |
| Sub | under the headline, its suffix ("a night"); Saving and Paused body | 18 | 18 | 24 |
| Footer | page footers | 18 | 18 | 24 |
| Chart | axis ticks, day letters (today's bold), legends | 14 | 18 | 18 |
| Body | accuracy pages, About | 18 | 24 | 28 |
| Menu title | menu rows, "Options" | 24B | 24B | 28B |
| Menu subtitle | menu rows, at most two lines | 18 | 24 | 28 |
| Hint | "Select: options" | 18 | 18 | 24 |

Labels at Large stay at 18 so home fits at the default size; chart labels at ExtraLarge stay at 18 for chart room; body text at Medium is 18 so every accuracy page fits one screen.

Layout rules:
- Positions come from the window's bounds and measured text (`graphics_text_layout_get_content_size`), never from fixed rows. A line is as tall as its font size.
- Text that ends at a clipping edge keeps room for its descenders (2–4 px, §2): the home and menu rows put their bottom padding below the descenders, and the home header layer includes them. A text block above a chart ends with its descenders plus 3 px (4 px under the sleep values, which have none). Chart-only pages leave 3 px under the header.
- Where two pieces share a line (title and period, label and qualifier, headline and suffix), the second moves to its own line when they do not fit.
- Wrapped footers, the accuracy title and centred messages take the narrowest width that keeps their number of lines, so the lines come out even ("Wake time / varied ±35 min"); widths are measured once per layout. On the Saving screen "watch face" stays on the first line.
- Day letters and checkboxes are centred on the capitals, not on the line box.

Measured with the demo data (the `text size` and `page` lines of the app log):

| | Medium | Large | ExtraLarge |
|---|---|---|---|
| Home: header + four metric rows | 21 + 4 × 50 = 221 px: fits, Options below | 28 + 4 × 50 = 228: fits exactly | 32 + 4 × 57 = 260: scrolls |
| Steps page 1 chart (min 70) | 115 | 104 | 87 |
| Sleep page 1 chart (min 84) | 115 | 104 | split |
| Resting HR page 1 chart (min 60) | 115 | 104 | split (title and period on two lines) |
| Still time today (min: its block) | 131 (107) | 124 (123) | split |
| Sleep 12 weeks (min 60) | 79 | 60 | split |
| "How accurate is this?", sleep | 1 screen | 2 | 2 |

## 8. Settings (phone page ⇄ watch)

| Setting | Default | In the settings bytes | Notes |
|---|---|---|---|
| Trends only | Off | flag bit 0 | Trends instead of measurements on every watch screen and the glance; exports unaffected |
| Pause insights | Off | flag bit 1 | Hides metrics and the glance line; capture and sync continue |
| Steps target | Adaptive | flag bit 2 (fixed) | Adaptive or fixed. Help text explains adaptive with the 5,600-step example (§4.1); its cap follows the age group |
| Fixed zone low/high | 7,000 / 8,000 | u16, u16 | Only when fixed; 1,000 ≤ low < high ≤ 30,000 (page and watch both check) |
| Age group | Under 60 | flag bit 3 (60+) | Sets the reference band and the target cap |
| Hide individual nights | Off | flag bit 4 | Sleep "morning lock" |
| Resting HR note | Off | flag bit 5 | Elevation note opt-in |

The 5 bytes are: u8 flags, u16 zone low, u16 zone high (D-119). The daily save is not a setting: it runs every day at 23:55 (§7.11, D-118). Trends only and Pause insights can also be toggled in the watch menu (and, in the prototype, the other settings too); the watch sends the change to the phone right away when it is connected, otherwise with the next sync (§6).

**Restore defaults** (phone page only, D-108): sets every setting above to its default on the page; Save settings sends them, like any other change.

Phone-only items: storage status, last sync, last export, export buttons, "About these metrics", Record altitude (§9.4).

**Phone page colours:** iOS-style grouped list; accent dark green `#0A7A3E` for buttons and switches (white text on it passes 4.5:1, which the watch's `#00AA55` would not).

## 9. Phone side (PebbleKit JS)

### 9.1 Storage (D-41, D-42)
As built (protocol 4); dates are the watch's local dates (day index 0 = 2020-01-01), days as lived (§4). When the phone script starts it checks every key it reads: a value of the wrong shape takes its default, with a log line, and a damaged `idx` also sets the cursor to 0, so the next sync brings back every day the watch still has (F-10).
- `meta`: JSON: `schema`, `sync_day` (the cursor, §6), `last_sync` (ms), `chars_stored`, `storage_full`, `watch` (the last `META`: protocol, algo, schema, source, today, UTC offset, persist max, app version, app patch; the patch is `null` in a `meta` stored from an app before 0.2.0).
- `settings`: JSON `{ values, pending }`: the settings the page shows (from the last `META`, or as saved on the page) and whether the page's are still to be delivered (§6).
- `d:YYYY-MM-DD`: daily summary as JSON (decoded fields; `utc_offset_min` in minutes, `sri_7d` null when n/a).
- `b:YYYY-MM-DD`: base64 of 360 bytes: sleep bitmap, then worn bitmap.
- `s:YYYY-MM-DD`: JSON array of `[type, start, end]` (UTC seconds) for the sessions starting that day (D-71).
- `m:YYYY-MM-DD:BB`: base64 of a minute block (BB = 00–48; 252 bytes, the day's last block shorter: 72 bytes in block 34 of a 24-hour day).
- `z`: the watch's offset log (§5) as JSON `[[at, utc_offset_min, flags], …]`. Each `META` brings the watch's log, which replaces the phone's from its first change on; the phone keeps the older changes the watch has dropped. Minute days take their start and length from it (`export.js`: `dayStart`, `dayMinutes`, the same rule as the watch's).
- `idx`: sorted list of dates that have a daily summary.
- `midx`: sorted list of dates that have minute blocks (the archive's parts are planned from it). Storage from before `midx` existed gets it once, by looking for the blocks of every date in `idx`.
- `export`: JSON `{ next, done, last_full, last_csv, months }`: the export cursor (the first day of minutes of the next part, null for a new archive), the parts of the archive in progress already saved, when the last complete archive and the last summary were saved, and per month (`YYYY-MM`) when its minutes were last saved in an archive part (for "Clear minute data for months already saved", D-41).
- `export_folder` (written by the plugin, D-86): JSON `{ id, name }` of the folder the user picked; the id is the Pebble app's grant for it.
- `meta.watch_info`: the watch's platform, model and firmware as the phone script last saw them, for the plugin's archive header.
- `alt`: JSON `{ on, months }`: whether Record altitude is on, and the months (`YYYY-MM`) that have tries (§9.4). The phone script removes a `log` from it once: the tries of the altitude test that came before Record altitude. The switch keeps its value.
- `a:YYYY-MM`: JSON array of the altitude tries that started in that month (UTC), oldest first, each `{ t, src, ms, alt, acc, fresh, err }` (§9.4).
- Gone since v1.11: `tests` (the S1 and S2 results, D-80), the S2 test keys `s2:N` and `meta.capacity_chars`. The phone script deletes them once, on its first start without the tests, and lowers `chars_stored` by the size of `tests`.
- Base64 is encoded in the script (`btoa` is not available in every JS runtime of the Pebble app).
- Always write with `setItem()` (Android persists property assignments only when JS stops).
- **Retention: forever** (user decision). `chars_stored` is tracked on every write. S2 found no limit up to 50 M characters on the iPhone, so there is no capacity for the 80 % warning (D-87); the page shows the space used. On a `setItem` exception: set `storage_full`, reply `ACK FULL` to minute blocks, show a banner. The only deletion is a manual "Clear minute data for months already exported", behind a confirmation.
- Estimated growth: ≈ 12 K characters per day of minute data plus ~0.6 K of derived data, so ≈ 4.6 M characters per year. S2 found no limit up to 50 M characters on the iPhone: 10 years or more.

### 9.2 Settings page (D-43, D-78)
As built (`src/pkjs/settings_page.js`). On `showConfiguration`, `index.js` builds a self-contained HTML page (inline CSS and script, system font, no network) with the current settings and the phone's data status, and calls `Pebble.openURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))` (as Clay does; no base64 needed for UTF-8 text). Every button that closes the page goes to `pebblejs://close#<URI-encoded JSON>`, or to the `return_to` address the emulator passes in the query string. The answer is `{ "v": 2, "settings": {…} }` plus `saved` when something was exported on the page (the summary, the archive part, or `full` for a complete archive saved in a folder, §9.3), and `alt_on` when Record altitude's switch changed, with `alt_tried` when the page already had a try made as it was turned on (§9.4). `webviewclosed` checks the settings (anything missing or out of range keeps its old value), stores them and sends `SETTINGS` (§6) only when they changed or are still pending; the flat answer of the first page (the settings alone) is still read. Closing the page without a button changes nothing, except what the page has already asked of the phone script with `Pebble.sendMessage('pkjs', …)` where the app offers it: a save in a folder (`{ type: 'saved', … }`), and the try made as Record altitude is turned on (§9.4).

The page has, in this order: Display, Steps target (with the fixed zone's two fields and a message when they are invalid), Sleep, Resting heart rate (with Record altitude, §9.4), Restore defaults (sets the controls to the defaults of §8 and turns Record altitude off; Save settings sends them, D-108), Data on this phone, Export (§9.3), "About these metrics" (a closed `<details>` with the watch's About texts), and Save settings (the Tests section of v1.7 to v1.10 is gone, D-80). Data on this phone shows the days stored and their dates (from the first day with data, D-88), the space used in characters (no percentage or warning: D-87), the last sync with a line under it on when data arrives (the daily save at 23:55 when the phone is in reach, and every app open; §7.11), and the last full archive ("Not yet", its date, or "1 of 3 parts saved"). Notes appear when the page's settings are still pending, when the watch shows demo data, when the watch has never connected, and when the phone's storage is full. Tested in headless Chrome (`make -C test page`) and through `pebble emu-app-config`.

### 9.3 Export (D-44, D-45, D-46, D-81 to D-86)
As built (`src/pkjs/export.js`, pure; the plugin writes the files into a folder, and `index.js` also puts them into the page for the fallback).
- **The files:** the summary CSV, one row per day, and the full archive JSON (schema 3): the same daily rows, the activity sessions, the sleep and worn bitmaps, every minute record, each day's start, the offset log (D-111), and every altitude try (§9.4). Their names, fields and encodings, and how to read them: [docs/user/EXPORT-FORMATS.md](docs/user/EXPORT-FORMATS.md).
- **Parts (D-83):** minute days are split over parts (what a part holds: docs/user/EXPORT-FORMATS.md), whole months while they fit, a month that alone is too big by days. The page's `data:` URL may be at most 9,500,000 characters (D-81); `index.js` builds the page, measures its real length and replans with the measured size of a day (at most 4 times). In the page, a day of summaries (daily row, CSV row, bitmaps, ≈ 4 sessions) takes ≈ 1,640 characters, ≈ 0.6 M a year, and a day of minutes ≈ 11,550. If the summaries alone no longer fit, the page leaves the archive out and says so, and if even the summary CSV does not fit, that too: the settings page itself must always open (D-85). If building the files fails, the page opens without them and says "The export could not be prepared. Your data is still on this phone." (F-12).
- **Cursor (D-82):** the page offers one part at a time ("Save full archive (JSON) · part 1 of 3", with "tap the settings gear again for part 2"). When the page closes with a button and reports the part saved, the phone moves `export.next` to the first day of the next part; after the last part it notes `last_full` and the next archive starts again at part 1, with all data. `months` records when each month's minutes were saved.
- **Saving in a folder (D-86)**, where the Pebble app has the page API and the plugin is running (the page waits for its `ready`): the Export section shows the folder and **Save summary and archive**. The first save asks for a folder (`Pebble.showDirectoryPicker({ mode: 'readwrite' })`); the page hands the grant's id to the plugin, which keeps it in `export_folder`. On Save the plugin (`src/plugin/main.js`, joined with `export.js` into `src/plugin/plugin.js` by `tools/make_plugin.py`) reads the phone's keys itself and writes the summary CSV and the archive (the **complete** archive, one part, every day of minutes) into the folder, replacing files of the same name, in writes of 1 M characters. The page shows the names and sizes, notes the archive as complete (`saved.full`, at once through the phone script's `configmessage`), and "Last full archive" becomes today. A refused or cancelled pick, a missing `WriteFiles` grant and a withdrawn folder each get their own message. No server is involved (user decision).
- **Without the plugin** (an older Pebble app, or the emulator): `navigator.share({ files })` where the web view can share files, else the clipboard (`navigator.clipboard.writeText`, else `execCommand('copy')`); when the web view cannot share files the buttons read "Copy summary (CSV)" and "Copy full archive (JSON)" and a line says so. "Show summary as text" puts the CSV in a text box. No download: in the Pebble app on the iPhone it shows the file in the page with no way to save it (S1). The parts, the cursor and the size limit above apply to this way only.
- The CSV is embedded in the page as a JSON string and the archive as JSON (`<` escaped as `\u003c`), in `<script>` elements that the page reads; raw text would lose the CSV's CRLF line breaks to HTML parsing.
- **`tools/decode_export.py`** is the reference decoder: it checks the format (schema 1, 2 or 3), prints what the file holds, merges the parts of one archive, and writes the minutes (with their UTC and clock times) and the daily rows as CSV (docs/user/EXPORT-FORMATS.md). Its `--daily` output equals the summary CSV byte for byte (tested in `test/test_decode.py` and on an archive saved from the emulator's page).

### 9.4 Altitude (D-120, S21)
As built (`src/pkjs/altitude.js`; the export in `export.js`). Altitude raises resting HR (brief §3.17), and the watch cannot measure it. Off by default; the switch is "Record altitude" in the settings page's Resting heart rate section. The watch and the sync messages are unchanged.
- **When on,** each start of the phone script (each launch of the app on the watch, the daily wakeup included) watches the phone's position (`navigator.geolocation.watchPosition`, high accuracy) before it sends `HELLO` (§6), for at most 10 s. The wakeup run waits 15 s for `HELLO` (§7.11).
- **Fresh positions:** the Pebble app keeps the last position it had and answers each new request with it at once, without its age (S21). So the first answer, when it comes within 300 ms, is that kept position, and only later answers count as fresh. The try keeps the best fresh position (one with an altitude before one without, then the smallest accuracy) and ends as soon as a fresh one with an altitude is within 50 m. With no fresh position in 10 s it keeps the kept one, marked not fresh. An error that names permission or denied ends the try at once; other errors are noted and the try goes on.
- **What it keeps** (`a:YYYY-MM`, §9.1), per try: the time; what started it (`launch`, or `on` for turning it on); the wait in ms until the kept position came, or until the end without one; the altitude and the position's accuracy in whole metres (null when there is none; an altitude of exactly 0 counts as none, as the Pebble app passes 0 for a position without one); whether it was fresh; and the error ("no answer", "no geolocation", or the phone's message, at most 80 characters). Never the latitude or longitude. Kept for good (§9.1). The Pebble app passes no vertical accuracy: the position's horizontal accuracy is the only margin of error. The phone script's log says how each try went, without the altitude.
- **In the export** (§9.3): the archive lists every try. The daily rows (the summary CSV and the archive's `daily`) carry `altitude_m` and `position_acc_m` for the night that ended on that date: from the last fresh try with an altitude between 12 hours before the main sleep started and its end, usually the daily save at 23:55 the evening before. They are empty without a main sleep or such a try. Field by field: [docs/user/EXPORT-FORMATS.md](docs/user/EXPORT-FORMATS.md).
- **On the page:** under the switch, the last altitude: the newest try with one, its time and "position ±N m", and "Not fresh: the Pebble app's last known position" when it was not fresh; "No altitude yet." without one. Turning the switch on makes a try at once where the app has the page API (`{ type: 'alt_try' }` to the phone script, answered when the try is over), and the line shows its altitude, or says why there is none. Without the page API, saving with the switch turned on makes the try as the page closes.
- **Permission:** `package.json` declares the `location` capability and asks for `Location` as not required, with the reason the Pebble app shows. The Pebble app asks the first time a try runs, which turning the switch on (or, without the page API, saving with it on) makes happen while the app is open. The help text under the switch says what is kept, that it stays on the phone and goes into the export, when the permission is asked for, and that each sync starts up to 10 s later while it is on.
