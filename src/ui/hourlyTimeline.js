/**
 * The Day: the event weekend drawn hour by hour.
 * Hazard lanes (pen for forecast windows, solid for NWS alerts and detected lightning), the
 * sketched sky and the hour cells share one 24 column grid.
 */

import { formatTemperature, formatWindSpeed, formatPercent } from '../utils/formatting.js';
import { getWeatherDescription, getWeatherShort } from '../config/weatherCodes.js';
import {
    THUNDERSTORM_CODES, HEAVY_RAIN_CODES, WIND_THRESHOLDS, CAPE_THRESHOLDS, NWS_ALERT_LEVELS
} from '../config/constants.js';
import {
    getWallDateStr, getLocalDateStr, getEasternHour, easternInstant, getEventDayLabel,
    getRacingDay, getRaceStatus, getForecastOpenDate, formatForecastOpenDate, formatHour12, addDays
} from '../utils/dateUtils.js';
import { formatClock } from '../utils/raceDayLogic.js';
import { renderInfoButton, setupInfoButtons } from './infoButton.js';
import { hatch, penOutline, skyCell, LEVEL_DENSITY } from './penMarks.js';

const HOUR_MS = 60 * 60 * 1000;
const KEY_TEXT = 'Pen strokes: forecast or dashboard estimate. Solid: NWS alert in event hours or detected lightning.';

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Keep the chosen day tab when the same event re-renders (refresh, unit change, strike)
let selected = { raceId: null, day: null };

export function renderHourlyTimeline(container, weatherData, race, riskData, eventAlerts = []) {
    if (!weatherData || !weatherData.hourly) {
        container.innerHTML = '';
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
    selected = { raceId: race.id, day: defaultDay };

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
            ${dayKeys.map(day => renderDayPane(day, dayGroups[day], race, riskData, eventAlerts, day !== defaultDay)).join('')}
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
    scrollToEventStart(container.querySelector(`[data-day-content="${defaultDay}"]`), race);

    // Tab switching
    const tabs = container.querySelectorAll('.timeline__tab');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const day = tab.dataset.day;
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
}

/** No hourly data for the weekend: the frame of the racing day, clearly marked as unknown. */
function renderEmptyDay(container, race) {
    const day = getRacingDay(race);
    const { start, end } = race.raceHours;
    const notOpenYet = getRaceStatus(race) !== 'past' && getForecastOpenDate(race) > new Date();
    const message = notOpenYet
        ? `No hourly forecast yet. Forecasts reach this weekend on ${formatForecastOpenDate(race)}.`
        : 'Hourly data not yet available for race weekend (forecast only extends ~16 days)';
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

function renderDayPane(day, hours, race, riskData, eventAlerts, hidden) {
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
                    ${isEventDay ? `<div class="day__row"><div class="day__bracket" style="${span}"><span>event hours</span></div></div>` : ''}
                    ${renderLanes(day, race, riskData, eventAlerts)}
                    <div class="day__row day__sky">
                        ${hours.map(h => `<div class="day__sky-hour" style="grid-column: ${h.time.getHours() + 1}">${skyCell(h)}</div>`).join('')}
                    </div>
                    <div class="day__row day__cells">
                        ${hours.map(h => renderHourCell(h, race)).join('')}
                    </div>
                    ${isEventDay ? `<div class="day__row"><div class="day__bracket day__bracket--end" style="${span}"></div></div>` : ''}
                </div>
            </div>
            <div class="timeline__detail-label"></div>
        </div>`;
}

/** Forecast hazard windows (pen), then NWS alerts and detected lightning (solid). */
function renderLanes(date, race, riskData, eventAlerts) {
    const riskDay = riskData?.days?.find(d => d.date === date && d.forecastAvailable);
    const bars = [];

    if (riskDay) {
        for (const w of riskDay.hazardWindows) {
            const hours = w.startHour === w.endHour
                ? formatHour12(w.startHour)
                : `${formatHour12(w.startHour)} to ${formatHour12(w.endHour)}`;
            bars.push(renderBar({
                from: w.startHour,
                to: w.endHour,
                level: w.level,
                label: `${w.label} ${w.level} ${hours}`,
                pen: hatch({ width: 1400, height: 46, density: LEVEL_DENSITY[w.level], seed: `${date}|${w.factor}` })
            }));
        }
    }

    const dayStart = easternInstant(date, 0);
    const dayEnd = easternInstant(addDays(date, 1), 0);
    for (const alert of eventAlerts || []) {
        const onset = alert.onset ? new Date(alert.onset) : dayStart;
        const expires = alert.expires ? new Date(alert.expires) : dayEnd;
        const from = onset > dayStart ? onset : dayStart;
        const to = expires < dayEnd ? expires : dayEnd;
        if (to <= from) continue;
        const firstCol = Math.min(23, Math.floor((from - dayStart) / HOUR_MS));
        const lastCol = Math.max(firstCol, Math.min(23, Math.ceil((to - dayStart) / HOUR_MS) - 1));
        bars.push(renderBar({
            from: firstCol,
            to: lastCol,
            level: NWS_ALERT_LEVELS[alert.event]?.level || null,
            label: `NWS ${alert.event} ${formatAlertHour(from)} to ${formatAlertHour(to)}`,
            solid: true
        }));
    }

    if (riskDay?.liveStrike && date === getLocalDateStr()) {
        const hour = getEasternHour();
        bars.push(renderBar({
            from: hour,
            to: hour,
            level: 'ORANGE',
            label: 'Lightning detected within 10 miles',
            solid: true
        }));
    }

    if (bars.length > 0) return bars.join('');
    if (!riskDay) return '';
    const { start } = race.raceHours;
    return `<div class="day__row"><p class="day__nohazard" style="grid-column: ${start + 1} / -1">No hazard windows forecast for event hours</p></div>`;
}

function renderBar({ from, to, level, label, pen = '', solid = false }) {
    // Late bars anchor their label to the right edge so it does not run off the strip
    const align = from >= 13 ? ' day__bar--end' : '';
    return `
        <div class="day__row">
            <div class="day__bar ${solid ? 'day__bar--solid' : 'day__bar--pen'} day__bar--${level || 'none'}${align}" style="grid-column: ${from + 1} / ${to + 2}">
                ${pen ? `<span class="day__bar-pen">${pen}</span>` : ''}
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

    const precipStr = hour.precipProbability > 0 ? `${formatPercent(hour.precipProbability)}` : '';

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
        formatTemperature(hour.temperature),
        `precip ${formatPercent(hour.precipProbability || 0)}`,
        `wind ${formatWindSpeed(hour.windSpeed)}`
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
    const release = () => observer.disconnect();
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
