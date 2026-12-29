/**
 * Needs-attention strip: upcoming or active events inside the forecast window that are
 * YELLOW or worse, or have an NWS alert during event hours. Worst first, then by date.
 * Clicking an item selects that event, the same as the race selector.
 * An event that should have weather but has none is listed as status unknown.
 */

import { RACES, CONFERENCE_LABELS } from '../config/raceSchedule.js';
import { getRaceStatus, formatRaceDates } from '../utils/dateUtils.js';
import { filterAlertsForRaceWindow } from '../api/nwsAlerts.js';
import { currentRisk, alertDayNames, unforecastDayNames } from '../utils/alertTime.js';
import { describeDayHazard } from '../config/riskAssessment.js';
import store from '../state/store.js';
import { levelSwatch, eventIssued, renderIssuedNotes, hazardDay } from './penMarks.js';
import {
    isWeatherUnknown, alertsProblem, unknownStatus, expiredNote, isAwaitingClear,
    unscoredStrikeItems, AWAITING_TEXT, lightningLine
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
        alertEvent: unmapped
            ? `${alertDayNames(race, [unmapped])}, ${unmapped.event}${expiredNote(unmapped, now)}` : null
    };
}

/**
 * Build the list of events that need attention (exported for checks)
 */
export function getAttentionItems(riskData, alertsData, now = new Date(),
    { weatherData = {}, strikes = {}, loadFinished = false } = {}) {
    const items = [];
    for (const race of RACES) {
        if (getRaceStatus(race, now) === 'past') continue;
        const alertsNote = alertsProblem(race, alertsData, weatherData, loadFinished, now);
        const awaiting = isAwaitingClear(race, strikes, now);
        // An event today always gets a row, so the strip never reads quiet for it
        const today = getRaceStatus(race, now) === 'active';
        const lightning = { awaiting, today };
        // Every remaining event is fetched; only one inside the forecast window should have weather
        if (loadFinished && isWeatherUnknown(race, weatherData, loadFinished, now)) {
            items.push({ ...unknownItem(race, alertsData, strikes, now), alertsNote, ...lightning });
            continue;
        }
        const alerts = alertsData[race.id]
            ? filterAlertsForRaceWindow(alertsData[race.id].alerts, race)
            : [];
        const risk = currentRisk(riskData[race.id], race, alerts, now);
        if (!risk) {
            // During the first load there is no risk yet, but a strike is already known
            const strike = unscoredStrikeItems(race, null, strikes, now);
            if (today || awaiting || strike.length) {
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
        const strike = unscoredStrikeItems(race, risk, strikes, now);
        if ((LEVEL_RANK[level] || 0) === 0 && alerts.length === 0 && !alertsNote && !today
            && strike.length === 0) continue;

        const worstDay = hasScore && risk.days ? risk.days.find(d => d.date === risk.worstDate) : null;
        // An alert on a day with no forecast set the level, so no scored day is named
        // (the same test as eventIssued)
        const unscored = !!risk.nwsOverride && LEVEL_RANK[level] > (LEVEL_RANK[worstDay?.level] || 0);
        // The level-setting day's alert ended and one at that level on another day is in force:
        // name that one, with no day label
        const onOtherDay = !unscored && !!worstDay?.overrideExpired && !risk.overrideExpired;
        const named = unscored || onOtherDay ? `NWS ${risk.nwsOverrideEvent}`
            : worstDay ? describeDayHazard(hazardDay(worstDay)) : '';
        const driver = risk.overrideExpired && named === `NWS ${risk.nwsOverrideEvent}` ? `${named} (expired)` : named;
        const issued = hasLevel ? eventIssued(risk) : { solid: false, lesser: [] };
        const listed = alerts.find(a => !expiredNote(a, now)) || alerts[0];
        let listedDays = listed ? unforecastDayNames(risk.days, listed.event) : '';
        // An ended alert shows its own end time, so it names only the days it covered
        if (listedDays && expiredNote(listed, now)) listedDays = alertDayNames(race, [listed]);
        // Only where the row names the event-level alert: otherwise it names the scored day's
        const alertDays = risk.nwsOverride && (unscored || onOtherDay)
            ? unforecastDayNames(risk.days, risk.nwsOverrideEvent) : '';
        items.push({
            race, level,
            // A strike with no scored day sorts as ORANGE without changing the scored level
            rank: Math.max(LEVEL_RANK[level] || 0, strike.length ? LEVEL_RANK.ORANGE : 0),
            // A day label names the day that sets the level, so a row with no level has none
            // An alert on days with no forecast names those days, for one-day events too
            dayLabel: alertDays
                || (LEVEL_RANK[level] && !unscored && !onOtherDay && worstDay && race.dates.start !== race.dates.end ? worstDay.label : ''),
            driver,
            // A solid mark hides lesser items, so the strike is listed on an unsolid copy
            issued: strike.length
                ? { solid: false, lesser: [...issued.lesser.filter(i => !issued.solid || i.day || i.show), ...strike] }
                : issued,
            levelSolid: issued.solid,
            alertEvent: listed
                ? `${listedDays ? `${listedDays}, ` : ''}${listed.event}${expiredNote(listed, now)}` : null,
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
        weatherData, strikes: store.get('lightningStrikes') || {}, loadFinished
    });
    // When nothing loaded at all, one line says so; only events with an alert or strike get a row
    if (!hasWeather) items = items.filter(i => !i.unknown || i.issued.lesser.length > 0 || i.alertEvent || i.today);
    const noDataMessage = store.get('error') ? 'Weather data could not be loaded. Event status unknown.'
        : 'Loading event status';

    if (items.length === 0) {
        // With no weather at all, an empty list means unknown, not quiet
        const message = hasWeather ? 'No upcoming events need attention.' : noDataMessage;
        container.innerHTML = `<div class="attention-strip attention-strip--quiet">${message}</div>`;
        return;
    }

    const rows = items.map(({ race, level, rank, unknown, dayLabel, driver, issued, levelSolid, alertEvent, alertsNote, awaiting }) => {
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
                ${awaiting ? `<span class="attention-item__driver">${AWAITING_TEXT}</span>` : ''}
                ${lightningLine(race)}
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
