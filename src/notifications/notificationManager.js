/**
 * Notification Manager — detects risk level transitions and sends browser notifications
 */

import { STORAGE_KEYS } from '../config/constants.js';
import store from '../state/store.js';

/**
 * Initialize notification preferences from localStorage
 * @returns {{enabled: boolean, transitions: string[]}}
 */
export function initNotifications() {
    const prefs = getNotificationPrefs();
    store.set('notificationPrefs', prefs);
    return prefs;
}

/**
 * Get notification preferences from localStorage
 */
export function getNotificationPrefs() {
    try {
        const stored = localStorage.getItem(STORAGE_KEYS.NOTIFICATION_PREFS);
        if (stored) {
            return JSON.parse(stored);
        }
    } catch (e) { /* ignore */ }
    return { enabled: false, transitions: ['toRed', 'toOrange', 'toYellow', 'toGreen'] };
}

/**
 * Save notification preferences to localStorage
 */
export function setNotificationPrefs(prefs) {
    try {
        localStorage.setItem(STORAGE_KEYS.NOTIFICATION_PREFS, JSON.stringify(prefs));
    } catch (e) { /* ignore */ }
    // Keep the store in step with what the bell saves; dispatch reads prefs from the store
    store.set('notificationPrefs', { ...prefs });
}

/**
 * Get previous risk levels from localStorage
 * @returns {Object} - { [raceId]: 'GREEN'|'YELLOW'|'ORANGE'|'RED' }
 */
export function getPreviousRiskLevels() {
    try {
        const stored = localStorage.getItem(STORAGE_KEYS.PREVIOUS_RISK_LEVELS);
        if (stored) return JSON.parse(stored);
    } catch (e) { /* ignore */ }
    return {};
}

/**
 * Save previous risk levels to localStorage
 */
export function savePreviousRiskLevels(levels) {
    try {
        localStorage.setItem(STORAGE_KEYS.PREVIOUS_RISK_LEVELS, JSON.stringify(levels));
    } catch (e) { /* ignore */ }
}

/**
 * Check for risk level transitions
 * @param {Object} riskData - { [raceId]: {level, ...} }
 * @param {Object} previousLevels - { [raceId]: 'GREEN'|'YELLOW'|'ORANGE'|'RED' }
 * @returns {Array<{raceId, raceName, from, to}>}
 */
export function checkForRiskTransitions(riskData, previousLevels) {
    const transitions = [];

    for (const [raceId, risk] of Object.entries(riskData)) {
        if (risk.forecastAvailable === false) continue;
        const prev = previousLevels[raceId];
        if (prev && prev !== risk.level) {
            transitions.push({
                raceId,
                from: prev,
                to: risk.level
            });
        }
    }

    return transitions;
}

/**
 * Send browser notification for a risk transition
 * @param {object} transition - { raceId, raceName, from, to }
 * @param {string} raceName
 */
export async function sendRiskNotification(transition, raceName) {
    if (!('Notification' in window)) return;

    if (Notification.permission === 'default') {
        await Notification.requestPermission();
    }

    if (Notification.permission !== 'granted') return;

    const levelEmoji = { GREEN: '\u2705', YELLOW: '\u26A0\uFE0F', ORANGE: '\uD83D\uDFE0', RED: '\uD83D\uDED1' };
    const icon = levelEmoji[transition.to] || '';

    new Notification(`${icon} ${raceName} — Risk Changed`, {
        body: `Risk level changed from ${transition.from} to ${transition.to}`,
        tag: `risk-${transition.raceId}`,
        requireInteraction: false
    });
}

/**
 * Check if a transition matches the user's notification preferences
 */
export function shouldNotify(transition, prefs) {
    if (!prefs.enabled) return false;

    const transType = `to${transition.to.charAt(0) + transition.to.slice(1).toLowerCase()}`;
    return prefs.transitions.includes(transType);
}

/**
 * Ops alert for a strike within 10 miles that starts or resets the 30-minute clock.
 * Sent only when the user has turned notifications on and the browser has granted
 * permission. Never prompts for permission itself.
 * Wording is an ops alert for league staff. The 30-minute wait and the reset on each new
 * strike are from NICA Inclement Weather Training.
 * @param {string} raceName
 * @param {{raceId: number|string, distanceMiles: number, clock: string, kind: 'start'|'reset'}} info
 */
export function sendLightningNotification(raceName, info) {
    const prefs = store.get('notificationPrefs');
    if (!prefs?.enabled) return false;
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;

    try {
        new Notification(`${raceName}: lightning within 10 mi`, {
            body: `Lightning ${info.distanceMiles} mi from venue at ${info.clock}. 30-min clock ${info.kind === 'reset' ? 'reset' : 'started'}.`,
            tag: `lightning-${info.raceId}`,
            renotify: true,
            requireInteraction: true
        });
        return true;
    } catch (e) {
        return false;
    }
}
