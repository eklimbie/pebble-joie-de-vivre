---
alwaysApply: true
---

# Working on Baseline

A Pebble Time 2 watchapp in C. It shows weekly trends for steps, sleep, resting heart rate and still time. Its phone side is PebbleKit JS (sync, the settings page, the export), plus a phone plugin that saves the export in a folder. `emery` is the only target platform (D-02).

## Where to find things

| To know | Read |
| --- | --- |
| What the app must do: metrics, storage, sync, UI, settings, phone side | DESIGN.md, the spec |
| Why something is the way it is (D-numbers) | docs/decisions.md |
| What the watch and phone do, as measured (S-numbers) | docs/spikes.md |
| Where the build stands, what comes next, what is open | docs/STATUS.md |
| The health evidence ("brief §3.5") | docs/user/pebble-health-evidence-brief.md |
| How one launch runs through the code | docs/READING-THE-CODE.md |
| What each metric, word and message on the watch means, and when it shows | docs/user/METRICS.md |
| What the export files hold, field by field (CSV, JSON) | docs/user/EXPORT-FORMATS.md |
| What a screen should look like | DESIGN.md §7, then the app on the emulator (Verify your work) |
| A code-review finding (F-numbers) | docs/CODE-REVIEW.md: closed, history only |

DESIGN.md (60 KB) and docs/decisions.md (35 KB) are long: don't read them whole. Find the part, then read only those lines:

```bash
grep -n '^##' DESIGN.md               # the outline, with line numbers
grep -n '^### 7.13' DESIGN.md         # one section
grep -n '| D-49 ' docs/decisions.md   # one decision: a single table row
grep -n '^| \**S18' docs/spikes.md    # one spike: its question and its results
grep -rn 'D-49\|§7.13' src test       # where the code implements it
```

Open the code review, the evidence brief and `spikes/` only when the task needs them.

The documents for users of the app are in `docs/user/`: the guide to what the watch shows (METRICS.md), the export formats and the evidence brief.

## Keeping the docs right

- **One fact, one place.** Link to it instead of repeating it. This file is the only map of the code.
- **The spec follows the code.** Change DESIGN.md in the same change as the code it describes, in place, in the present tense. §1–9 say what is true now: no "was", "no longer" or "since v1.x". Git keeps the history.
- **The user docs follow the app.** docs/user/ tells users what the app does now, so a change to what they see or get updates it in the same change, in the present tense, like the spec:
  - docs/user/METRICS.md: anything the watch shows or decides. That is a threshold, window or rule (`derive.c`), a word, message or number format (`text.c`, the UI files), a page or chart (`pages.c`), a setting's effect (§8), the App Glance, or the sync and wakeup messages. It restates DESIGN.md §4, §7 and §8 for users, so it changes whenever they do.
  - docs/user/EXPORT-FORMATS.md: the export files and the code that writes or reads them (`export.js`, `decode_export.py`).
  - The evidence brief changes only by its own procedure (brief §0.3), not with the code.
- **Decisions are added, not edited.** A new or changed decision gets a new D-row with the next free number. Mark the row it replaces "Superseded by D-xx" in its Revisit column and move it to "No longer in effect" at the end. Don't add dated notes to old rows.
- **Spikes:** a new question goes in the Questions table of docs/spikes.md, its result in Results. The spec gets only the conclusion, with its S-number.
- **Status:** in docs/STATUS.md, delete finished steps and open items. Don't mark them done.
- **IDs are permanent.** Never renumber or reuse a § (DESIGN.md), D-, S- or F-number: the code cites them. New code comments cite D- and § numbers, not F-numbers. `make -C test` fails when a cited ID does not exist, or when the code or the spec cites a decision that is no longer in effect (tools/check_doc_refs.py).
- **Versions:** when the spec changes, bump the version and date in DESIGN.md's header. There is no revisions table: git keeps what changed.
- **Closed reviews are frozen.** Don't edit docs/CODE-REVIEW.md.
- **The code map below:** update it when a file is added, moved or removed.

## Code map

```text
src/c/main.c           launch (user or wakeup), App Glance (§3, §7.10)
src/c/model.{c,h}      settings (§8); the build: ingest from a source → store → derive → the summary the UI reads
src/c/source_watch.c   ingest: one local day from HealthService
src/c/source_demo.c    ingest: generated demo days (prototype, D-56)
src/c/store.{c,h}      persist layout (§5): records, state, pruning, build plan. Pure
src/c/store_pebble.c   the store's persist calls on the watch
src/c/tz.{c,h}         the offset log: the watch's UTC offset over time, and each local day's start, length and clock (§4, D-111). Pure
src/c/derive.{c,h}     metrics (§4): steps, zone, sleep periods, SRI, RHR, still spells, trends; the threshold table. Pure
src/c/text.{c,h}       display wording and number formatting (§4.7, §7). Pure
src/c/sync_pack.{c,h}  sync message contents (§6): META, the settings bytes, the record iterator. Pure
src/c/sync.{c,h}       AppMessage: HELLO, acks, retries, status for the menu (§6)
src/c/wake.{c,h}       the daily wakeup and how the last run ended (§7.11)
src/c/prof.{c,h}       launch timing for the app log (prototype)
src/c/theme.h          colour tokens and the margin (D-31, D-48)
src/c/ui/              home (list), detail (pager), pages (layout, charts), menu, about, saving; draw.c has the type scale (§7.13)
src/pkjs/index.js      the phone side of sync, into localStorage (§6, §9.1); settings (§8)
src/pkjs/settings_page.js  the settings page: one HTML page opened as a data: URL (§9.2)
src/pkjs/export.js     the summary CSV, the archive JSON and its parts (§9.3)
src/pkjs/altitude.js   Record altitude: the phone's altitude at each launch, kept for the export (§9.4)
src/plugin/main.js     the phone plugin: saves the export files in a folder (§9.3, D-86)
src/plugin/plugin.js   generated by the build from export.js and main.js (tools/make_plugin.py): don't edit
resources/images/      the 25×25 launcher icon (D-77)
design/icons/          store icons (80, 144) and the SVG
test/                  host tests; the Makefile lists what each one compiles
tools/                 decode_export.py (reference decoder for the archive), make_icons.py, make_plugin.py, check_doc_refs.py (the cited IDs exist)
spikes/probe/          throwaway app for the hardware spikes S3–S8
```

Files marked Pure make no Pebble API calls, so `test/` compiles them with the host's gcc. Keep them that way.

Every source file starts with a header: what it does, where it runs in a launch, the spec it implements, and the memory it owns.

## Commands

```bash
pebble build                               # also regenerates src/plugin/plugin.js
make -C test                               # host tests and the check of cited IDs (needs node and python3)
make -C test docs                          # only the check of cited IDs
make -C test ubsan                         # the C tests with UBSan in trap mode
make -C test page                          # the settings page in headless Chrome; screenshots in test/build/
pebble install --emulator emery            # or --phone <ip>
pebble emu-app-config --emulator emery     # the settings page from the emulator's phone, in a browser
python3 tools/decode_export.py <export.json> --minutes minutes.csv --daily daily.csv
python3 tools/make_icons.py                # redraws the icons
```

For more about a `pebble` command, add `--help`.

## Verify your work

After every change, build, run the host tests, install, look at the result and read the log. Don't stop at a successful build.

```bash
pebble install --emulator emery --logs                  # the app log; stop it once the app is up
pebble screenshot --scale 6 --no-open screenshot.png    # then view screenshot.png
pebble emu-button click select                          # up, down, select, back; --duration 2000 holds (holding Select opens the menu); --repeat 5
pebble emu-set-content-size --emulator emery large      # medium, large or x-large; launch the app again to apply it
```

- **UI changes:** check them at Medium, Large and ExtraLarge (§7.13) against §7. Screenshots apply colour correction, so the accent looks muted: add `--no-correction` to compare colours. Before you stop, look at the screenshot again for anything clipped, misaligned, or different from the spec or the request, and fix it.
- **User docs:** before you stop, check whether the change alters anything a user sees, sets or exports. If it does, docs/user/ changes with it (Keeping the docs right).
- **Health values in the log:** they appear only in a build with `JDV_LOG_HEALTH` set to 1 in `model.h` (D-103). Keep it at 0 in commits.
- **Log streams:** `pebble logs --emulator emery` runs until Ctrl-C, so run it in the background and stop it before moving on. On the real watch (`--phone <ip>`), an open log stream keeps Bluetooth on and drains the watch and the phone. Stop it as soon as you have what you need.
- **No window server:** add `--vnc` to every command that talks to the emulator.

## Pebble SDK

- **Docs:** <https://developer.repebble.com>, with an index of every page at <https://developer.repebble.com/llms.txt>. Add `.md` to any page's URL to get Markdown.
- **Headers:** the app builds against `~/.local/share/pebble-sdk/SDKs/4.44/sdk-core/pebble/emery/include/pebble.h`.
