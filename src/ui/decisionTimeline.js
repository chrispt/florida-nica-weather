/**
 * Suggested check-ins widget. The 72/48/24-hour and morning-of milestones are a dashboard
 * schedule, not NICA or Florida policy. Official facts folded into the action text:
 * NICA Inclement Weather Training advises aiming for 48 hours notice to teams and families if
 * an event weekend must be cancelled. The Florida weather policy says the call often cannot be
 * made until race day, and that the league communicates on its website, over the PA system
 * and on social media.
 */

import { daysUntilEventEnd, getRacingDay, easternInstant, EVENT_TIMEZONE } from '../utils/dateUtils.js';
import { formatTemperature } from '../utils/formatting.js';
import { getWeatherDescription } from '../config/weatherCodes.js';
import { renderInfoButton, setupInfoButtons } from './infoButton.js';
import { lightningLine } from './loadStatus.js';
import { skyGlyph, levelSwatch, eventIssued, renderIssuedNotes } from './penMarks.js';
import { currentRisk } from '../utils/alertTime.js';

const HOUR_MS = 60 * 60 * 1000;

// hoursBeforeRace counts back from the start of racing on the racing day (the last
// event day), not from Saturday setup.
const MILESTONES = [
    { hoursBeforeRace: 72, label: '72hr Check-in', action: 'Suggested: review the forecast and brief coaching staff on the outlook.' },
    { hoursBeforeRace: 48, label: '48hr Check-in', action: 'Suggested: share the outlook with teams. NICA training advises aiming for 48 hours notice to teams and families if an event weekend is cancelled.' },
    { hoursBeforeRace: 24, label: '24hr Check-in', action: 'Suggested: update teams and volunteers. Florida says the call often cannot be made until race day.' },
    { hoursBeforeRace: 2.5, label: 'Morning-of', action: 'Suggested: final conditions check with event staff. Florida announces changes on the league website, the PA system and social media.' },
    { hoursBeforeRace: 0, label: 'Race Start', action: 'Watch lightning with a trusted lightning detection app (this page cannot detect it) and watch NWS alerts.' }
];

/**
 * The instant racing starts: the racing day at the event's start hour.
 */
function getRacingStart(race) {
    return easternInstant(getRacingDay(race), race.raceHours.start);
}

/**
 * Determine the current decision window from real hours until racing starts
 */
export function getCurrentDecisionWindow(race, now = new Date()) {
    const hoursUntil = (getRacingStart(race) - now) / HOUR_MS;

    if (hoursUntil <= 0) return 4;        // Race Start
    if (hoursUntil <= 2.5) return 3;      // Morning-of
    if (hoursUntil <= 24) return 2;       // 24hr Check-in
    if (hoursUntil <= 48) return 1;       // 48hr Check-in
    if (hoursUntil <= 72) return 0;       // 72hr Check-in
    return -1;                             // Before any milestone
}

/**
 * The next suggested check-in still ahead, e.g. { label: '72hr Check-in', time: 'Thu, Jan 14, 8:00 AM' }.
 * Race start is not a check-in. Null once every check-in is past.
 */
export function getNextCheckIn(race, now = new Date()) {
    const start = getRacingStart(race).getTime();
    for (const m of MILESTONES) {
        if (m.hoursBeforeRace === 0) continue;
        const at = new Date(start - m.hoursBeforeRace * HOUR_MS);
        if (at <= now) continue;
        const time = at.toLocaleString('en-US', {
            weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: EVENT_TIMEZONE
        });
        return { label: m.label, time };
    }
    return null;
}

/** Actual clock time of a milestone, e.g. "Thu 8:00 AM" */
function formatMilestoneTime(race, hoursBeforeRace) {
    const t = new Date(getRacingStart(race).getTime() - hoursBeforeRace * HOUR_MS);
    return t.toLocaleString('en-US', {
        weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: EVENT_TIMEZONE
    });
}

/**
 * Get the closest weather snapshot for a milestone time
 */
function getMilestoneSnapshot(weatherData, race, hoursBeforeRace) {
    if (!weatherData || !weatherData.hourly) return null;

    // Calculate the target time
    // Local parse on purpose: forecast hours are venue wall-clock times parsed the same way
    const raceStart = new Date(`${getRacingDay(race)}T${String(race.raceHours.start).padStart(2, '0')}:00:00`);
    const targetTime = new Date(raceStart.getTime() - hoursBeforeRace * 60 * 60 * 1000);

    // Find closest hourly data point
    let closest = null;
    let closestDiff = Infinity;

    for (const h of weatherData.hourly) {
        const diff = Math.abs(h.time.getTime() - targetTime.getTime());
        if (diff < closestDiff) {
            closest = h;
            closestDiff = diff;
        }
    }

    // Only return if within 2 hours of target
    if (closest && closestDiff <= 2 * 60 * 60 * 1000) {
        return closest;
    }
    return null;
}

/**
 * Render the decision timeline
 * @param {HTMLElement} container
 * @param {object} race
 * @param {object} riskData
 * @param {object} weatherData
 * @param {{noData?: boolean, issued?: object, alertsProblem?: string}} [options] - the load
 *   finished without weather for this event, what was still issued or detected, and the line
 *   on NWS alerts that never loaded or stopped updating
 */
export function renderDecisionTimeline(container, race, riskData, weatherData,
    { noData = false, issued: unknownIssued = null, alertsProblem = '', strike = [],
        strikeForecast = null, eventAlerts = [] } = {}) {
    if (!container) return;

    const currentWindow = getCurrentDecisionWindow(race);

    // Don't show once the event is over
    if (daysUntilEventEnd(race) < 0) {
        container.innerHTML = '';
        return;
    }

    const milestones = MILESTONES.map((m, i) => {
        const snapshot = getMilestoneSnapshot(weatherData, race, m.hoursBeforeRace);
        const state = i < currentWindow ? 'past' : i === currentWindow ? 'active' : 'future';

        let snapshotHtml = '';
        if (snapshot) {
            snapshotHtml = `
                <div class="dt-milestone__snapshot">
                    <span class="dt-milestone__snapshot-icon">${skyGlyph(snapshot, 24)}</span>
                    <span>${getWeatherDescription(snapshot.weatherCode)}</span>
                    <span>${formatTemperature(snapshot.temperature)}</span>
                    <span>${snapshot.precipProbability == null ? '--' : `${Math.round(snapshot.precipProbability)}%`} precip</span>
                </div>`;
        } else {
            snapshotHtml = `<div class="dt-milestone__snapshot dt-milestone__snapshot--pending">${noData ? 'No weather data' : 'Forecast pending'}</div>`;
        }

        return `
            <div class="dt-milestone dt-milestone--${state}">
                <div class="dt-milestone__dot"></div>
                <div class="dt-milestone__content">
                    <div class="dt-milestone__label">${i === MILESTONES.length - 1 && race.eventType !== 'race' ? 'Event Start' : m.label}</div>
                    <div class="dt-milestone__time">${formatMilestoneTime(race, m.hoursBeforeRace)}</div>
                    ${snapshotHtml}
                    <div class="dt-milestone__action" title="${m.action}">${m.action}</div>
                </div>
            </div>`;
    }).join('');

    // Alerts may have ended since the risk was scored
    const current = currentRisk(riskData, race, eventAlerts);

    // No data, or the event is beyond the forecast window: say so. A zero score here
    // is "nothing to score", not "conditions look good".
    const hasForecast = !!riskData && riskData.forecastAvailable !== false;
    // An NWS alert in event hours sets a level before there is any forecast to score
    const alertOnly = !hasForecast && !!riskData?.nwsOverride;
    const hasLevel = hasForecast || alertOnly;
    // A detected strike with no scored day outranks the level on record (strikeHeadline)
    const riskLevel = strikeForecast ? 'ORANGE' : hasLevel ? riskData.level : 'NONE';
    const riskBadgeText = strikeForecast || hasLevel ? riskLevel : noData ? 'NO DATA' : 'NO FORECAST';
    const riskSummary = strikeForecast ? `Lightning detected within 10 miles. ${strikeForecast}`
        : hasForecast ? current.summary
        : alertOnly ? 'No forecast score yet'
        : riskData ? 'No forecast yet'
        : noData ? 'Weather not loaded: status unknown' : 'Loading...';

    const issued = strikeForecast ? { solid: true, lesser: [] }
        : noData && unknownIssued ? unknownIssued : eventIssued(hasLevel ? current : null);

    container.innerHTML = `
        <div class="decision-timeline section">
            <div class="decision-timeline__header">
                <div class="decision-timeline__title section__title">Suggested check-ins (dashboard schedule, not league policy) ${renderInfoButton('decisionTimeline')}</div>
                <div class="decision-timeline__status">
                    <span class="dt-status-badge dt-status-badge--${riskLevel}">${strikeForecast || hasLevel ? levelSwatch(riskLevel, { solid: issued.solid, seed: race.id }) : ''}${riskBadgeText}</span>
                    ${renderIssuedNotes(issued, { showNamed: alertOnly })}
                    ${strikeForecast ? '' : renderIssuedNotes({ solid: false, lesser: strike })}
                    <span class="decision-timeline__summary">${riskSummary}${alertsProblem ? ` · ${alertsProblem}` : ''}</span>
                </div>
                ${lightningLine(race)}
            </div>
            <div class="decision-timeline__line">
                ${milestones}
            </div>
        </div>`;

    setupInfoButtons(container);
}
