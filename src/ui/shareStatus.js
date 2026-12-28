/**
 * Share Status — shareable race status via URL hash and clipboard
 */

import { RACES, CONFERENCE_LABELS } from '../config/raceSchedule.js';
import { formatRaceDates, formatForecastOpenDate, formatHour12, getRaceStatus, EVENT_TIMEZONE } from '../utils/dateUtils.js';
import { describeDayHazard } from '../config/riskAssessment.js';
import { isDataDue, alertsFailingSince } from './loadStatus.js';
import { currentRisk, alertEndText } from '../utils/alertTime.js';
import store from '../state/store.js';

/** A blank line, then one line per event day. */
function dayLines(riskData) {
    if (!riskData.days?.length) return [];
    return ['', ...riskData.days.map(day => {
        if (!day.forecastAvailable) return `${day.label}: no forecast yet`;
        const hazard = describeDayHazard(day);
        return `${day.label}: ${day.level}${hazard ? `, ${hazard}` : ''}`;
    })];
}

/**
 * Generate plain-text status for pasting into a group text.
 * @param {Array} alerts - NWS alerts already filtered to event hours
 * @param {{alertsLoaded?: boolean, alertsSince?: string|null, loadFinished?: boolean}} [status]
 */
export function generateStatusText(race, riskData, weatherData, alerts = [],
    { alertsLoaded = true, alertsSince = null, loadFinished = true } = {}) {
    // The alert that set the level may have ended since it was scored
    riskData = currentRisk(riskData, race, alerts);
    const expired = riskData?.overrideExpired ? ' (expired)' : '';
    const typeLabel = race.eventType === 'race' ? 'Race' : 'Adventure Day';
    const lines = [];
    lines.push('Florida NICA Weather Status');
    lines.push(`${typeLabel}: ${race.name}`);
    lines.push(`Conference: ${CONFERENCE_LABELS[race.conference]}`);
    lines.push(`Venue: ${race.venue}, ${race.city}, ${race.state}`);
    lines.push(`Date: ${formatRaceDates(race)}`);
    if (race.hoursConfirmed === false) {
        lines.push(`Event hours ${formatHour12(race.raceHours.start)} to ${formatHour12(race.raceHours.end)} (tentative)`);
    }
    lines.push('');
    lines.push('Lightning: This page does not detect lightning. Do not rely on this dashboard for lightning. Use a trusted lightning detection app.');

    if (getRaceStatus(race) === 'past' && (!riskData || riskData.forecastAvailable === false)) {
        lines.push('Event has passed. No weather loaded.');
    } else if (!riskData) {
        lines.push(loadFinished
            ? 'Risk: STATUS UNKNOWN. Weather did not load. Use another weather source.'
            : 'Risk: status not known yet, weather is still loading.');
    } else if (riskData.forecastAvailable === false && riskData.nwsOverride) {
        lines.push(`Overall: ${riskData.level} (NWS ${riskData.nwsOverrideEvent})${expired}. No forecast score yet.`);
    } else if (riskData.forecastAvailable === false) {
        lines.push(`Risk: not yet available (hourly forecast opens ${formatForecastOpenDate(race)})`);
    } else {
        lines.push(`Overall: ${riskData.level} (${riskData.overall}/100)${expired ? `, NWS ${riskData.nwsOverrideEvent}${expired}` : ''}`);
        lines.push(riskData.summary);
        lines.push(...dayLines(riskData));

        // Heavy rain and air quality only when they are what sets the level
        const drivers = [];
        if (riskData.overall > 25) {
            if (riskData.heavyRain === riskData.overall) {
                const h = riskData.heavyRainDetails;
                drivers.push(`Heavy rain: up to ${(h.maxRainRateMmHr / 25.4).toFixed(2)} in/hr`);
            }
            if (riskData.aqi === riskData.overall) {
                drivers.push(`Air quality: peak AQI ${riskData.aqiDetails.peakAQI}`);
            }
        }
        if (drivers.length) {
            lines.push('');
            lines.push(...drivers);
        }
    }

    if (alertsSince) {
        lines.push('');
        lines.push(`NWS alerts: updates failing, last loaded ${alertsSince}. Check weather.gov.`);
    }

    if (!alertsLoaded && isDataDue(race)) {
        lines.push('');
        lines.push('NWS alerts: not loaded. Check weather.gov.');
    } else if (alerts.length > 0) {
        lines.push('');
        lines.push('NWS alerts during event hours:');
        for (const a of alerts) {
            lines.push(`  ${a.event}, ${alertEndText(a)}`);
        }
    }

    lines.push('');
    if (weatherData) {
        const dataTime = weatherData.fetchedAt || new Date();
        lines.push(`Data as of: ${dataTime.toLocaleString('en-US', { timeZone: EVENT_TIMEZONE })} ET`);
    } else {
        lines.push('Weather data: not loaded');
    }
    lines.push(`Dashboard: ${window.location.origin}${window.location.pathname}#race=${race.id}`);

    return lines.join(String.fromCharCode(10));
}

/**
 * Update URL hash to reflect the active race
 */
export function updateURLHash(raceId) {
    const newHash = `#race=${raceId}`;
    if (window.location.hash !== newHash) {
        history.replaceState(null, '', newHash);
    }
}

/**
 * Read race ID from URL hash
 * @returns {number|null}
 */
export function readRaceFromURL() {
    const hash = window.location.hash;
    const match = hash.match(/#race=(\d+)/);
    if (match) {
        const id = parseInt(match[1], 10);
        if (RACES.find(r => r.id === id)) return id;
    }
    return null;
}

/**
 * Render the share button
 * @param {HTMLElement} container
 * @param {object} race
 * @param {object} riskData
 * @param {object} weatherData
 * @param {Array} alerts - NWS alerts filtered to event hours
 */
export function renderShareButton(container, race, riskData, weatherData, alerts = []) {
    if (!container) return;

    // Check if share button already exists
    let shareBtn = container.querySelector('.share-btn');
    if (!shareBtn) {
        shareBtn = document.createElement('button');
        shareBtn.className = 'share-btn';
        shareBtn.textContent = 'Share Status';
        container.appendChild(shareBtn);
    }

    // Replace old listener by cloning
    const newBtn = shareBtn.cloneNode(true);
    shareBtn.replaceWith(newBtn);

    newBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        // Read at click time: alert status can change after the button was drawn
        const text = generateStatusText(race, riskData, weatherData, alerts, {
            alertsLoaded: !!store.get('alertsData')[race.id],
            alertsSince: alertsFailingSince(race, store.get('alertsData')),
            loadFinished: !!store.get('loadFinished')
        });

        try {
            await navigator.clipboard.writeText(text);
            showToast('Status copied to clipboard!');
        } catch {
            // Fallback: select text in a textarea
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.cssText = 'position:fixed;left:-9999px;';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
            showToast('Status copied to clipboard!');
        }
    });
}

function showToast(message) {
    // Remove any existing toast
    const existing = document.querySelector('.share-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = 'share-toast';
    toast.textContent = message;
    document.body.appendChild(toast);

    // Trigger animation
    requestAnimationFrame(() => toast.classList.add('share-toast--visible'));

    setTimeout(() => {
        toast.classList.remove('share-toast--visible');
        setTimeout(() => toast.remove(), 300);
    }, 2000);
}
