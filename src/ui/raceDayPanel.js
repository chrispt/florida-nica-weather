/**
 * Race-day panel: shown on an actual event day for the selected event, below the
 * needs-attention strip. Audience is the league crew (League Director, Event Director,
 * Chief Course Marshal, event staff), so every line is operational status or a staff action.
 *
 * Contents: a statement that this page has no lightning detection, NWS alerts during event
 * hours, the next 3 event hours, and a distance reminder.
 */

import { NWS_ALERT_LEVELS } from '../config/constants.js';
import { describeDayHazard } from '../config/riskAssessment.js';
import { getLocalDateStr, formatHour12 } from '../utils/dateUtils.js';
import { formatClock, getNextEventHours } from '../utils/raceDayLogic.js';
import { renderInfoButton, setupInfoButtons } from './infoButton.js';
import { levelSwatch, hazardDay } from './penMarks.js';

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// --- Rendering ---

const WARN_ICON = `<svg class="rdp-icon" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18h.01"/></svg>`;
// Small level shapes so level is never color alone
const LEVEL_SHAPES = {
    GREEN: '<circle cx="8" cy="8" r="6"/>',
    YELLOW: '<path d="M8 1.5 15 14H1z"/>',
    ORANGE: '<path d="M8 1 15 8 8 15 1 8z"/>',
    RED: '<path d="M5 1h6l4 4v6l-4 4H5l-4-4V5z"/>'
};
function levelIcon(level) {
    return `<svg class="rdp-level-icon" viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">${LEVEL_SHAPES[level] || LEVEL_SHAPES.GREEN}</svg>`;
}

// The lightning rule quoted here is from NICA Inclement Weather Training (10 miles, 30 minutes).
const LIGHTNING_HTML = `
    <div class="rdp-lightning rdp-lightning--disconnected">
        <div class="rdp-lightning__head">${WARN_ICON}<span>NO LIVE LIGHTNING DETECTION</span></div>
        <div class="rdp-lightning__big">Do not rely on this page for lightning. Use a trusted lightning detection app.</div>
        <div class="rdp-lightning__sub">NICA rule: lightning within 10 miles means trails are evacuated and attendees seek shelter, with a 30-minute wait after the last strike. This page does not track it.</div>
    </div>`;

function buildAlertsHtml(alerts, failingSince) {
    if (alerts == null) {
        return `<div class="rdp-empty">NWS alerts not loaded.</div>`;
    }
    const failing = failingSince
        ? `<div class="rdp-feed-warn">${WARN_ICON}<span>NWS alert updates are failing. Alerts last loaded ${failingSince}; newer ones would not show. Check weather.gov.</span></div>`
        : '';
    if (alerts.length === 0) {
        const asOf = failingSince ? ` as of ${failingSince}` : '';
        return `${failing}<div class="rdp-empty">No NWS alerts overlapping event hours${asOf}.</div>`;
    }
    const rows = alerts.map(a => {
        // Mapping and levels: NWS_ALERT_LEVELS (NICA matrix and fact sheets)
        const mapped = NWS_ALERT_LEVELS[a.event];
        const level = mapped ? mapped.level : null;
        const until = a.expires ? `${a.expires > new Date() ? 'until' : 'expired'} ${formatClock(a.expires)}` : '';
        return `<li class="rdp-alert ${level ? `rdp-alert--${level}` : 'rdp-alert--none'}">
            ${level ? levelIcon(level) : ''}
            <span class="rdp-alert__event">${escapeHtml(a.event)}</span>
            <span class="rdp-alert__level">${level ? `NICA ${level}` : 'no NICA level mapped'}</span>
            ${until ? `<span class="rdp-alert__until">${until}</span>` : ''}
        </li>`;
    }).join('');
    return `${failing}<ul class="rdp-alert-list">${rows}</ul>`;
}

function buildHoursHtml(ctx, now) {
    const today = getLocalDateStr(now);
    const day = ctx.risk?.days?.find(d => d.date === today);
    const hours = ctx.weatherData ? getNextEventHours(ctx.weatherData, ctx.race, now) : [];

    let dayLine = '';
    if (day && day.forecastAvailable) {
        const hazard = describeDayHazard(hazardDay(day));
        dayLine = `<div class="rdp-dayline">Today (${escapeHtml(day.label)}): <strong class="rdp-lvl rdp-lvl--${day.level}">${levelIcon(day.level)}${day.level}</strong>${hazard ? `, ${escapeHtml(hazard)}` : ''}</div>`;
    }
    if (!ctx.weatherData) {
        return `${dayLine}<div class="rdp-empty">Weather not loaded: status unknown.</div>`;
    }
    if (hours.length === 0) {
        return `${dayLine}<div class="rdp-empty">No event hours left today.</div>`;
    }
    const chips = hours.map(h => `
        <li class="rdp-hour rdp-hour--${h.level}">
            <span class="rdp-hour__time">${formatHour12(h.hour)}</span>
            ${levelSwatch(h.level, { seed: h.hour })}
            <span class="rdp-hour__level">${levelIcon(h.level)}${h.level}</span>
            <span class="rdp-hour__driver">${h.driver ? escapeHtml(h.driver) : 'no hazard'}</span>
        </li>`).join('');
    return `${dayLine}<ul class="rdp-hours">${chips}</ul>
        <div class="rdp-fineprint">Hourly forecast for lightning, heavy rain, wind and heat. Dashboard estimate; air quality and trail damage are not shown by the hour.</div>`;
}

function shellHtml(ctx, now) {
    return `
        <section class="race-day" aria-label="Race-day status">
            <div class="race-day__header">
                <div class="race-day__title">Race-day status ${renderInfoButton('raceDayPanel')}</div>
            </div>
            ${LIGHTNING_HTML}
            <div class="rdp__weather">
                <div class="rdp-section">
                    <div class="rdp-section__title">NWS alerts during event hours</div>
                    ${buildAlertsHtml(ctx.alerts, ctx.alertsSince)}
                </div>
                <div class="rdp-section">
                    <div class="rdp-section__title">Next event hours</div>
                    ${buildHoursHtml(ctx, now)}
                </div>
            </div>
            <div class="rdp-fineprint rdp-reminder">Lightning distance: NICA measures 10 miles from the venue, Florida from the Pit area. This dashboard uses venue coordinates.</div>
        </section>`;
}

/**
 * Render the panel. `ctx` is { race, risk, alerts, alertsSince, weatherData }, where alerts is
 * the list already filtered to event hours, or null when never loaded, and alertsSince is
 * when they last loaded if updates are now failing.
 * Pass a null ctx (not an event day) to unmount. Safe to call again on every data update.
 */
export function renderRaceDayPanel(container, ctx) {
    if (!container) return;
    if (!ctx) {
        container.innerHTML = '';
        return;
    }
    container.innerHTML = shellHtml(ctx, new Date());
    setupInfoButtons(container);
}
