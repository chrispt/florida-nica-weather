/**
 * What can still be said about an event when some of its data did not load. One definition
 * for the needs-attention strip, event list, selector, banner, check-ins and Share Status,
 * so none of them reads quieter than another.
 */

import { getRaceStatus, getForecastOpenDate, getLocalDateStr, getWallDateStr, EVENT_TIMEZONE } from '../utils/dateUtils.js';
import { filterAlertsForRaceWindow } from '../api/nwsAlerts.js';
import { NWS_ALERT_LEVELS } from '../config/constants.js';
import { issuedItems } from './penMarks.js';
import { getAllClearState } from '../utils/raceDayLogic.js';

/** An upcoming or active event inside the forecast window, so its data should be on the page. */
export function isDataDue(race, now = new Date()) {
    return getRaceStatus(race, now) !== 'past'
        && getWallDateStr(getForecastOpenDate(race)) <= getLocalDateStr(now);
}

/** True once loading has settled and an event that should have weather has none. */
export function isWeatherUnknown(race, weatherData, loadFinished, now = new Date()) {
    const settled = loadFinished || Object.keys(weatherData || {}).length > 0;
    return settled && !weatherData?.[race.id] && isDataDue(race, now);
}

/** True once loading has settled and the NWS alerts for a due event never loaded. */
export function areAlertsUnknown(race, alertsData, weatherData, loadFinished, now = new Date()) {
    const settled = loadFinished || Object.keys(weatherData || {}).length > 0;
    return settled && !alertsData?.[race.id] && isDataDue(race, now);
}

/** " (expired Sat 2:00 PM)" for a kept alert whose expiry has passed, else "". */
export function expiredNote(alert, now = new Date()) {
    if (!alert.expires || alert.expires > now) return '';
    return ` (expired ${formatWhen(alert.expires)})`;
}

/**
 * What was issued or detected for an event with no weather. An expired alert (kept from an
 * earlier load) is listed with its expiry time and does not set the level.
 * @returns {{level: string|null, items: Array, unmapped: object|null}}
 */
export function unknownStatus(race, alertsData, strikes, now = new Date()) {
    const alerts = alertsData?.[race.id]
        ? filterAlertsForRaceWindow(alertsData[race.id].alerts, race)
        : [];
    const current = alerts.filter(a => !expiredNote(a, now));
    // Strikes describe right now, so they count only on an event day
    const liveStrike = getRaceStatus(race, now) === 'active' && strikes?.[race.id]?.dangerCount > 0;
    const items = issuedItems({ alertEvents: current.map(a => a.event), liveStrike });
    const ranks = ['YELLOW', 'ORANGE', 'RED'];
    const level = ranks[Math.max(-1, ...items.map(i => ranks.indexOf(i.level)))] || null;
    for (const a of alerts) {
        const note = expiredNote(a, now);
        const mapped = NWS_ALERT_LEVELS[a.event];
        if (note && mapped) items.push({ kind: 'alert', level: mapped.level, text: `NWS ${a.event}${note}` });
    }
    const unmapped = alerts.find(a => !NWS_ALERT_LEVELS[a.event]) || null;
    return { level, items, unmapped };
}

/** "Sat 1:00 PM" in the event timezone. */
function formatWhen(date) {
    return date.toLocaleString('en-US', {
        weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: EVENT_TIMEZONE
    });
}

/**
 * When a due event's alerts last loaded, if the latest request for them failed. The kept
 * list is still shown, but a newer alert would not be in it.
 * @returns {string|null} null while updates are working, or when alerts never loaded
 */
export function alertsFailingSince(race, alertsData, now = new Date()) {
    const data = alertsData?.[race.id];
    return data?.updateFailed && isDataDue(race, now) ? formatWhen(data.fetchedAt) : null;
}

/** One line on the state of an event's alerts, "" when they are loaded and up to date. */
export function alertsProblem(race, alertsData, weatherData, loadFinished, now = new Date()) {
    if (areAlertsUnknown(race, alertsData, weatherData, loadFinished, now)) return 'NWS alerts not loaded';
    const since = alertsFailingSince(race, alertsData, now);
    return since ? `NWS alert updates failing, last loaded ${since}` : '';
}

export const AWAITING_TEXT = 'Awaiting league all-clear';

/**
 * 30 to 60 minutes since the last strike within 10 miles of an event happening today
 * (getAllClearState). Selected or not: the league still has to confer (Florida policy).
 */
export function isAwaitingClear(race, strikes, now = new Date()) {
    if (getRaceStatus(race, now) !== 'active') return false;
    // Expired strikes are pruned every 30 seconds; until then the strike still shows as live
    if (strikes?.[race.id]?.dangerCount > 0) return false;
    const lastStrike = strikes?.[race.id]?.lastDangerStrikeTime ?? null;
    return getAllClearState(lastStrike, now).kind === 'awaiting';
}

/**
 * Only the selected event has a lightning feed, so an event happening today that is not
 * selected is not being watched. Decided from the selection, not from the socket.
 */
export function isUnmonitored(race, selectedId, now = new Date()) {
    return getRaceStatus(race, now) === 'active' && race.id !== selectedId;
}

/** Short lightning note for the event list and selector, "" when there is nothing to say. */
export function lightningNote(race, selectedId, strikes, now = new Date()) {
    return [
        isUnmonitored(race, selectedId, now) ? 'lightning not monitored' : '',
        isAwaitingClear(race, strikes, now) ? AWAITING_TEXT.toLowerCase() : ''
    ].filter(Boolean).join(' · ');
}

/**
 * A live strike that no scored day carries (today has no forecast hours), as issued items to
 * list beside whatever level is shown. Empty when a day already shows the strike.
 */
export function unscoredStrikeItems(race, risk, strikes, now = new Date()) {
    const live = getRaceStatus(race, now) === 'active' && strikes?.[race.id]?.dangerCount > 0;
    const shown = risk?.days?.some(d => d.forecastAvailable && d.liveStrike);
    return live && !shown ? issuedItems({ liveStrike: true }) : [];
}

/**
 * The level shown beside a live strike that no scored day carries, naming where it comes
 * from: "Forecast for Sunday: GREEN", or "NWS Tornado Warning, Sunday: RED" when an alert
 * sets the level. "" when
 * there is neither a forecast nor an alert level.
 */
export function forecastLevelLine(risk) {
    if (!risk || (risk.forecastAvailable === false && !risk.nwsOverride)) return '';
    const day = risk.days?.find(d => d.date === risk.worstDate);
    if (risk.nwsOverride && day?.level !== risk.level) return `NWS ${risk.nwsOverrideEvent}: ${risk.level}`;
    if (!day) return `Forecast level: ${risk.level}`;
    const weekday = new Date(`${day.date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
    if (day.nwsOverride) return `NWS ${day.nwsOverrideEvent}, ${weekday}: ${risk.level}`;
    return `Forecast for ${weekday}: ${risk.level}`;
}

/**
 * Set when a live strike no scored day carries outranks the level on record: the strike
 * (ORANGE) is then the headline and this is the plain line under it. null otherwise, and
 * for a RED or ORANGE level, which stays the headline with the strike noted beside it.
 */
export function strikeHeadline(race, risk, strikes, now = new Date()) {
    if (!risk || unscoredStrikeItems(race, risk, strikes, now).length === 0) return null;
    const hasLevel = risk.forecastAvailable !== false || risk.nwsOverride;
    if (hasLevel && (risk.level === 'ORANGE' || risk.level === 'RED')) return null;
    const line = forecastLevelLine(risk);
    const today = getLocalDateStr(now);
    const todayScored = risk.days?.some(d => d.date === today && d.forecastAvailable);
    return [line ? `${line}.` : '', todayScored ? '' : 'No forecast hours for today.'].filter(Boolean).join(' ');
}
