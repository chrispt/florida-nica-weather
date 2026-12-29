/**
 * Whether an NWS alert has ended, and how its end time reads. One definition for every
 * surface. No DOM, so it can be checked in Node.
 */

import {
    EVENT_TIMEZONE, getLocalDateStr, dayDiff, getEventDates, getEventDayLabel, getEventDayWindow
} from './dateUtils.js';
import { NWS_ALERT_LEVELS, NICA_ACTIONS } from '../config/constants.js';

const validTime = (d) => d instanceof Date && !Number.isNaN(d.getTime());

/** "Sat 2:00 PM ET", with month and day ("Sat, Jan 23, ...") 6 or more days from today. */
export function formatAlertWhen(date, now = new Date()) {
    const far = Math.abs(dayDiff(getLocalDateStr(now), getLocalDateStr(date))) >= 6;
    return `${date.toLocaleString('en-US', {
        weekday: 'short', ...(far ? { month: 'short', day: 'numeric' } : {}),
        hour: 'numeric', minute: '2-digit', hour12: true, timeZone: EVENT_TIMEZONE
    })} ET`;
}

/** Why the hazard end cannot be trusted, "" when it can. */
function endDoubt(alert) {
    if (!validTime(alert.expires)) return 'end time not given';
    // An "expiration" message (VTEC EXP) can be issued after the end it announces
    if (!alert.expiring && validTime(alert.onset) && alert.expires <= alert.onset) return 'end time unclear';
    return '';
}

/**
 * True only when NWS gave a readable hazard end, after the onset, and it has passed.
 * Anything unclear counts as still in effect.
 */
export function hasAlertEnded(alert, now = new Date()) {
    return !!alert.endGiven && !endDoubt(alert) && alert.expires <= now;
}

/** "until Sat 2:00 PM ET", "expired Sat 2:00 PM ET", or why neither can be said. */
export function alertEndText(alert, now = new Date()) {
    // Without a hazard end `expires` is only the message expiry, which is not shown as one
    if (!alert.endGiven) return 'end time not given';
    const doubt = endDoubt(alert);
    if (doubt) return doubt;
    return `${alert.expires <= now ? 'expired' : 'until'} ${formatAlertWhen(alert.expires, now)}`;
}

const fallsIn = (alert, w) => (alert.onset || new Date(0)) <= w.end
    && (alert.expires || new Date('2099-12-31')) >= w.start;

/** "Sat pre-ride and Sun racing": the event days these alerts fall on. */
export function alertDayNames(race, alerts) {
    return getEventDates(race)
        .filter(date => alerts.some(a => fallsIn(a, getEventDayWindow(race, date))))
        .map(date => getEventDayLabel(race, date))
        .join(' and ');
}

/**
 * The days to name beside an alert that no forecast day carries: those it is still in force
 * on, or all of them once it has ended. "" when a forecast day carries it, so forecast-day
 * wording is unchanged. `days` come from currentRisk.
 */
export function unforecastDayNames(days, event) {
    const carrying = (days || []).filter(d => d.alertEvents?.includes(event));
    const live = carrying.filter(d => !d.endedAlerts?.includes(event));
    const named = live.length ? live : carrying;
    return named.some(d => d.forecastAvailable) ? '' : named.map(d => d.label).join(' and ');
}

/** The last to end of the level-setting event's alerts, when all of them have ended. */
function endedOverride(risk, alerts, now) {
    if (!risk?.nwsOverride) return null;
    const same = alerts.filter(a => a.event === risk.nwsOverrideEvent);
    if (same.length === 0 || !same.every(a => hasAlertEnded(a, now))) return null;
    return same.reduce((last, a) => (a.expires > last.expires ? a : last));
}

/**
 * Reword one result (the event or one day) whose level-setting alert has ended: name an alert
 * at the same level that is still in force, or else mark it expired.
 */
function rewordEnded(item, alerts, now) {
    const ended = endedOverride(item, alerts, now);
    if (!ended) return item;
    const live = alerts.find(a => NWS_ALERT_LEVELS[a.event]?.level === item.level && !hasAlertEnded(a, now));
    if (live) {
        const action = NICA_ACTIONS[NWS_ALERT_LEVELS[live.event].hazard][item.level];
        return { ...item, nwsOverrideEvent: live.event, summary: `NWS ${live.event} in effect during event hours. ${action}` };
    }
    const event = item.nwsOverrideEvent;
    return {
        ...item,
        overrideExpired: true,
        summary: item.summary.replace(`NWS ${event} in effect during event hours.`,
            `NWS ${event} (expired ${formatAlertWhen(ended.expires, now)}) covered event hours.`)
    };
}

/**
 * The risk result as it should read now. Only wording changes: no level or score.
 * `alerts` is the event-hours list, covering every event day.
 */
export function currentRisk(risk, race, alerts, now = new Date()) {
    if (!risk) return risk;
    const list = alerts || [];
    const days = risk.days?.map(day => {
        const w = getEventDayWindow(race, day.date);
        const onDay = list.filter(a => fallsIn(a, w));
        // A name has ended on a day only when every alert with that name that day has
        const endedAlerts = [...new Set(onDay.map(a => a.event))]
            .filter(event => onDay.every(a => a.event !== event || hasAlertEnded(a, now)));
        // A day with no forecast was never scored, so its alert names are filled in here
        const alertEvents = day.forecastAvailable ? day.alertEvents : [...new Set(onDay.map(a => a.event))];
        return { ...rewordEnded(day, onDay, now), alertEvents, endedAlerts };
    });
    const inForceAlerts = [...new Set(list.filter(a => !hasAlertEnded(a, now)).map(a => a.event))];
    return { ...rewordEnded(risk, list, now), days, inForceAlerts };
}
