/**
 * Main entry point: orchestrates data fetching, risk assessment, and UI rendering
 */

import store from './state/store.js';
import { RACES } from './config/raceSchedule.js';
import { fetchRaceWeather, fetchNowcast } from './api/openMeteo.js';
import { fetchNWSAlerts, filterAlertsForRaceWindow } from './api/nwsAlerts.js';
import { fetchClimatePrecipNormal } from './api/openMeteoClimate.js';
import { fetchAirQuality } from './api/openMeteoAirQuality.js';
import { assessRaceRisk } from './config/riskAssessment.js';
import { findNextRace, isRaceDay, isRaceDayForRace, getRemainingRaces, isEventActiveOrWithin } from './utils/dateUtils.js';
import { formatRelativeTime } from './utils/formatting.js';
import { renderHero, destroyHero } from './ui/heroView.js';
import { renderRiskBanner, isAwaitingForecast } from './ui/riskBanner.js';
import { renderWeatherDetails } from './ui/weatherDetailView.js';
import { renderHourlyTimeline } from './ui/hourlyTimeline.js';
import { renderAllRaces } from './ui/allRacesView.js';
import { renderAlertsBanner } from './ui/alertsBanner.js';
import { renderAttentionStrip } from './ui/attentionStrip.js';
import { renderDecisionTimeline } from './ui/decisionTimeline.js';
import { renderShareButton, updateURLHash, readRaceFromURL } from './ui/shareStatus.js';
import { renderNotificationBell, addRecentTransition } from './ui/notificationBell.js';
import { renderUnitToggle } from './ui/unitToggle.js';
import { renderRaceSelector } from './ui/raceSelector.js';
import { initTheme, renderThemeToggle } from './ui/themeToggle.js';
import {
    initNotifications, checkForRiskTransitions,
    sendRiskNotification, shouldNotify,
    getPreviousRiskLevels, savePreviousRiskLevels
} from './notifications/notificationManager.js';
import { REFRESH_INTERVAL_NORMAL, REFRESH_INTERVAL_RACEDAY, NOWCAST_PROXIMITY_DAYS, LIGHTNING_MONITOR, STORAGE_KEYS } from './config/constants.js';
import {
    getStaleness, formatDataAge, getOldestFetch,
    selectSnapshotRaceIds, buildSnapshot, serializeSnapshot, parseSnapshot
} from './utils/raceDayLogic.js';
import { renderRaceDayPanel, alertOnNewStrike } from './ui/raceDayPanel.js';
import { renderInfoButton, setupInfoButtons } from './ui/infoButton.js';
import { penOutline } from './ui/penMarks.js';
import { startLightningMonitor, stopLightningMonitor, getLightningStrikeData } from './api/blitzortung.js';
import {
    areAlertsUnknown, unknownStatus, alertsFailingSince, alertsProblem, isAwaitingClear, unscoredStrikeItems,
    strikeHeadline
} from './ui/loadStatus.js';
import { renderLightningMonitor, destroyLightningMonitor } from './ui/lightningMonitor.js';

// DOM containers
const heroContainer = document.getElementById('hero');
const riskContainer = document.getElementById('risk-banner');
const alertsContainer = document.getElementById('nws-alerts');
const attentionContainer = document.getElementById('attention-strip');
const timelineContainer = document.getElementById('decision-timeline');
const weatherContainer = document.getElementById('weather-details');
const hourlyContainer = document.getElementById('hourly-timeline');
const allRacesContainer = document.getElementById('all-races');
const lastUpdateEl = document.getElementById('last-update');
const errorContainer = document.getElementById('error-container');
const refreshBtn = document.getElementById('refresh-btn');
const notifBellContainer = document.getElementById('notification-bell');
const unitToggleContainer = document.getElementById('unit-toggle');
const raceSelectorContainer = document.getElementById('race-selector');
const themeToggleContainer = document.getElementById('theme-toggle');
const lightningMonitorContainer = document.getElementById('lightning-monitor');
const staleBannerContainer = document.getElementById('stale-banner');
const raceDayContainer = document.getElementById('race-day-panel');
const appEl = document.getElementById('app');

let refreshTimer = null;
let lastFetchTicker = null;
let lastStaleBannerHtml = '';
// Minute of the last strike within 10 miles that The Day was drawn with
let drawnStrikeMinute = null;
// Set when a selector redraw was skipped because its dropdown was open
let selectorRedrawPending = false;
// Events with a strike within 10 miles when the strip was last drawn
let drawnStrikeKey = '';

// Last computed climate departure per race. Kept so a failed climate fetch does not change
// the trail score, and saved in the snapshot.
const climateByRace = {};

// Back to top button
const backToTopBtn = createBackToTopButton();
document.getElementById('app').appendChild(backToTopBtn);

/**
 * Create the floating back-to-top button
 */
function createBackToTopButton() {
    const btn = document.createElement('button');
    btn.className = 'back-to-top';
    btn.setAttribute('aria-label', 'Back to top');
    btn.setAttribute('type', 'button');
    btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 15l-6-6-6 6"/></svg>`;

    btn.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // Show/hide based on scroll position
    let ticking = false;
    window.addEventListener('scroll', () => {
        if (!ticking) {
            requestAnimationFrame(() => {
                btn.classList.toggle('back-to-top--visible', window.scrollY > 400);
                ticking = false;
            });
            ticking = true;
        }
    });

    return btn;
}

function drawAttentionStrip() {
    drawnStrikeKey = eventStrikeKey();
    // A restored snapshot counts as a finished load: an event it lacks must read as
    // status unknown instead of the quiet line while the first fetch is still running
    const hasWeather = Object.keys(store.get('weatherData') || {}).length > 0;
    renderAttentionStrip(attentionContainer, handleRaceClick, { loadFinished: store.get('loadFinished') || hasWeather });
}

/** Strike and awaiting state of today's events, selected or not. A change redraws the lists. */
function eventStrikeKey() {
    return RACES.filter(race => isRaceDayForRace(race)).map(race => {
        const strikes = getLightningStrikeData(race.id);
        const awaiting = isAwaitingClear(race, store.get('lightningStrikes'));
        return `${race.id}:${strikes?.dangerCount > 0}:${awaiting}`;
    }).join();
}

/** NWS alerts for an event that overlap its event hours. */
function eventAlertsFor(race) {
    const data = store.get('alertsData')[race.id];
    return data ? filterAlertsForRaceWindow(data.alerts, race) : [];
}

/** What the banner and check-ins need to say when an event's data did not all load. */
function loadNotes(race) {
    const weatherData = store.get('weatherData');
    const alertsData = store.get('alertsData');
    const loadFinished = store.get('loadFinished');
    // Not reset by a running refresh: a known warning or strike must stay on screen
    const noData = loadFinished && !weatherData[race.id];
    const risk = store.get('riskData')[race.id];
    const strikes = store.get('lightningStrikes');
    return {
        noData,
        // With no weather the issued notes already list a live strike
        strike: noData ? [] : unscoredStrikeItems(race, risk, strikes),
        strikeForecast: noData ? null : strikeHeadline(race, risk, strikes),
        issued: noData
            ? { solid: false, lesser: unknownStatus(race, alertsData, store.get('lightningStrikes')).items }
            : null,
        alertsMissing: areAlertsUnknown(race, alertsData, weatherData, loadFinished),
        alertsSince: alertsFailingSince(race, alertsData),
        alertsProblem: alertsProblem(race, alertsData, weatherData, loadFinished)
    };
}

/**
 * Redraw a container and, if keyboard focus was inside it, focus the matching new element.
 */
function redrawKeepingFocus(container, redraw) {
    const active = document.activeElement;
    let selector = null;
    if (container && active && container.contains(active)) {
        if (active.id) selector = `#${active.id}`;
        else if (active.classList.contains('race-day__mute')) selector = '.race-day__mute';
        else if (active.dataset.helpKey) selector = `[data-help-key="${active.dataset.helpKey}"]`;
    }
    redraw();
    if (selector) container.querySelector(selector)?.focus({ preventScroll: true });
}

function redrawSelector() {
    redrawKeepingFocus(raceSelectorContainer,
        () => renderRaceSelector(raceSelectorContainer, handleRaceClick));
}

/** True while the event dropdown is open. Browsers without :open report false. */
function isSelectorOpen() {
    try { return !!raceSelectorContainer?.querySelector('select:open'); }
    catch (e) { return false; }
}

/**
 * Initialize the app
 */
async function init() {
    // Initialize theme (dark/light/auto)
    initTheme();
    renderThemeToggle(themeToggleContainer);

    // Check URL hash for deep-linked race
    const hashRaceId = readRaceFromURL();

    // Find the next race and set it as active
    if (hashRaceId) {
        store.set('activeRaceId', hashRaceId);
    } else {
        const nextRace = findNextRace();
        if (nextRace) {
            store.set('activeRaceId', nextRace.id);
        } else {
            store.set('activeRaceId', RACES[RACES.length - 1].id);
        }
    }

    // Initialize notifications
    // Mirror the saved preferences into the store; shouldNotify reads them from there
    store.set('notificationPrefs', initNotifications());
    renderNotificationBell(notifBellContainer);

    // Unit toggle
    renderUnitToggle(unitToggleContainer);
    store.subscribe('tempUnit', () => {
        renderUnitToggle(unitToggleContainer);
        renderActiveRace();
        renderAllRaces(allRacesContainer, handleRaceClick);
    });

    // Race selector in header
    renderRaceSelector(raceSelectorContainer, handleRaceClick);

    // Wire up refresh button
    refreshBtn?.addEventListener('click', () => fetchAllWeatherData());

    // Start the lightning feed before the first render so the race-day panel can tell
    // "connecting" from "no feed"
    activateLightningMonitorIfNeeded();

    // Show the last good data right away (marked stale by age) while the first fetch runs,
    // or if the network is down
    restoreSnapshot();

    // Initial render
    renderActiveRace();
    renderAllRaces(allRacesContainer, handleRaceClick);
    renderRaceSelector(raceSelectorContainer, handleRaceClick);
    drawAttentionStrip();

    // Header age text, staleness banner and race-day panel check all run on this one ticker
    updateLastFetchDisplay();

    // Subscribe to lightning strike updates for re-render + risk re-assessment
    store.subscribe('lightningStrikes', () => {
        const activeId = store.get('activeRaceId');
        const race = RACES.find(r => r.id === activeId);
        if (!race) return;

        const strikeData = getLightningStrikeData(race.id);
        renderLightningMonitor(lightningMonitorContainer, strikeData, race);

        // Sound and notification when a strike within 10 miles starts or resets the clock
        if (isRaceDayForRace(race)) alertOnNewStrike(strikeData, race);

        // Re-score every venue with strike data, not only the selected one: strikes for an
        // event the user switched away from age out too
        const weatherData = store.get('weatherData');
        const riskData = { ...store.get('riskData') };
        const hadLiveStrike = !!riskData[race.id]?.days?.some(d => d.liveStrike);
        let listsChanged = eventStrikeKey() !== drawnStrikeKey;
        let rescored = false;

        for (const tracked of RACES) {
            const strikes = getLightningStrikeData(tracked.id);
            if (!strikes || !weatherData[tracked.id]) continue;
            const before = riskData[tracked.id];
            const climateDeparture = before?.trailDamageDetails?.climateDeparture || null;
            const aqi = store.get('aqiData')[tracked.id] || null;
            const after = assessRaceRisk(weatherData[tracked.id], tracked, eventAlertsFor(tracked), climateDeparture, aqi, strikes);
            riskData[tracked.id] = after;
            rescored = true;
            if (!!before?.days?.some(d => d.liveStrike) !== after.days.some(d => d.liveStrike)
                || before?.level !== after.level) listsChanged = true;
        }
        if (rescored) store.set('riskData', riskData);

        const activeWeather = weatherData[race.id];
        const alerts = eventAlertsFor(race);
        // With no forecast to re-score, the banner still has to show or drop the strike
        if (activeWeather || listsChanged) {
            drawRiskBanner(race, riskData[race.id], activeWeather, alerts, loadNotes(race));
        }
        // The needs-attention strip, check-ins, event list, race-day panel and event selector
        // read the same risk data: a detected strike must show there too, not only in the banner
        if (listsChanged) {
            drawAttentionStrip();
            renderDecisionTimeline(timelineContainer, race, riskData[race.id], activeWeather, loadNotes(race));
            renderAllRaces(allRacesContainer, handleRaceClick);
            redrawKeepingFocus(raceDayContainer, renderRaceDay);
            // Replacing an open dropdown would close it under the person's cursor
            // (the 30-second ticker redraws it once it is closed)
            selectorRedrawPending = isSelectorOpen();
            if (!selectorRedrawPending) redrawSelector();
        }
        // The Day draws a detected strike at its time, so redraw it when a strike starts,
        // ends or moves to a later minute
        if (activeWeather) {
            const hasLiveStrike = riskData[race.id].days.some(d => d.liveStrike);
            if (hadLiveStrike !== hasLiveStrike || (hasLiveStrike && drawnStrikeMinute !== strikeMinute(strikeData))) {
                drawTheDay(race, activeWeather, riskData[race.id], alerts);
            }
        }
    });

    // Fetch weather data
    await fetchAllWeatherData();

    // Start auto-refresh (also re-armed after every fetch)
    scheduleNextRefresh();
}

/**
 * Fetch weather for all remaining races (+ the active race if past)
 */
async function fetchAllWeatherData() {
    store.set('isLoading', true);
    store.set('error', null);
    showLoading(true);

    if (refreshBtn) {
        refreshBtn.disabled = true;
        refreshBtn.classList.add('spinning');
    }

    try {
        const racesToFetch = getRelevantRaces();

        // Parallel-fetch weather, NWS alerts, climate normals, and nowcast per race
        const results = await Promise.allSettled(
            racesToFetch.map(async (race) => {

                // Fetch weather + alerts + climate + AQI in parallel
                const fetches = [
                    fetchRaceWeather(race.lat, race.lon),
                    fetchNWSAlerts(race.lat, race.lon),
                    fetchClimatePrecipNormal(race.lat, race.lon, race.dates.start),
                    fetchAirQuality(race.lat, race.lon)
                ];

                // Conditionally fetch nowcast for nearby races
                // Through the last event day, not just until the first one starts
                if (isEventActiveOrWithin(race, NOWCAST_PROXIMITY_DAYS)) {
                    fetches.push(fetchNowcast(race.lat, race.lon));
                }

                const [weatherResult, alertsResult, climateResult, aqiResult, nowcastResult] = await Promise.allSettled(fetches);

                return { race, weatherResult, alertsResult, climateResult, aqiResult, nowcastResult };
            })
        );

        const weatherData = { ...store.get('weatherData') };
        const weatherFetchTimes = { ...store.get('weatherFetchTimes') };
        let anyWeatherSuccess = false;
        const riskData = { ...store.get('riskData') };
        const alertsData = { ...store.get('alertsData') };
        const nowcastData = { ...store.get('nowcastData') };
        const aqiData = { ...store.get('aqiData') };

        for (const settled of results) {
            if (settled.status !== 'fulfilled') continue;
            const { race, weatherResult, alertsResult, climateResult, aqiResult, nowcastResult } = settled.value;

            // Weather data
            if (weatherResult.status === 'fulfilled') {
                const result = weatherResult.value;
                if (result.data) {
                    weatherData[race.id] = result.data;
                    weatherFetchTimes[race.id] = new Date();
                    anyWeatherSuccess = true;
                } else if (result.error) {
                    console.error(`Weather fetch failed for ${race.name}:`, result.error.message);
                }
            }

            // NWS alerts
            // A failed alerts request returns an empty list. Keep the last good alerts
            // instead of reading that as "no alerts", and mark them as not updating.
            if (alertsResult.status === 'fulfilled' && !alertsResult.value.failed) {
                alertsData[race.id] = alertsResult.value;
            } else if (alertsData[race.id]) {
                alertsData[race.id] = { ...alertsData[race.id], updateFailed: true };
            }

            // Climate normals
            let climateDeparture = null;
            if (climateResult?.status === 'fulfilled') {
                const climate = climateResult.value;
                if (climate.normalPrecip7d != null && weatherData[race.id]) {
                    // Calculate departure: actual past 7d rain - normal
                    const raceDate = new Date(race.dates.start + 'T00:00:00');
                    const sevenDaysBefore = new Date(raceDate);
                    sevenDaysBefore.setDate(sevenDaysBefore.getDate() - 7);
                    const pastRain = weatherData[race.id].hourly
                        .filter(h => h.time >= sevenDaysBefore && h.time < raceDate)
                        .reduce((sum, h) => sum + (h.precipitation || 0), 0);
                    climateDeparture = Math.round(pastRain) - climate.normalPrecip7d;
                    climateByRace[race.id] = climateDeparture;
                }
            }
            if (climateDeparture == null && climateByRace[race.id] != null) climateDeparture = climateByRace[race.id];

            // AQI data
            if (aqiResult?.status === 'fulfilled') {
                const result = aqiResult.value;
                if (result.data) {
                    aqiData[race.id] = result.data;
                }
            }

            // Nowcast
            if (nowcastResult?.status === 'fulfilled') {
                const result = nowcastResult.value;
                if (result.data) {
                    nowcastData[race.id] = result.data;
                }
            }

            // Risk assessment with alerts, climate, AQI, and real-time lightning context
            if (weatherData[race.id]) {
                const alerts = alertsData[race.id]
                    ? filterAlertsForRaceWindow(alertsData[race.id].alerts, race)
                    : [];
                const strikeData = getLightningStrikeData(race.id);
                riskData[race.id] = assessRaceRisk(weatherData[race.id], race, alerts, climateDeparture, aqiData[race.id] || null, strikeData);
            }
        }

        // Check for risk transitions before updating
        const previousLevels = getPreviousRiskLevels();
        const transitions = checkForRiskTransitions(riskData, previousLevels);
        const prefs = store.get('notificationPrefs');

        for (const t of transitions) {
            const race = RACES.find(r => r.id == t.raceId);
            const raceName = race ? race.name : `Race ${t.raceId}`;
            addRecentTransition(t, raceName);

            if (shouldNotify(t, prefs)) {
                sendRiskNotification(t, raceName);
            }
        }

        // Save current levels for next comparison
        const currentLevels = {};
        for (const [raceId, risk] of Object.entries(riskData)) {
            // A no-forecast GREEN is a placeholder. Saving it would make the first
            // real score look like a GREEN to YELLOW change and fire a notification.
            if (risk.forecastAvailable !== false) currentLevels[raceId] = risk.level;
        }
        savePreviousRiskLevels(currentLevels);

        // lastFetchTime moves only when weather actually loaded. If every request failed
        // the last good data stays on screen and keeps aging, so it reads as stale.
        store.update({
            weatherData, riskData, alertsData, nowcastData, aqiData, weatherFetchTimes,
            lastFetchTime: anyWeatherSuccess ? new Date() : store.get('lastFetchTime'),
            isLoading: false
        });
        store.set('loadFinished', true);
        if (anyWeatherSuccess) saveSnapshot();
        else if (Object.keys(weatherData).length === 0) {
            const message = 'Could not reach the weather service. Check your connection or refresh.';
            store.set('error', message);
            showError(message);
        }
        updateLastFetchDisplay();
        renderActiveRace();
        renderAllRaces(allRacesContainer, handleRaceClick);
        renderRaceSelector(raceSelectorContainer, handleRaceClick);
        drawAttentionStrip();
        renderNotificationBell(notifBellContainer);

    } catch (err) {
        console.error('Failed to fetch weather data:', err);
        // Keep showing whatever data is already loaded; it ages and is marked stale
        store.update({ error: err.message, isLoading: false });
        showError(err.message);
        updateLastFetchDisplay();
        store.set('loadFinished', true);
        // With nothing loaded, replace the loading placeholders
        if (!store.get('weatherData')[store.get('activeRaceId')]) renderActiveRace();
        renderAllRaces(allRacesContainer, handleRaceClick);
        redrawSelector();
        drawAttentionStrip();
    }

    showLoading(false);

    if (refreshBtn) {
        refreshBtn.disabled = false;
        refreshBtn.classList.remove('spinning');
    }

    // Re-pick the interval each time so a tab left open overnight speeds up on event day
    scheduleNextRefresh();
}

/**
 * Get races that need weather data: remaining + active
 */
function getRelevantRaces() {
    const remaining = getRemainingRaces();
    const activeId = store.get('activeRaceId');
    const activeRace = RACES.find(r => r.id === activeId);

    if (activeRace && !remaining.find(r => r.id === activeId)) {
        return [activeRace, ...remaining];
    }
    return remaining.length > 0 ? remaining : [RACES[RACES.length - 1]];
}

/**
 * Render the currently active race detail view
 */
function renderActiveRace() {
    const activeId = store.get('activeRaceId');
    const race = RACES.find(r => r.id === activeId);
    if (!race) return;

    const weatherData = store.get('weatherData')[race.id];
    const riskData = store.get('riskData')[race.id];
    const alertsDataForRace = store.get('alertsData')[race.id];
    const nowcastData = store.get('nowcastData')[race.id];
    const aqiDataForRace = store.get('aqiData')[race.id];

    // Calculate climate departure for display
    let climateDeparture = null;
    if (riskData && riskData.trailDamageDetails) {
        climateDeparture = riskData.trailDamageDetails.climateDeparture;
    }

    const notes = loadNotes(race);
    const { noData } = notes;

    // Update URL hash
    updateURLHash(race.id);

    destroyHero();
    renderHero(heroContainer, race);
    renderAlertsBanner(alertsContainer, alertsDataForRace, race);
    renderDecisionTimeline(timelineContainer, race, riskData, weatherData, notes);
    // The detail widgets draw loading skeletons without data, so clear them after a failed load
    if (noData) weatherContainer.innerHTML = '';
    else renderWeatherDetails(weatherContainer, weatherData, race, nowcastData, climateDeparture, aqiDataForRace);
    const eventAlerts = eventAlertsFor(race);
    drawTheDay(race, weatherData, riskData, eventAlerts, noData);
    drawRiskBanner(race, riskData, weatherData, eventAlerts, notes);

    renderRaceDay();
}

/** The risk banner and its share button, which the banner render would otherwise remove. */
function drawRiskBanner(race, riskData, weatherData, eventAlerts, notes) {
    renderRiskBanner(riskContainer, riskData, race, {
        ...notes,
        weatherData,
        awaiting: isAwaitingClear(race, store.get('lightningStrikes'))
    });
    renderShareButton(riskContainer, race, riskData, weatherData, eventAlerts);
    applyAwaitingLayout(isAwaitingForecast(riskData) && !notes.strikeForecast);
}

/**
 * With no forecast to show, the check-ins and weather details move up above the lightning
 * monitor and The Day. Moves the nodes themselves so keyboard order matches what is seen.
 * Safe to call on every render: a node already in place is not touched.
 */
function applyAwaitingLayout(awaiting) {
    appEl.classList.toggle('app--awaiting', awaiting);
    const order = awaiting
        ? [timelineContainer, weatherContainer, lightningMonitorContainer, hourlyContainer]
        : [lightningMonitorContainer, hourlyContainer, timelineContainer, weatherContainer];
    let previous = alertsContainer;
    for (const node of order) {
        if (previous.nextElementSibling !== node) previous.after(node);
        previous = node;
    }
}

function strikeMinute(strikeData) {
    const time = strikeData?.lastDangerStrike?.time;
    return time ? Math.floor(time.getTime() / 60000) : null;
}

/** The Day, with the time of the last strike within 10 miles. */
function drawTheDay(race, weatherData, riskData, eventAlerts, noData = false) {
    const strikeData = getLightningStrikeData(race.id);
    drawnStrikeMinute = strikeMinute(strikeData);
    renderHourlyTimeline(hourlyContainer, weatherData, race, riskData, eventAlerts, {
        lastStrikeTime: strikeData?.lastDangerStrike?.time,
        noData
    });
}

/**
 * Race-day panel: mounted only when the selected event is happening today (Eastern date).
 */
function renderRaceDay() {
    const race = RACES.find(r => r.id === store.get('activeRaceId'));
    if (!race || !isRaceDayForRace(race)) {
        renderRaceDayPanel(raceDayContainer, null);
        return;
    }
    const alertsForRace = store.get('alertsData')[race.id];
    renderRaceDayPanel(raceDayContainer, {
        race,
        risk: store.get('riskData')[race.id],
        alerts: alertsForRace ? filterAlertsForRaceWindow(alertsForRace.alerts, race) : null,
        alertsSince: alertsFailingSince(race, store.get('alertsData')),
        weatherData: store.get('weatherData')[race.id],
        getStrikeData: () => getLightningStrikeData(race.id)
    });
}

/**
 * Mount or unmount the race-day panel when the date rolls over while the page is open.
 */
function syncRaceDayPanel() {
    const race = RACES.find(r => r.id === store.get('activeRaceId'));
    const shouldShow = !!race && isRaceDayForRace(race);
    const isShown = !!raceDayContainer && raceDayContainer.childElementCount > 0;
    if (shouldShow !== isShown) renderRaceDay();
}

// --- Last good snapshot (localStorage) ---

function saveSnapshot() {
    try {
        const raceIds = selectSnapshotRaceIds(RACES, store.get('activeRaceId'));
        const snapshot = buildSnapshot({
            raceIds,
            weatherData: store.get('weatherData'),
            alertsData: store.get('alertsData'),
            aqiData: store.get('aqiData'),
            climateDeparture: climateByRace,
            fetchTimes: store.get('weatherFetchTimes')
        });
        localStorage.setItem(STORAGE_KEYS.WEATHER_SNAPSHOT, serializeSnapshot(snapshot));
    } catch (e) {
        // Quota or storage unavailable: drop the snapshot rather than keep a partial one
        try { localStorage.removeItem(STORAGE_KEYS.WEATHER_SNAPSHOT); } catch (e2) { /* ignore */ }
    }
}

/**
 * Load the saved snapshot into the store and recompute risk from it. Its fetch times are
 * the original ones, so the page shows it as stale by age.
 */
function restoreSnapshot() {
    let snapshot = null;
    try {
        snapshot = parseSnapshot(localStorage.getItem(STORAGE_KEYS.WEATHER_SNAPSHOT));
    } catch (e) { /* storage unavailable */ }
    if (!snapshot) return;

    const weatherData = {}, alertsData = {}, aqiData = {}, riskData = {}, weatherFetchTimes = {};
    let newest = null;
    for (const [id, entry] of Object.entries(snapshot.races)) {
        const race = RACES.find(r => String(r.id) === id);
        if (!race) continue;
        weatherData[race.id] = entry.weather;
        weatherFetchTimes[race.id] = entry.fetchedAt;
        if (entry.alerts) alertsData[race.id] = entry.alerts;
        if (entry.aqi) aqiData[race.id] = entry.aqi;
        if (entry.climateDeparture != null) climateByRace[race.id] = entry.climateDeparture;
        if (!newest || entry.fetchedAt > newest) newest = entry.fetchedAt;

        const alerts = entry.alerts ? filterAlertsForRaceWindow(entry.alerts.alerts, race) : [];
        riskData[race.id] = assessRaceRisk(entry.weather, race, alerts, climateByRace[race.id] ?? null, entry.aqi || null, getLightningStrikeData(race.id));
    }
    if (!newest) return;
    store.update({ weatherData, alertsData, aqiData, riskData, weatherFetchTimes, lastFetchTime: newest });
}

// --- Data age ---

/**
 * Grey out weather-derived levels and show the age banner when the data is stale.
 * Thresholds are dashboard estimates (DATA_STALENESS in constants.js).
 */
function updateStaleness() {
    const raceIds = getRelevantRaces().map(r => r.id);
    const oldest = getOldestFetch(store.get('weatherFetchTimes'), raceIds);
    const eventDay = isRaceDay();
    const interval = eventDay ? REFRESH_INTERVAL_RACEDAY : REFRESH_INTERVAL_NORMAL;
    const { level, ageMinutes } = getStaleness(oldest, new Date(), eventDay, interval);

    appEl.classList.toggle('data-stale', level === 'stale');
    appEl.classList.toggle('data-very-stale', level === 'veryStale');

    if (!staleBannerContainer) return;
    let html = '';
    if (level === 'stale' || level === 'veryStale') {
        const very = level === 'veryStale';
        html = `
            <div class="stale-banner stale-banner--${level}" role="${very ? 'alert' : 'status'}">
                <svg class="stale-banner__icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18h.01"/></svg>
                <div>
                    ${very ? 'VERY OLD DATA. ' : ''}Weather data is ${formatDataAge(ageMinutes)} old. Levels may be out of date. Check your connection or refresh.
                    ${renderInfoButton('dataFreshness')}
                </div>
            </div>`;
    }
    if (html !== lastStaleBannerHtml) {
        staleBannerContainer.innerHTML = html;
        lastStaleBannerHtml = html;
        setupInfoButtons(staleBannerContainer);
    }
}

/**
 * Handle race card click: switch detail view
 */
function handleRaceClick(raceId) {
    store.set('activeRaceId', raceId);

    // Switch lightning monitor to new race first, so the race-day panel sees its feed state
    activateLightningMonitorIfNeeded();

    renderActiveRace();
    renderAllRaces(allRacesContainer, handleRaceClick);
    renderRaceSelector(raceSelectorContainer, handleRaceClick);
    drawAttentionStrip();

    // Scroll to top
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

/**
 * Activate or deactivate the lightning monitor based on race proximity
 */
function activateLightningMonitorIfNeeded() {
    const activeId = store.get('activeRaceId');
    const race = RACES.find(r => r.id === activeId);
    if (!race) {
        stopLightningMonitor();
        destroyLightningMonitor();
        if (lightningMonitorContainer) lightningMonitorContainer.innerHTML = '';
        return;
    }

    // From ACTIVATION_DAYS before the event through its last day
    if (isEventActiveOrWithin(race, LIGHTNING_MONITOR.ACTIVATION_DAYS)) {
        startLightningMonitor(race);
        // Render initial state
        const strikeData = getLightningStrikeData(race.id);
        renderLightningMonitor(lightningMonitorContainer, strikeData, race);
    } else {
        stopLightningMonitor();
        destroyLightningMonitor();
        if (lightningMonitorContainer) lightningMonitorContainer.innerHTML = '';
    }
}

/**
 * Schedule the next refresh (faster on event days). Called after every fetch, so the
 * interval is re-evaluated each cycle instead of being fixed at page load.
 */
function scheduleNextRefresh() {
    if (refreshTimer) clearTimeout(refreshTimer);

    const interval = isRaceDay() ? REFRESH_INTERVAL_RACEDAY : REFRESH_INTERVAL_NORMAL;
    refreshTimer = setTimeout(() => {
        fetchAllWeatherData();
    }, interval);
}

/** For the header: the oldest last load among events whose alert updates are failing. */
function headerAlertsNote() {
    const alertsData = store.get('alertsData');
    const [oldest] = getRelevantRaces()
        .filter(race => alertsFailingSince(race, alertsData))
        .sort((a, b) => alertsData[a.id].fetchedAt - alertsData[b.id].fetchedAt);
    return oldest ? ` · NWS alerts not updating, last loaded ${alertsFailingSince(oldest, alertsData)}` : '';
}

function updateLastFetchDisplay() {
    const render = () => {
        const t = store.get('lastFetchTime');
        if (lastUpdateEl && t) {
            // lastFetchTime follows weather only, so say when alerts are not keeping up
            const failing = headerAlertsNote();
            lastUpdateEl.textContent = `Updated ${formatRelativeTime(t)}${failing}`;
        }
        updateStaleness();
        syncRaceDayPanel();
        // A strike change that arrived while the event dropdown was open
        if (selectorRedrawPending && !isSelectorOpen()) {
            selectorRedrawPending = false;
            redrawSelector();
        }
    };
    render();

    // One ticker for the life of the page keeps the relative time, staleness and race-day
    // panel current
    if (!lastFetchTicker) {
        lastFetchTicker = setInterval(render, 30000);
    }
}

function showLoading(show) {
    // Clear the last error only when a new load starts. Clearing it when the load ends
    // wiped the error that load had just shown.
    if (show && errorContainer) errorContainer.innerHTML = '';

    if (show && !store.get('loadFinished')) {
        // Show skeleton loaders for sections that haven't loaded yet
        if (!store.get('weatherData') || Object.keys(store.get('weatherData')).length === 0) {
            if (riskContainer) {
                riskContainer.innerHTML = `
                    <div class="skeleton skeleton--statement">
                        ${penOutline({ width: 600, height: 200, seed: 'loading' })}
                        <div class="skeleton__line skeleton__line--heading"></div>
                        <div class="skeleton__line skeleton__line--long"></div>
                        <div class="skeleton__line skeleton__line--medium"></div>
                    </div>`;
            }
            if (timelineContainer) {
                timelineContainer.innerHTML = `
                    <div class="skeleton">
                        <div class="skeleton__line skeleton__line--heading"></div>
                        <div class="skeleton__line skeleton__line--long"></div>
                        <div class="skeleton__line skeleton__line--short"></div>
                        <div class="skeleton__line skeleton__line--medium"></div>
                    </div>`;
            }
        }
    }
}

function showError(message) {
    if (errorContainer) {
        const el = document.createElement('div');
        el.className = 'error-message';
        el.textContent = `Failed to load weather data: ${message}`;
        errorContainer.replaceChildren(el);
    }
}

// Start the app
init();
