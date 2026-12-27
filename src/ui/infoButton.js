/**
 * Info button + popover for widget help text
 */

import { WIDGET_HELP } from '../config/widgetHelp.js';

/**
 * Returns an HTML string for an info button
 * @param {string} helpKey - Key from WIDGET_HELP
 * @returns {string} HTML string
 */
export function renderInfoButton(helpKey) {
    return `
        <span class="info-btn-wrapper">
            <button class="info-btn" data-help-key="${helpKey}" aria-label="What is this?" type="button">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <circle cx="8" cy="8" r="7" stroke="currentColor" stroke-width="1.5"/>
                    <text x="8" y="12" text-anchor="middle" fill="currentColor" font-size="10" font-weight="600" font-family="serif">i</text>
                </svg>
            </button>
        </span>`;
}

/**
 * Attach click handlers to all .info-btn elements within a container.
 * Only one popover can be open at a time. Click outside dismisses.
 * @param {HTMLElement} container
 */
export function setupInfoButtons(container) {
    const buttons = container.querySelectorAll('.info-btn');

    buttons.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();

            const key = btn.dataset.helpKey;
            const text = WIDGET_HELP[key];
            if (!text) return;

            // Close any existing popover
            const existing = document.querySelector('.info-popover');
            if (existing) {
                // If clicking the same button that has the open popover, just close it
                if (existing.previousElementSibling === btn || existing.dataset.helpKey === key) {
                    existing.remove();
                    return;
                }
                existing.remove();
            }

            // Create popover
            const popover = document.createElement('div');
            popover.className = 'info-popover';
            popover.dataset.helpKey = key;
            popover.textContent = text;
            popover.tabIndex = 0;

            // Append to body to escape stacking contexts, then keep it inside the screen
            const rect = btn.getBoundingClientRect();
            const margin = 8;
            popover.style.left = '0px';
            popover.style.top = '0px';
            document.body.appendChild(popover);

            const maxLeft = document.documentElement.clientWidth - popover.offsetWidth - margin;
            popover.style.left = `${Math.max(margin, Math.min(rect.left, maxLeft))}px`;

            // Open toward the side with room, and never taller than that room
            const below = window.innerHeight - rect.bottom - 4 - margin;
            const above = rect.top - 4 - margin;
            if (popover.offsetHeight > below && above > below) {
                popover.style.top = 'auto';
                popover.style.bottom = `${window.innerHeight - rect.top + 4}px`;
                popover.style.maxHeight = `${above}px`;
            } else {
                popover.style.top = `${rect.bottom + 4}px`;
                popover.style.maxHeight = `${Math.max(below, 0)}px`;
            }

            // Cleanup helper
            const cleanup = () => {
                popover.remove();
                document.removeEventListener('click', dismiss);
                window.removeEventListener('scroll', dismissOnScroll, true);
            };

            // Click outside to dismiss
            function dismiss(evt) {
                if (!popover.contains(evt.target) && evt.target !== btn) {
                    cleanup();
                }
            }

            // Dismiss when the page scrolls (anchor position becomes stale), but not when the
            // person scrolls the help text itself
            const dismissOnScroll = (evt) => {
                if (popover.contains(evt.target)) return;
                cleanup();
            };

            requestAnimationFrame(() => {
                document.addEventListener('click', dismiss);
                window.addEventListener('scroll', dismissOnScroll, true);
            });
        });
    });
}
