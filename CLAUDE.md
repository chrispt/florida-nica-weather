# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Race weather dashboard for the Florida NICA (National Interscholastic Cycling Association) mountain bike season. Provides real-time weather monitoring, risk assessment (lightning, trail damage, wind, heat), and go/no-go decision support for league directors and event staff.

## No live lightning detection

**The dashboard cannot detect lightning.** The Blitzortung feed never delivered a strike and its provider's terms forbid use for storm warnings, so the client and the lightning monitor widget were removed. A static, non-dismissible notice in `index.html` (`.lightning-notice`) tells staff not to rely on the page for lightning and to use a trusted lightning detection app (no app is named). The race-day panel, Share Status, notification menu and policy section say the same. Forecast lightning risk and NWS alerts are unchanged.

- No text may suggest live detection, and no quiet state may imply that lightning is absent.
- Strike handling still exists in scoring (`riskAssessment.js`, `dayLanes.js`) and in the renderers it drives (`penMarks.js`, `hourlyTimeline.js`, `loadStatus.js`, banner, check-ins, strip, event list, selector). **It is unreachable**: nothing writes `store.lightningStrikes`. Descriptions of strikes and the all-clear wait below apply only if a permitted feed is added.

## Commands

- `npm run dev` — Start Vite dev server on port 3000 (auto-opens browser)
- `npm run build` — Production build to `dist/`
- `npm run preview` — Preview production build locally

No test framework, linter, or formatter is configured.

## Architecture

**Vanilla JS + Vite** — No framework. ES modules with manual DOM manipulation. All UI rendering functions take a container element and imperatively set `innerHTML` or append children.

### Data Flow

1. `src/main.js` orchestrates: finds next race → parallel-fetches weather for all remaining races → runs risk assessment → renders UI
2. Weather data flows through a centralized **Store** (`src/state/store.js`) — a simple pub/sub state container keyed by race ID
3. Risk scores (0-100) are computed per-category by pure functions in `src/config/riskAssessment.js`, then mapped to four levels: GREEN (0-25) / YELLOW (26-50) / ORANGE (51-75) / RED (76-100). Boundaries are exclusive (25 is GREEN, 50 is YELLOW, 75 is ORANGE). Scoring is per event day, see Per-day scoring below.

### Key Modules

- **`src/config/raceSchedule.js`** — Season schedule with GPS coordinates per venue. **Update this file each season** with new dates/venues.
- **`src/config/riskAssessment.js`**: Pure scoring functions: `scoreLightning`, `scoreTrailDamage`, `scoreWind`, `scoreHeatRisk`, `scoreHeavyRain`, `scoreAirQuality`. A day's overall = max of all six categories (unweighted). NWS alerts during event hours raise the level via the `NWS_ALERT_LEVELS` table (see Weather rules and sources). Strike data, if ever supplied, puts lightning in the ORANGE band on an event day only (no source supplies it, see above).
- **`src/config/constants.js`** — All thresholds (CAPE, WBGT, trail moisture, wind), `NWS_ALERT_LEVELS`, `NICA_ACTIONS` (action text per hazard and level), API URLs, weather code mappings, refresh intervals.
- **`src/api/openMeteo.js`** — Open-Meteo forecast API (hourly + daily + 7-day past data + soil moisture). Also 15-min nowcast for races within 2 days.
- **`src/api/nwsAlerts.js`**: NWS Alerts API integration (`message_type=alert,update`, since a continued warning arrives as an update), filtered to race time windows. An alert's `expires` field holds the hazard end (NWS `ends`, else `expires`; `endGiven` is false in the second case). Replaced entries are dropped only when clear: urgency "Past" with every VTEC action CAN or UPG, or listed in the `references` of a newer Update in the same reply for the same event name and VTEC event that did not lose the end time. Anything unclear is kept.
- **`src/utils/alertTime.js`**: The one definition of an ended alert and of end-time wording (weekday, Eastern, "ET"). Ended needs `endGiven`, an end after the onset, and that time passed; otherwise the alert still reads as in effect. An ended alert is labeled expired on every surface that words its end; wording only, the level does not change (except the existing rule for an event with no weather). Without `ends` the end reads "end time not given"; VTEC EXP entries skip the end-after-onset test; ends 6 or more days off show month and day. `currentRisk` rewords a result whose level-setting alert has ended: it names a same-level alert still in force (any event day), and says expired only when there is none. Any surface that names the override alert must go through it.
- **`src/api/openMeteoClimate.js`** — Climate normals for rainfall departure calculation.
- **`src/ui/`** — Rendering functions. Each exports a `render*` function that targets a DOM container from `index.html`.
- **`src/ui/penMarks.js`**: Hand-drawn SVG strokes (hatching, sky sketches, level swatches) and the pen/solid rule (`dayIssued`, `eventIssued`, `renderIssuedNotes`, `hazardDay`).
- **`src/utils/dayLanes.js`**: Pure logic (no DOM) for The Day's hazard lanes and day notes (`buildDayLanes`).

### API Dependencies

- **Open-Meteo** (no API key): Forecasts, nowcast, climate normals
- **NWS API** (no API key, requires User-Agent header): Active weather alerts

### Per-day scoring

`assessRaceRisk` scores every event day separately over that day's `raceHours`. Event overall = worst day (ties go to the later, racing day). The return value keeps its flat shape (per-category max across days, plus `overall`, `level`, `summary`, `*Details`) and adds `days: [{date, label, level, overall, scores, hazardWindows, hazard, driver, ...}]`. Labels: "Sat pre-ride" / "Sun racing" for 2-day events, the weekday for single-day events. `hazardWindows` lists, per hourly category, the first and last hour at or above YELLOW. `describeDayHazard(day)` renders it ("lightning 1 pm to 4 pm"). `getRacingDay(race)` (dates.end) anchors the decision timeline and countdown. "Today" is always the Eastern-time date (`getLocalDateStr`), never `toISOString()`. Event-hours alerts only count if they overlap a day's race hours (`filterAlertsForRaceWindow(alerts, race)`). `hoursConfirmed: false` on a race shows a "tentative" note on the risk banner.

### Pen and solid

Pen strokes mean a forecast or a dashboard estimate. Solid means issued or detected.

- A level mark (banner field and day rows, attention strip, event list, check-ins header) is solid only when a mapped event-hours NWS alert (`NWS_ALERT_LEVELS`) or a detected strike (ORANGE) is itself at or above the level shown, on the day that sets the level (`risk.worstDate`; per-day rows use their own day). One exception: an alert on a day with no forecast yet that raises the event level above every scored day is also solid.
- A lesser alert or strike next to a hatched mark is listed separately with a small solid swatch ("ORANGE: lightning detected within 10 miles"). Unmapped alerts are not listed there.
- Event-level marks also list alerts and strikes from the other scored days with their day label ("ORANGE: Sat pre-ride, NWS Severe Thunderstorm Warning"), also beside a solid mark; solid is still judged on the day that sets the level.
- Alerts in force on a day with no forecast are always listed at event level, with their day name. When that day sets the level, the alert the level text names is left out. It stays listed (`showNamed`) wherever no level text names it: the event list, and the check-ins header while no event day has a forecast (it reads only "No forecast score yet"). One alert listed for two days names both.
- A solid mark resting only on ended alerts also lists that day's alerts still in force. An undated ended note names its day when the same alert is in force on another event day.
- When a detected strike is below the day's level, hazard text names the forecast driver (`hazardDay`).
- NWS alert cards and The Day's alert bars take a level colour only inside event hours. Others are neutral and say "outside event hours".
- Solid marks have a `--lvl-edge` border (at least 3:1 against the page ground in both themes) and system-colour borders in forced-colors mode.

### The Day

`src/ui/hourlyTimeline.js`, one 24 column grid per day.

- **Lanes:** one row per hazard with a forecast window. Lightning, heavy rain, wind and heat draw one bar per run of consecutive event hours at YELLOW or above (each hour scored on its own, dashboard estimate). Air quality has one bar labeled "first X, last Y". The lane level is the higher of the window level and the day's level for that hazard.
- **Day notes:** a text row for any hazard above GREEN with no lane (trail damage, or a level that no single hour reaches). "No hazard windows forecast for event hours" shows only on a GREEN day with no lanes, notes, alert bars or strike bar. The highest level visible for a scored day equals that day's level.
- **Labels:** sticky inside the hour scroller, in a grid area at least four hours wide; bars starting at 1 pm or later anchor the label to the right end.
- **Strike bar:** today only, at the Eastern hour of the last strike within 10 miles, with its time. With a live strike the lightning lane and notes use the forecast-only score, so the strike level stays on the solid bar.
- **Tabs:** only a tab the user clicked is remembered. Event days with no hourly data are named above the panes. Missing values show "--", never zero.
- **Stale data:** lanes, sky and hour cells are greyed; the live strike bar is not.

### Needs-attention strip

`src/ui/attentionStrip.js` renders into `#attention-strip` at the top of the page: every event happening today (it always gets a row with the no-lightning-detection line, so the quiet line never covers it; the same line, `lightningLine` in `loadStatus.js`, is on the banner and check-ins for a selected event happening today), and upcoming or active events that are YELLOW or worse, or have an NWS alert during event hours, sorted worst first then by date. Clicking one selects that event. Shows a single quiet line when nothing qualifies. When an NWS alert on a day with no forecast sets the level, the row and the banner badge name the alert and its day or days (`unforecastDayNames` in `alertTime.js`); with weather not loaded every listed alert names its days. After a load has finished, an upcoming or active event inside the forecast window with no weather gets its own "Weather not loaded: status unknown" row, with any event-hours alerts; if nothing loaded at all, the "could not be loaded" line covers events that have neither.

### Missing data

`src/ui/loadStatus.js` is the one definition of "unknown" for the strip, event list, selector, banner, check-ins and Share Status. An upcoming or active event inside the forecast window with no weather reads "status unknown", never quiet, and still lists its event-hours alerts. Alerts that never loaded for such an event read "NWS alerts not loaded". When a later alert request fails, the kept list is marked `updateFailed` and every surface (header, strip, list, banner, check-ins, race-day panel, Share Status) says updates are failing and when alerts last loaded, until a request succeeds. A kept alert past its expiry is labeled expired; on an event with no weather it does not set a level.

### Race-day mode and stale data

Audience is the league crew only, so UI text is operational status and staff actions, not rider-facing advice.

- **Race-day panel** (`src/ui/raceDayPanel.js`, container `#race-day-panel`): mounted only when the selected event is happening today (Eastern date). Shows that there is no live lightning detection, the NICA 10-mile and 30-minute rule, NWS alerts during event hours with their NICA level, the next 3 event hours, and the venue-vs-Pit-area distance reminder. No countdown, alert sound or strike notification.
- **All-clear wording rule:** the dashboard never declares an all clear and never says racing may resume. The league decides.
- **Staleness (all dashboard estimates, `DATA_STALENESS` in constants.js):** stale at 2x the current refresh interval, very stale over 60 min on an event day or over 6 hours otherwise. Stale greys the risk banner, attention strip (not its lightning line) and the panel's weather sections, and shows a banner. Re-evaluated on the existing 30-second ticker in main.js. A failed refresh keeps the last good data (`lastFetchTime` and `weatherFetchTimes` move only on a successful weather fetch; a failed NWS request keeps the last alerts, and a 200 reply counts as failed unless `features` is an array of entries with a text `event` and `onset`/`expires`/`ends` that are full date-times with an offset).
- **Last good snapshot:** the active event plus upcoming events inside the forecast window are saved to localStorage under `STORAGE_KEYS.WEATHER_SNAPSHOT` (`nicaWeather_lastGoodSnapshot_v1`) after each successful fetch, and restored on load (risk is recomputed, dates are rehydrated, entries older than 48 hours are dropped). No service worker.

### Weather rules and sources

Official sources (every threshold, level and action must come from one of these):

- MATRIX: NICA Weather Reference & Assessment Process for NICA Coaches & Staff, https://docs.google.com/document/d/1o-LLglfCam2ACy-SzAx5rGiaxd3cmpkYuEr6iW0D4dY (links the hazard fact sheets: thunderstorms, heat, wind, air quality, rainfall accumulation, heavy rain, tropical, cold)
- Training: NICA Inclement Weather Training, https://docs.google.com/document/d/1e8Rp-B9zwIhGvWWI2z4-gY5UNtK_bbtg0InUlOwwAsU
- FL policy: Florida Weather and Refund Policy, https://floridamtb.org/weather-and-refund-policy/

**Rule: any new threshold or action must cite one of these sources in a code comment, or be labeled a dashboard estimate (heuristic) in the UI and the comment.** Never present dashboard logic as league policy. Cite the document name and section in comments.

NICA has four levels per hazard: GREEN, YELLOW, ORANGE, RED. ORANGE is where the stop, evacuate and modify actions live.

**Official (from the sources):**
- Heat Index 95 / 100 / 105 F, with the matrix actions. ORANGE adds the Training Scenario 2 option to modify races to 50% of the planned distance. RED is delay until below 105 F, cancel if expected to stay above 105 F for the whole activity.
- Wind 25 mph (40 km/h) YELLOW, above 35 mph (56 km/h) RED. NICA does not say sustained or gust; the dashboard applies it to sustained wind. ORANGE (temporary high winds) cannot be observed from a forecast.
- AQI 50 / 100 / 150. ORANGE cancels competitive activity, so a race is effectively canceled.
- Heavy rain rate 0.01 / 0.20 / 0.40 in/hr (YELLOW starts at any forecast rate of 0.01 in/hr). Florida policy wins on the RED action: "we do not cancel because of rain"; league staff and land managers decide.
- Live lightning within 10 miles is **ORANGE** (trails evacuated, attendees seek shelter), with a 30-minute wait after the last strike and a clock reset on each strike (Training). Florida: racing resumes once the league director and core staff have conferred.
- Forecast lightning: a forecast alone reaches YELLOW ("high confidence that a storm will affect the venue") or RED ("prolonged thunderstorms expected"). ORANGE needs detected lightning or an NWS warning.
- NWS alert mapping (`NWS_ALERT_LEVELS`), applied only when the alert overlaps event hours, raising the level to at least the mapped level and never lowering it:

| NWS alert | Level |
|---|---|
| Tornado Warning | RED |
| Severe Thunderstorm Warning | ORANGE |
| Tornado Watch | ORANGE |
| Severe Thunderstorm Watch | YELLOW |
| Flash Flood Warning | RED (fact sheets say "for a creek/river that flows in or near the trail system", which the dashboard cannot check) |
| Flash Flood Watch | YELLOW |
| High Wind Warning | RED |
| Wind Advisory | YELLOW |

**Dashboard estimates (heuristics, not league policy):**
- Forecast lightning signals: thunderstorm weather codes, precip probability, CAPE, lifted index. Forecast-only lightning is capped at YELLOW, except RED when codes 95/96/99 cover 3 or more consecutive event hours on a day (the 3-hour "prolonged" rule is a heuristic, `FORECAST_LIGHTNING.PROLONGED_HOURS`).
- Wind gust thresholds (`GUST_ADVISORY_KMH`, `GUST_WARNING_KMH`).
- Trail damage, soil moisture, 7-day rain and climate departure. NICA defers to a venue rain threshold set by the local trail manager and Florida to land managers.
- The 0-100 scores, the overall level and the worst-of combination (NICA gives each hazard its own code).
- The 72/48/24-hour and morning-of check-ins (suggested schedule only). Official facts: NICA advises aiming for 48 hours notice if a weekend is cancelled; Florida says the call often cannot be made until race day.
- WBGT (not NICA policy; not displayed).

Not tracked: tropical storms (NICA's NHC forecast-cone rule), cold weather, SPC High Risk outlook. The UI tells staff to check nhc.noaa.gov.

Lightning distance: national measures 10 miles from the venue, Florida from the Pit area. The dashboard uses venue coordinates.

### Auto-Refresh

Normal: 15 min. Race day: 5 min (re-evaluated after every fetch). Configurable in `src/config/constants.js`.

### State Persistence

Unit preferences (temp/speed) persist to localStorage. Risk notification preferences and previous risk levels also use localStorage (keys in `STORAGE_KEYS`).

## Workflow

- Always commit and push after making code changes. Do not wait for the user to ask.

## Domain Context

- NICA weather policy: Lightning within 10 miles is ORANGE (trails evacuated, shelter); 30-min wait after last strike, each new strike resets the clock; Florida restarts once the league director and core staff confer
- Races are typically 2-day events (Saturday setup/pre-ride, Sunday racing) with race hours 8am-4pm
- Trail conditions matter significantly. Florida sandy soil saturates differently than clay; the dashboard's soil moisture thresholds are tuned for this and are dashboard estimates, not league policy
- NICA heat rules use the NWS Heat Index, not WBGT
- The dashboard supports deep-linking to specific races via URL hash
