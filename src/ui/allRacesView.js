/**
 * All races as ruled rows with a level swatch
 */

import { RACES, SEASON, CONFERENCE_LABELS } from '../config/raceSchedule.js';
import { getRaceStatus, formatRaceDates, daysUntilRace, formatForecastOpenDate, getForecastConfidence } from '../utils/dateUtils.js';
import { renderSeasonTimeline } from './seasonTimeline.js';
import { renderFloridaMap } from './floridaMap.js';
import { STORAGE_KEYS } from '../config/constants.js';
import store from '../state/store.js';
import { levelSwatch, eventIssued, renderIssuedNotes } from './penMarks.js';
import { filterAlertsForRaceWindow } from '../api/nwsAlerts.js';
import { currentRisk } from '../utils/alertTime.js';
import {
    isWeatherUnknown, alertsProblem, unknownStatus, lightningNote, unscoredStrikeItems,
    strikeHeadline
} from './loadStatus.js';

// Short conference labels: the rows are narrow, so the full
// "North Conference" wraps awkwardly at mobile widths.
const CONFERENCE_SHORT = { all: 'All', north: 'North', south: 'South' };

// Keep in sync with the 900px breakpoint in styles/main.css. The timeline needs the
// width; below it the map is the only view, so the toggle is hidden and the saved
// preference is left alone for when the screen widens again.
const NARROW_QUERY = '(max-width: 900px)';
const isNarrow = () => typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches;

// Storage can be blocked (private mode) or throw; the view still works without it
function readView() {
    try { return localStorage.getItem(STORAGE_KEYS.EVENTS_VIEW) === 'map' ? 'map' : 'timeline'; }
    catch { return 'timeline'; }
}
function saveView(view) {
    try { localStorage.setItem(STORAGE_KEYS.EVENTS_VIEW, view); } catch { /* ignore */ }
}

function renderView(host, view, onRaceClick) {
    if (view === 'map') renderFloridaMap(host, onRaceClick);
    else renderSeasonTimeline(host, onRaceClick);
}

let lastRender = null;
let breakpointWatched = false;

export function renderAllRaces(container, onRaceClick) {
    lastRender = [container, onRaceClick];
    // Rotating a phone or resizing a window across the breakpoint swaps the view
    if (!breakpointWatched && typeof window.matchMedia === 'function') {
        breakpointWatched = true;
        window.matchMedia(NARROW_QUERY).addEventListener('change', () => {
            if (lastRender) renderAllRaces(...lastRender);
        });
    }

    const riskData = store.get('riskData') || {};
    const view = isNarrow() ? 'map' : readView();
    const weatherData = store.get('weatherData') || {};
    const alertsData = store.get('alertsData') || {};
    const strikes = store.get('lightningStrikes') || {};
    const loadFinished = store.get('loadFinished');

    const cards = RACES.map(race => {
        const status = getRaceStatus(race);
        const alerts = alertsData[race.id]
            ? filterAlertsForRaceWindow(alertsData[race.id].alerts, race)
            : [];
        const risk = currentRisk(riskData[race.id], race, alerts);
        const activeId = store.get('activeRaceId');
        const isRace = race.eventType === 'race';

        const statusClass = status === 'past' ? ' race-card--past'
            : race.id === activeId ? ' race-card--active' : '';

        // Three states: no score yet (beyond the forecast window), a score that can
        // still move (low confidence), and a firm score. Never show a score we don't have.
        const hasScore = risk && risk.forecastAvailable !== false;
        const confidence = getForecastConfidence(race);
        const isTentative = hasScore && status === 'upcoming'
            && (confidence.level === 'low' || confidence.level === 'outlook');

        const unknown = isWeatherUnknown(race, weatherData, loadFinished);
        // An NWS alert in event hours sets a level before there is any forecast to score
        const alertOnly = !hasScore && !!risk?.nwsOverride;
        const issued = unknown
            ? { solid: false, lesser: unknownStatus(race, alertsData, strikes).items }
            : eventIssued(hasScore || alertOnly ? risk : null);
        const strike = unknown ? [] : unscoredStrikeItems(race, risk, strikes);
        const strikeForecast = unknown ? null : strikeHeadline(race, risk, strikes);
        const badge = strikeForecast
            ? `<span class="race-card__badge race-card__badge--ORANGE">${levelSwatch('ORANGE', { solid: true })}ORANGE</span>`
            : hasScore || alertOnly
            ? `<span class="race-card__badge race-card__badge--${risk.level}${isTentative ? ' race-card__badge--tentative' : ''}"${isTentative ? ' title="Forecast can still change"' : ''}>${levelSwatch(risk.level, { solid: issued.solid, tentative: isTentative, seed: race.id })}${risk.level}${hasScore ? ` ${risk.overall}` : ''}</span>`
            : `<span class="race-card__badge race-card__badge--none"><span class="swatch swatch--none" aria-hidden="true"></span>${unknown ? 'Unknown' : risk && status === 'upcoming' ? 'No forecast' : '--'}</span>`;

        // Races carry their season race number; adventure days sit outside
        // that count, so they get a marker instead.
        const marker = isRace
            ? `<span class="race-card__number">${race.raceNumber}</span>`
            : `<span class="race-card__number race-card__number--adventure" title="Adventure day">AD</span>`;

        const conference = `<span class="race-card__conf race-card__conf--${race.conference}" title="${CONFERENCE_LABELS[race.conference]}">${CONFERENCE_SHORT[race.conference]}</span>`;

        const days = daysUntilRace(race);
        let statusText = '';
        if (status === 'past') statusText = 'Completed';
        else if (status === 'active') statusText = isRace ? 'Race Day!' : 'Event Day!';
        else if (days <= 14) statusText = `${days} day${days !== 1 ? 's' : ''} away`;
        else statusText = `${days} days away`;
        // Tell people when a score will appear instead of leaving a blank badge
        if (risk && !hasScore && !alertOnly && status === 'upcoming') {
            statusText += ` · forecast opens ${formatForecastOpenDate(race)}`;
        }
        if (alertOnly) statusText += ' · NWS alert, no forecast score yet';
        if (unknown) statusText += ' · weather not loaded: status unknown';
        const alertsNote = alertsProblem(race, alertsData, weatherData, loadFinished);
        if (alertsNote) statusText += ` · ${alertsNote}`;
        const lightning = lightningNote(race, strikes);
        if (lightning) statusText += ` · ${lightning}`;
        if (strikeForecast) statusText += ` · ${strikeForecast}`;

        return `
            <button class="race-card${statusClass}${isTentative ? ' race-card--tentative' : ''}" data-race-id="${race.id}" type="button" aria-label="View ${race.name} weather details">
                <span class="race-card__dates">${formatRaceDates(race)}</span>
                ${marker}
                <span class="race-card__main">
                    <span class="race-card__name">${race.name}</span>
                    <span class="race-card__venue">${race.venue}, ${race.city}</span>
                    <span class="race-card__status">${statusText}</span>
                    ${renderIssuedNotes(issued, { showNamed: true })}
                    ${renderIssuedNotes({ solid: false, lesser: strike })}
                </span>
                ${conference}
                ${badge}
            </button>`;
    }).join('');

    container.innerHTML = `
        <div class="all-races section">
            <div class="all-races__head">
                <div class="all-races__title section__title">Season ${SEASON} · All Events</div>
                <div class="view-toggle" role="group" aria-label="Event view">
                    <button type="button" class="view-toggle__btn" data-view="timeline" aria-pressed="${view === 'timeline'}">Timeline</button>
                    <button type="button" class="view-toggle__btn" data-view="map" aria-pressed="${view === 'map'}">Map</button>
                </div>
            </div>
            <div class="all-races__view"></div>
            <div class="race-cards">${cards}</div>
        </div>`;

    // The timeline and map are hidden on narrow screens by CSS; the cards below always work
    const viewHost = container.querySelector('.all-races__view');
    renderView(viewHost, view, onRaceClick);
    container.querySelectorAll('.view-toggle__btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const next = btn.dataset.view;
            saveView(next);
            container.querySelectorAll('.view-toggle__btn').forEach(b =>
                b.setAttribute('aria-pressed', String(b.dataset.view === next)));
            renderView(viewHost, next, onRaceClick);
        });
    });

    // Click handlers: all races are clickable, including past ones
    container.querySelectorAll('.race-card').forEach(card => {
        card.addEventListener('click', () => {
            const raceId = parseInt(card.dataset.raceId, 10);
            if (onRaceClick) onRaceClick(raceId);
        });
    });
}
