# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Race weather dashboard for the Florida NICA (National Interscholastic Cycling Association) mountain bike season. Provides real-time weather monitoring, risk assessment (lightning, trail damage, wind, heat), and go/no-go decision support for league directors and event staff.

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
- **`src/config/riskAssessment.js`** — Pure scoring functions: `scoreLightning`, `scoreTrailDamage`, `scoreWind`, `scoreHeatRisk`, `scoreHeavyRain`, `scoreAirQuality`. A day's overall = max of all six categories (unweighted). NWS Tornado/Severe Thunderstorm/Flash Flood Warnings during event hours force RED; any Watch guarantees at least ORANGE. Live lightning strikes (within 10 miles) force lightning to 100, but only on an actual event day.
- **`src/config/constants.js`** — All thresholds (CAPE, WBGT, trail moisture, wind), API URLs, weather code mappings, refresh intervals.
- **`src/api/openMeteo.js`** — Open-Meteo forecast API (hourly + daily + 7-day past data + soil moisture). Also 15-min nowcast for races within 2 days.
- **`src/api/nwsAlerts.js`** — NWS Alerts API integration, filtered to race time windows.
- **`src/api/openMeteoClimate.js`** — Climate normals for rainfall departure calculation.
- **`src/ui/`** — Rendering functions. Each exports a `render*` function that targets a DOM container from `index.html`.

### API Dependencies

- **Open-Meteo** (no API key): Forecasts, nowcast, climate normals
- **NWS API** (no API key, requires User-Agent header): Active weather alerts

### Per-day scoring

`assessRaceRisk` scores every event day separately over that day's `raceHours`. Event overall = worst day (ties go to the later, racing day). The return value keeps its flat shape (per-category max across days, plus `overall`, `level`, `summary`, `*Details`) and adds `days: [{date, label, level, overall, scores, hazardWindows, hazard, driver, ...}]`. Labels: "Sat pre-ride" / "Sun racing" for 2-day events, the weekday for single-day events. `hazardWindows` lists, per hourly category, the first and last hour at or above YELLOW. `describeDayHazard(day)` renders it ("lightning 1 pm to 4 pm"). `getRacingDay(race)` (dates.end) anchors the decision timeline and countdown. "Today" is always the Eastern-time date (`getLocalDateStr`), never `toISOString()`. Event-hours alerts only count if they overlap a day's race hours (`filterAlertsForRaceWindow(alerts, race)`). `hoursConfirmed: false` on a race shows a "tentative" note on the risk banner.

### Needs-attention strip

`src/ui/attentionStrip.js` renders into `#attention-strip` at the top of the page: upcoming or active events that are YELLOW or worse, or have an NWS alert during event hours, sorted worst first then by date. Clicking one selects that event. Shows a single quiet line when nothing qualifies.

### Policy wording

Action and policy strings follow the NICA "Weather Reference & Assessment Process" matrix, the NICA "Inclement Weather Training" and the Florida weather policy (lightning within 10 miles pauses activity 30 minutes and each strike resets it; restart is decided by league staff; the land manager makes the trail-damage call; decisions are joint by League Director, Event Director and Chief Course Marshal). Do not invent policy.

### Auto-Refresh

Normal: 15 min. Race day: 5 min (re-evaluated after every fetch). Configurable in `src/config/constants.js`.

### State Persistence

Unit preferences (temp/speed) persist to localStorage. Risk notification preferences and previous risk levels also use localStorage (keys in `STORAGE_KEYS`).

## Workflow

- Always commit and push after making code changes. Do not wait for the user to ask.

## Domain Context

- NICA weather policy: Lightning within 10 miles stops activity; 30-min wait after last strike before resuming
- Races are typically 2-day events (Saturday setup/pre-ride, Sunday racing) with race hours 8am-4pm
- Trail conditions matter significantly — Florida sandy soil saturates differently than clay; soil moisture thresholds are tuned for this
- WBGT (Wet Bulb Globe Temperature) thresholds follow NICA heat safety guidelines
- The dashboard supports deep-linking to specific races via URL hash
