# What Baseline shows, and when

This guide explains every value, word and message the watch shows: what it is worked out from, which threshold decides it, and what the app shows while it is still learning. It is written for people who wear the watch and want to know why it says what it says.

Two documents sit next to this one:

- [The evidence brief](pebble-health-evidence-brief.md): why these four metrics, and why they are shown this way.
- [Export formats](EXPORT-FORMATS.md): the files you can export from the phone, field by field.

The thresholds are provisional and may be tuned as the app is tested. The rules come from DESIGN.md §4 (the metrics) and §7 (the screens). In the code, the thresholds are one table in `src/c/derive.c` and the words are in `src/c/text.c`.

## The basics

### Days, nights and wear

- **A day** is a date on the watch's clock, from midnight to midnight. Most days have 24 hours. The day daylight-saving time starts has 23, and the day it ends has 25.
- **A night** belongs to the date you wake up on. The night from Monday evening to Tuesday morning is Tuesday's night.
- **Worn:** a minute counts as worn when the watch has a record for it that PebbleOS marks as real data.
- **A full day** is a day with at least 10 hours worn while awake (sleep doesn't count toward the 10 hours). The export calls it a valid day. Step averages, your step zone and still time use only full days, so a day you took the watch off early doesn't drag them down.
- **A travel day** is a day more than an hour longer or shorter than 24 hours, because you changed time zone. Its steps and still time would not compare with other days, so it is left out of:
  - the weekly steps, your step zone, the days in zone and the 12-week steps;
  - still time;
  - sleep regularity and the wake-time spread.

  Sleep duration and resting heart rate keep it. On the steps chart its bar is dark grey instead of green. A daylight-saving day is not a travel day.

### The weeks the app compares

- **Last 7 days** (steps, still time): the 7 complete days before today. Today never counts, because it isn't over. The home header shows their dates.
- **Last 7 nights** (sleep, resting HR): the nights that ended on the last 7 dates, today included. Last night counts, because it is over by the morning.
- **Your baseline**, or "usual": the 4 weeks (28 days or nights) just before those 7. A metric is compared with its baseline only when at least 14 of those 28 days or nights have a value. Until then its trend says "learning your baseline".

For example, on 8 December:

| | Steps and still time | Sleep and resting HR |
| --- | --- | --- |
| The week | 1–7 December | the nights that ended 2–8 December |
| The baseline | 3–30 November | the nights that ended 4 November – 1 December |

### When values change

- The app works out its values when it runs: when you open it, and at the [daily save](#the-daily-save) at 23:55.
- Steps and still time move on to a new week at midnight.
- Sleep and resting HR change in the morning, the first time the app runs after you wake (or at the daily save).
- The windows roll, so a value can go back to learning. After a week without the watch, for example, the weekly steps need 4 full days again.

### Rounding

The watch rounds every value, because wrist sensors only give estimates. "≈" marks the rounded estimates. The exports keep the exact values.

| Value | Rounded to | Example |
| --- | --- | --- |
| Steps | the nearest 100; thousands as "k" | 7,412 → "≈7.4k a day"; 840 → "≈800 a day" |
| Step zone | the nearest 100 | 7,000 to 8,000 → "7.0–8.0k" |
| Sleep, time in bed | the nearest 15 minutes | 7 h 19 m → "≈7 h 15 m" |
| Wake-time spread | the nearest 5 minutes, halves up | 37.5 → "±40 min" |
| Today's longest still spell | the nearest 5 minutes | 98 minutes → "1 h 40 m" |
| Resting HR | a whole bpm | "54 bpm" |
| Long still spells | 0.1 a day | 1.43 → "1.4 spells a day" |
| Sleep in the App Glance at ExtraLarge text | the nearest half hour | 7 h 24 m → "7.5 h" |

A trend word is decided on the value as stored and shown, so it never contradicts the number beside it.

## Home

The header says "Last 7 days". On its right:

| When | Shows |
| --- | --- |
| No complete day with data yet | "First day" |
| 1 to 6 complete days with any worn minute | "1 day so far" … "6 days so far" |
| From 7 days on | the dates of the last 7 days: "1–7 Dec", or "28 Nov–4 Dec" |

Below the header are the four metric rows, then **Options**, which opens the menu (holding Select on any row opens it too). Select on a metric opens its pages. Up and Down move one page, and an arrow at the bottom right means another page follows. At larger text sizes a page can become two screens, its text first and then its chart.

Each row has a label and a value. On the standard home, a qualifier next to the label says how the week compares. **Trends only** replaces the value and the qualifier with the trend in words.

| Row | Standard: qualifier, value | Trends only |
| --- | --- | --- |
| Steps | "5 of 7 in zone", "≈7.4k a day" | "5 of 7 days in zone" |
| Sleep | "fairly consistent", "≈7 h 15 m" | "Usual · consistent" |
| Resting HR | "usual", "54 bpm" | "Usual range" |
| Still time | "fewer than usual", "1.4 spells a day" | "Fewer than usual" |

Each metric's section below lists every state of its row and its pages.

## Steps

### A day's steps and the weekly average

- **A day's steps** are PebbleOS's step count for the day, the total Pebble Health shows. After a change of time zone, PebbleOS's days no longer line up with the app's, so for the travel day and the days before it the app adds up the minute-by-minute steps instead.
- **The weekly average** ("≈7.4k a day") is the average of the full days among the last 7 days, travel days left out. It needs at least 4 full days.

### Your step zone

Every day has its own step zone.

**Adaptive** (the default). The zone comes from the 10 most recent full days before that day, travel days left out:

1. Sort their step counts and take the value 60 % of the way up: of 10 days, the 6th lowest. This is the goal, a little above a typical day.
2. The goal is at most 10,000, or 8,000 with the age group 60+.
3. The zone runs from 500 below the goal to 500 above it, rounded to 100.

The zone needs at least 3 full days. With 3 to 9 days the goal is still the value 60 % of the way up: of 5 days, the 3rd lowest.

For example, 10 days of 4,200, 5,100, 5,300, 5,500, 5,600, 5,800, 6,100, 6,400, 7,000 and 9,200 steps:

- The 6th lowest is 5,800, so the zone is 5,300–6,300.
- 8 of those 10 days reached 5,300.
- With a goal of 11,200, the cap would make the zone 9,500–10,500.

The zone follows your recent days: it rises as you walk more and comes down after a quiet stretch, but never above the cap. The detail page's footer shows today's zone.

**Fixed.** You choose the lowest and highest number on the phone, from 1,000 to 30,000. Every day uses that zone, the days of the past week included. Switching back to Adaptive brings back each day's own zone.

### Days in zone

"5 of 7 in zone" counts the last 7 days whose steps reached that day's zone. Reaching the zone means reaching its lower number. Going above the top still counts: the zone has no "too much".

- **The "of 7"** counts every day from your first day with data on, worn or not. A day without the watch counts as a day not in zone.
- **Travel days** are left out of both numbers ("4 of 6").
- **A day without a zone** (one of your first days) is not in zone.
- **No streaks:** a day out of the zone breaks nothing.

### Compared with your baseline

The weekly average is compared with the average of the full days in the 4 weeks before, travel days left out (at least 14 such days):

| Weekly average | Word |
| --- | --- |
| within 10 % of the baseline, either way | "around your baseline" |
| lower | "less than usual" |
| higher | "more than usual" |

Only Trends only shows this word, on the steps page ("in zone · around your baseline"). The standard screens show the days in zone instead.

### What the screens say

**Home row:**

| Situation | Standard | Trends only |
| --- | --- | --- |
| Fewer than 4 full days in the last 7 | "learning your baseline", "N more days" | "N more days" |
| A weekly average and a zone today | "5 of 7 in zone", "≈7.4k a day" | "5 of 7 days in zone" |
| A weekly average, no zone today | "learning your baseline", "≈7.4k a day" | "Learning your baseline" |

"N more days" is 4 minus the full days in the last 7.

**Page 1, "Steps · Last 7 days":**

| Situation | Headline and sub | Footer |
| --- | --- | --- |
| Fewer than 4 full days | "N more days" / "until your weekly average" | as below |
| Standard | "≈7.4k a day" / "5 of 7 days in your zone" (no sub without a zone today) | "Your zone: 7.0–8.0k", or "Your zone: after 3 full days" before there is one |
| Trends only | "5 of 7 days" / "in zone · around your baseline" ("less than usual", "more than usual" or "learning your baseline"); "Learning your baseline" without a zone today | "Grey band: your zone" |

The chart has a bar for each of the last 7 days and today, with the day's letter under it (today's in bold):

- Today's bar is an outline, because the day isn't over.
- Each day's own zone is a grey band behind its bar, so a zone that changed during the week shows where it changed.
- A travel day's bar is dark grey. A day without data has no bar.

**Page 2, "Steps · 12 weeks":** "Weekly average".

- One dot per week (Monday to Sunday) for the last 12 weeks; this week's dot is the last and largest, from its complete days so far.
- Only full days count, travel days left out. A week without one leaves a gap in the line.
- The grey band is the reference range of 7,000–10,000 steps, or 6,000–8,000 with the age group 60+. The footer says "Band: 7–10k reference" or "Band: 6–8k reference".
- Trends only leaves out the "7k" and "10k" labels, and the footer says "Grey band: reference range".

**Page 3, "How accurate is this?":**

> Wrist step counts can be about 10% off, more when you push a pram or carry bags.
> Most of the benefit comes from moving out of the very low range, not from chasing 12k or more.

## Sleep

### What is counted

- **Sleep periods.** PebbleOS detects sleep from wrist movement and reports it as sleep sessions. The app joins sessions at most 60 minutes apart into one sleep period.
- **Main sleep and naps.** A period belongs to the date it ends. The longest period ending on a date is that night's main sleep; the others are naps. The watch doesn't show naps; the export has them (`nap_min`). An afternoon nap that is longer than the night's sleep becomes the main sleep.
- **Time in bed** runs from the start of the main sleep to its end.
- **Estimated sleep** is the minutes inside the main sleep that PebbleOS counted as asleep, so the awake gaps between sessions are left out. Wrist trackers tend to count quiet time awake as sleep.
- **The weekly sleep** ("≈7 h 15 m a night") is the average estimated sleep of the last 7 nights that have a main sleep, travel nights included. It needs at least 4 such nights.

### Compared with your baseline

The weekly sleep is compared, to the minute, with the average estimated sleep of the nights in the 4 weeks before (at least 14 nights with a main sleep):

| Weekly sleep | Home (Trends only) | Sleep page (Trends only) |
| --- | --- | --- |
| within 20 minutes of the baseline, either way | "Usual" | "Usual duration" |
| shorter | "Shorter" | "Shorter than usual" |
| longer | "Longer" | "Longer than usual" |

Only Trends only shows these words. The standard screens show the hours.

### Regularity

Regularity is the Sleep Regularity Index (SRI). It asks how often you are asleep, or awake, at the same clock time on consecutive days:

1. **Pairs of days.** For every minute of the clock, the app compares whether you were asleep at that time on one day and at the same time on the next. It does this for the 8 days ending today, which make 7 pairs of days. If those 8 days don't have enough data, it uses the 8 days ending yesterday.
2. **Minutes that count.** Only minutes the watch was worn on both days count. The hour the clock skips or repeats on a daylight-saving day is left out. A travel day pairs with neither neighbour.
3. **The score.** SRI = −100 + 200 × the share of minute pairs that agree. 100 means every pair matched.
4. **Enough data.** It needs 120 hours of minute pairs. That means wearing the watch most of the day and night, for example 6 days and nights in a row.
5. **Awake at night counts.** The SRI uses the sleep sessions themselves, so time awake in the night counts as awake.

The words come from the SRI rounded to a whole number. The bands follow a large UK study (Windred et al. 2024), in which a fifth of people scored below 71.6 and two fifths at 83.2 or more:

| SRI | Word |
| --- | --- |
| 71 or lower | "variable" |
| 72 to 83 | "fairly consistent" |
| 84 or higher | "very consistent" |

Pebble detects sleep differently from that study, so the bands are a starting point. The watch doesn't show the SRI itself; the export has it (`sri_7d`). Trends only shortens both consistent bands to "consistent".

### Wake-time spread

The spread is how much your wake-up time varied over the last 7 nights. It is the standard deviation of the main sleep's end times on the clock: roughly, how far a typical morning was from your average wake time.

- **Nights:** travel nights are left out. It needs at least 4 nights, and a weekly sleep value.
- **Shown** rounded to 5 minutes, as "Wake time varied ±40 min".
- **Example:** waking at 06:30, 07:00, 07:15, 06:45 and 08:30 gives an average of 07:12 and a spread of 41.8 minutes, shown as "±40 min" ("somewhat").

Trends only puts the rounded spread in words:

| Spread | Word |
| --- | --- |
| up to 30 minutes | "a little" |
| 35 to 60 minutes | "somewhat" |
| more than 60 minutes | "a lot" |

### What the screens say

**Home row:**

| Situation | Standard | Trends only |
| --- | --- | --- |
| Fewer than 4 nights with a main sleep in the last 7 | "learning your baseline", "N more nights" | "N more nights" |
| A weekly value and a regularity band | "variable", "fairly consistent" or "very consistent", with "≈7 h 15 m" | the length word and the band: "Usual · consistent", "Shorter · variable", "Longer · consistent" |
| A weekly value, regularity not known yet | "learning your baseline", "≈7 h 15 m" | the length word alone: "Usual", "Shorter" or "Longer" |
| A weekly value, fewer than 14 baseline nights | as above | "Learning your baseline" |

"N more nights" is 4 minus the nights with a main sleep in the last 7.

**Page 1, "Sleep · Last 7 nights":**

| Situation | Headline | Sub | Footer |
| --- | --- | --- | --- |
| Fewer than 4 nights | "N more nights" | "until your weekly average" | none |
| Standard | "≈7 h 15 m a night" | "Variable timing", "Fairly consistent timing", "Very consistent timing", or "Timing: learning your baseline" | "Wake time varied ±40 min"; none without a spread |
| Trends only | "Usual duration", "Shorter than usual", "Longer than usual", or "Learning your baseline" | as standard | "Wake time varied a little", "somewhat" or "a lot" |

The chart has a row for each of the last 7 nights, with the letter of the day you woke (last night's in bold):

- A bar runs from the start of the main sleep to its end, on an axis from 22:00 to 10:00 (labelled 22, 2, 6, 10).
- A night outside the axis is cut at its edges.
- Trends only keeps the clock times: they place the nights, and are not measurements.

With **Hide individual nights** on, the chart has no bar per night. One bar, "Average of 7 nights", runs from the average start to the average end, on a grey band showing the average wake time ± the spread.

**Page 2, "Sleep · Last 7 nights":**

- Standard: "Time in bed ≈7 h 30 m" and "Estimated sleep ≈7 h 15 m", the averages of the last 7 nights with a main sleep. With fewer than 4 such nights: "N more nights" / "until your weekly average".
- Trends only: "Time in bed is longer than estimated sleep, as is usual for wrist trackers."
- The chart: one bar per week (Monday to Sunday) of the average estimated sleep, for the last 12 weeks. This week's bar is the last, and includes last night.
  - The scale runs from 5 to 10 hours.
  - The grey band is 7–9 hours ("Grey band: 7–9 h"; Trends only: "Grey band: guideline range").
  - Travel nights count.

**Page 3, "How accurate is this?":**

> Wrist trackers overestimate sleep and miss time awake, especially on restless nights.
> This shows timing and trends, not sleep quality.
> Deep sleep isn't shown: the wrist can't measure it reliably.

## Resting heart rate

### What is counted

- **A night's resting HR.** The app takes the heart-rate readings from the worn minutes of the main sleep and sorts them. The value 10 % of the way up (the 10th percentile) is the night's resting HR: close to your lowest, without hanging on one stray low reading. A night needs at least 12 readings; a night with fewer has no value.
- **The value shown** ("54 bpm") is the median, the middle value, of the nightly values of the last 7 nights. With an even number of nights it is the average of the two middle ones, rounded half up. It needs at least 3 nights with a value.
- **Your usual range** ("51–57") comes from the nightly values of the 4 weeks before the last 7 nights. It runs from the 10th to the 90th percentile, so it holds the middle 80 % of those nights. It needs at least 14 nights with a value.
- **The trend** compares the value shown with the range:

  | Value | Standard | Trends only |
  | --- | --- | --- |
  | inside the range, its edges included | "usual" | "Usual range" |
  | below the range | "lower than usual" | "Lower than usual" |
  | above the range | "higher than usual" | "Higher than usual" |

- **Before the range exists**, the row says "range in N nights". N estimates how many more nights with a value the app needs. 14 of them must fall in the 4 weeks before the last 7 nights, so the first range takes at least 21 nights with a value. N is never less than 1.

Resting HR measured during sleep is lower than a resting heart rate taken at a clinic, so the app shows no population norms. Compare it with your own range.

### The note when it is higher than usual

This note is off by default. Turn on "Note when higher than usual" on the phone to get it.

It shows when each of the last 3 nights (last night and the 2 before it) has a resting HR at least 5 bpm above your baseline. The baseline here is the median of the nights in the 4 weeks before the last 7. The note needs your usual range, so it can't appear before there are 14 such nights.

The resting HR page then shows, in place of its footer:

> Higher than your baseline for 3 nights. This often happens with illness, alcohol, short sleep, stress or altitude.

It is text only: no vibration, no colour, nothing on home. It goes away as soon as one of the last 3 nights is below that level or has no value. Trends only uses the same words, because they contain no measurement. Altitude is named because it raises resting HR and the watch can't detect it. The phone can: with Record altitude on in the phone's settings, the export has each night's altitude next to its resting HR ([Export formats](EXPORT-FORMATS.md#summary-csv)).

### What the screens say

**Home row:**

| Situation | Standard | Trends only |
| --- | --- | --- |
| Fewer than 3 nights with a value in the last 7 | "learning your baseline", "N more nights" | "N more nights" |
| A value, no usual range yet | "range in N nights", "54 bpm" | "Range in N nights" |
| A value and a usual range | "usual", "lower than usual" or "higher than usual", with "54 bpm" | "Usual range", "Lower than usual" or "Higher than usual" |

"N more nights" is 3 minus the nights with a value in the last 7.

**Page 1, "Resting HR · Last 7 nights":**

| Situation | Headline | Sub | Footer |
| --- | --- | --- | --- |
| Fewer than 3 nights | "N more nights" | "until your first value" | "One dot per night" |
| A value, no range: standard | "54 bpm" | "Usual range in N nights" | "One dot per night" |
| A value, no range: Trends only | "Range in N nights" | "vs the 4 weeks before" | "One dot per night" |
| A value and a range: standard | "54 bpm" | "In your usual range · 51–57", "Below your usual range · 51–57" or "Above your usual range · 51–57" | "Grey band: your usual range" |
| A value and a range: Trends only | "Usual range", "Lower than usual" or "Higher than usual" | "vs the 4 weeks before" | "Grey band: your usual range" |

The chart has one dot for each night with a value over the last 90 nights, labelled "90 nights ago" and "now". The last 7 nights are larger and green, and the usual range is a grey band. The chart has no bpm labels. When the note shows, it takes the place of the labels and the footer.

**Page 2, "How accurate is this?":**

> Measured from your lowest heart rates during sleep, so it is lower than a resting heart rate taken at a clinic.
> Compare it with your own trend, not with charts online.

## Still time

### What is counted

- **A still minute** is a minute that is awake (outside every sleep period), worn, and without steps. The design also asks for almost no wrist movement, but that threshold still has to be measured on the watch. Until then a minute without steps counts as still, whatever the wrist does.
- **A long still spell** is 60 or more still minutes in a row.
  - One minute of fidgeting (moving, with fewer than 10 steps) doesn't end it.
  - It ends at two minutes in a row that aren't still, a minute with 10 or more steps, sleep, or a minute without data (the watch off).
  - It runs from its first still minute to its last, a fidget minute in between included.
- **The weekly value** ("1.4 spells a day") is the number of long spells per day, averaged over the full days of the last 7, travel days left out. It needs at least 4 full days.
- **The trend** compares the weekly value with the average of the full days in the 4 weeks before (at least 14, travel days left out). Both are rounded to 0.1 first, and the margin is 20 % of the baseline, rounded down to 0.1, but at least 0.3 spells a day:

  | Weekly value | Standard | Trends only |
  | --- | --- | --- |
  | within the margin, either way | "usual" | "Usual" |
  | lower | "fewer than usual" | "Fewer than usual" |
  | higher | "more than usual" | "More than usual" |

  With a baseline of 1.0 a day, 0.7 to 1.3 is usual. With 2.5, 2.0 to 3.0 is usual.

Still time has no goal and no judgement: it is context. "Fewer" is not "better" in the app's words.

### What the screens say

**Home row:**

| Situation | Standard | Trends only |
| --- | --- | --- |
| Fewer than 4 full days in the last 7 | "learning your baseline", "N more days" | "N more days" |
| A weekly value, fewer than 14 baseline days | "learning your baseline", "1.4 spells a day" | "Learning your baseline" |
| A weekly value and a baseline | "usual", "fewer than usual" or "more than usual", with "1.4 spells a day" | "Usual", "Fewer than usual" or "More than usual" |

"N more days" is 4 minus the full days in the last 7.

**Page 1, standard: "Still time · Today".** This page is about today so far:

| | Shows |
| --- | --- |
| Headline | "No long spells", "1 long spell", "2 long spells", … |
| Sub | "60+ min · none so far today", or "60+ min · longest 1 h 40 m" |
| Footer | "This week: 1.4 spells a day", or "This week: in N more days" while learning |

**Page 1, Trends only: "Still time · Last 7 days":**

| | Shows |
| --- | --- |
| Headline | the weekly trend ("Usual", "Fewer than usual", "More than usual", "Learning your baseline"), or "N more days" |
| Sub | "long still spells (60+ min)" |
| Chart | today's timeline as a picture, labelled "Today so far", without counts or durations |
| Footer | "Black line: now" |

The timeline shows today from 06:00 to midnight (labelled 6, 12, 18, 24). Each pixel covers about 6 minutes and shows what most of them were:

| Colour | Meaning |
| --- | --- |
| green | a long still spell |
| light grey | still |
| white | moving |
| dark grey | asleep |
| a dotted line | no data (in the legend only when today has some) |
| hatched | later today |
| black line | now |

**Page 2, "Still time · Last 7 days":**

- The headline is "1.4 spells a day" (Trends only: the trend word; while learning: "N more days").
- Below it is a small timeline for each of the last 7 days, 06:00 to midnight. A day without minute data stays blank.
- The footer says "Green: long spells (60+ min)".

**Page 3, "How accurate is this?":**

> Estimated from wrist movement.
> Typing can look active, and pushing a trolley can look still.
> A long still spell is context, not a goal.

## How long until each value appears

| Value | Needs | With the watch worn every day, from the start |
| --- | --- | --- |
| Weekly steps | 4 full days in the last 7 | 4 days |
| Step zone | 3 full days before today | 3 days |
| Steps against your baseline (Trends only) | 14 full days in the 4 weeks before the last 7 days | 3 weeks |
| Weekly sleep | 4 nights with a main sleep in the last 7 | 4 nights |
| Wake-time spread | 4 nights in the last 7, travel nights left out | 4 nights |
| Regularity | 120 hours of minute pairs in 8 days | about 6 days and nights |
| Sleep against your baseline (Trends only) | 14 nights in the 4 weeks before the last 7 | 3 weeks |
| Resting HR | 3 nights with a value in the last 7 | 3 nights |
| Usual range, and the note | 14 nights with a value in the 4 weeks before the last 7 | 3 weeks |
| Weekly still time | 4 full days in the last 7 | 4 days |
| Still time against your baseline | 14 full days in the 4 weeks before the last 7 | 3 weeks |
| Values in the App Glance | weekly steps and weekly sleep | 4 days and 4 nights |

On its first launch the app reads the history PebbleOS still has, up to 100 days back, so steps and still time can start with days from before you installed it. PebbleOS keeps only last night's sleep, so sleep, regularity and resting HR start from the first night.

## Other screens and messages

### On the watch

| Screen | When |
| --- | --- |
| "Reading your data…" with a progress bar | The app is reading new data from PebbleOS. A normal launch takes a fraction of a second; the first launch, which reads up to 100 days, can take about half a minute |
| "Pebble Health is off", "Turn on Pebble Health in the Pebble app to use Baseline.", "Select: options" | PebbleOS reports step data as not available from the start of yesterday until now |
| "Insights paused", "Your data is still being saved.", "Select: options" | Pause insights is on. There is no reminder to resume |
| "Saving today's data…", "Back to your watch face in a moment." with a progress bar | The [daily save](#the-daily-save). It ends when the data has reached the phone, after 15 seconds without the phone, or after a minute. Back ends it early |

### The menu

The menu (Options on home, or hold Select) has:

- **Trends only** ("Show trends, hide numbers") and **Pause insights** ("Data is still saved"). The checkbox shows whether each one is on.
- **Sync**, which shows the sync's status. The app syncs by itself whenever it runs and the phone is in reach.

  | Status | When |
  | --- | --- |
  | "Sending to phone… 40%" | a sync is running |
  | "Phone did not answer" | the last sync failed |
  | "Last synced 2 h ago" | the time since the last sync: "just now" (under 2 minutes), "N min ago", "N h ago" (under 48 hours), then "N days ago" |
  | "Not synced yet" | never synced, and the phone hasn't answered in this run |
  | "Waiting for the data…" | never synced; the phone has answered, and the sync starts once the watch has read its data |
  | "Demo data is not sent" | the watch shows demo data (prototype) |

- **About** ("These metrics and their limits"):

  > Four things that matter for your health over the years, each compared with your personal baseline.
  > Steps: a weekly average and a zone that adapts to you.
  > Sleep: how long, and how regular.
  > Resting heart rate: from your lowest heart rates at night.
  > Still time: long spells of sitting still, as context.
  > No scores, no streaks, no alerts. Values are rounded because wrist sensors only give estimates. Each metric ends with a page on how accurate it is.

The menu's Prototype section stands in for the phone's settings page while the app is a prototype: see the [README](../../README.md#the-prototype-menu).

### The App Glance

The launcher shows a line under the app's name. The first case that applies, from the top, decides it:

| Case | Line |
| --- | --- |
| Pause insights is on | "Insights paused" |
| Trends only is on | no line |
| Weekly steps or weekly sleep is still learning (also when Pebble Health is off) | "Learning your baseline" |
| Otherwise | "≈7.4k steps · ≈7 h 15 m": the weekly steps and sleep. At ExtraLarge text, sleep is rounded to half hours so the line fits: "≈7.4k steps · ≈7.5 h" |

The app sets the line as it closes, once it has finished reading its data. An app closed before that leaves the previous line.

## Settings that change what you see

All settings are on the phone's settings page. Trends only and Pause insights are also in the watch's menu.

| Setting | Default | What it changes |
| --- | --- | --- |
| Trends only | off | Every number becomes a trend in words, on every screen. Charts keep their shapes: the 12-week steps chart loses its "7k" and "10k", and the sleep chart keeps its clock times. Still time shows today's timeline as a picture. The App Glance has no line. The exports keep every value |
| Pause insights | off | Home shows "Insights paused" and the metrics can't be opened; the App Glance says "Insights paused". The watch still saves and syncs your data. Each day saved while paused is marked in the export (flag 16) |
| Target zone | Adaptive | Fixed uses your two numbers as the zone for every day ([Your step zone](#your-step-zone)) |
| Age group | Under 60 | 60+ caps the adaptive zone at 8,000 instead of 10,000, and the 12-week steps band becomes 6,000–8,000 instead of 7,000–10,000 |
| Hide individual nights | off | The sleep chart shows only the average of 7 nights and the wake-time spread, never a single night |
| Note when higher than usual | off | Shows the resting HR note ([above](#the-note-when-it-is-higher-than-usual)) |
| Restore defaults | | Sets every setting above to its default; Save settings sends them to the watch |

## The daily save

Every day at 23:55 the app opens by itself, saves the day's data on the watch, and sends it to the phone if the phone is in reach. It shows "Saving today's data…" and ends when the data has reached the phone, after 15 seconds without the phone, or after a minute. It is not a setting: it always runs.

**Why 23:55:** at midnight PebbleOS deletes the day's walks and the sleep that ended that morning. The app keeps a night only if it runs between your waking and midnight on that day. The daily save makes sure it does.

**When the phone gets your data:** at the daily save when the phone is in reach, and every time you open the app. When the phone isn't there, the watch keeps the data and sends it the next time (minute data for up to 45 days: see [When a day or night has no value](#when-a-day-or-night-has-no-value)).

**With Record altitude on** (in the phone's settings), the phone looks for its position before the data is sent, for up to 10 seconds. Each sync starts that much later, so the daily save can show "Saving today's data…" up to 10 seconds longer.

## When a day or night has no value

| What is missing | Why it can happen | What it affects |
| --- | --- | --- |
| A full day | Fewer than 10 hours worn while awake, for example the watch was charging or left off | The day is out of the weekly steps, your step zone's history and still time. It still counts in the "of 7" of days in zone |
| A main sleep | PebbleOS detected no sleep, the watch wasn't worn, or the night was never saved (the app didn't run between your waking and midnight) | Sleep, wake-time spread and resting HR have no value for that night |
| A night's resting HR | Fewer than 12 heart-rate readings during the main sleep, for example with a loose strap | The night is out of the resting HR, the usual range and the note |
| Regularity | Fewer than 120 hours of minutes worn at the same clock time on consecutive days, for example the watch charging at night | The home row says "learning your baseline" next to the sleep value |
| A day in steps, still time and regularity | It was a travel day | See [Days, nights and wear](#days-nights-and-wear) |
| Minutes in the export | The watch deletes minutes it couldn't send to the phone within 45 days | Only the export: see [Lost minutes](EXPORT-FORMATS.md#lost-minutes) |

## Every threshold

| Threshold | Value |
| --- | --- |
| Full day | at least 10 hours worn while awake |
| Sleep sessions joined into one period | at most 60 minutes apart |
| A weekly value | at least 4 full days in the last 7 (steps, still time), or 4 nights with a main sleep (sleep) |
| The weekly resting HR | at least 3 nights with a value in the last 7 |
| A night's resting HR | the 10th percentile of at least 12 readings |
| Usual range | the 10th to 90th percentile of the nights in the 4 weeks before the last 7 |
| A baseline (any metric) | at least 14 of the 28 days or nights before the last 7 |
| Step zone | the 10 most recent full days; at least 3; the value 60 % of the way up; ± 500; rounded to 100 |
| Step zone cap | 10,000; 8,000 with the age group 60+ |
| Steps "around your baseline" | within 10 % |
| Sleep "usual" | within 20 minutes |
| Regularity | at least 120 hours of minute pairs; "variable" up to 71, "fairly consistent" 72–83, "very consistent" from 84 |
| Wake-time spread | rounded to 5 minutes; "a little" up to 30, "somewhat" up to 60, "a lot" above |
| Resting HR "usual" | inside the usual range, its edges included |
| Resting HR note | 3 nights in a row, each at least 5 bpm above the baseline median |
| Long still spell | 60 minutes; one fidget minute under 10 steps allowed |
| Still time "usual" | within 20 % of the baseline (rounded down to 0.1), at least 0.3 spells a day |
| Steps reference band (page 2) | 7,000–10,000; 6,000–8,000 with the age group 60+ |
| Sleep reference band (page 2) | 7–9 hours |
