/**
 * Weather code helpers: WMO code descriptions and icons.
 */

import { WEATHER_CODES, WEATHER_ICONS } from './constants.js';

// WMO freezing drizzle and freezing rain codes, not listed in WEATHER_CODES
const FREEZING_CODES = {
    56: 'Light freezing drizzle',
    57: 'Dense freezing drizzle',
    66: 'Light freezing rain',
    67: 'Heavy freezing rain'
};

export function getWeatherDescription(code) {
    return WEATHER_CODES[code] || FREEZING_CODES[code] || 'Unknown';
}

export function getWeatherIcon(code) {
    return WEATHER_ICONS[code] || { icon: '\uD83C\uDF21\uFE0F', class: 'cloudy' };
}

/** One short word for narrow spaces such as the hour cells. */
export function getWeatherShort(code) {
    if (code === 0 || code === 1) return 'Clear';
    if (code === 2 || code === 3) return 'Cloudy';
    if (code === 45 || code === 48) return 'Fog';
    if (code === 56 || code === 57) return 'Frz drizzle';
    if (code === 66 || code === 67) return 'Frz rain';
    if (code >= 51 && code <= 55) return 'Drizzle';
    if (code >= 61 && code <= 65) return 'Rain';
    if (code >= 71 && code <= 77) return 'Snow';
    if (code >= 80 && code <= 82) return 'Showers';
    if (code === 85 || code === 86) return 'Snow';
    if (code >= 95) return 'Storm';
    return 'Unknown';
}
