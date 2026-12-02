/**
 * Date utilities — countdown, next-race finder, race-day detection
 */

import { RACES } from '../config/raceSchedule.js';
import { FORECAST_HORIZON_DAYS } from '../config/constants.js';

/** All Florida venues are scheduled in Eastern time. */
export const EVENT_TIMEZONE = 'America/New_York';

const DAY_MS = 86400000;
const dateFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: EVENT_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});
const partsFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: EVENT_TIMEZONE, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
});

/**
 * Today's calendar date (YYYY-MM-DD) in Eastern time.
 * Never use toISOString() for "today": after 7-8 pm Eastern it is already tomorrow in UTC.
 */
export function getLocalDateStr(now = new Date()) {
    return dateFormatter.format(now);
}

/** Current clock hour (0-23) in Eastern time. */
export function getEasternHour(now = new Date()) {
    const p = partsFormatter.formatToParts(now).find(x => x.type === 'hour');
    return Number(p.value) % 24;
}

/**
 * Calendar date (YYYY-MM-DD) of an hourly forecast timestamp.
 * Open-Meteo returns venue wall-clock times with no offset, which the browser parses as
 * local time, so the local getters give back the venue's own date and hour.
 */
export function getWallDateStr(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

/** Whole days from date string a to date string b (b - a). */
export function dayDiff(a, b) {
    const [ay, am, ad] = a.split('-').map(Number);
    const [by, bm, bd] = b.split('-').map(Number);
    return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / DAY_MS);
}

/** Add whole days to a YYYY-MM-DD string. */
export function addDays(dateStr, n) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/**
 * The real instant for a given Eastern wall-clock date and hour.
 * Independent of the viewer's own timezone.
 */
export function easternInstant(dateStr, hour = 0) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const wallAsUtc = Date.UTC(y, m - 1, d, hour);
    let guess = wallAsUtc;
    // Two passes settle the offset, including across a DST change
    for (let i = 0; i < 2; i++) {
        const p = Object.fromEntries(partsFormatter.formatToParts(new Date(guess)).map(x => [x.type, x.value]));
        const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
        guess += wallAsUtc - shown;
    }
    return new Date(guess);
}

/**
 * Racing day: the last day of the event (Sunday for a 2-day event, the only day for
 * a single-day event). Saturday of a 2-day event is setup and pre-ride.
 */
export function getRacingDay(race) {
    return race.dates.end;
}

/** Every calendar date of an event, in order. */
export function getEventDates(race) {
    const dates = [];
    for (let d = race.dates.start; d <= race.dates.end; d = addDays(d, 1)) dates.push(d);
    return dates;
}

/** Real start and end instants of an event day's racing hours. */
export function getEventDayWindow(race, dateStr) {
    return {
        start: easternInstant(dateStr, race.raceHours.start),
        end: easternInstant(dateStr, race.raceHours.end)
    };
}

/** Clock hour (0-23) as "8 am" / "1 pm". */
export function formatHour12(hour) {
    const h = ((hour % 24) + 24) % 24;
    const suffix = h < 12 ? 'am' : 'pm';
    const twelve = h % 12 === 0 ? 12 : h % 12;
    return `${twelve} ${suffix}`;
}

/** Short weekday name for a YYYY-MM-DD date ("Sat"). */
export function weekdayShort(dateStr) {
    return new Date(dateStr + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

/**
 * Label for one day of an event. Multi-day events: first day is "pre-ride", last day
 * is "racing" (e.g. "Sat pre-ride", "Sun racing"). Single-day events: just the weekday.
 */
export function getEventDayLabel(race, dateStr) {
    const wd = weekdayShort(dateStr);
    if (race.dates.start === race.dates.end) return wd;
    if (dateStr === race.dates.start) return `${wd} pre-ride`;
    if (dateStr === race.dates.end) return `${wd} racing`;
    return wd;
}

/**
 * Find the next upcoming race (or currently active race)
 */
export function findNextRace(now = new Date()) {
    const today = getLocalDateStr(now);

    // First check if we're on a race day
    const activeRace = RACES.find(r => today >= r.dates.start && today <= r.dates.end);
    if (activeRace) return activeRace;

    // Find next future race
    const upcoming = RACES.filter(r => r.dates.start > today);
    return upcoming.length > 0 ? upcoming[0] : null;
}

/**
 * Check if today is a race day for any race
 */
export function isRaceDay(now = new Date()) {
    const today = getLocalDateStr(now);
    return RACES.some(r => today >= r.dates.start && today <= r.dates.end);
}

/**
 * Check if a specific race is happening today
 */
export function isRaceDayForRace(race, now = new Date()) {
    const today = getLocalDateStr(now);
    return today >= race.dates.start && today <= race.dates.end;
}

/**
 * Get race status: 'past', 'active', 'upcoming'
 */
export function getRaceStatus(race, now = new Date()) {
    const today = getLocalDateStr(now);
    if (today > race.dates.end) return 'past';
    if (today >= race.dates.start && today <= race.dates.end) return 'active';
    return 'upcoming';
}

/**
 * Calculate countdown to the start of racing
 * @returns {{ days: number, hours: number, minutes: number, seconds: number, total: number }}
 */
export function getCountdown(race, now = new Date()) {
    // Count down to the start of racing (the racing day at the event's start hour)
    const raceStart = easternInstant(getRacingDay(race), race.raceHours.start);
    const diff = raceStart - now;

    if (diff <= 0) return { days: 0, hours: 0, minutes: 0, seconds: 0, total: 0 };

    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    return { days, hours, minutes, seconds, total: diff };
}

/**
 * Format countdown for display
 */
export function formatCountdown(countdown) {
    if (countdown.total <= 0) return 'Race Day!';

    const parts = [];
    if (countdown.days > 0) parts.push(`${countdown.days}d`);
    if (countdown.hours > 0 || countdown.days > 0) parts.push(`${countdown.hours}h`);
    parts.push(`${countdown.minutes}m`);
    if (countdown.days === 0) parts.push(`${countdown.seconds}s`);

    return parts.join(' ');
}

/**
 * Format race date range for display
 */
export function formatRaceDates(race) {
    const start = new Date(race.dates.start + 'T12:00:00');
    const end = new Date(race.dates.end + 'T12:00:00');

    const opts = { month: 'short', day: 'numeric' };

    if (race.dates.start === race.dates.end) {
        return start.toLocaleDateString('en-US', { ...opts, weekday: 'short' });
    }

    return `${start.toLocaleDateString('en-US', opts)} - ${end.toLocaleDateString('en-US', opts)}`;
}

/**
 * Get all remaining (upcoming + active) races
 */
export function getRemainingRaces(now = new Date()) {
    const today = getLocalDateStr(now);
    return RACES.filter(r => r.dates.end >= today);
}

/**
 * Days until the first day of the event (negative once it has started).
 * On the second day of a 2-day event this is -1. For "is the event happening" checks
 * use isEventActiveOrWithin or daysUntilEventEnd instead.
 */
export function daysUntilRace(race, now = new Date()) {
    return dayDiff(getLocalDateStr(now), race.dates.start);
}

/**
 * Days until the last day of the event (0 on the final day, negative once over).
 */
export function daysUntilEventEnd(race, now = new Date()) {
    return dayDiff(getLocalDateStr(now), race.dates.end);
}

/**
 * True while the event is under way (any event day) or starts within n days.
 */
export function isEventActiveOrWithin(race, n, now = new Date()) {
    return daysUntilEventEnd(race, now) >= 0 && daysUntilRace(race, now) <= n;
}

/**
 * Date the hourly forecast first reaches this race's start day.
 * The API returns today plus (FORECAST_HORIZON_DAYS - 1) more days.
 */
export function getForecastOpenDate(race) {
    const d = new Date(race.dates.start + 'T12:00:00');
    d.setDate(d.getDate() - (FORECAST_HORIZON_DAYS - 1));
    return d;
}

/**
 * Human label for the forecast open date, e.g. "Nov 20"
 */
export function formatForecastOpenDate(race) {
    return getForecastOpenDate(race).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * Forecast confidence based on days until race
 */
export function getForecastConfidence(race, now = new Date()) {
    const days = daysUntilRace(race, now);
    if (days <= 0) return { label: 'Live conditions', level: 'high', days: 0 };
    if (days <= 3) return { label: 'High confidence', level: 'high', days };
    if (days <= 7) return { label: 'Moderate confidence', level: 'medium', days };
    if (days <= 14) return { label: 'Low confidence', level: 'low', days };
    return { label: 'Extended outlook', level: 'outlook', days };
}
