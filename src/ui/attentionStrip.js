/**
 * Needs-attention strip: upcoming or active events inside the forecast window that are
 * YELLOW or worse, or have an NWS alert during event hours. Worst first, then by date.
 * Clicking an item selects that event, the same as the race selector.
 * An event that should have weather but has none is listed as status unknown.
 */

import { RACES, CONFERENCE_LABELS } from '../config/raceSchedule.js';
import { getRaceStatus, formatRaceDates } from '../utils/dateUtils.js';
import { filterAlertsForRaceWindow } from '../api/nwsAlerts.js';
import { describeDayHazard } from '../config/riskAssessment.js';
import store from '../state/store.js';
import { levelSwatch, eventIssued, renderIssuedNotes, hazardDay } from './penMarks.js';
import {
    isWeatherUnknown, alertsProblem, unknownStatus, expiredNote, isUnmonitored, isAwaitingClear,
    unscoredStrikeItems, AWAITING_TEXT
} from './loadStatus.js';

const LEVEL_RANK = { RED: 3, ORANGE: 2, YELLOW: 1 };
const CONFERENCE_SHORT = { all: 'All', north: 'North', south: 'South' };

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** A row for an event whose weather did not load: only what was issued or detected is known. */
function unknownItem(race, alertsData, strikes, now) {
    const { level, items, unmapped } = unknownStatus(race, alertsData, strikes, now);
    return {
        race, unknown: true,
        rank: LEVEL_RANK[level] || 0,
        level: level || 'GREEN',
        dayLabel: '',
        driver: 'Weather not loaded: status unknown',
        issued: { solid: false, lesser: items },
        alertEvent: unmapped ? `${unmapped.event}${expiredNote(unmapped, now)}` : null
    };
}

/**
 * Build the list of events that need attention (exported for checks)
 */
export function getAttentionItems(riskData, alertsData, now = new Date(),
    { weatherData = {}, strikes = {}, loadFinished = false, selectedId = null } = {}) {
    const items = [];
    for (const race of RACES) {
        if (getRaceStatus(race, now) === 'past') continue;
        const alertsNote = alertsProblem(race, alertsData, weatherData, loadFinished, now);
        const unmonitored = isUnmonitored(race, selectedId, now);
        const awaiting = isAwaitingClear(race, strikes, now);
        const lightning = { unmonitored, awaiting };
        // Every remaining event is fetched; only one inside the forecast window should have weather
        if (loadFinished && isWeatherUnknown(race, weatherData, loadFinished, now)) {
            items.push({ ...unknownItem(race, alertsData, strikes, now), alertsNote, ...lightning });
            continue;
        }
        const risk = riskData[race.id];
        if (!risk) {
            // During the first load there is no risk yet, but a strike is already known
            const strike = unscoredStrikeItems(race, null, strikes, now);
            if (unmonitored || awaiting || strike.length) {
                items.push({
                    race, level: 'GREEN', rank: strike.length ? LEVEL_RANK.ORANGE : 0, dayLabel: '', driver: '',
                    issued: { solid: false, lesser: strike }, alertEvent: null, alertsNote, ...lightning
                });
            }
            continue;
        }

        const hasScore = risk.forecastAvailable !== false;
        // An NWS alert in event hours sets a level before there is any forecast to score
        const hasLevel = hasScore || !!risk.nwsOverride;
        const level = hasLevel ? risk.level : 'GREEN';
        const alerts = alertsData[race.id]
            ? filterAlertsForRaceWindow(alertsData[race.id].alerts, race)
            : [];
        const strike = unscoredStrikeItems(race, risk, strikes, now);
        // An event today that is unwatched or awaiting the league always gets a row, so the
        // strip never reads quiet for it
        if ((LEVEL_RANK[level] || 0) === 0 && alerts.length === 0 && !alertsNote && !unmonitored && !awaiting
            && strike.length === 0) continue;

        const worstDay = hasScore && risk.days ? risk.days.find(d => d.date === risk.worstDate) : null;
        // An alert on a day with no forecast set the level, so no scored day is named
        // (the same test as eventIssued)
        const unscored = !!risk.nwsOverride && LEVEL_RANK[level] > (LEVEL_RANK[worstDay?.level] || 0);
        const driver = unscored ? `NWS ${risk.nwsOverrideEvent}`
            : worstDay ? describeDayHazard(hazardDay(worstDay)) : '';
        const issued = hasLevel ? eventIssued(risk) : { solid: false, lesser: [] };
        items.push({
            race, level,
            // A strike with no scored day sorts as ORANGE without changing the scored level
            rank: Math.max(LEVEL_RANK[level] || 0, strike.length ? LEVEL_RANK.ORANGE : 0),
            // A day label names the day that sets the level, so a row with no level has none
            dayLabel: LEVEL_RANK[level] && !unscored && worstDay && race.dates.start !== race.dates.end ? worstDay.label : '',
            driver,
            // A solid mark hides lesser items, so the strike is listed on an unsolid copy
            issued: strike.length
                ? { solid: false, lesser: [...issued.lesser.filter(i => !issued.solid || i.day), ...strike] }
                : issued,
            levelSolid: issued.solid,
            alertEvent: alerts.length > 0 ? `${alerts[0].event}${expiredNote(alerts[0], now)}` : null,
            alertsNote,
            ...lightning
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
        weatherData, strikes: store.get('lightningStrikes') || {}, loadFinished,
        selectedId: store.get('activeRaceId')
    });
    // When nothing loaded at all, one line says so; only events with an alert or strike get a row
    if (!hasWeather) items = items.filter(i => !i.unknown || i.issued.lesser.length > 0 || i.alertEvent || i.unmonitored || i.awaiting);
    const noDataMessage = store.get('error') ? 'Weather data could not be loaded. Event status unknown.'
        : 'Loading event status';

    if (items.length === 0) {
        // With no weather at all, an empty list means unknown, not quiet
        const message = hasWeather ? 'No upcoming events need attention.' : noDataMessage;
        container.innerHTML = `<div class="attention-strip attention-strip--quiet">${message}</div>`;
        return;
    }

    const rows = items.map(({ race, level, rank, unknown, dayLabel, driver, issued, levelSolid, alertEvent, alertsNote, unmonitored, awaiting }) => {
        const detail = [dayLabel, driver].filter(Boolean).join(': ');
        const scored = LEVEL_RANK[level] && !unknown;
        // rank can be above the scored level (an unscored strike), and colours the row
        const tone = rank > (LEVEL_RANK[level] || 0) ? 'ORANGE' : level;
        return `
            <button type="button" class="attention-item attention-item--${rank ? tone : 'alert-only'}" data-race-id="${race.id}">
                <span class="attention-item__name">${escapeHtml(race.name)}</span>
                <span class="race-card__conf race-card__conf--${race.conference}" title="${CONFERENCE_LABELS[race.conference]}">${CONFERENCE_SHORT[race.conference]}</span>
                <span class="attention-item__date">${formatRaceDates(race)}</span>
                ${scored ? `<span class="attention-item__level">${levelSwatch(level, { solid: levelSolid, seed: race.id })}${level}</span>` : ''}
                ${rank || unknown ? renderIssuedNotes(issued) : ''}
                ${detail ? `<span class="attention-item__driver">${escapeHtml(detail)}</span>` : ''}
                ${alertEvent ? `<span class="attention-item__alert" title="${escapeHtml(alertEvent)}">NWS alert</span>` : ''}
                ${alertsNote ? `<span class="attention-item__driver">${alertsNote}</span>` : ''}
                ${unmonitored ? '<span class="attention-item__driver">Lightning not monitored while another event is selected. Select it for live strikes.</span>' : ''}
                ${awaiting ? `<span class="attention-item__driver">${AWAITING_TEXT}</span>` : ''}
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
