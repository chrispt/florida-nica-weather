/**
 * Risk banner: color-coded overall risk with expandable factor details.
 * NICA's four levels (GREEN / YELLOW / ORANGE / RED). The overall level is the highest
 * per-hazard level, a dashboard construct. Trail damage is a dashboard estimate.
 */

import { RISK_THRESHOLDS, TRAIL_THRESHOLDS } from '../config/constants.js';
import {
    getForecastConfidence, getForecastOpenDate, formatForecastOpenDate, formatHour12, getRaceStatus
} from '../utils/dateUtils.js';
import { describeDayHazard } from '../config/riskAssessment.js';
import {
    convertWindSpeed, formatWindSpeed, formatPrecipitation, formatTemperature, getWindDirectionLabel
} from '../utils/formatting.js';
import { getWeatherDescription } from '../config/weatherCodes.js';
import { getNextCheckIn } from './decisionTimeline.js';
import { findCurrentHour } from './weatherDetailView.js';
import { renderInfoButton, setupInfoButtons } from './infoButton.js';
import {
    hatch, levelSwatch, dayIssued, eventIssued, renderIssuedNotes, hazardDay, LEVEL_DENSITY
} from './penMarks.js';
import { AWAITING_TEXT, lightningLine } from './loadStatus.js';
import { currentRisk, unforecastDayNames } from '../utils/alertTime.js';

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * No hourly forecast for the event, and no level from an NWS alert either. A detected strike
 * only counts on a day that has a forecast, so it cannot set a level here.
 */
export function isAwaitingForecast(risk) {
    return !!risk && risk.forecastAvailable === false && !risk.nwsOverride;
}

export function renderRiskBanner(container, risk, race,
    { noData = false, weatherData = null, issued: unknownIssued = null, alertsMissing = false,
        alertsSince = null, awaiting = false, strike = [], strikeForecast = null, eventAlerts = [] } = {}) {
    const alertsNote = alertsMissing
        ? '<div class="risk-hours-note">NWS alerts not loaded for this event. Check weather.gov.</div>'
        : alertsSince
            ? `<div class="risk-hours-note">NWS alert updates are failing. Alerts last loaded ${alertsSince}; newer ones would not show. Check weather.gov.</div>`
            : '';
    // Once the 30 minute wait is over the league still has to confer: below ORANGE that is
    // the headline, so a GREEN or YELLOW forecast cannot read as an all clear
    const awaitingHeadline = awaiting && !strikeForecast && risk?.forecastAvailable !== false
        && (risk?.level === 'GREEN' || risk?.level === 'YELLOW');
    // Live feed, not forecast data: first in the banner, and not greyed when weather is stale
    const live = [
        // Not forecast data either, so it sits here and is not greyed when weather is stale
        lightningLine(race),
        strike.length && !strikeForecast ? renderIssuedNotes({ solid: false, lesser: strike }) : '',
        awaiting && !awaitingHeadline ? `<span class="banner-live__awaiting">${AWAITING_TEXT}</span>` : ''
    ].join('');
    const liveNote = live ? `<div class="banner-live">${live}</div>` : '';

    // A detected strike with no scored day to carry it: the strike is the headline, on a
    // solid ORANGE field, with no score. The scored level is only the other day's forecast.
    if (strikeForecast) {
        const hasLevel = risk.forecastAvailable !== false || risk.nwsOverride;
        const others = renderIssuedNotes({ solid: false, lesser: eventIssued(hasLevel ? risk : null).lesser });
        container.innerHTML = `
            <div class="risk-banner risk-banner--ORANGE" role="region" aria-label="Race risk assessment">
                <div class="level-field level-field--solid is-live"></div>
                ${liveNote}
                <div class="risk-banner__header is-live">
                    <span class="risk-banner__level">ORANGE <span class="risk-banner__level-sub risk-banner__level-sub--strike">Lightning detected within 10 miles</span></span>
                </div>
                <div class="risk-banner__summary">${escapeHtml(strikeForecast)}</div>
                ${others ? `<div class="issued-notes">${others}</div>` : ''}
                ${alertsNote}
                ${renderDayRows(risk.days)}
                ${renderHoursNote(race)}
            </div>`;
        return;
    }

    if (!risk || risk.overall === undefined) {
        // Past events are not fetched again, so missing data there is not a load failure
        const past = noData && !!race && getRaceStatus(race) === 'past';
        const title = past ? 'Event has passed' : noData ? 'No weather data' : 'Loading...';
        const text = past ? 'Weather for it has not been loaded.'
            : noData ? 'Status unknown. Could not load the forecast. Use another weather source and refresh.' : 'Fetching weather data...';
        const notes = !past && unknownIssued ? renderIssuedNotes(unknownIssued) : '';
        container.innerHTML = `
            <div class="risk-banner risk-banner--PENDING risk-banner--quiet">
                ${liveNote}
                <div class="risk-banner__header">
                    <span class="risk-banner__level">${title}</span>
                </div>
                <div class="risk-banner__summary">${text}</div>
                ${notes ? `<div class="issued-notes">${notes}</div>` : ''}
                ${past ? '' : alertsNote}
            </div>`;
        return;
    }

    // Beyond the forecast window every score is 0 because there is nothing to score.
    // Say so plainly instead of showing a green all-clear.
    if (isAwaitingForecast(risk) && race) {
        const past = getRaceStatus(race) === 'past';
        const text = past
            ? 'This event has passed. There is no hourly data to score.'
            : `No risk score yet. ${forecastArrival(race)}`;
        container.innerHTML = `
            <div class="risk-banner risk-banner--PENDING risk-banner--quiet" role="region" aria-label="Race risk assessment">
                ${liveNote}
                <div class="risk-banner__header">
                    <span class="risk-banner__level">${past ? 'No forecast' : 'Awaiting forecast'}</span>
                </div>
                <div class="risk-banner__summary">${text}</div>
                ${alertsNote}
                ${past ? '' : renderAwaitingNow(race, weatherData)}
            </div>`;
        return;
    }

    // The alert that set the level may have ended since it was scored
    risk = currentRisk(risk, race, eventAlerts);
    const overrideEnded = risk.overrideExpired ? ' (expired)' : '';
    const alertDays = risk.nwsOverride ? unforecastDayNames(risk.days, risk.nwsOverrideEvent) : '';
    const overrideDay = alertDays ? `${alertDays}, ` : '';

    // An NWS alert during event hours sets a level before any hourly forecast exists. The
    // level is issued, so it is drawn solid, with no score and no factor details.
    if (risk.forecastAvailable === false) {
        const issued = eventIssued(risk);
        const notes = renderIssuedNotes(issued);
        container.innerHTML = `
            <div class="risk-banner risk-banner--${risk.level}" role="region" aria-label="Race risk assessment">
                <div class="level-field ${issued.solid ? 'level-field--solid' : 'level-field--pen'}"></div>
                ${liveNote}
                <div class="risk-banner__header">
                    <span class="risk-banner__level">${risk.level} <span class="risk-banner__level-sub">weather risk</span></span>
                </div>
                ${notes ? `<div class="issued-notes">${notes}</div>` : ''}
                <div class="nws-override-badge">NWS alert: ${overrideDay}${escapeHtml(risk.nwsOverrideEvent)}${overrideEnded}</div>
                <div class="risk-banner__summary">${escapeHtml(risk.summary)}</div>
                <div class="risk-hours-note">No forecast score yet.${race ? ` ${forecastArrival(race)}` : ''}</div>
                ${alertsNote}
                ${renderDayRows(risk.days)}
                ${renderHoursNote(race)}
            </div>`;
        return;
    }

    const { level, overall, summary, lightning, trailDamage, wind, heat, heavyRain, aqi,
        lightningDetails, trailDamageDetails, windDetails, heatDetails,
        heavyRainDetails, aqiDetails,
        nwsOverride, nwsOverrideEvent, days } = risk;

    const confidence = race ? getForecastConfidence(race) : null;

    const nwsOverrideBadge = nwsOverride
        ? `<div class="nws-override-badge">NWS Override: ${overrideDay}${nwsOverrideEvent}${overrideEnded}</div>`
        : '';

    // Solid when issued or detected, pen hatching when forecast or dashboard scoring only
    const issued = eventIssued(risk);
    const { solid } = issued;
    const fieldPen = solid ? '' : hatch({ width: 900, height: 1800, density: LEVEL_DENSITY[level], seed: race?.id || level });

    container.innerHTML = `
        <div class="risk-banner risk-banner--${level}" id="risk-banner-toggle" role="region" aria-label="Race risk assessment">
            <div class="level-field ${solid ? 'level-field--solid' : 'level-field--pen'}">
                ${fieldPen}
                <span class="risk-banner__score-group">
                    <span class="risk-banner__score">${overall}</span>
                    ${renderInfoButton('riskBanner')}
                </span>
            </div>
            ${liveNote}
            ${awaitingHeadline ? `
            <div class="risk-banner__header is-live">
                <span class="risk-banner__level risk-banner__level--awaiting">${AWAITING_TEXT}</span>
            </div>
            <div class="risk-banner__forecast-level">${nwsOverride ? 'Level' : 'Forecast level'}: ${level}</div>` : `
            <div class="risk-banner__header">
                <span class="risk-banner__level">${level} <span class="risk-banner__level-sub">weather risk</span></span>
            </div>`}
            ${renderIssuedNotes(issued) ? `<div class="issued-notes">${renderIssuedNotes(issued)}</div>` : ''}
            ${awaitingHeadline && level === 'GREEN' ? '' : `<div class="risk-banner__summary">${summary}</div>`}
            ${nwsOverrideBadge}
            ${alertsNote}
            ${renderDayRows(days)}
            ${renderHoursNote(race)}
            ${confidence ? `<div class="confidence-tag confidence-tag--${confidence.level}">Forecast: ${confidence.label}${confidence.days > 0 ? ` (${confidence.days}-day)` : ''}</div>` : ''}
            <div class="risk-banner__details" id="risk-details">
                <div class="risk-banner__factors">
                    ${renderFactor('Lightning (forecast only)', lightning, renderLightningBullets(lightningDetails), lightningDetails?.nicaAction)}
                    ${renderFactor('Heat', heat || 0, renderHeatBullets(heatDetails), heatDetails?.nicaAction)}
                    ${renderFactor('Wind', wind, renderWindBullets(windDetails), windDetails?.nicaAction)}
                    ${renderFactor('Heavy Rain', heavyRain || 0, renderHeavyRainBullets(heavyRainDetails), heavyRainDetails?.nicaAction)}
                    ${renderFactor('Trail Damage (dashboard estimate)', trailDamage, renderTrailBullets(trailDamageDetails), trailDamageDetails?.nicaAction)}
                    ${renderFactor('Air Quality', aqi || 0, renderAQIBullets(aqiDetails), aqiDetails?.nicaAction)}
                </div>
            </div>
            <button class="risk-banner__expand-hint" id="expand-hint" type="button" aria-expanded="false" aria-controls="risk-details">
                <span>Tap for risk details</span>
                <span class="risk-banner__chevron">&#x25BC;</span>
            </button>
        </div>`;

    // Info buttons (must be set up before the banner click handler)
    setupInfoButtons(container);

    // Toggle expand: only via the button, not the entire banner
    const banner = container.querySelector('#risk-banner-toggle');
    const expandBtn = container.querySelector('#expand-hint');
    expandBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        banner.classList.toggle('expanded');
        const isExpanded = banner.classList.contains('expanded');
        const hintText = expandBtn.querySelector('span:first-child');
        hintText.textContent = isExpanded ? 'Tap to collapse' : 'Tap for risk details';
        expandBtn.setAttribute('aria-expanded', isExpanded);
    });
}

/** When the hourly forecast reaches the event, or that it should have and has not. */
function forecastArrival(race) {
    return getForecastOpenDate(race) > new Date()
        ? `Hourly forecast arrives ${formatForecastOpenDate(race)}. A risk score will appear then.`
        : 'Hourly data for this event is not available yet. A risk score will appear when it is.';
}

/**
 * Two plain lines for the first screen while there is no forecast: the next suggested
 * check-in and the current hour at the venue. Either is left out when there is nothing to say.
 */
function renderAwaitingNow(race, weatherData) {
    const lines = [];

    const next = getNextCheckIn(race);
    if (next) lines.push(`Next check-in: ${next.label}, ${next.time} (suggested schedule, not league policy)`);

    const now = new Date();
    const hour = weatherData?.hourly?.length ? findCurrentHour(weatherData.hourly, now) : null;
    // Same 2-hour limit the Current Conditions widget uses to call an hour "Now"
    if (hour && Math.abs(hour.time - now) < 2 * 60 * 60 * 1000) {
        const venue = race.venue.split(/ \/ | \(/)[0];
        const wind = hour.windSpeed == null ? ''
            : `, wind ${formatWindSpeed(hour.windSpeed)}${hour.windDirection == null ? '' : ` ${getWindDirectionLabel(hour.windDirection)}`}`;
        const asOf = hour.time.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
        lines.push(`Now at ${venue}: ${formatTemperature(hour.temperature)}, ${getWeatherDescription(hour.weatherCode)}${wind} (as of ${asOf})`);
    }

    if (lines.length === 0) return '';
    return `<div class="awaiting-now">${lines.map(t => `<p>${escapeHtml(t)}</p>`).join('')}</div>`;
}

/**
 * One compact row per event day, e.g. "Sun racing: ORANGE, lightning 1 pm to 4 pm"
 */
function renderDayRows(days) {
    if (!days || days.length === 0) return '';
    const rows = days.map(day => {
        if (!day.forecastAvailable) {
            return `<div class="risk-day risk-day--none"><span class="risk-day__label">${day.label}:</span> <span class="risk-day__hazard">no forecast yet</span></div>`;
        }
        const hazard = describeDayHazard(hazardDay(day));
        const issued = dayIssued(day);
        const notes = renderIssuedNotes(issued);
        return `<div class="risk-day risk-day--${day.level}"><span class="risk-day__label">${day.label}:</span> ${levelSwatch(day.level, { solid: issued.solid, seed: day.date })}<span class="risk-day__level">${day.level}</span>${hazard ? `<span class="risk-day__hazard">, ${hazard}</span>` : ''}${notes ? `<div class="issued-notes">${notes}</div>` : ''}</div>`;
    }).join('');
    return `<div class="risk-days">${rows}</div>`;
}

/**
 * Event hours are a typical-schedule assumption until the flyer confirms them
 */
function renderHoursNote(race) {
    if (!race || race.hoursConfirmed !== false) return '';
    const { start, end } = race.raceHours;
    return `<div class="risk-hours-note">Event hours ${formatHour12(start)} to ${formatHour12(end)} (tentative, confirm with event flyer)</div>`;
}

function renderFactor(label, score, bullets, nicaAction) {
    const colorClass = score > RISK_THRESHOLDS.ORANGE_MAX ? 'red'
        : score > RISK_THRESHOLDS.YELLOW_MAX ? 'orange'
        : score > RISK_THRESHOLDS.GREEN_MAX ? 'yellow'
        : 'green';

    // Show action text for ORANGE and RED levels
    let actionHtml = '';
    if (nicaAction && score > RISK_THRESHOLDS.YELLOW_MAX) {
        const actionClass = score > RISK_THRESHOLDS.ORANGE_MAX ? 'red' : 'orange';
        actionHtml = `<div class="risk-factor__nica-action risk-factor__nica-action--${actionClass}">${nicaAction}</div>`;
    }

    return `
        <div class="risk-factor">
            <div class="risk-factor__label">${label}</div>
            <div class="risk-factor__value">${score}</div>
            <div class="risk-factor__bar">
                <div class="risk-factor__fill risk-factor__fill--${colorClass}" style="width: ${score}%">${score > 0 ? hatch({ width: 900, height: 14, density: 0.9, seed: label }) : ''}</div>
            </div>
            <div class="risk-factor__ticks" aria-hidden="true"><span>25</span><span>50</span><span>75</span></div>
            ${bullets ? `<div class="risk-factor__bullets">${bullets}</div>` : ''}
            ${actionHtml}
        </div>`;
}

function renderLightningBullets(details) {
    if (!details) return '';
    const items = [];
    if (details.thunderstormHours > 0) {
        items.push(`${details.thunderstormHours} thunderstorm hour${details.thunderstormHours !== 1 ? 's' : ''} forecast`);
        if (details.prolonged) {
            items.push(`${details.thunderstormRun} consecutive thunderstorm hours: treated as "prolonged" (RED). The 3-hour rule is a dashboard estimate`);
        } else {
            items.push('Forecast alone reaches YELLOW at most. This page cannot detect lightning, so ORANGE here comes only from an NWS alert');
        }
    }
    if (details.maxPrecipProb > 0) {
        items.push(`Peak precip probability: ${Math.round(details.maxPrecipProb)}% (dashboard estimate)`);
    }
    if (details.rainHours > 0) {
        items.push(`${details.rainHours} rain/storm hour${details.rainHours !== 1 ? 's' : ''}`);
    }
    if (details.capeMax > 0) {
        items.push(`CAPE: ${details.capeMax} J/kg (dashboard estimate, not NICA)`);
    }
    if (details.liftedIndexMin != null) {
        items.push(`Lifted Index: ${details.liftedIndexMin} (dashboard estimate, not NICA)`);
    }
    return items.map(t => `<div class="risk-factor__bullet">${t}</div>`).join('');
}

function renderTrailBullets(details) {
    if (!details) return '';
    const items = [];
    items.push('Dashboard estimate. NICA and Florida set no numeric trail threshold; land managers decide');
    items.push(`7-day rain: ${formatPrecipitation(details.pastRain7d)} (estimate threshold ${formatPrecipitation(TRAIL_THRESHOLDS.RAIN_7DAY_HIGH_MM)})`);
    if (details.avgSoilMoisture > 0) {
        items.push(`Soil moisture: ${(details.avgSoilMoisture * 100).toFixed(0)}% (estimate threshold ${(TRAIL_THRESHOLDS.SOIL_MOISTURE_HIGH * 100).toFixed(0)}%)`);
    }
    items.push(`Event day forecast: ${formatPrecipitation(details.raceDayRain)}`);
    if (details.climateDeparture != null) {
        const sign = details.climateDeparture >= 0 ? '+' : '';
        const color = details.climateDeparture > 50 ? 'var(--risk-red)' : details.climateDeparture < -20 ? 'var(--risk-green)' : 'inherit';
        items.push(`<span style="color:${color}">${sign}${formatPrecipitation(details.climateDeparture)} vs normal</span>`);
    }
    return items.map(t => `<div class="risk-factor__bullet">${t}</div>`).join('');
}

function renderWindBullets(details) {
    if (!details) return '';
    const items = [];
    items.push(`Max sustained: ${formatWindSpeed(details.maxSustained)}`);
    items.push(`Max gusts: ${formatWindSpeed(details.maxGust)} (gust thresholds are dashboard estimates)`);
    return items.map(t => `<div class="risk-factor__bullet">${t}</div>`).join('');
}

function renderHeatBullets(details) {
    if (!details) return '';
    const items = [];
    if (details.peakHeatIndex_F != null && details.peakHeatIndex_F > 0) {
        items.push(`Peak Heat Index: ${details.peakHeatIndex_F}&deg;F`);
    }
    if (details.peakHour) {
        const timeStr = details.peakHour.toLocaleTimeString('en-US', { hour: 'numeric', hour12: true });
        items.push(`Peak heat at ${timeStr}`);
    }
    return items.map(t => `<div class="risk-factor__bullet">${t}</div>`).join('');
}

function renderHeavyRainBullets(details) {
    if (!details) return '';
    const items = [];
    if (details.maxRainRateMmHr > 0) {
        const inHr = (details.maxRainRateMmHr / 25.4).toFixed(2);
        items.push(`Max rain rate: ${details.maxRainRateMmHr.toFixed(1)} mm/hr (${inHr} in/hr)`);
    }
    if (details.maxRainRateHour) {
        const timeStr = details.maxRainRateHour.toLocaleTimeString('en-US', { hour: 'numeric', hour12: true });
        items.push(`Peak at ${timeStr}`);
    }
    return items.map(t => `<div class="risk-factor__bullet">${t}</div>`).join('');
}

function renderAQIBullets(details) {
    if (!details) return '';
    const items = [];
    if (details.peakAQI > 0) {
        items.push(`Peak AQI: ${details.peakAQI}`);
    }
    if (details.peakHour) {
        const timeStr = details.peakHour.toLocaleTimeString('en-US', { hour: 'numeric', hour12: true });
        items.push(`Peak at ${timeStr}`);
    }
    return items.map(t => `<div class="risk-factor__bullet">${t}</div>`).join('');
}
