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
    const at = alert.expires.toLocaleString('en-US', {
        weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: EVENT_TIMEZONE
    });
    return ` (expired ${at})`;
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

export const AWAITING_TEXT = 'Awaiting league all-clear';

/**
 * Only the selected event has a lightning feed, so an event happening today that is not
 * selected is not being watched. Decided from the selection, not from the socket.
 * awaiting: 30 to 60 minutes since its last strike within 10 miles (getAllClearState).
 * @returns {{awaiting: boolean}|null} null when the event is selected or not today
 */
export function unmonitoredStatus(race, selectedId, strikes, now = new Date()) {
    if (getRaceStatus(race, now) !== 'active' || race.id === selectedId) return null;
    const lastStrike = strikes?.[race.id]?.lastDangerStrikeTime ?? null;
    return { awaiting: getAllClearState(lastStrike, now).kind === 'awaiting' };
}

/** Short note for the event list and selector, "" when the event is being watched. */
export function unmonitoredNote(status) {
    if (!status) return '';
    return `lightning not monitored${status.awaiting ? ` · ${AWAITING_TEXT.toLowerCase()}` : ''}`;
}
