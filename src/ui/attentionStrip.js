/**
 * Needs-attention strip: upcoming or active events inside the forecast window that are
 * YELLOW or worse, or have an NWS alert during event hours. Worst first, then by date.
 * Clicking an item selects that event, the same as the race selector.
 */

import { RACES, CONFERENCE_LABELS } from '../config/raceSchedule.js';
import { getRaceStatus, formatRaceDates } from '../utils/dateUtils.js';
import { filterAlertsForRaceWindow } from '../api/nwsAlerts.js';
import { describeDayHazard } from '../config/riskAssessment.js';
import store from '../state/store.js';
import { levelSwatch, eventIssued, renderIssuedNotes, hazardDay } from './penMarks.js';

const LEVEL_RANK = { RED: 3, ORANGE: 2, YELLOW: 1 };
const CONFERENCE_SHORT = { all: 'All', north: 'North', south: 'South' };

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * Build the list of events that need attention (exported for checks)
 */
export function getAttentionItems(riskData, alertsData, now = new Date()) {
    const items = [];
    for (const race of RACES) {
        if (getRaceStatus(race, now) === 'past') continue;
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
        const driver = worstDay ? describeDayHazard(hazardDay(worstDay)) : '';
        items.push({
            race, level, rank: LEVEL_RANK[level] || 0,
            dayLabel: worstDay && race.dates.start !== race.dates.end ? worstDay.label : '',
            driver,
            issued: hasLevel ? eventIssued(risk) : { solid: false, lesser: [] },
            alertEvent: alerts.length > 0 ? alerts[0].event : null
        });
    }
    items.sort((a, b) => b.rank - a.rank || a.race.dates.start.localeCompare(b.race.dates.start));
    return items;
}

export function renderAttentionStrip(container, onSelect) {
    if (!container) return;

    const items = getAttentionItems(store.get('riskData') || {}, store.get('alertsData') || {});

    if (items.length === 0) {
        // With no weather at all, an empty list means unknown, not quiet
        const hasWeather = Object.keys(store.get('weatherData') || {}).length > 0;
        const message = hasWeather ? 'No upcoming events need attention.'
            : store.get('error') ? 'Weather data could not be loaded. Event status unknown.'
            : 'Loading event status';
        container.innerHTML = `<div class="attention-strip attention-strip--quiet">${message}</div>`;
        return;
    }

    const rows = items.map(({ race, level, rank, dayLabel, driver, issued, alertEvent }) => {
        const detail = [dayLabel, driver].filter(Boolean).join(': ');
        return `
            <button type="button" class="attention-item attention-item--${rank ? level : 'alert-only'}" data-race-id="${race.id}">
                <span class="attention-item__name">${escapeHtml(race.name)}</span>
                <span class="race-card__conf race-card__conf--${race.conference}" title="${CONFERENCE_LABELS[race.conference]}">${CONFERENCE_SHORT[race.conference]}</span>
                <span class="attention-item__date">${formatRaceDates(race)}</span>
                ${rank ? `<span class="attention-item__level">${levelSwatch(level, { solid: issued.solid, seed: race.id })}${level}</span>` : ''}
                ${rank ? renderIssuedNotes(issued) : ''}
                ${detail ? `<span class="attention-item__driver">${escapeHtml(detail)}</span>` : ''}
                ${alertEvent ? `<span class="attention-item__alert" title="${escapeHtml(alertEvent)}">NWS alert</span>` : ''}
            </button>`;
    }).join('');

    container.innerHTML = `
        <div class="attention-strip" role="region" aria-label="Events needing attention">
            <div class="attention-strip__title section__title">Needs attention</div>
            <div class="attention-strip__list">${rows}</div>
        </div>`;

    container.querySelectorAll('.attention-item').forEach(btn => {
        btn.addEventListener('click', () => {
            if (onSelect) onSelect(parseInt(btn.dataset.raceId, 10));
        });
    });
}
