/**
 * Theme control: Light | Dark | System, a segmented control like the units control.
 * System is the default and follows the device setting (prefers-color-scheme), also when
 * that setting changes while the page is open. The choice persists to localStorage.
 */

const STORAGE_KEY = 'nica-theme';
const CHOICES = [
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
    { value: 'system', label: 'System' }
];
// Page ground per theme (--color-bg in variables.css), for the browser chrome colour
const GROUND = { dark: '#0f1211', light: '#e9e7e0' };

let deviceQuery = null;

// The choice for this visit. Storage is only where it starts, so it holds when storage is blocked.
let currentChoice = null;

/** The current choice. A saved value other than light or dark (old "auto" too) means System. */
function getChoice() {
    if (currentChoice) return currentChoice;
    let stored = null;
    try { stored = localStorage.getItem(STORAGE_KEY); } catch { /* storage blocked */ }
    currentChoice = stored === 'dark' || stored === 'light' ? stored : 'system';
    return currentChoice;
}

function deviceTheme() {
    return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/**
 * Light and Dark set data-theme. System removes it, so the prefers-color-scheme rule in
 * variables.css decides and keeps following the device with no script involved.
 */
function applyChoice(choice) {
    const root = document.documentElement;
    if (choice === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', choice);

    const resolved = choice === 'system' ? deviceTheme() : choice;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', GROUND[resolved]);
}

/**
 * Initialize theme from the saved choice, System when there is none
 */
export function initTheme() {
    applyChoice(getChoice());

    // Keep the browser chrome colour in step when the device setting changes under System
    if (!deviceQuery && window.matchMedia) {
        deviceQuery = window.matchMedia('(prefers-color-scheme: light)');
        const onChange = () => applyChoice(getChoice());
        if (deviceQuery.addEventListener) deviceQuery.addEventListener('change', onChange);
        else deviceQuery.addListener?.(onChange);
    }
}

/**
 * Render the theme control in the tools row
 */
export function renderThemeToggle(container) {
    if (!container) return;

    const choice = getChoice();

    container.innerHTML = `
        <div class="unit-toggle theme-choice" role="group" aria-label="Theme">
            <span class="unit-toggle__label">Theme</span>
            ${CHOICES.map(({ value, label }) => `
            <button type="button" aria-pressed="${value === choice}" class="unit-toggle__btn ${value === choice ? 'unit-toggle__btn--active' : ''}" data-theme-choice="${value}"${value === 'system' ? ' title="Follow the device setting"' : ''}>${label}</button>`).join('')}
        </div>`;

    container.querySelectorAll('[data-theme-choice]').forEach(btn => {
        btn.addEventListener('click', () => {
            const next = btn.dataset.themeChoice;
            currentChoice = next;
            try {
                if (next === 'system') localStorage.removeItem(STORAGE_KEY);
                else localStorage.setItem(STORAGE_KEY, next);
            } catch { /* storage blocked: the choice still applies for this visit */ }
            applyChoice(next);
            renderThemeToggle(container);
            // Re-rendering replaces the buttons, so put focus back on the chosen one
            container.querySelector(`[data-theme-choice="${next}"]`)?.focus();
        });
    });
}
