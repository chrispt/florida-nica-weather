/**
 * NWS Alerts API client
 * Fetches active weather alerts for a given location from the National Weather Service
 */

import { NWS_ALERTS_BASE, NWS_USER_AGENT } from '../config/constants.js';
import { getEventDates, getEventDayWindow } from '../utils/dateUtils.js';

/**
 * Fetch active NWS alerts for a lat/lon point
 * @param {number} lat
 * @param {number} lon
 * @returns {Promise<{alerts: Array, fetchedAt: Date, failed?: boolean}>} failed is true when
 *   the request did not succeed, so callers can keep the last good alerts instead of
 *   treating the empty list as "no alerts"
 */
export async function fetchNWSAlerts(lat, lon) {
    const url = `${NWS_ALERTS_BASE}?point=${lat.toFixed(4)},${lon.toFixed(4)}&status=actual&message_type=alert,update`;

    try {
        const response = await fetch(url, {
            signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(15000) : undefined,
            headers: {
                'Accept': 'application/geo+json',
                'User-Agent': NWS_USER_AGENT
            }
        });

        if (!response.ok) {
            console.warn(`NWS Alerts API error: ${response.status}`);
            return { alerts: [], fetchedAt: new Date(), failed: true };
        }

        const data = await response.json();
        // A real "no alerts" reply has features: []. A reply that is not fully readable is a
        // failed request, so it can never replace a kept warning.
        if (!Array.isArray(data?.features) || !data.features.every(isReadableAlert)) {
            console.warn('NWS Alerts API reply was not readable');
            return { alerts: [], fetchedAt: new Date(), failed: true };
        }
        const alerts = dropReplaced(data.features).map(transformAlert);

        return { alerts, fetchedAt: new Date() };
    } catch (error) {
        console.warn('NWS Alerts fetch failed:', error.message);
        return { alerts: [], fetchedAt: new Date(), failed: true };
    }
}

// A full date and time with an offset, the form NWS sends. Anything looser parses by guesswork.
const NWS_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** An entry needs a text event, and any onset, expires or ends it gives must be a date. */
function isReadableAlert(feature) {
    const p = feature?.properties;
    if (typeof p?.event !== 'string' || !p.event.trim()) return false;
    return [p.onset, p.expires, p.ends].every(v =>
        v == null || v === '' || (typeof v === 'string' && NWS_DATE_TIME.test(v) && !Number.isNaN(Date.parse(v))));
}

/** The VTEC codes of an entry as {action, key}, or [] when any is missing or unreadable. */
function readVtec(p) {
    const codes = p.parameters?.VTEC;
    if (!Array.isArray(codes)) return [];
    // /k.aaa.cccc.pp.s.####.start-end/ : action, then the office, hazard and event number
    const parsed = codes.map(c => typeof c === 'string'
        && c.match(/^\/[OTEX]\.([A-Z]{3})\.([A-Z]{4}\.[A-Z]{2}\.[A-Z]\.\d{4})\./));
    return parsed.every(Boolean) ? parsed.map(([, action, key]) => ({ action, key })) : [];
}

function isExpiry(p) {
    const vtec = readVtec(p);
    return vtec.length > 0 && vtec.every(v => v.action === 'EXP');
}

/**
 * Leave out entries NWS has clearly replaced, which would otherwise hold their level until
 * their old end time. Anything less than clear is kept: a warning in force must never be lost.
 * - urgency "Past" and every VTEC action cancelled (CAN) or upgraded/replaced (UPG). Not
 *   EXP ("will expire"), which can arrive before the hazard has ended.
 * - listed in the references of a newer update in this reply, for the same event name and
 *   VTEC event, that did not lose the end time.
 */
function dropReplaced(features) {
    const all = features.map(f => f.properties);
    const supersedes = (next, old) => {
        const oldKeys = readVtec(old).map(v => v.key);
        const nextKeys = readVtec(next).map(v => v.key);
        return next.messageType === 'Update'
            && Array.isArray(next.references)
            && next.references.some(r => r?.identifier && r.identifier === old.id)
            && next.event.trim() === old.event.trim()
            && Date.parse(next.sent) > Date.parse(old.sent)
            && oldKeys.length > 0 && oldKeys.every(k => nextKeys.includes(k))
            && Boolean(next.ends || !old.ends);
    };
    return features.filter(({ properties: p }) => {
        const vtec = readVtec(p);
        const withdrawn = p.urgency === 'Past' && vtec.length > 0
            && vtec.every(v => v.action === 'CAN' || v.action === 'UPG');
        return !withdrawn && !all.some(next => supersedes(next, p));
    });
}

/**
 * Transform a GeoJSON alert feature into a simplified object
 */
function transformAlert(feature) {
    const p = feature.properties;
    // NWS `expires` is when the message expires; `ends` is when the hazard ends, often later.
    // Everything that reads `expires` here means the hazard, so it holds `ends` when given.
    const end = p.ends || p.expires;
    return {
        id: p.id,
        event: p.event.trim(),
        severity: p.severity,       // Extreme, Severe, Moderate, Minor, Unknown
        certainty: p.certainty,     // Observed, Likely, Possible, Unlikely
        urgency: p.urgency,         // Immediate, Expected, Future, Unknown
        headline: p.headline,
        description: p.description,
        instruction: p.instruction,
        onset: p.onset ? new Date(p.onset) : null,
        expires: end ? new Date(end) : null,
        // False when `expires` above is only the message expiry, so the hazard end is unknown
        endGiven: Boolean(p.ends),
        // Every VTEC action is EXP: the message announces the end rather than a new period
        expiring: isExpiry(p),
        senderName: p.senderName
    };
}

/**
 * Keep alerts that overlap the actual event hours: raceHours on each event day.
 * An overnight warning that expires before activities start does not count, and
 * neither does one that falls in the gap between event days.
 * @param {Array} alerts
 * @param {object} race - needs dates {start, end} and raceHours {start, end}
 * @returns {Array} alerts that overlap at least one event-day window
 */
export function filterAlertsForRaceWindow(alerts, race) {
    const windows = getEventDates(race).map(date => getEventDayWindow(race, date));

    return alerts.filter(alert => {
        const alertStart = alert.onset || new Date(0);
        const alertEnd = alert.expires || new Date('2099-12-31');
        return windows.some(w => alertStart <= w.end && alertEnd >= w.start);
    });
}
