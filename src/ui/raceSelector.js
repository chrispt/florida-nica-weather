/**
 * Race Selector: compact dropdown above the event name for quick race switching
 */

import { RACES } from '../config/raceSchedule.js';
import { getRaceStatus, daysUntilRace } from '../utils/dateUtils.js';
import store from '../state/store.js';
import { isWeatherUnknown, lightningNote, unscoredStrikeItems, strikeHeadline } from './loadStatus.js';

export function renderRaceSelector(container, onSelect) {
    const activeId = store.get('activeRaceId');
    const riskData = store.get('riskData') || {};

    const upcoming = RACES.filter(r => getRaceStatus(r) !== 'past');
    const past = RACES.filter(r => getRaceStatus(r) === 'past');

    const optionHtml = (race) => {
        const risk = riskData[race.id];
        const strikes = store.get('lightningStrikes');
        const badge = strikeHeadline(race, risk, strikes) ? '[ORANGE]'
            : risk && (risk.forecastAvailable !== false || risk.nwsOverride) ? `[${risk.level}]`
            : isWeatherUnknown(race, store.get('weatherData'), store.get('loadFinished')) ? '[status unknown]' : '';
        const selected = race.id === activeId ? 'selected' : '';
        // Races are numbered within the season; adventure days sit outside
        // that count and are prefixed so they read differently in the list.
        const prefix = race.eventType === 'race' ? `#${race.raceNumber}` : 'AD';
        const note = [
            unscoredStrikeItems(race, risk, strikes).length ? 'lightning within 10 miles' : '',
            lightningNote(race, activeId, strikes)
        ].filter(Boolean).join(' · ');
        // The note leads: a closed selector on a phone cuts off the end of the line
        const lead = note ? `${note.charAt(0).toUpperCase()}${note.slice(1)} · ` : '';
        return `<option value="${race.id}" ${selected}>${lead}${prefix} ${race.name} ${badge}</option>`;
    };

    container.innerHTML = `
        <div class="race-selector">
            <label class="race-selector__label" for="race-select">Change event</label>
            <select class="race-selector__select" id="race-select">
                ${upcoming.length > 0 ? `<optgroup label="Upcoming">${upcoming.map(optionHtml).join('')}</optgroup>` : ''}
                ${past.length > 0 ? `<optgroup label="Completed">${past.map(optionHtml).join('')}</optgroup>` : ''}
            </select>
        </div>`;

    const select = container.querySelector('#race-select');
    select.addEventListener('change', () => {
        const raceId = parseInt(select.value, 10);
        if (onSelect) onSelect(raceId);
    });
}
