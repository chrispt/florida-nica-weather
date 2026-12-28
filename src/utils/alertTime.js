/**
 * Whether an NWS alert has ended, and how its end time reads. One definition for every
 * surface. No DOM, so it can be checked in Node.
 */

import { EVENT_TIMEZONE } from './dateUtils.js';

const validTime = (d) => d instanceof Date && !Number.isNaN(d.getTime());

/** "Sat 2:00 PM ET" */
export function formatAlertWhen(date) {
    return `${date.toLocaleString('en-US', {
        weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: EVENT_TIMEZONE
    })} ET`;
}

/** Why the hazard end cannot be trusted, "" when it can. */
function endDoubt(alert) {
    if (!validTime(alert.expires)) return 'end time not given';
    if (validTime(alert.onset) && alert.expires <= alert.onset) return 'end time unclear';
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
    if (hasAlertEnded(alert, now)) return `expired ${formatAlertWhen(alert.expires)}`;
    const doubt = endDoubt(alert);
    if (doubt) return doubt;
    // Past the message expiry with no hazard end: a time gone by would read as ended
    if (alert.expires <= now) return 'end time not given';
    return `until ${formatAlertWhen(alert.expires)}`;
}

/**
 * The risk summary, reworded when the alert that set the level has ended. Only the wording
 * changes, never the level. `alerts` is the event-hours list.
 */
export function alertSummary(risk, alerts, now = new Date()) {
    const ended = endedOverride(risk, alerts, now);
    if (!ended) return risk.summary;
    const event = risk.nwsOverrideEvent;
    return risk.summary.replace(`NWS ${event} in effect during event hours.`,
        `NWS ${event} (expired ${formatAlertWhen(ended.expires)}) covered event hours.`);
}

/** The last to end of the level-setting event's alerts, when all of them have ended. */
export function endedOverride(risk, alerts, now = new Date()) {
    if (!risk?.nwsOverride) return null;
    const same = (alerts || []).filter(a => a.event === risk.nwsOverrideEvent);
    if (same.length === 0 || !same.every(a => hasAlertEnded(a, now))) return null;
    return same.reduce((last, a) => (a.expires > last.expires ? a : last));
}
