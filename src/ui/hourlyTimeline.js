/**
 * The Day: the event weekend drawn hour by hour.
 * Hazard lanes (pen for forecast runs, solid for NWS alerts), day notes
 * for levels not tied to an hour, the sketched sky and the hour cells share one 24 column grid.
 */

import { formatTemperature, formatWindSpeed, formatPercent } from '../utils/formatting.js';
import { getWeatherDescription, getWeatherShort } from '../config/weatherCodes.js';
import {
    THUNDERSTORM_CODES, HEAVY_RAIN_CODES, WIND_THRESHOLDS, CAPE_THRESHOLDS, NWS_ALERT_LEVELS
} from '../config/constants.js';
import {
    getWallDateStr, getLocalDateStr, getEasternHour, easternInstant, getEventDayLabel,
    getRacingDay, getRaceStatus, getForecastOpenDate, formatForecastOpenDate, formatHour12, addDays,
    getEventDates, getEventDayWindow
} from '../utils/dateUtils.js';
import { formatClock } from '../utils/raceDayLogic.js';
import { hasAlertEnded } from '../utils/alertTime.js';
import { renderInfoButton, setupInfoButtons } from './infoButton.js';
import { hatch, penOutline, skyCell, levelSwatch, LEVEL_DENSITY } from './penMarks.js';
import { buildDayLanes } from '../utils/dayLanes.js';

const HOUR_MS = 60 * 60 * 1000;
const KEY_TEXT = 'Pen strokes: forecast or dashboard estimate. Solid: an NWS alert in event hours at or above the level shown. This page does not detect lightning.';

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The tab the person picked, kept when the same event re-renders (refresh, unit change, strike).
// An automatic default is never saved, so it can move when the data changes.
let selected = { raceId: null, day: null };

/**
 * @param {{lastStrikeTime?: Date, noData?: boolean}} [options] - last strike within 10 miles
 *   of the venue; noData when the load finished without weather for this event
 */
export function renderHourlyTimeline(container, weatherData, race, riskData, eventAlerts = [], options = {}) {
    if (!weatherData || !weatherData.hourly) {
        if (options.noData) {
            renderEmptyDay(container, race, getRaceStatus(race) === 'past'
                ? 'Event has passed. Weather for it has not been loaded.'
                : 'No weather data. Could not load the forecast. Use another weather source and refresh.');
        } else {
            container.innerHTML = '';
        }
        return;
    }

    // Include Friday (day before race start) through race end (Sunday)
    const extendedStart = addDays(race.dates.start, -1);
    const endDate = race.dates.end;

    // Forecast hours are venue wall-clock times, so read their own date (not UTC)
    const raceWeekendHours = weatherData.hourly.filter(h => {
        const dateStr = getWallDateStr(h.time);
        return dateStr >= extendedStart && dateStr <= endDate;
    });

    if (raceWeekendHours.length === 0) {
        renderEmptyDay(container, race);
        return;
    }

    // Group by day
    const dayGroups = groupByDay(raceWeekendHours);
    const dayKeys = Object.keys(dayGroups);

    // Default tab: today when today is an event day, else the worst scored day (ties go to
    // the racing day, see assessRaceRisk), else the first event day
    const today = getLocalDateStr();
    const isEventToday = today >= race.dates.start && today <= race.dates.end;
    const worstDate = riskData?.forecastAvailable !== false ? riskData?.worstDate : null;
    let defaultDay = [isEventToday ? today : null, worstDate, race.dates.start]
        .find(d => d && dayKeys.includes(d)) || dayKeys[0];
    if (selected.raceId === race.id && dayKeys.includes(selected.day)) defaultDay = selected.day;

    // A redraw keeps the hours the person had scrolled to (or was focused in) on the same event
    // and day, and their selected hour and keyboard focus on the same event
    const held = container.dataset.raceId === String(race.id) ? saveInteraction(container) : null;
    const shown = container.querySelector('[data-day-content]:not(.hidden) .timeline__scroll');
    const keep = (shown?.dataset.userScrolled || shown?.contains(document.activeElement)) && container.dataset.raceId === String(race.id)
        ? { day: shown.closest('[data-day-content]').dataset.dayContent, left: shown.scrollLeft }
        : null;
    container.dataset.raceId = race.id;

    container.innerHTML = `
        <div class="timeline day section">
            <div class="timeline__header">
                <div class="timeline__title section__title">
                    <span class="day__name">The Day</span>
                    <span class="day__which">${formatDayTitle(race, defaultDay)}</span>
                    ${renderInfoButton('hourlyTimeline')}
                </div>
                <div class="timeline__day-tabs">
                    ${dayKeys.map(day => `
                        <button type="button" class="timeline__tab ${day === defaultDay ? 'timeline__tab--active' : ''}"
                                data-day="${day}" aria-pressed="${day === defaultDay}">
                            ${formatDayLabel(day)}
                        </button>
                    `).join('')}
                </div>
            </div>
            ${renderMissingDays(race, dayKeys)}
            ${dayKeys.map(day => renderDayPane(day, dayGroups[day], weatherData, race, riskData, eventAlerts, options, day !== defaultDay)).join('')}
            <div class="timeline__scroll-hint" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14m-4-4 4 4-4 4"/></svg>
                <span>Swipe to see more hours</span>
            </div>
            <p class="day__key">${KEY_TEXT}</p>
        </div>`;

    // Info buttons
    setupInfoButtons(container);

    // Detail label interaction (tap-to-reveal / hover)
    setupTimelineInteraction(container);
    const defaultPane = container.querySelector(`[data-day-content="${defaultDay}"]`);
    if (keep && keep.day === defaultDay) {
        const scroll = defaultPane.querySelector('.timeline__scroll');
        scroll.scrollLeft = keep.left;
        scroll.dataset.anchored = 'true';
        scroll.dataset.userScrolled = 'true';
    } else {
        scrollToEventStart(defaultPane, race);
    }

    // Tab switching
    const tabs = container.querySelectorAll('.timeline__tab');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const day = tab.dataset.day;
            // Only a tab the person clicked is remembered
            selected = { raceId: race.id, day };
            tabs.forEach(t => {
                t.classList.toggle('timeline__tab--active', t === tab);
                t.setAttribute('aria-pressed', String(t === tab));
            });
            container.querySelector('.day__which').textContent = formatDayTitle(race, day);

            container.querySelectorAll('[data-day-content]').forEach(s => s.classList.add('hidden'));
            const pane = container.querySelector(`[data-day-content="${day}"]`);
            pane.classList.remove('hidden');
            scrollToEventStart(pane, race);
        });
    });

    if (held) restoreInteraction(container, held);
}

/** Selected hours and the focused control, as selectors that still match after a redraw. */
function saveInteraction(container) {
    const hourSelector = (cell) =>
        `[data-day-content="${cell.closest('[data-day-content]').dataset.dayContent}"] [data-hour="${cell.dataset.hour}"]`;
    const el = container.contains(document.activeElement) ? document.activeElement : null;
    const focus = el?.matches('.timeline__tab') ? `.timeline__tab[data-day="${el.dataset.day}"]`
        : el?.matches('.timeline__hour') ? hourSelector(el)
        : el?.matches('.info-btn') ? `.info-btn[data-help-key="${el.dataset.helpKey}"]`
        : null;
    const selectedHours = [...container.querySelectorAll('.timeline__hour--selected')].map(hourSelector);
    return { focus, selectedHours };
}

function restoreInteraction(container, { focus, selectedHours }) {
    for (const selector of selectedHours) {
        const cell = container.querySelector(selector);
        if (!cell) continue;
        cell.classList.add('timeline__hour--selected');
        const label = cell.closest('[data-day-content]').querySelector('.timeline__detail-label');
        label.textContent = formatFullDateTime(new Date(cell.dataset.datetime));
        label.classList.add('timeline__detail-label--visible');
    }
    if (focus) container.querySelector(focus)?.focus({ preventScroll: true });
}

/** No hourly data for the weekend: the frame of the racing day, clearly marked as unknown. */
function renderEmptyDay(container, race, failureMessage = null) {
    const day = getRacingDay(race);
    const { start, end } = race.raceHours;
    const notOpenYet = getRaceStatus(race) !== 'past' && getForecastOpenDate(race) > new Date();
    const message = failureMessage || (notOpenYet
        ? `No hourly forecast yet. Forecasts reach this weekend on ${formatForecastOpenDate(race)}.`
        : 'Hourly data not yet available for race weekend (forecast only extends ~16 days)');
    const hours = [];
    for (let h = start; h <= end; h++) hours.push(h);

    container.innerHTML = `
        <div class="timeline day day--empty section">
            <div class="timeline__header">
                <div class="timeline__title section__title">
                    <span class="day__name">The Day</span>
                    <span class="day__which">${formatDayTitle(race, day)}</span>
                    ${renderInfoButton('hourlyTimeline')}
                </div>
            </div>
            ${renderHoursLine(race)}
            <div class="day__frame">
                ${penOutline({ width: 900, height: 150, seed: race.id })}
                <p class="day__message">${message}</p>
                <div class="day__axis" style="grid-template-columns: repeat(${hours.length}, minmax(0, 1fr))">
                    ${hours.map(h => `<span>${shortHour(h)}</span>`).join('')}
                </div>
            </div>
        </div>`;

    setupInfoButtons(container);
}

function renderHoursLine(race) {
    const { start, end } = race.raceHours;
    const tentative = race.hoursConfirmed === false ? ' (tentative, confirm with event flyer)' : '';
    return `<p class="day__hours">Event hours ${formatHour12(start)} to ${formatHour12(end)}${tentative}</p>`;
}

/** Says which event days the hourly forecast does not cover yet. */
function renderMissingDays(race, dayKeys) {
    const missing = getEventDates(race).filter(d => !dayKeys.includes(d));
    if (missing.length === 0) return '';
    const names = missing.map(formatDayLabel).join(' and ');
    if (getRaceStatus(race) === 'past') return `<p class="day__missing">No hourly data for ${names}.</p>`;
    const opens = getForecastOpenDate(race) > new Date()
        ? ` Forecasts reach this weekend on ${formatForecastOpenDate(race)}.`
        : '';
    return `<p class="day__missing">No hourly forecast yet for ${names}.${opens}</p>`;
}

function renderDayPane(day, hours, weatherData, race, riskData, eventAlerts, options, hidden) {
    const isEventDay = day >= race.dates.start && day <= race.dates.end;
    const { start, end } = race.raceHours;
    const span = `grid-column: ${start + 1} / ${end + 2}`;
    const cols = isEventDay
        ? `repeat(${start}, var(--col-off)) repeat(${end - start + 1}, var(--col-on)) repeat(${23 - end}, var(--col-off))`
        : 'repeat(24, var(--col-off))';

    return `
        <div class="day__pane ${hidden ? 'hidden' : ''}" data-day-content="${day}">
            ${isEventDay ? renderHoursLine(race) : ''}
            <div class="timeline__scroll">
                <div class="day__grid" style="--cols: ${cols}">
                    ${isEventDay ? `<div class="day__row day__row--bracket"><div class="day__bracket" style="${span}"><span>event hours</span></div></div>` : ''}
                    ${renderLanes(day, weatherData, race, riskData, eventAlerts, options)}
                    <div class="day__row day__sky">
                        ${hours.map(h => `<div class="day__sky-hour" style="grid-column: ${h.time.getHours() + 1}">${skyCell(h)}</div>`).join('')}
                    </div>
                    <div class="day__row day__cells">
                        ${hours.map(h => renderHourCell(h, race)).join('')}
                    </div>
                    ${isEventDay ? `<div class="day__row day__row--bracket"><div class="day__bracket day__bracket--end" style="${span}"></div></div>` : ''}
                </div>
            </div>
            <div class="timeline__detail-label"></div>
        </div>`;
}

/** Forecast hazard runs (pen), NWS alerts and detected lightning (solid), then day notes. */
function renderLanes(date, weatherData, race, riskData, eventAlerts, options) {
    const riskDay = riskData?.days?.find(d => d.date === date && d.forecastAvailable);
    const { lanes, dayNotes } = buildDayLanes(riskDay, weatherData, race, date);
    const rows = lanes.map(lane => renderBar({
        runs: lane.runs,
        level: lane.level,
        label: lane.label,
        eventStart: race.raceHours.start,
        penSeed: `${date}|${lane.factor}`
    }));

    const dayStart = easternInstant(date, 0);
    const dayEnd = easternInstant(addDays(date, 1), 0);
    const isEventDay = date >= race.dates.start && date <= race.dates.end;
    const eventWindow = isEventDay ? getEventDayWindow(race, date) : null;
    for (const alert of eventAlerts || []) {
        const onset = alert.onset ? new Date(alert.onset) : dayStart;
        const expires = alert.expires ? new Date(alert.expires) : dayEnd;
        const from = onset > dayStart ? onset : dayStart;
        const to = expires < dayEnd ? expires : dayEnd;
        if (to <= from) continue;
        const firstCol = Math.min(23, Math.floor((from - dayStart) / HOUR_MS));
        const lastCol = Math.max(firstCol, Math.min(23, Math.ceil((to - dayStart) / HOUR_MS) - 1));
        // The part of an alert that misses that day's event hours (all of it on a day with none)
        // does not set the day's level, so it is drawn without a level colour
        const outside = !eventWindow || (onset > eventWindow.end || expires < eventWindow.start);
        const level = outside ? null : NWS_ALERT_LEVELS[alert.event]?.level || null;
        // With no hazard end, `expires` is the message expiry and is not shown as an end
        const times = alert.endGiven ? `${formatAlertHour(from)} to ${formatAlertHour(to)}`
            : `from ${formatAlertHour(from)}, end time not given`;
        rows.push(renderBar({
            runs: [{ from: firstCol, to: lastCol }],
            level,
            label: `NWS ${alert.event}${level ? ` ${level}` : ''} ${times}${outside ? ', outside event hours' : ''}${hasAlertEnded(alert) ? ', expired' : ''}`,
            solid: true,
            eventStart: race.raceHours.start
        }));
    }

    if (riskDay?.liveStrike && date === getLocalDateStr()) {
        const strikeTime = options.lastStrikeTime;
        // A strike from just before midnight is drawn at the start of today
        const hour = !strikeTime ? getEasternHour()
            : getLocalDateStr(strikeTime) === date ? getEasternHour(strikeTime) : 0;
        rows.push(renderBar({
            runs: [{ from: hour, to: hour }],
            level: 'ORANGE',
            label: `Lightning detected within 10 miles ORANGE${strikeTime ? `, last strike ${formatClock(strikeTime)}` : ''}`,
            solid: true,
            live: true,
            eventStart: race.raceHours.start
        }));
    }

    const { start } = race.raceHours;
    const notes = dayNotes.map(note => `
        <div class="day__row day__row--note">
            <p class="day__note" style="grid-column: ${start + 1} / -1"><span class="day__note-text">${levelSwatch(note.level, { seed: `${date}|${note.factor}` })}<span>${escapeHtml(note.label)}</span></span></p>
        </div>`);

    if (rows.length > 0 || notes.length > 0) return rows.join('') + notes.join('');
    // Only a GREEN day may say there is nothing to show
    if (riskDay?.level !== 'GREEN') return '';
    return `<div class="day__row day__row--note"><p class="day__note" style="grid-column: ${start + 1} / -1"><span class="day__note-text">No hazard windows forecast for event hours</span></p></div>`;
}

/**
 * One lane: a bar per run of hours, and one label. The label sits in its own wider grid area
 * and is sticky inside the hour scroller, so it stays on screen when its bar starts before or
 * ends after the hours in view.
 */
function renderBar({ runs, level, label, eventStart, penSeed = null, solid = false, live = false }) {
    const first = runs[0].from;
    const last = runs[runs.length - 1].to;
    // Late bars anchor their label to the right end so it does not run off the strip
    const alignEnd = first >= 13;
    // The label box reaches 4 hours past the bar, so a sticky label still has room when only
    // the last hour or two of its bar is in view (an alert that starts before the event hours)
    const boxFrom = alignEnd ? Math.max(0, Math.min(first - 4, 13)) : first;
    let boxTo = alignEnd ? last : Math.min(23, last + 4);
    // Narrow screens open scrolled to the event start, so an earlier bar's label must reach past it
    if (first < eventStart) boxTo = Math.max(boxTo, Math.min(23, eventStart + 4));

    const bars = runs.map(({ from, to }, i) => `
            <div class="day__bar ${solid ? 'day__bar--solid' : 'day__bar--pen'} day__bar--${level || 'none'}" style="grid-column: ${from + 1} / ${to + 2}">
                ${penSeed ? `<span class="day__bar-pen">${hatch({ width: 1400, height: 160, density: LEVEL_DENSITY[level], seed: `${penSeed}|${i}` })}</span>` : ''}
            </div>`).join('');

    return `
        <div class="day__row day__row--lane${runs.length > 1 || solid ? ' day__row--runs' : ''}${live ? ' day__row--live' : ''}">
            ${bars}
            <div class="day__bar-text${alignEnd ? ' day__bar-text--end' : ''}" style="grid-column: ${boxFrom + 1} / ${boxTo + 2}">
                <span class="day__bar-label">${escapeHtml(label)}</span>
            </div>
        </div>`;
}

// "1:00 pm" reads as "1 pm"; other minutes are kept exact
function formatAlertHour(date) {
    return formatClock(date).replace(':00', '');
}

function shortHour(h) {
    return h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`;
}

function renderHourCell(hour, race) {
    const h = hour.time.getHours();
    const dayStr = getWallDateStr(hour.time);
    const isRaceDay = dayStr >= race.dates.start && dayStr <= race.dates.end;
    const isRaceHour = isRaceDay && h >= race.raceHours.start && h <= race.raceHours.end;

    // Missing data reads as missing, never as zero
    const noPrecip = hour.precipProbability == null;
    const precipStr = noPrecip ? '--' : hour.precipProbability > 0 ? `${formatPercent(hour.precipProbability)}` : '';

    // Danger/warning classification
    let hazardClass = '';
    if (THUNDERSTORM_CODES.includes(hour.weatherCode)) {
        hazardClass = 'timeline__hour--danger';
    } else if (
        HEAVY_RAIN_CODES.includes(hour.weatherCode) ||
        hour.precipProbability > 70 ||
        hour.windSpeed > WIND_THRESHOLDS.ADVISORY_KMH
    ) {
        hazardClass = 'timeline__hour--warning';
    }

    const fullDateTime = formatFullDateTime(hour.time);
    const aria = [
        fullDateTime,
        getWeatherDescription(hour.weatherCode),
        hour.temperature == null ? 'temperature no data' : formatTemperature(hour.temperature),
        `precip ${noPrecip ? 'no data' : formatPercent(hour.precipProbability)}`,
        `wind ${hour.windSpeed == null ? 'no data' : formatWindSpeed(hour.windSpeed)}`
    ].join(', ');

    return `
        <button class="timeline__hour ${isRaceHour ? 'timeline__hour--race' : ''} ${hazardClass}"
             style="grid-column: ${h + 1}"
             type="button"
             data-hour="${h}"
             data-datetime="${hour.time.toISOString()}"
             aria-label="${aria}"
             title="${fullDateTime}">
            ${hazardClass ? `<span class="timeline__hour-mark" aria-hidden="true">${hatch({ width: 120, height: 8, density: 1, seed: hour.time.getTime() })}</span>` : ''}
            <span class="timeline__hour-time">${shortHour(h)}</span>
            <span class="timeline__hour-word">${getWeatherShort(hour.weatherCode)}</span>
            <span class="timeline__hour-temp">${formatTemperature(hour.temperature)}</span>
            ${hour.cape != null && hour.cape > CAPE_THRESHOLDS.HIGH ? `<span class="timeline__hour-cape" title="CAPE: ${Math.round(hour.cape)} J/kg">&#x26A1;&#xFE0E;</span>` : ''}
            ${precipStr ? `<span class="timeline__hour-precip">${precipStr}</span>` : ''}
            <span class="timeline__hour-wind">${formatWindSpeed(hour.windSpeed)}</span>
        </button>`;
}

function groupByDay(hours) {
    const groups = {};
    for (const h of hours) {
        const day = getWallDateStr(h.time);
        if (!groups[day]) groups[day] = [];
        groups[day].push(h);
    }
    return groups;
}

function formatDayLabel(dateStr) {
    const d = new Date(dateStr + 'T12:00:00');
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

/** "Sun, Jan 17 · Sun racing" */
function formatDayTitle(race, dateStr) {
    const isEventDay = dateStr >= race.dates.start && dateStr <= race.dates.end;
    const label = isEventDay ? ` · ${getEventDayLabel(race, dateStr)}` : '';
    return `${formatDayLabel(dateStr)}${label}`;
}

function formatFullDateTime(date) {
    const dayPart = date.toLocaleDateString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric'
    });
    const timePart = date.toLocaleTimeString('en-US', {
        hour: 'numeric', minute: '2-digit', hour12: true
    });
    return `${dayPart}, ${timePart}`;
}

/** Put the first event hour at the left edge (no effect when all 24 hours fit). */
function scrollToEventStart(pane, race) {
    const scroll = pane?.querySelector('.timeline__scroll');
    const cell = pane?.querySelector(`[data-hour="${race.raceHours.start}"]`);
    if (!scroll || !cell) return;
    const apply = () => { scroll.scrollLeft = cell.offsetLeft; };
    apply();

    // The strip can change width after the first paint (styles or fonts still arriving), which
    // leaves the first position wrong. Keep it on the event start until the person scrolls it.
    if (typeof ResizeObserver !== 'function' || scroll.dataset.anchored) return;
    scroll.dataset.anchored = 'true';
    const grid = scroll.firstElementChild;
    const observer = new ResizeObserver(apply);
    if (grid) observer.observe(grid);
    observer.observe(scroll);
    const release = () => {
        observer.disconnect();
        scroll.dataset.userScrolled = 'true';
    };
    ['pointerdown', 'wheel', 'touchstart', 'keydown'].forEach(type =>
        scroll.addEventListener(type, release, { once: true, passive: true }));
}

function setupTimelineInteraction(container) {
    container.querySelectorAll('.timeline__scroll').forEach(scroll => {
        const label = scroll.parentElement.querySelector('.timeline__detail-label');

        // Click: toggle selection and persist label
        scroll.addEventListener('click', (e) => {
            const cell = e.target.closest('.timeline__hour');
            if (!cell) return;

            const wasSelected = cell.classList.contains('timeline__hour--selected');

            // Clear all selections in this scroll pane
            scroll.querySelectorAll('.timeline__hour--selected').forEach(c =>
                c.classList.remove('timeline__hour--selected')
            );

            if (wasSelected) {
                // Tapping same cell again dismisses
                label.textContent = '';
                label.classList.remove('timeline__detail-label--visible');
            } else {
                cell.classList.add('timeline__hour--selected');
                label.textContent = formatFullDateTime(new Date(cell.dataset.datetime));
                label.classList.add('timeline__detail-label--visible');
            }
        });

        // Hover: show label on mouseenter (desktop)
        scroll.addEventListener('mouseenter', (e) => {
            const cell = e.target.closest?.('.timeline__hour');
            if (!cell) return;
            // Don't override a clicked selection
            if (scroll.querySelector('.timeline__hour--selected')) return;
            label.textContent = formatFullDateTime(new Date(cell.dataset.datetime));
            label.classList.add('timeline__detail-label--visible');
        }, true); // capture phase for delegation

        // Mouse leave: hide label unless a cell is clicked/selected
        scroll.addEventListener('mouseleave', () => {
            if (scroll.querySelector('.timeline__hour--selected')) return;
            label.textContent = '';
            label.classList.remove('timeline__detail-label--visible');
        });
    });
}
