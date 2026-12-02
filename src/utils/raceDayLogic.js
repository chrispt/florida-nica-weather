/**
 * Pure logic for race-day mode and stale-data handling. No DOM, no store, no timers, so
 * every function here can be checked in Node.
 *
 * Official rules (NICA Inclement Weather Training, Florida Weather and Refund Policy) are
 * in LIGHTNING_MONITOR in constants.js. The display window, alert throttle, feed grace and
 * staleness thresholds are dashboard estimates, defined in constants.js.
 */

import { LIGHTNING_MONITOR, RACE_DAY_LIGHTNING, DATA_STALENESS, FORECAST_HORIZON_DAYS } from '../config/constants.js';
import { scoreLightning, scoreHeavyRain, scoreWind, scoreHeatRisk, levelFromScore, getRaceHourlyWindow, FACTOR_LABELS } from '../config/riskAssessment.js';
import { getLocalDateStr, getEasternHour, getRaceStatus, daysUntilRace } from './dateUtils.js';

const toMs = (t) => (t instanceof Date ? t.getTime() : Number(t));

const clockFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', hour12: true
});

/** Eastern clock time as "2:14 pm". */
export function formatClock(t) {
    return clockFormatter.format(t instanceof Date ? t : new Date(t)).replace(/\s?(AM|PM)$/i, (m, ap) => ` ${ap.toLowerCase()}`);
}

/** Seconds as "MM:SS" (minutes are not capped at 59 so it never shows a wrong value). */
export function formatMMSS(totalSeconds) {
    const s = Math.max(0, Math.ceil(totalSeconds));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Lightning feed health from the stored strike data.
 *   ok           socket open
 *   connecting   not open, but down for less than the grace period
 *   disconnected not open for longer than the grace period, or no feed state at all
 * A missing record means the monitor has not reported, which must never read as quiet.
 */
export function getFeedHealth(strikeData, now = new Date()) {
    if (!strikeData) return 'disconnected';
    if (strikeData.wsConnected) return 'ok';
    const since = strikeData.feedDownSince ? toMs(strikeData.feedDownSince) : null;
    if (since == null) return 'disconnected';
    const graceMs = RACE_DAY_LIGHTNING.FEED_DISCONNECT_GRACE_SECONDS * 1000;
    return toMs(now) - since < graceMs ? 'connecting' : 'disconnected';
}

/**
 * State of the 30-minute lightning wait, from the most recent strike within 10 miles.
 *
 * kind:
 *   countdown     last strike under 30 min ago (NICA Inclement Weather Training: wait 30 min,
 *                 each new strike within 10 miles resets the clock). remainingSec is set.
 *   awaiting      30 to 60 min since the last strike. The league decides; this is never an
 *                 all clear. The 60 min display window is a dashboard estimate.
 *   calm          no strike within 10 miles in the display window and the feed is healthy
 *   connecting    no strike on record and the feed is still connecting
 *   disconnected  no strike on record and the feed is down. Silence is not "no lightning".
 * feedWarning is true when a countdown or awaiting state is shown while the feed is down,
 * because a new strike would not reset the clock.
 *
 * @param {Date|number|null} lastStrikeTime - last strike within 10 miles
 * @param {Date|number} now
 * @param {{feed?: 'ok'|'connecting'|'disconnected'}} opts
 */
export function getAllClearState(lastStrikeTime, now = new Date(), { feed = 'ok' } = {}) {
    const waitSec = LIGHTNING_MONITOR.NICA_CLEAR_MINUTES * 60;
    const windowSec = RACE_DAY_LIGHTNING.AWAIT_DISPLAY_MINUTES * 60;
    const feedWarning = feed === 'disconnected';

    if (lastStrikeTime != null) {
        const elapsedSec = Math.max(0, (toMs(now) - toMs(lastStrikeTime)) / 1000);
        if (elapsedSec < waitSec) {
            return { kind: 'countdown', elapsedSec, remainingSec: waitSec - elapsedSec, feedWarning };
        }
        if (elapsedSec < windowSec) {
            return { kind: 'awaiting', elapsedSec, remainingSec: 0, feedWarning };
        }
    }
    if (feed === 'disconnected') return { kind: 'disconnected', elapsedSec: null, remainingSec: 0, feedWarning: true };
    if (feed === 'connecting') return { kind: 'connecting', elapsedSec: null, remainingSec: 0, feedWarning: false };
    return { kind: 'calm', elapsedSec: null, remainingSec: 0, feedWarning: false };
}

/**
 * Should a new strike raise a sound and notification?
 * Alerts when a strike within 10 miles is newer than any seen before (it starts or resets
 * the clock), at most once per ALERT_MIN_GAP_SECONDS (dashboard estimate) during a burst.
 * `state` is { seenMs, alertAtMs }; returns the decision plus the next state.
 */
export function evaluateStrikeAlert(state, strikeTime, now = new Date()) {
    const strikeMs = toMs(strikeTime);
    const nowMs = toMs(now);
    const seenMs = state?.seenMs ?? null;
    const alertAtMs = state?.alertAtMs ?? null;
    const waitMs = LIGHTNING_MONITOR.NICA_CLEAR_MINUTES * 60000;

    if (!Number.isFinite(strikeMs)) return { alert: false, kind: null, next: { seenMs, alertAtMs } };
    // Not newer than the last strike already counted, or too old to be running a clock
    if ((seenMs != null && strikeMs <= seenMs) || nowMs - strikeMs >= waitMs) {
        return { alert: false, kind: null, next: { seenMs: Math.max(seenMs ?? 0, strikeMs) || seenMs, alertAtMs } };
    }

    const kind = seenMs != null && nowMs - seenMs < waitMs ? 'reset' : 'start';
    const gapMs = RACE_DAY_LIGHTNING.ALERT_MIN_GAP_SECONDS * 1000;
    const throttled = alertAtMs != null && nowMs - alertAtMs < gapMs;
    return {
        alert: !throttled,
        kind: throttled ? null : kind,
        next: { seenMs: strikeMs, alertAtMs: throttled ? alertAtMs : nowMs }
    };
}

/**
 * Data age state. Dashboard estimates, see DATA_STALENESS.
 *   fresh       under 2x the current refresh interval
 *   stale       2x the interval or older
 *   veryStale   over 60 min on an event day, over 6 hours otherwise
 *   none        no successful fetch on record
 */
export function getStaleness(lastFetch, now = new Date(), isEventDay = false, refreshIntervalMs = 15 * 60 * 1000) {
    if (lastFetch == null) return { level: 'none', ageMinutes: null };
    const ageMs = Math.max(0, toMs(now) - toMs(lastFetch));
    const ageMinutes = Math.floor(ageMs / 60000);
    const veryStaleMs = isEventDay
        ? DATA_STALENESS.VERY_STALE_EVENT_DAY_MINUTES * 60000
        : DATA_STALENESS.VERY_STALE_OTHER_HOURS * 3600000;
    let level = 'fresh';
    if (ageMs > veryStaleMs) level = 'veryStale';
    else if (ageMs >= DATA_STALENESS.STALE_REFRESH_MULTIPLE * refreshIntervalMs) level = 'stale';
    return { level, ageMinutes };
}

/** "N minutes" under two hours, "N hours" beyond. */
export function formatDataAge(ageMinutes) {
    if (ageMinutes < 120) return `${ageMinutes} minute${ageMinutes === 1 ? '' : 's'}`;
    return `${Math.floor(ageMinutes / 60)} hours`;
}

/** The oldest fetch time among the given race ids that have one, or null. */
export function getOldestFetch(fetchTimes, raceIds) {
    let oldest = null;
    for (const id of raceIds) {
        const t = fetchTimes?.[id];
        if (t == null) continue;
        if (oldest == null || toMs(t) < toMs(oldest)) oldest = t;
    }
    return oldest;
}

// --- Snapshot of the last good weather data ---

const SNAPSHOT_VERSION = 1;
// JSON turns Date objects into ISO strings. These keys always hold Dates in the stored
// data (hourly and AQI time, alert onset and expires, fetchedAt), so they are revived.
const DATE_KEYS = new Set(['time', 'onset', 'expires', 'fetchedAt']);

/**
 * Race ids worth saving: the active event, plus upcoming or active events inside the
 * forecast window. Keeps the snapshot small.
 */
export function selectSnapshotRaceIds(races, activeId, now = new Date()) {
    return races
        .filter(r => r.id === activeId
            || (getRaceStatus(r, now) !== 'past' && daysUntilRace(r, now) <= FORECAST_HORIZON_DAYS))
        .map(r => r.id);
}

export function buildSnapshot({ raceIds, weatherData, alertsData, aqiData, climateDeparture, fetchTimes, now = new Date() }) {
    const races = {};
    for (const id of raceIds) {
        if (!weatherData?.[id] || fetchTimes?.[id] == null) continue;
        races[id] = {
            fetchedAt: toMs(fetchTimes[id]),
            weather: weatherData[id],
            alerts: alertsData?.[id] || null,
            aqi: aqiData?.[id] || null,
            climateDeparture: climateDeparture?.[id] ?? null
        };
    }
    return { version: SNAPSHOT_VERSION, savedAt: toMs(now), races };
}

export function serializeSnapshot(snapshot) {
    return JSON.stringify(snapshot);
}

/**
 * Parse and revive a stored snapshot. Returns null if it is missing, malformed, from
 * another version, or has no usable race. Entries older than SNAPSHOT_MAX_AGE_HOURS
 * (a dashboard estimate) are dropped.
 */
export function parseSnapshot(text, now = new Date()) {
    if (!text) return null;
    let parsed;
    try {
        parsed = JSON.parse(text, (key, value) => {
            if (DATE_KEYS.has(key) && typeof value === 'string') {
                const d = new Date(value);
                return Number.isNaN(d.getTime()) ? value : d;
            }
            return value;
        });
    } catch (e) {
        return null;
    }
    if (!parsed || parsed.version !== SNAPSHOT_VERSION || typeof parsed.races !== 'object') return null;

    const maxAgeMs = DATA_STALENESS.SNAPSHOT_MAX_AGE_HOURS * 3600000;
    const races = {};
    for (const [id, entry] of Object.entries(parsed.races)) {
        if (!entry?.weather?.hourly || !Array.isArray(entry.weather.hourly)) continue;
        if (!Number.isFinite(entry.fetchedAt) || toMs(now) - entry.fetchedAt > maxAgeMs) continue;
        if (!(entry.weather.hourly[0]?.time instanceof Date)) continue;
        races[id] = { ...entry, fetchedAt: new Date(entry.fetchedAt) };
    }
    if (Object.keys(races).length === 0) return null;
    return { savedAt: new Date(parsed.savedAt), races };
}

// --- Next event hours ---

/**
 * The next `count` race hours of today's event day, from the current Eastern hour on.
 * Each hour is scored on its own with the same hourly scorers as the risk banner. Air
 * quality and trail damage are not hourly and are not included.
 * @returns {Array<{hour: number, level: string, driver: string|null}>}
 */
export function getNextEventHours(weatherData, race, now = new Date(), count = RACE_DAY_LIGHTNING.NEXT_HOURS) {
    if (!weatherData?.hourly) return [];
    const today = getLocalDateStr(now);
    const currentHour = getEasternHour(now);
    const hours = getRaceHourlyWindow(weatherData, race, today)
        .filter(h => h.time.getHours() >= currentHour)
        .slice(0, count);

    return hours.map(h => {
        const scores = {
            lightning: scoreLightning([h]).score,
            heavyRain: scoreHeavyRain([h]).score,
            wind: scoreWind([h]).score,
            heat: scoreHeatRisk([h]).score
        };
        const [factor, top] = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
        const level = levelFromScore(top);
        return { hour: h.time.getHours(), level, driver: level === 'GREEN' ? null : FACTOR_LABELS[factor] };
    });
}
