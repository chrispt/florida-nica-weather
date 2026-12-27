/**
 * Needs-attention strip: upcoming or active events inside the forecast window that are
 * YELLOW or worse, or have an NWS alert during event hours. Worst first, then by date.
 * Clicking an item selects that event, the same as the race selector.
 * An event that should have weather but has none is listed as status unknown.
 */

import { RACES, CONFERENCE_LABELS } from '../config/raceSchedule.js';
import {
    getRaceStatus, formatRaceDates, getForecastOpenDate, getLocalDateStr, getWallDateStr
} from '../utils/dateUtils.js';
import { filterAlertsForRaceWindow } from '../api/nwsAlerts.js';
import { describeDayHazard } from '../config/riskAssessment.js';
import { NWS_ALERT_LEVELS } from '../config/constants.js';
import store from '../state/store.js';
import { levelSwatch, eventIssued, issuedItems, renderIssuedNotes, hazardDay } from './penMarks.js';

const LEVEL_RANK = { RED: 3, ORANGE: 2, YELLOW: 1 };
const CONFERENCE_SHORT = { all: 'All', north: 'North', south: 'South' };

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** A row for an event whose weather did not load: only what was issued or detected is known. */
function unknownItem(race, alertsData, strikes, now) {
    const alerts = alertsData[race.id]
        ? filterAlertsForRaceWindow(alertsData[race.id].alerts, race)
        : [];
    // Strikes describe right now, so they count only on an event day
    const liveStrike = getRaceStatus(race, now) === 'active' && strikes[race.id]?.dangerCount > 0;
    const lesser = issuedItems({ alertEvents: alerts.map(a => a.event), liveStrike });
    const rank = Math.max(0, ...lesser.map(i => LEVEL_RANK[i.level] || 0));
    const unmapped = alerts.find(a => !NWS_ALERT_LEVELS[a.event]);
    return {
        race, rank, unknown: true,
        level: Object.keys(LEVEL_RANK).find(l => LEVEL_RANK[l] === rank) || 'GREEN',
        dayLabel: '',
        driver: 'Weather not loaded: status unknown',
        issued: { solid: false, lesser },
        alertEvent: unmapped ? unmapped.event : null
    };
}

/**
 * Build the list of events that need attention (exported for checks)
 */
export function getAttentionItems(riskData, alertsData, now = new Date(),
    { weatherData = {}, strikes = {}, loadFinished = false } = {}) {
    const items = [];
    const today = getLocalDateStr(now);
    for (const race of RACES) {
        if (getRaceStatus(race, now) === 'past') continue;
        // Every remaining event is fetched; only one inside the forecast window should have weather
        if (loadFinished && !weatherData[race.id] && getWallDateStr(getForecastOpenDate(race)) <= today) {
            items.push(unknownItem(race, alertsData, strikes, now));
            continue;
        }
        const risk = riskData[race.id];
        if (!risk) continue;

        const hasScore = risk.forecastAvailable !== false;
        // An NWS alert in event hours sets a level before there is any forecast to score
        const hasLevel = hasScore || !!risk.nwsOverride;
        const level = hasLevel ? risk.level : 'GREEN';
        const alerts = alertsData[race.id]
            ? filterAlertsForRaceWindow(alertsData[race.id].alerts, race)
            : [];
        if ((LEVEL_RANK[level] || 0) === 0 && alerts.length === 0) continue;

        const worstDay = hasScore && risk.days ? risk.days.find(d => d.date === risk.worstDate) : null;
        // An alert on a day with no forecast set the level, so no scored day is named
        // (the same test as eventIssued)
        const unscored = !!risk.nwsOverride && LEVEL_RANK[level] > (LEVEL_RANK[worstDay?.level] || 0);
        const driver = unscored ? `NWS ${risk.nwsOverrideEvent}`
            : worstDay ? describeDayHazard(hazardDay(worstDay)) : '';
        items.push({
            race, level, rank: LEVEL_RANK[level] || 0,
            dayLabel: !unscored && worstDay && race.dates.start !== race.dates.end ? worstDay.label : '',
            driver,
            issued: hasLevel ? eventIssued(risk) : { solid: false, lesser: [] },
            alertEvent: alerts.length > 0 ? alerts[0].event : null
        });
    }
    items.sort((a, b) => b.rank - a.rank || a.race.dates.start.localeCompare(b.race.dates.start));
    return items;
}

export function renderAttentionStrip(container, onSelect, { loadFinished = false } = {}) {
    if (!container) return;

    const weatherData = store.get('weatherData') || {};
    const hasWeather = Object.keys(weatherData).length > 0;
    let items = getAttentionItems(store.get('riskData') || {}, store.get('alertsData') || {}, new Date(), {
        weatherData, strikes: store.get('lightningStrikes') || {}, loadFinished
    });
    // When nothing loaded at all, one line says so; only events with an alert or strike get a row
    if (!hasWeather) items = items.filter(i => !i.unknown || i.rank > 0 || i.alertEvent);
    const noDataMessage = store.get('error') ? 'Weather data could not be loaded. Event status unknown.'
        : 'Loading event status';

    if (items.length === 0) {
        // With no weather at all, an empty list means unknown, not quiet
        const message = hasWeather ? 'No upcoming events need attention.' : noDataMessage;
        container.innerHTML = `<div class="attention-strip attention-strip--quiet">${message}</div>`;
        return;
    }

    const rows = items.map(({ race, level, rank, unknown, dayLabel, driver, issued, alertEvent }) => {
        const detail = [dayLabel, driver].filter(Boolean).join(': ');
        return `
            <button type="button" class="attention-item attention-item--${rank ? level : 'alert-only'}" data-race-id="${race.id}">
                <span class="attention-item__name">${escapeHtml(race.name)}</span>
                <span class="race-card__conf race-card__conf--${race.conference}" title="${CONFERENCE_LABELS[race.conference]}">${CONFERENCE_SHORT[race.conference]}</span>
                <span class="attention-item__date">${formatRaceDates(race)}</span>
                ${rank && !unknown ? `<span class="attention-item__level">${levelSwatch(level, { solid: issued.solid, seed: race.id })}${level}</span>` : ''}
                ${rank ? renderIssuedNotes(issued) : ''}
                ${detail ? `<span class="attention-item__driver">${escapeHtml(detail)}</span>` : ''}
                ${alertEvent ? `<span class="attention-item__alert" title="${escapeHtml(alertEvent)}">NWS alert</span>` : ''}
            </button>`;
    }).join('');

    container.innerHTML = `
        <div class="attention-strip" role="region" aria-label="Events needing attention">
            <div class="attention-strip__title section__title">Needs attention</div>
            ${hasWeather ? '' : `<div class="attention-strip--quiet">${noDataMessage}</div>`}
            <div class="attention-strip__list">${rows}</div>
        </div>`;

    container.querySelectorAll('.attention-item').forEach(btn => {
        btn.addEventListener('click', () => {
            if (onSelect) onSelect(parseInt(btn.dataset.raceId, 10));
        });
    });
}
