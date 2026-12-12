# Status

Where the build stands, what comes next, and what is still open. Delete what is finished: git keeps the history. § numbers point to DESIGN.md, D-numbers to [decisions.md](decisions.md), S-numbers to [spikes.md](spikes.md).

The app is a prototype. M1 to M6 run on the emulator; M3, M4 and M5 also run on the Time 2 with the iPhone.

## Milestones

| # | Deliverable | Done when | State |
| --- | --- | --- | --- |
| M0 | Spikes S1–S8 | Results recorded in spikes.md; provisional decisions updated | S1, S2, S3, S7, S8 and S8b done; S4 and S5 wait for more history; S6 not run |
| M1 | `ingest`, `store`, `derive` (incl. trends) + host unit tests | Fixture days produce the expected daily summaries, SRI, RHR and trend words | Done: `derive.c`, `text.c` and `store.c` host-tested; ingest runs on the Time 2 with real data. Open: the wear definition (open items) |
| M2 | Watch UI (home, four details, menu, states, Trends only) | Matches DESIGN.md §7 on the emery emulator | Done on the emulator, at Medium, Large and ExtraLarge. On the watch: a review of every screen, and touch, which the emulator cannot test (S10–S12) |
| M3 | Sync + phone storage | 30 days of data sync loss-free; restart mid-sync resumes | Built and host-tested (the watch's packer and the phone script together); runs on the emulator and with the iPhone (the Sync row updates, the export holds the watch's days). Not yet checked: a restart mid-sync on the iPhone |
| M4 | Settings page | Settings round-trip to the watch, including toggles changed in the watch menu | Done: on the Time 2 with the iPhone, both ways |
| M5 | Export | Both formats open in a spreadsheet / decode with `decode_export.py` | Done: on the iPhone the plugin saves the summary CSV and the complete archive in a picked folder (D-86), and the page's copy fallback pastes. Plugin and page are also tested on the computer, with fakes of the Pebble app's APIs |
| M6 | Wakeup + App Glance | Nightly save/sync runs for 7 nights without user action; glance follows D-34 in every state | App Glance done. The wakeup runs on the emulator, with and without the phone; on the Time 2 a test wakeup ran with the Pebble app closed and the iPhone locked. Still to do: 7 nights on the watch |

## Next steps

In this order:

1. **On the watch, no new code:**
   - Send the app log of one launch: the sync, wear and wake lines. The wear lines need `JDV_LOG_HEALTH` set to 1 (D-103).
   - M6: 7 nights of the daily save (D-118). Each morning, the menu's "Last wakeup" row (D-89) says whether the 23:55 run reached the phone. Opening the app does not change it; only the next wakeup does. Install with the iPhone first: the watch app and the phone script speak sync protocol 4 (D-119).
   - S5: the log of 4 more nights, with `JDV_LOG_HEALTH` set to 1.
   - M2: a review of every screen on the watch against DESIGN.md §7, at each Text Size and with touch (S10–S12).
   - S18: for 7 days, each day keeps its night and resting HR. The home's Sleep and Resting HR rows stop counting down, and the Sleep detail's nights match Pebble Health's.
   - S21, Record altitude (§9.4): install with the iPhone. The switch keeps its value; the altitude test's tries are deleted. Leave it on for about 7 nights, one of them away from home at another altitude if you can. Each morning the page's last altitude shows whether the 23:55 run got one: its time, and "Not fresh" when it was only the Pebble app's kept position. An export lists every try, with its wait and any error. If the 23:55 tries are seldom fresh, decide whether to keep Record altitude (D-120).
2. **Storage (D-41, D-87):** "Clear minute data for months already saved", behind a confirmation, once it is wanted. S2 found no limit, so there is no percentage or warning.
3. **Days as lived (D-111 to D-114), on the watch:** install with the iPhone and sync once: the phone gets the offset log (`z`), and the export is schema 2. The first launch seeds the log; its log line says "time zone: log started". Then:
   - S19: on 28 March 2027 the log gains the change at 01:00 UTC ("DST change" in the app log), the day has 1,380 minutes, its steps match Pebble Health, and the 23:55 wakeup runs at 23:55. The 25-hour day of 31 October 2027 likewise.
   - On the first trip across time zones, open the app once after arriving: the log line says "changed", and the wakeup moves to 23:55 in the new zone. Without that launch, after a trip east the wakeup runs at the old zone's 23:55, after the new midnight, and the day's walks and night are lost (§7.11, S18). Then the day's step bar is grey and the averages leave it out (D-112).
   - S20: with `JDV_LOG_HEALTH` set to 1, compare the minutes' steps with the OS's total for 14 ordinary days.
4. **With 2–4 weeks of real data (from about early January):** the wear definition from the per-day log lines; S6 (10 minutes each of sitting, typing, standing and walking, with a logging helper); S4 retention again after mid-January; S9 and the trend thresholds after 4 weeks.
5. **Release:** the user decides the licence and whether to publish. Then: the phone icon (D-79), the Prototype menu section removed (demo data kept only for screenshots), store screenshots from the emulator, the listing text, and `pebble publish`.

## Open items (not blocking)

Decisions for the user:
- The licence (AGPL-3.0 was considered for Grosso Modo).
- The phone app's icon (D-79): host `design/icons/icon-144.png` at a public https URL (for example in a public repository), or wait for an app store listing.
- Whether and when to publish in the app store.

Needs data from the watch:
- Recalibrate SRI bands (S9), `VMC_STILL` (S6), the RHR sample minimum (S5) and the trend thresholds (D-49) from real data.
- Worn minutes: Pebble may count minutes off the wrist as valid (spikes.md, the results for 4 and 7 Dec); if so, use HR samples to decide wear. The app log prints the per-day numbers to decide this, in a build with `JDV_LOG_HEALTH` set to 1 (D-103).
- Without the plugin, the summaries in every archive part grow by ≈ 0.6 M characters a year (§9.3); at the measured 9.5 MB that leaves room for minutes for ≈ 15 years (D-85 keeps the page openable beyond that).

Known limits of the prototype:
- PebbleOS deletes sessions at midnight (S18): a session that ends after the day's last run and before midnight is never read (with the 23:55 wakeup, at most its last five minutes' worth), and on a day with no run at all (the wakeup missed, the watch off) the day's walks and the night that ended that morning are lost.
- A trip is noticed at the next run of the watch app, a launch or the daily wakeup, and the change counts from that run (D-111): PebbleOS keeps no record of when the zone changed (S19). Only a midnight in between matters: after a trip east first seen by the wakeup, the trip day gets about 24 hours and the next day is the short travel day. The minutes keep their UTC times either way. A trip west of more than about 10 hours makes a day longer than 2,048 minutes; the minutes after that are not kept (D-113). After a trip the OS's day totals no longer match the app's days, and the steps of those days are summed from minutes (D-114, S20).
- Page settings that are pending overwrite a change made in the watch menu meanwhile (D-76).
- The menu's Prototype section duplicates the phone page's settings and offers the demo data sources; it goes before a release.
- A schema change of the store state must migrate or clear the old keys; a state that cannot be read leaves them orphaned.
- If launches or the first backfill feel slow on the watch, pack minute blocks tighter (fewer values per day); S8b puts a write in a full store at ≈ 13 ms.

Elsewhere:
- Dark mode: follow the system once an installed SDK has `dark_mode_service` (D-48).
- Update the evidence brief to v1.3 for the new HRV API (brief §0.2 trigger).
- The host tests run with UBSan in trap mode (`make -C test ubsan`), which needs no runtime library; ASan and UBSan's reports (`make SAN=1`) need libasan and libubsan, which are not installed on this computer.
