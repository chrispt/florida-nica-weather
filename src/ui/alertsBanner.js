/**
 * NWS Alerts Banner: issued alerts, drawn as solid blocks
 */

import { NWS_ALERT_LEVELS } from '../config/constants.js';
import { filterAlertsForRaceWindow } from '../api/nwsAlerts.js';
import { alertEndText } from '../utils/alertTime.js';

/**
 * Render NWS alert cards
 * @param {HTMLElement} container
 * @param {{alerts: Array, fetchedAt: Date}} alertsData
 * @param {object} [race] - selected event, to tell which alerts overlap its event hours
 */
export function renderAlertsBanner(container, alertsData, race = null) {
    if (!container) return;

    if (!alertsData || !alertsData.alerts || alertsData.alerts.length === 0) {
        container.innerHTML = '';
        return;
    }

    const inHours = new Set(race ? filterAlertsForRaceWindow(alertsData.alerts, race) : alertsData.alerts);

    const cards = alertsData.alerts.map(alert => {
        const severityClass = getSeverityClass(alert);
        // Colour follows the NICA level of the alert (NWS_ALERT_LEVELS). Unmapped alerts and
        // alerts outside event hours stay neutral.
        const outside = !inHours.has(alert);
        const level = (!outside && NWS_ALERT_LEVELS[alert.event]?.level) || 'none';

        return `
            <div class="alert-card alert-card--${severityClass} alert-card--lvl-${level}">
                <div class="alert-card__header">
                    <span class="alert-card__event">${escapeHtml(alert.event)}</span>
                    <span class="alert-card__severity">${escapeHtml(alert.severity)}</span>
                </div>
                ${outside ? '<div class="alert-card__outside">outside event hours</div>' : ''}
                <div class="alert-card__headline">${escapeHtml(alert.headline || '')}</div>
                <div class="alert-card__expires">${endLine(alert)}</div>
                <div class="alert-card__description hidden">${escapeHtml(alert.description || '').replace(/\n/g, '<br>')}</div>
                ${alert.instruction ? `<div class="alert-card__instruction hidden">${escapeHtml(alert.instruction).replace(/\n/g, '<br>')}</div>` : ''}
                <button type="button" class="alert-card__toggle">Show details</button>
            </div>`;
    }).join('');

    container.innerHTML = `<div class="alerts-banner">${cards}</div>`;

    // Wire up expand/collapse toggles
    container.querySelectorAll('.alert-card__toggle').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const card = btn.closest('.alert-card');
            const desc = card.querySelector('.alert-card__description');
            const instr = card.querySelector('.alert-card__instruction');

            const isHidden = desc.classList.contains('hidden');
            desc.classList.toggle('hidden');
            if (instr) instr.classList.toggle('hidden');
            btn.textContent = isHidden ? 'Hide details' : 'Show details';
        });
    });
}

function getSeverityClass(alert) {
    const event = (alert.event || '').toLowerCase();
    if (event.includes('warning')) return 'warning';
    if (event.includes('watch')) return 'watch';
    return 'advisory';
}

/** "Until: Sat 2:00 PM ET", "Expired: ...", or why the end time cannot be given. */
function endLine(alert) {
    const text = alertEndText(alert);
    const line = text.replace(/^(until|expired) /, '$1: ');
    return line.charAt(0).toUpperCase() + line.slice(1);
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
