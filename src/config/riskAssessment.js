/**
 * Pure risk scoring functions for race go/no-go decisions.
 *
 * 4-level system per NICA weather guidelines:
 *   GREEN  0-25   — No concerns
 *   YELLOW 25-50  — Monitor closely
 *   ORANGE 50-75  — Caution: activity may need modification
 *   RED    75-100: Hold: league staff decision required
 *
 * Overall risk is the worst single event day. Each day is scored over its own
 * race hours; see assessRaceRisk.
 */

import {
    THUNDERSTORM_CODES, HEAVY_RAIN_CODES, RAIN_CODES,
    TRAIL_THRESHOLDS, WIND_THRESHOLDS, RISK_THRESHOLDS,
    CAPE_THRESHOLDS, NWS_AUTO_RED_EVENTS, NWS_AUTO_ORANGE_EVENTS,
    HEAT_INDEX_THRESHOLDS, HEAVY_RAIN_RATE_THRESHOLDS,
    AQI_THRESHOLDS, NICA_ACTIONS
} from './constants.js';
import { calculateHeatIndex, celsiusToFahrenheit } from '../utils/heatIndex.js';
import {
    getLocalDateStr, getWallDateStr, getEventDates, getEventDayLabel,
    getEventDayWindow, formatHour12
} from '../utils/dateUtils.js';

/**
 * Lightning risk from thunderstorm codes + precip probability + CAPE during race hours
 */
export function scoreLightning(raceHourlyData) {
    const details = { thunderstormHours: 0, maxPrecipProb: 0, rainHours: 0, capeMax: 0, liftedIndexMin: null, nicaAction: '' };
    if (!raceHourlyData || raceHourlyData.length === 0) return { score: 0, details };

    let score = 0;

    // Check for thunderstorm weather codes during race hours
    const thunderstormHoursList = raceHourlyData.filter(h =>
        THUNDERSTORM_CODES.includes(h.weatherCode)
    );
    details.thunderstormHours = thunderstormHoursList.length;

    if (thunderstormHoursList.length > 0) {
        // ORANGE base (50) + 8 per storm hour, capped at RED territory
        score = Math.min(100, 50 + thunderstormHoursList.length * 8);
    }

    // Factor in high precip probability
    const maxPrecipProb = Math.max(...raceHourlyData.map(h => h.precipProbability || 0));
    details.maxPrecipProb = maxPrecipProb;

    if (maxPrecipProb > 70) {
        score = Math.max(score, 25 + ((maxPrecipProb - 70) / 30) * 25);
    }

    // Rain codes raise lightning concern in FL summer pattern
    const rainHoursList = raceHourlyData.filter(h =>
        [...RAIN_CODES, ...THUNDERSTORM_CODES].includes(h.weatherCode)
    );
    details.rainHours = rainHoursList.length;

    if (rainHoursList.length >= 3) {
        score = Math.max(score, 20 + rainHoursList.length * 4);
    }

    // CAPE-based scoring
    const capeValues = raceHourlyData.map(h => h.cape).filter(v => v != null);
    if (capeValues.length > 0) {
        const capeMax = Math.max(...capeValues);
        details.capeMax = Math.round(capeMax);

        if (capeMax > CAPE_THRESHOLDS.EXTREME) {
            score = Math.max(score, 75);
        } else if (capeMax > CAPE_THRESHOLDS.HIGH) {
            score = Math.max(score, 50);
        } else if (capeMax > CAPE_THRESHOLDS.MODERATE) {
            score = Math.max(score, 25);
        }
    }

    // Lifted index scoring
    const liValues = raceHourlyData.map(h => h.liftedIndex).filter(v => v != null);
    if (liValues.length > 0) {
        const liMin = Math.min(...liValues);
        details.liftedIndexMin = Math.round(liMin);

        if (liMin < -3) {
            score += 10;
        }
    }

    score = Math.min(100, Math.round(score));
    details.nicaAction = getNicaAction('lightning', score);
    return { score, details };
}

/**
 * Trail damage risk from cumulative rain, soil moisture, and forecast rain.
 * raceDateStr is the single event day being scored (its own preceding 7 days and its own rain).
 * The land manager makes the actual trail call; this is advisory.
 */
export function scoreTrailDamage(weatherData, raceDateStr, climateDeparture = null) {
    const details = { pastRain7d: 0, avgSoilMoisture: 0, raceDayRain: 0, maxHourlyRain: 0, climateDeparture, nicaAction: '' };
    if (!weatherData || !weatherData.hourly) return { score: 0, details };

    const raceDate = new Date(raceDateStr + 'T00:00:00');
    let score = 0;

    // 1. 7-day cumulative rainfall leading up to race
    const sevenDaysBefore = new Date(raceDate);
    sevenDaysBefore.setDate(sevenDaysBefore.getDate() - 7);

    const pastRain = weatherData.hourly
        .filter(h => h.time >= sevenDaysBefore && h.time < raceDate)
        .reduce((sum, h) => sum + (h.precipitation || 0), 0);
    details.pastRain7d = Math.round(pastRain);

    if (pastRain > TRAIL_THRESHOLDS.RAIN_7DAY_CRITICAL_MM) {
        score += 45;
    } else if (pastRain > TRAIL_THRESHOLDS.RAIN_7DAY_HIGH_MM) {
        score += 20 + ((pastRain - TRAIL_THRESHOLDS.RAIN_7DAY_HIGH_MM) /
            (TRAIL_THRESHOLDS.RAIN_7DAY_CRITICAL_MM - TRAIL_THRESHOLDS.RAIN_7DAY_HIGH_MM)) * 25;
    }

    // 2. Soil moisture levels
    const soilReadings = weatherData.hourly
        .filter(h => h.time <= raceDate && h.soilMoisture0to7 !== null)
        .slice(-24);

    if (soilReadings.length > 0) {
        const avgSoilMoisture = soilReadings.reduce((s, h) => s + h.soilMoisture0to7, 0) / soilReadings.length;
        details.avgSoilMoisture = avgSoilMoisture;

        if (avgSoilMoisture > TRAIL_THRESHOLDS.SOIL_MOISTURE_CRITICAL) {
            score += 35;
        } else if (avgSoilMoisture > TRAIL_THRESHOLDS.SOIL_MOISTURE_HIGH) {
            score += 12 + ((avgSoilMoisture - TRAIL_THRESHOLDS.SOIL_MOISTURE_HIGH) /
                (TRAIL_THRESHOLDS.SOIL_MOISTURE_CRITICAL - TRAIL_THRESHOLDS.SOIL_MOISTURE_HIGH)) * 23;
        }
    }

    // 3. Forecast rain on race day
    const raceDayRain = weatherData.hourly
        .filter(h => getWallDateStr(h.time) === raceDateStr)
        .reduce((sum, h) => sum + (h.precipitation || 0), 0);
    details.raceDayRain = Math.round(raceDayRain);

    if (raceDayRain > 20) {
        score += 25;
    } else if (raceDayRain > 5) {
        score += 8 + (raceDayRain / 20) * 17;
    }

    // 4. Rain intensity
    const maxHourlyRain = Math.max(
        ...weatherData.hourly
            .filter(h => getWallDateStr(h.time) === raceDateStr)
            .map(h => h.precipitation || 0),
        0
    );
    details.maxHourlyRain = Math.round(maxHourlyRain);

    if (maxHourlyRain > TRAIL_THRESHOLDS.RAIN_INTENSITY_HIGH_MM) {
        score += 12;
    }

    // 5. Departure from normal rainfall
    if (climateDeparture != null) {
        if (climateDeparture > 100) {
            score += 15;
        } else if (climateDeparture > 50) {
            score += 8;
        }
    }

    score = Math.min(100, Math.round(score));
    details.nicaAction = getNicaAction('trailDamage', score);
    return { score, details };
}

/**
 * Wind risk from sustained speeds and gusts
 */
export function scoreWind(raceHourlyData) {
    const details = { maxSustained: 0, maxGust: 0, nicaAction: '' };
    if (!raceHourlyData || raceHourlyData.length === 0) return { score: 0, details };

    let score = 0;

    const maxWind = Math.max(...raceHourlyData.map(h => h.windSpeed || 0));
    const maxGust = Math.max(...raceHourlyData.map(h => h.windGusts || 0));
    details.maxSustained = Math.round(maxWind);
    details.maxGust = Math.round(maxGust);

    // Sustained wind scoring — 4 bands
    if (maxWind > WIND_THRESHOLDS.WARNING_KMH) {
        // >56 km/h (35 mph) sustained = RED zone
        score += 75 + Math.min(25, ((maxWind - WIND_THRESHOLDS.WARNING_KMH) / 20) * 25);
    } else if (maxWind > WIND_THRESHOLDS.ADVISORY_KMH) {
        // 40-56 km/h (25-35 mph) = YELLOW-ORANGE zone
        score += 25 + ((maxWind - WIND_THRESHOLDS.ADVISORY_KMH) /
            (WIND_THRESHOLDS.WARNING_KMH - WIND_THRESHOLDS.ADVISORY_KMH)) * 50;
    }

    // Gust scoring — ORANGE if gusts exceed advisory
    if (maxGust > WIND_THRESHOLDS.GUST_WARNING_KMH) {
        score = Math.max(score, 75);
    } else if (maxGust > WIND_THRESHOLDS.GUST_ADVISORY_KMH) {
        score = Math.max(score, 50);
    }

    score = Math.min(100, Math.round(score));
    details.nicaAction = getNicaAction('wind', score);
    return { score, details };
}

/**
 * Heat risk using NWS Heat Index (replacing WBGT)
 */
export function scoreHeatRisk(raceHourlyData) {
    const details = { peakHeatIndex_F: null, peakHour: null, nicaAction: '' };
    if (!raceHourlyData || raceHourlyData.length === 0) return { score: 0, details };

    let peakHI_F = 0;
    let peakHour = null;

    for (const h of raceHourlyData) {
        const hiF = calculateHeatIndex(h.temperature, h.humidity);
        if (hiF == null) continue;
        if (hiF > peakHI_F) {
            peakHI_F = hiF;
            peakHour = h.time;
        }
    }

    details.peakHeatIndex_F = Math.round(peakHI_F);
    details.peakHour = peakHour;

    let score = 0;
    if (peakHI_F > HEAT_INDEX_THRESHOLDS.ORANGE_MAX_F) {
        // >105°F: RED (75-100)
        score = 75 + Math.min(25, (peakHI_F - HEAT_INDEX_THRESHOLDS.ORANGE_MAX_F) * 2.5);
    } else if (peakHI_F > HEAT_INDEX_THRESHOLDS.YELLOW_MAX_F) {
        // 100-105°F: ORANGE (50-75)
        const range = HEAT_INDEX_THRESHOLDS.ORANGE_MAX_F - HEAT_INDEX_THRESHOLDS.YELLOW_MAX_F;
        score = 50 + ((peakHI_F - HEAT_INDEX_THRESHOLDS.YELLOW_MAX_F) / range) * 25;
    } else if (peakHI_F > HEAT_INDEX_THRESHOLDS.GREEN_MAX_F) {
        // 95-100°F: YELLOW (25-50)
        const range = HEAT_INDEX_THRESHOLDS.YELLOW_MAX_F - HEAT_INDEX_THRESHOLDS.GREEN_MAX_F;
        score = 25 + ((peakHI_F - HEAT_INDEX_THRESHOLDS.GREEN_MAX_F) / range) * 25;
    }

    score = Math.min(100, Math.round(score));
    details.nicaAction = getNicaAction('heat', score);
    return { score, details };
}

/**
 * Heavy rain risk — scores hourly rain rate during race hours
 * Separate from Trail Damage — this is about immediate safety
 */
export function scoreHeavyRain(raceHourlyData) {
    const details = { maxRainRateMmHr: 0, maxRainRateHour: null, nicaAction: '' };
    if (!raceHourlyData || raceHourlyData.length === 0) return { score: 0, details };

    let maxRate = 0;
    let maxRateHour = null;

    for (const h of raceHourlyData) {
        const rate = h.precipitation || 0;
        if (rate > maxRate) {
            maxRate = rate;
            maxRateHour = h.time;
        }
    }

    details.maxRainRateMmHr = Math.round(maxRate * 100) / 100;
    details.maxRainRateHour = maxRateHour;

    let score = 0;
    if (maxRate > HEAVY_RAIN_RATE_THRESHOLDS.ORANGE_MAX_MM_HR) {
        // >10.16 mm/hr (0.40 in/hr): RED
        score = 75 + Math.min(25, ((maxRate - HEAVY_RAIN_RATE_THRESHOLDS.ORANGE_MAX_MM_HR) / 5) * 25);
    } else if (maxRate > HEAVY_RAIN_RATE_THRESHOLDS.YELLOW_MAX_MM_HR) {
        // 5.08-10.16 mm/hr: ORANGE
        const range = HEAVY_RAIN_RATE_THRESHOLDS.ORANGE_MAX_MM_HR - HEAVY_RAIN_RATE_THRESHOLDS.YELLOW_MAX_MM_HR;
        score = 50 + ((maxRate - HEAVY_RAIN_RATE_THRESHOLDS.YELLOW_MAX_MM_HR) / range) * 25;
    } else if (maxRate > 0.25) {
        // 0.25-5.08 mm/hr: YELLOW range
        score = 5 + ((maxRate - 0.25) / (HEAVY_RAIN_RATE_THRESHOLDS.YELLOW_MAX_MM_HR - 0.25)) * 45;
    }

    score = Math.min(100, Math.round(score));
    details.nicaAction = getNicaAction('heavyRain', score);
    return { score, details };
}

/**
 * Air quality risk from AQI data during race hours
 */
export function scoreAirQuality(aqiData, race, onlyDate = null) {
    const details = { peakAQI: 0, peakHour: null, nicaAction: '' };
    if (!aqiData || aqiData.length === 0) return { score: 0, details };

    // Filter AQI to race hours
    const startDate = race.dates.start;
    const endDate = race.dates.end;
    const { start: startHour, end: endHour } = race.raceHours;

    const raceAQI = aqiData.filter(d => {
        if (d.aqi == null) return false;
        const dateStr = getWallDateStr(d.time);
        const hour = d.time.getHours();
        if (onlyDate && dateStr !== onlyDate) return false;
        return dateStr >= startDate && dateStr <= endDate && hour >= startHour && hour <= endHour;
    });

    if (raceAQI.length === 0) return { score: 0, details };

    let peakAQI = 0;
    let peakHour = null;

    for (const d of raceAQI) {
        if (d.aqi > peakAQI) {
            peakAQI = d.aqi;
            peakHour = d.time;
        }
    }

    details.peakAQI = peakAQI;
    details.peakHour = peakHour;

    let score = 0;
    if (peakAQI > AQI_THRESHOLDS.ORANGE_MAX) {
        // >150: RED
        score = 75 + Math.min(25, ((peakAQI - AQI_THRESHOLDS.ORANGE_MAX) / 50) * 25);
    } else if (peakAQI > AQI_THRESHOLDS.YELLOW_MAX) {
        // 100-150: ORANGE
        const range = AQI_THRESHOLDS.ORANGE_MAX - AQI_THRESHOLDS.YELLOW_MAX;
        score = 50 + ((peakAQI - AQI_THRESHOLDS.YELLOW_MAX) / range) * 25;
    } else if (peakAQI > AQI_THRESHOLDS.GREEN_MAX) {
        // 50-100: YELLOW
        const range = AQI_THRESHOLDS.YELLOW_MAX - AQI_THRESHOLDS.GREEN_MAX;
        score = 25 + ((peakAQI - AQI_THRESHOLDS.GREEN_MAX) / range) * 25;
    }

    score = Math.min(100, Math.round(score));
    details.nicaAction = getNicaAction('aqi', score);
    return { score, details };
}

/** Level for a 0-100 score. Boundaries are exclusive: 25 is GREEN, 50 is YELLOW, 75 is ORANGE. */
export function levelFromScore(score) {
    if (score > RISK_THRESHOLDS.ORANGE_MAX) return 'RED';
    if (score > RISK_THRESHOLDS.YELLOW_MAX) return 'ORANGE';
    if (score > RISK_THRESHOLDS.GREEN_MAX) return 'YELLOW';
    return 'GREEN';
}

/** Display names for risk categories */
export const FACTOR_LABELS = {
    lightning: 'lightning',
    heavyRain: 'heavy rain',
    wind: 'wind',
    heat: 'heat',
    aqi: 'air quality',
    trailDamage: 'trail damage'
};

// Tie-break order when two categories have the same score: safety hazards first
const FACTOR_ORDER = ['lightning', 'heavyRain', 'wind', 'heat', 'aqi', 'trailDamage'];

/** The category with the highest score, or null when all are zero */
export function getTopFactor(scores) {
    let top = null;
    let topScore = 0;
    for (const f of FACTOR_ORDER) {
        const v = scores[f] || 0;
        if (v > topScore) { top = f; topScore = v; }
    }
    return top;
}

/**
 * Compute overall risk and level from individual scores
 * Overall = max of ALL categories (no weighting, NICA treats all equally)
 */
export function computeOverallRisk(scores) {
    const { lightning = 0, trailDamage = 0, wind = 0, heat = 0, heavyRain = 0, aqi = 0 } = scores;
    const overall = Math.round(Math.max(lightning, trailDamage, wind, heat, heavyRain, aqi));
    return { overall, level: levelFromScore(overall) };
}

/**
 * Get risk summary text for a given level
 */
export function getRiskSummary(level, scores) {
    const factors = FACTOR_ORDER
        .filter(f => (scores[f] || 0) > RISK_THRESHOLDS.GREEN_MAX)
        .map(f => FACTOR_LABELS[f]);
    const list = factors.join(', ');

    switch (level) {
        case 'GREEN':
            return 'No significant weather concerns forecast';
        case 'YELLOW':
            return `Monitor: ${list || 'conditions may change'}`;
        case 'ORANGE':
            return `Caution: ${list || 'conditions'}. Activity may need to be modified`;
        case 'RED':
            return `Hold: league staff decision required (${list || 'severe conditions expected'})`;
        default:
            return 'Unable to assess';
    }
}

/**
 * Apply NWS alert overrides
 * Warnings force RED (stop activity, shelter). Watches guarantee at least ORANGE.
 * Works on a whole-event result or on a single day's result (anything with overall and level).
 */
export function applyNWSOverrides(riskResult, alerts) {
    if (!alerts || alerts.length === 0) return riskResult;

    // Check for RED overrides (Warnings)
    const autoRedAlerts = alerts.filter(a =>
        NWS_AUTO_RED_EVENTS.includes(a.event)
    );

    if (autoRedAlerts.length > 0) {
        return {
            ...riskResult,
            overall: 100,
            level: 'RED',
            summary: `NWS ${autoRedAlerts[0].event} in effect during event hours: trails evacuated, attendees seek shelter. League staff decide next steps`,
            nwsOverride: true,
            nwsOverrideEvent: autoRedAlerts[0].event
        };
    }

    // Check for ORANGE overrides (Watches). ORANGE needs a score above YELLOW_MAX, so any
    // score at or below it (including exactly 50) is raised.
    const autoOrangeAlerts = alerts.filter(a =>
        NWS_AUTO_ORANGE_EVENTS.includes(a.event)
    );

    if (autoOrangeAlerts.length > 0 && riskResult.overall <= RISK_THRESHOLDS.YELLOW_MAX) {
        return {
            ...riskResult,
            overall: RISK_THRESHOLDS.YELLOW_MAX + 10,
            level: 'ORANGE',
            summary: `NWS ${autoOrangeAlerts[0].event} active: communicate with your team to adjust as needed`,
            nwsOverride: true,
            nwsOverrideEvent: autoOrangeAlerts[0].event
        };
    }

    return riskResult;
}

// NICA Inclement Weather Training: strikes within 10 miles pause all activities for 30 minutes and each new strike
// resets the clock. Florida policy: racing resumes after the league director and core staff confer.
const LIGHTNING_STRIKE_ACTION = 'Lightning within 10 miles: all activities paused for 30 minutes. Each new strike within 10 miles resets the clock. League staff decide restart.';

/**
 * Hourly breakdown for one event day: for every category that has a time-of-day
 * dimension, the first and last hour at or above YELLOW. Each hour is scored on its
 * own, so this is an approximation of when the day's score is being driven.
 * Trail damage is not hourly and is not included.
 * @returns {{ hazardWindows: Array, hazard: object|null }}
 */
function computeHazardWindows(hours, race, date, aqiData) {
    const aqiByHour = new Map();
    if (aqiData) {
        for (const d of aqiData) {
            if (d.aqi != null) aqiByHour.set(`${getWallDateStr(d.time)}T${d.time.getHours()}`, d);
        }
    }

    const windows = {};
    for (const h of hours) {
        const hour = h.time.getHours();
        const aqiEntry = aqiByHour.get(`${date}T${hour}`);
        const hourly = {
            lightning: scoreLightning([h]).score,
            heavyRain: scoreHeavyRain([h]).score,
            wind: scoreWind([h]).score,
            heat: scoreHeatRisk([h]).score,
            aqi: aqiEntry ? scoreAirQuality([aqiEntry], race, date).score : 0
        };
        for (const factor of Object.keys(hourly)) {
            const score = hourly[factor];
            if (score <= RISK_THRESHOLDS.GREEN_MAX) continue;
            const w = windows[factor] || (windows[factor] = { factor, startHour: hour, endHour: hour, peakScore: 0 });
            w.startHour = Math.min(w.startHour, hour);
            w.endHour = Math.max(w.endHour, hour);
            w.peakScore = Math.max(w.peakScore, score);
        }
    }

    const hazardWindows = Object.values(windows)
        .map(w => ({ ...w, label: FACTOR_LABELS[w.factor], level: levelFromScore(w.peakScore) }))
        .sort((a, b) => b.peakScore - a.peakScore || FACTOR_ORDER.indexOf(a.factor) - FACTOR_ORDER.indexOf(b.factor));

    const hazard = hazardWindows.length === 0 ? null : {
        factor: hazardWindows[0].factor,
        label: hazardWindows[0].label,
        startHour: Math.min(...hazardWindows.map(w => w.startHour)),
        endHour: Math.max(...hazardWindows.map(w => w.endHour))
    };

    return { hazardWindows, hazard };
}

/**
 * Full assessment of one event day over that day's race hours.
 */
function assessEventDay(weatherData, race, date, climateDeparture, aqiData, strikeData, today, alerts) {
    const label = getEventDayLabel(race, date);
    const hours = getRaceHourlyWindow(weatherData, race, date);

    if (hours.length === 0) {
        // Beyond the forecast horizon: nothing to score. null, not GREEN.
        return { date, label, forecastAvailable: false, level: null, overall: null, scores: null, details: null, hazardWindows: [], hazard: null, driver: null, liveStrike: false, alertEvents: [] };
    }

    const lightningResult = scoreLightning(hours);
    const trailResult = scoreTrailDamage(weatherData, date, climateDeparture);
    const windResult = scoreWind(hours);
    const heatResult = scoreHeatRisk(hours);
    const heavyRainResult = scoreHeavyRain(hours);
    const aqiResult = scoreAirQuality(aqiData, race, date);

    // Real-time strikes only describe right now, so they only apply to today's event day.
    // A strike the day before an event must not turn tomorrow's score RED.
    const liveStrike = date === today && !!strikeData && strikeData.dangerCount > 0;
    if (liveStrike) {
        lightningResult.score = 100;
        lightningResult.details.realTimeStrikes = strikeData.dangerCount;
        lightningResult.details.closestStrikeMiles = strikeData.closestStrike?.distanceMiles || null;
        lightningResult.details.nicaAction = LIGHTNING_STRIKE_ACTION;
    }

    const scores = {
        lightning: lightningResult.score,
        trailDamage: trailResult.score,
        wind: windResult.score,
        heat: heatResult.score,
        heavyRain: heavyRainResult.score,
        aqi: aqiResult.score
    };

    let { overall, level } = computeOverallRisk(scores);
    let summary = liveStrike ? LIGHTNING_STRIKE_ACTION : getRiskSummary(level, scores);

    const dayAlerts = alerts.filter(a => {
        const w = getEventDayWindow(race, date);
        return (a.onset || new Date(0)) <= w.end && (a.expires || new Date('2099-12-31')) >= w.start;
    });
    const overridden = applyNWSOverrides({ overall, level, summary }, dayAlerts);
    ({ overall, level, summary } = overridden);

    const { hazardWindows, hazard } = computeHazardWindows(hours, race, date, aqiData);

    return {
        date, label, forecastAvailable: true,
        level, overall, summary, scores,
        details: {
            lightning: lightningResult.details,
            trailDamage: trailResult.details,
            wind: windResult.details,
            heat: heatResult.details,
            heavyRain: heavyRainResult.details,
            aqi: aqiResult.details
        },
        hazardWindows, hazard,
        driver: getTopFactor(scores),
        liveStrike,
        nwsOverride: !!overridden.nwsOverride,
        nwsOverrideEvent: overridden.nwsOverrideEvent || null,
        alertEvents: dayAlerts.map(a => a.event)
    };
}

/**
 * Short phrase for what drives a day and when, e.g. "lightning 1 pm to 4 pm".
 * Empty string when the day is GREEN or has no forecast.
 */
export function describeDayHazard(day) {
    if (!day || !day.forecastAvailable || day.level === 'GREEN') return '';
    if (day.liveStrike) return 'live lightning within 10 miles';
    if (day.nwsOverride && day.nwsOverrideEvent) return `NWS ${day.nwsOverrideEvent}`;
    if (!day.driver) return '';
    const label = FACTOR_LABELS[day.driver];
    const w = day.hazardWindows.find(x => x.factor === day.driver);
    if (!w) return label;
    return w.startHour === w.endHour
        ? `${label} ${formatHour12(w.startHour)}`
        : `${label} ${formatHour12(w.startHour)} to ${formatHour12(w.endHour)}`;
}

const EMPTY_DETAILS = {
    lightningDetails: { thunderstormHours: 0, maxPrecipProb: 0, rainHours: 0, capeMax: 0, liftedIndexMin: null, nicaAction: '' },
    trailDamageDetails: { pastRain7d: 0, avgSoilMoisture: 0, raceDayRain: 0, maxHourlyRain: 0, climateDeparture: null, nicaAction: '' },
    windDetails: { maxSustained: 0, maxGust: 0, nicaAction: '' },
    heatDetails: { peakHeatIndex_F: null, peakHour: null, nicaAction: '' },
    heavyRainDetails: { maxRainRateMmHr: 0, maxRainRateHour: null, nicaAction: '' },
    aqiDetails: { peakAQI: 0, peakHour: null, nicaAction: '' }
};

/**
 * Full risk assessment for a single event.
 *
 * Every event day is scored separately over that day's race hours. The event's overall
 * score is the worst day, so Saturday pre-ride and Sunday racing can differ, and the
 * result keeps its original flat shape (per-category scores, details, overall, level)
 * for existing callers. Per-category scores are the maximum across days, and each
 * category's details come from the day that produced that maximum. The per-day
 * breakdown is in `days`.
 *
 * `alerts` should already be filtered to event hours (see filterAlertsForRaceWindow).
 * `now` decides which day, if any, real-time lightning strikes apply to.
 */
export function assessRaceRisk(weatherData, race, alerts = [], climateDeparture = null, aqiData = null, lightningStrikeData = null, now = new Date()) {
    if (!weatherData || !weatherData.hourly) {
        return {
            lightning: 0, trailDamage: 0, wind: 0, heat: 0, heavyRain: 0, aqi: 0,
            overall: 0, level: 'GREEN',
            // A zero here means "no data", not "no risk". UI must not present it as a score.
            forecastAvailable: false,
            summary: 'No weather data available',
            days: [],
            ...EMPTY_DETAILS
        };
    }

    const today = getLocalDateStr(now);
    const days = getEventDates(race).map(date =>
        assessEventDay(weatherData, race, date, climateDeparture, aqiData, lightningStrikeData, today, alerts));
    const scored = days.filter(d => d.forecastAvailable);

    // Empty when the event starts beyond the forecast horizon. Every scorer would
    // return 0, which would otherwise read as a confident GREEN.
    const forecastAvailable = scored.length > 0;

    const scores = { lightning: 0, trailDamage: 0, wind: 0, heat: 0, heavyRain: 0, aqi: 0 };
    const details = { ...EMPTY_DETAILS };
    const detailKey = { lightning: 'lightningDetails', trailDamage: 'trailDamageDetails', wind: 'windDetails', heat: 'heatDetails', heavyRain: 'heavyRainDetails', aqi: 'aqiDetails' };
    for (const cat of Object.keys(scores)) {
        let best = null;
        for (const d of scored) {
            if (best === null || d.scores[cat] >= best.scores[cat]) best = d;
        }
        if (best) {
            scores[cat] = best.scores[cat];
            details[detailKey[cat]] = best.details[cat];
        }
    }

    // Worst day wins; on a tie the later day (racing day) wins
    let worst = null;
    for (const d of scored) {
        if (worst === null || d.overall >= worst.overall) worst = d;
    }

    let result = {
        ...scores,
        overall: worst ? worst.overall : 0,
        level: worst ? worst.level : 'GREEN',
        summary: worst ? worst.summary : 'No forecast available yet',
        forecastAvailable,
        worstDate: worst ? worst.date : null,
        days,
        ...details
    };
    if (worst?.nwsOverride) {
        result.nwsOverride = true;
        result.nwsOverrideEvent = worst.nwsOverrideEvent;
    }

    // Whole-event override covers alerts that do not fall inside a scored day
    result = applyNWSOverrides(result, alerts);

    return result;
}

/**
 * Extract hourly data for race hours (every day of the event, or one day if onlyDate is given)
 */
export function getRaceHourlyWindow(weatherData, race, onlyDate = null) {
    const startDate = race.dates.start;
    const endDate = race.dates.end;
    const { start: startHour, end: endHour } = race.raceHours;

    return weatherData.hourly.filter(h => {
        const dateStr = getWallDateStr(h.time);
        const hour = h.time.getHours();
        if (onlyDate && dateStr !== onlyDate) return false;
        return dateStr >= startDate && dateStr <= endDate && hour >= startHour && hour <= endHour;
    });
}

/**
 * Helper: get NICA action text based on category and score
 */
function getNicaAction(category, score) {
    const actions = NICA_ACTIONS[category];
    if (!actions) return '';

    if (score > RISK_THRESHOLDS.ORANGE_MAX) return actions.RED;
    if (score > RISK_THRESHOLDS.YELLOW_MAX) return actions.ORANGE;
    if (score > RISK_THRESHOLDS.GREEN_MAX) return actions.YELLOW;
    return actions.GREEN;
}
