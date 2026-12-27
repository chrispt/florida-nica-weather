/**
 * Race-day panel: shown on an actual event day for the selected event, below the
 * needs-attention strip. Audience is the league crew (League Director, Event Director,
 * Chief Course Marshal, event staff), so every line is operational status or a staff action.
 *
 * Contents: lightning status with the 30-minute countdown, NWS alerts during event hours,
 * the next 3 event hours, and a distance reminder.
 *
 * WORDING RULE: this panel never declares an all clear and never says racing may restart.
 * After the 30 minutes it says the league decides. Sources for the lightning text:
 *   - NICA Inclement Weather Training: a strike within 10 miles pauses activity for 30
 *     minutes, each new strike within 10 miles resets the clock.
 *   - Florida Weather and Refund Policy: "Racing may continue once the league director and
 *     core staff have conferred."
 *   - NICA lightning PSA: "We will notify you when we have an all-clear signal."
 */

import { LIGHTNING_MONITOR, NWS_ALERT_LEVELS, STORAGE_KEYS } from '../config/constants.js';
import { describeDayHazard } from '../config/riskAssessment.js';
import { getLocalDateStr, formatHour12 } from '../utils/dateUtils.js';
import {
    getAllClearState, getFeedHealth, formatMMSS, formatClock,
    getNextEventHours, evaluateStrikeAlert
} from '../utils/raceDayLogic.js';
import { sendLightningNotification } from '../notifications/notificationManager.js';
import { renderInfoButton, setupInfoButtons } from './infoButton.js';
import { levelSwatch, hazardDay } from './penMarks.js';

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// One interval for the panel's lifetime, cleared on unmount and on event change.
let tickTimer = null;
let panelCtx = null;
let panelContainer = null;
let lastLightningHtml = '';

// Strike alert state (see evaluateStrikeAlert). Reset when the event changes.
let alertState = { seenMs: null, alertAtMs: null };
let alertRaceId = null;

// --- Sound: a short WebAudio beep, only after a user gesture (browsers block autoplay) ---

let audioCtx = null;
let userGestured = false;

function onGesture() {
    userGestured = true;
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx && !audioCtx) audioCtx = new Ctx();
        if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) { /* audio unavailable */ }
}
['pointerdown', 'keydown', 'touchstart'].forEach(evt =>
    document.addEventListener(evt, onGesture, { passive: true }));

export function isMuted() {
    try { return localStorage.getItem(STORAGE_KEYS.RACE_DAY_MUTE) === '1'; }
    catch (e) { return false; }
}

function setMuted(muted) {
    try { localStorage.setItem(STORAGE_KEYS.RACE_DAY_MUTE, muted ? '1' : '0'); }
    catch (e) { /* ignore */ }
}

function playBeep() {
    if (!userGestured || isMuted() || !audioCtx) return;
    try {
        const t0 = audioCtx.currentTime;
        // Two short tones
        [0, 0.22].forEach((offset, i) => {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = 'square';
            osc.frequency.value = i === 0 ? 880 : 660;
            gain.gain.setValueAtTime(0.0001, t0 + offset);
            gain.gain.exponentialRampToValueAtTime(0.15, t0 + offset + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.18);
            osc.connect(gain).connect(audioCtx.destination);
            osc.start(t0 + offset);
            osc.stop(t0 + offset + 0.2);
        });
    } catch (e) { /* ignore */ }
}

/**
 * Call when the strike data changes on an event day. Raises a sound and a browser
 * notification for a strike within 10 miles that starts or resets the 30-minute clock,
 * throttled (see evaluateStrikeAlert).
 */
export function alertOnNewStrike(strikeData, race) {
    if (alertRaceId !== race.id) {
        alertRaceId = race.id;
        alertState = { seenMs: null, alertAtMs: null };
    }
    const strike = strikeData?.lastDangerStrike;
    if (!strike) return;

    const decision = evaluateStrikeAlert(alertState, strike.time, new Date());
    alertState = decision.next;
    if (!decision.alert) return;

    playBeep();
    sendLightningNotification(race.name, {
        raceId: race.id,
        distanceMiles: strike.distanceMiles,
        clock: formatClock(strike.time),
        kind: decision.kind
    });
}

// --- Rendering ---

const BOLT_ICON = `<svg class="rdp-icon" viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true"><path d="M13 2 4 14h6l-1 8 9-12h-6z"/></svg>`;
const WARN_ICON = `<svg class="rdp-icon" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18h.01"/></svg>`;
const CLOCK_ICON = `<svg class="rdp-icon" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
const CHECK_ICON = `<svg class="rdp-icon" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/></svg>`;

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

const DISCONNECTED_TEXT = 'Lightning feed disconnected: no live strike data. Use another lightning source.';

function feedNote(strikeData) {
    const last = strikeData?.recentStrikes?.length
        ? strikeData.recentStrikes.reduce((a, b) => (b.time > a.time ? b : a))
        : null;
    return last
        ? `Last strike within ${LIGHTNING_MONITOR.WATCH_RADIUS_MILES} mi: ${formatClock(last.time)}, ${last.distanceMiles} mi ${last.direction}.`
        : '';
}

/** Inner HTML of the lightning status block for the current moment. */
export function buildLightningHtml(strikeData, now = new Date()) {
    const feed = getFeedHealth(strikeData, now);
    const lastDanger = strikeData?.lastDangerStrike || null;
    const state = getAllClearState(lastDanger ? lastDanger.time : null, now, { feed });

    const feedWarn = state.feedWarning
        ? `<div class="rdp-feed-warn">${WARN_ICON}<span>${DISCONNECTED_TEXT} A new strike would not reset this clock.</span></div>`
        : '';

    switch (state.kind) {
        case 'countdown':
            return `
                <div class="rdp-lightning rdp-lightning--countdown">
                    <div class="rdp-lightning__head">${BOLT_ICON}<span>LIGHTNING WITHIN 10 MI: ORANGE</span></div>
                    <div class="rdp-lightning__big">
                        Lightning ${lastDanger.distanceMiles} mi away at ${formatClock(lastDanger.time)}.
                        30-minute wait: <span class="rdp-timer">${formatMMSS(state.remainingSec)}</span> remaining.
                    </div>
                    <div class="rdp-lightning__sub">Each new strike within 10 miles resets the clock.</div>
                    <!-- Staff action: NICA Inclement Weather Training, lightning scenario: "the event
                         director works with CCM to notify all course marshals that the race is stopped
                         due to weather and to exit the course" and "Infield announcements of a 30-minute
                         delay and to seek shelter are performed by race announcer". Level: matrix ORANGE. -->
                    <div class="rdp-lightning__action">Per NICA: Event Director and Chief Course Marshal clear the course; announcer calls the 30-minute delay and shelter.</div>
                    ${feedWarn}
                </div>`;
        case 'awaiting':
            return `
                <div class="rdp-lightning rdp-lightning--awaiting">
                    <div class="rdp-lightning__head">${CLOCK_ICON}<span>AWAITING LEAGUE ALL-CLEAR</span></div>
                    <div class="rdp-lightning__big">
                        30 minutes since the last strike within 10 miles (${lastDanger.distanceMiles} mi at ${formatClock(lastDanger.time)}).
                        Awaiting league all-clear: the league director and core staff confer before racing resumes.
                    </div>
                    <div class="rdp-lightning__sub">Florida policy: "Racing may continue once the league director and core staff have conferred." NICA lightning PSA: "We will notify you when we have an all-clear signal." A new strike within 10 miles restarts the 30-minute wait.</div>
                    ${feedWarn}
                </div>`;
        case 'disconnected':
            return `
                <div class="rdp-lightning rdp-lightning--disconnected" role="alert">
                    <div class="rdp-lightning__head">${WARN_ICON}<span>NO LIVE LIGHTNING DATA</span></div>
                    <div class="rdp-lightning__big">${DISCONNECTED_TEXT}</div>
                    <div class="rdp-lightning__sub">A silent feed does not mean there is no lightning.</div>
                </div>`;
        case 'connecting':
            return `
                <div class="rdp-lightning rdp-lightning--connecting">
                    <div class="rdp-lightning__head">${CLOCK_ICON}<span>CONNECTING TO LIGHTNING FEED</span></div>
                    <div class="rdp-lightning__sub">No live strike data yet. Use another lightning source until this connects.</div>
                </div>`;
        default: {
            const note = feedNote(strikeData);
            return `
                <div class="rdp-lightning rdp-lightning--calm">
                    <div class="rdp-lightning__head">${CHECK_ICON}<span>No lightning within 10 miles in the last 30 minutes</span></div>
                    ${note ? `<div class="rdp-lightning__sub">${note}</div>` : ''}
                    <div class="rdp-lightning__sub">Live feed: Blitzortung community network (beta).</div>
                </div>`;
        }
    }
}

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
    const muted = isMuted();
    return `
        <section class="race-day" aria-label="Race-day status">
            <div class="race-day__header">
                <div class="race-day__title">Race-day status ${renderInfoButton('raceDayPanel')}</div>
                <button type="button" class="race-day__mute" aria-pressed="${muted}">${muted ? 'Alert sound: muted' : 'Alert sound: on'}</button>
            </div>
            <div class="rdp__lightning"></div>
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

function updateLightning() {
    if (!panelContainer || !panelCtx) return;
    const target = panelContainer.querySelector('.rdp__lightning');
    if (!target) return;
    const html = buildLightningHtml(panelCtx.getStrikeData(), new Date());
    if (html !== lastLightningHtml) {
        target.innerHTML = html;
        lastLightningHtml = html;
    }
}

/**
 * Render the panel. `ctx` is { race, risk, alerts, alertsSince, weatherData, getStrikeData },
 * where alerts is the list already filtered to event hours, or null when never loaded, and
 * alertsSince is when they last loaded if updates are now failing.
 * Pass a null ctx (not an event day) to unmount. Safe to call again on every data update.
 */
export function renderRaceDayPanel(container, ctx) {
    if (!container) return;
    if (!ctx) {
        destroyRaceDayPanel();
        container.innerHTML = '';
        return;
    }

    // Event changed: stop the old tick before anything else
    if (panelCtx && panelCtx.race.id !== ctx.race.id) stopTick();

    panelContainer = container;
    panelCtx = ctx;
    lastLightningHtml = '';
    container.innerHTML = shellHtml(ctx, new Date());
    setupInfoButtons(container);

    const muteBtn = container.querySelector('.race-day__mute');
    muteBtn.addEventListener('click', () => {
        const next = !isMuted();
        setMuted(next);
        muteBtn.setAttribute('aria-pressed', String(next));
        muteBtn.textContent = next ? 'Alert sound: muted' : 'Alert sound: on';
        if (!next) playBeep(); // confirms the sound works; the click counts as the gesture
    });

    updateLightning();
    if (!tickTimer) tickTimer = setInterval(updateLightning, LIGHTNING_MONITOR.COUNTDOWN_TICK_MS);
}

function stopTick() {
    if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
    }
}

/** Unmount: clear the interval and drop references. */
export function destroyRaceDayPanel() {
    stopTick();
    panelCtx = null;
    panelContainer = null;
    lastLightningHtml = '';
}
