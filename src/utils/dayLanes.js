/**
 * Lanes for The Day: which hazards are drawn over which hours, and which day levels are not
 * tied to an hour. Pure logic, no DOM, so it can be checked in Node.
 *
 * The scoring is not changed here. Lanes reuse the scorers from riskAssessment.js, one hour at
 * a time, the same way its hazard windows are built. Hourly scoring is a dashboard estimate.
 */

import {
    scoreLightning, scoreHeavyRain, scoreWind, scoreHeatRisk, levelFromScore,
    getRaceHourlyWindow, FACTOR_LABELS
} from '../config/riskAssessment.js';
import { formatHour12 } from './dateUtils.js';

const LEVEL_RANK = { GREEN: 0, YELLOW: 1, ORANGE: 2, RED: 3 };

// Factors that can be rescored hour by hour here. Hourly AQI data does not reach The Day.
const HOURLY_SCORERS = {
    lightning: scoreLightning,
    heavyRain: scoreHeavyRain,
    wind: scoreWind,
    heat: scoreHeatRisk
};

const higher = (a, b) => (LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a);

/** Consecutive event hours at or above YELLOW on their own, as [{from, to}]. */
function hourRuns(hours, scorer) {
    const runs = [];
    for (const h of hours) {
        if (levelFromScore(scorer([h]).score) === 'GREEN') continue;
        const hour = h.time.getHours();
        const last = runs[runs.length - 1];
        if (last && hour === last.to + 1) last.to = hour;
        else runs.push({ from: hour, to: hour });
    }
    return runs;
}

const runText = ({ from, to }) =>
    (from === to ? formatHour12(from) : `${formatHour12(from)} to ${formatHour12(to)}`);

function laneLabel(factorLabel, level, runs, firstLast) {
    const { from } = runs[0];
    const { to } = runs[runs.length - 1];
    if (firstLast && from !== to) {
        return `${factorLabel} ${level}, first ${formatHour12(from)}, last ${formatHour12(to)}`;
    }
    return `${factorLabel} ${level} ${runs.map(runText).join(', ')}`;
}

function noteText(factor, level) {
    const label = FACTOR_LABELS[factor];
    if (factor === 'trailDamage') {
        return `${label} ${level} for the day: not tied to an hour (dashboard estimate)`;
    }
    return `${label} ${level} across event hours: no single hour reaches ${level} on its own (dashboard estimate)`;
}

/**
 * @param {object} riskDay - one entry of risk.days
 * @returns {{lanes: Array<{factor, label, level, runs: Array<{from, to}>, firstLast: boolean}>,
 *            dayNotes: Array<{factor, label, level}>}}
 *   A lane label is the full text drawn on its first run.
 */
export function buildDayLanes(riskDay, weatherData, race, date) {
    if (!riskDay || !riskDay.forecastAvailable) return { lanes: [], dayNotes: [] };
    const hours = weatherData?.hourly ? getRaceHourlyWindow(weatherData, race, date) : [];

    // A detected strike raises the day's lightning score. That level belongs to the solid
    // strike bar, so the pen lane and notes use the forecast-only lightning score.
    const dayLevel = (factor) => {
        const score = factor === 'lightning' && riskDay.liveStrike
            ? scoreLightning(hours).score
            : riskDay.scores[factor] || 0;
        return levelFromScore(score);
    };

    const lanes = riskDay.hazardWindows.map(w => {
        const level = higher(w.level, dayLevel(w.factor));
        const scorer = HOURLY_SCORERS[w.factor];
        let runs = scorer ? hourRuns(hours, scorer) : [];
        const firstLast = runs.length === 0;
        if (firstLast) runs = [{ from: w.startHour, to: w.endHour }];
        return { factor: w.factor, label: laneLabel(w.label, level, runs, firstLast), level, runs, firstLast };
    });

    const dayNotes = Object.keys(riskDay.scores)
        .filter(factor => !lanes.some(l => l.factor === factor) && dayLevel(factor) !== 'GREEN')
        .map(factor => {
            const level = dayLevel(factor);
            return { factor, level, label: noteText(factor, level) };
        });

    return { lanes, dayNotes };
}
