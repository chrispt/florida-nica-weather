/**
 * The pen: hand-drawn strokes as SVG markup strings.
 *
 * Rule for the whole page: pen strokes mean a forecast or a dashboard estimate, a flat solid
 * block means something issued or detected (an NWS alert during event hours, a detected strike).
 * A level mark is solid only when such an alert (NWS_ALERT_LEVELS) or strike (ORANGE) is itself
 * at or above the level shown, on the day that sets that level. A lesser issued item next to a
 * hatched mark is shown separately with its own solid swatch.
 *
 * Everything is seeded, so the same input always draws the same strokes and nothing flickers
 * on re-render. All strokes use currentColor, so CSS sets the colour.
 */

import {
    THUNDERSTORM_CODES, NWS_ALERT_LEVELS, WIND_THRESHOLDS
} from '../config/constants.js';

const SVG_ATTRS = 'aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"';
const WIDTHS = [1.1, 1.4, 1.7];

// Ink density of a level swatch or field. More ink means more weather.
export const LEVEL_DENSITY = { GREEN: 0.25, YELLOW: 0.45, ORANGE: 0.7, RED: 0.95 };

const LEVEL_RANK = { GREEN: 0, YELLOW: 1, ORANGE: 2, RED: 3 };
const STRIKE_TEXT = 'Lightning detected within 10 miles';

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** NWS alerts and detected strikes of one risk.days[] entry. Alerts with no NICA level are not listed. */
export function issuedItems(day) {
    const issued = [...new Set(day.alertEvents || [])]
        .filter(event => NWS_ALERT_LEVELS[event])
        .map(event => {
            const ended = !!day.endedAlerts?.includes(event);
            return { kind: 'alert', event, ended, level: NWS_ALERT_LEVELS[event].level, text: `NWS ${event}${ended ? ' (expired)' : ''}` };
        });
    // NICA matrix: detected lightning within 10 miles is ORANGE
    if (day.liveStrike) issued.push({ kind: 'strike', level: 'ORANGE', text: STRIKE_TEXT });
    return issued;
}

/** Solid or hatched for one risk.days[] entry, plus the issued items below the day's level. */
export function dayIssued(day) {
    if (!day || !day.level) return { solid: false, lesser: [] };
    const issued = issuedItems(day);
    const rank = LEVEL_RANK[day.level];
    const marks = issued.filter(i => LEVEL_RANK[i.level] >= rank);
    // A solid mark stands for the day's items, but one that rests only on ended alerts must
    // not hide an alert still in force
    const onlyEnded = marks.length > 0 && marks.every(i => i.ended);
    return {
        solid: marks.length > 0,
        lesser: issued.filter(i => LEVEL_RANK[i.level] < rank)
            .map(i => (onlyEnded && !i.ended ? { ...i, show: true } : i))
    };
}

/**
 * The same for an event's overall level, with solid judged on the day that sets it
 * (risk.worstDate). Items issued on the other scored days are listed too, with their day label.
 */
export function eventIssued(risk) {
    if (!risk) return { solid: false, lesser: [] };
    let day = risk.days?.find(d => d.date === risk.worstDate);
    // An alert on a day with no forecast yet raises the event level above every scored day
    const unscored = risk.nwsOverride && LEVEL_RANK[risk.level] > (LEVEL_RANK[day?.level] ?? -1);
    if (unscored) day = undefined;
    const { solid, lesser } = unscored ? { solid: true, lesser: [] } : dayIssued(day);

    const key = (item) => `${item.level}|${item.text}`;
    // A solid mark hides its own day's lesser items, so those must not stop another day listing them
    const shownForDay = day ? issuedItems(day).filter(i => !solid || LEVEL_RANK[i.level] >= LEVEL_RANK[day.level]) : [];
    const listed = new Set(shownForDay.map(key));
    // An undated "(expired)" would read as over while the same alert is in force on another
    // day, so it names its day
    lesser.forEach((item, n) => {
        if (item.ended && risk.inForceAlerts?.includes(item.event)) lesser[n] = { ...item, text: `${day.label}, ${item.text}` };
    });
    // A day with no forecast lists its alerts still in force, whatever the level mark rests on
    for (const other of risk.days || []) {
        if (other === day) continue;
        for (const item of issuedItems(other)) {
            if (!other.forecastAvailable && item.ended) continue;
            // A day with no forecast never stands in for another day, nor another day for it
            if (other.forecastAvailable && listed.has(key(item))) continue;
            if (other.forecastAvailable) listed.add(key(item));
            // The alert that a day with no forecast set the level with is named by the level text
            const named = unscored && !risk.overrideExpired && !other.forecastAvailable
                && item.event === risk.nwsOverrideEvent;
            lesser.push({ ...item, day: other.label, named });
        }
    }
    // One alert listed for two days names both
    lesser.forEach((item, n) => {
        if (!item.day && !item.ended && item.event && lesser.some(o => o.day && o.event === item.event)) {
            lesser[n] = { ...item, text: `${day.label}, ${item.text}` };
        }
    });
    return { solid, lesser };
}

/**
 * Issued items listed beside a level, each with a small solid swatch. A solid mark already
 * stands for its own day's items, so then only other days' items are listed. `showNamed` is
 * for a surface with no level text, which must list the alert that text would have named.
 */
export function renderIssuedNotes({ solid, lesser }, { showNamed = false } = {}) {
    const shown = (solid ? lesser.filter(item => item.day || item.show) : lesser)
        .filter(item => showNamed || !item.named);
    return shown.map(item => {
        const text = item.kind === 'strike' ? item.text.charAt(0).toLowerCase() + item.text.slice(1) : item.text;
        const day = item.day ? `${item.day}, ` : '';
        return `<span class="issued-note">${levelSwatch(item.level, { solid: true })}<span>${item.level}: ${escapeHtml(day + text)}</span></span>`;
    }).join('');
}

/**
 * A day to hand to describeDayHazard. When a detected strike is below the day's level, the
 * strike is not what drives that level, so the hazard text must name the forecast driver.
 */
export function hazardDay(day) {
    return day?.liveStrike && LEVEL_RANK[day.level] > LEVEL_RANK.ORANGE ? { ...day, liveStrike: false } : day;
}

// mulberry32
function prng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hashSeed(value) {
    const s = String(value);
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
}

const between = (rng, min, max) => min + rng() * (max - min);
const n = (v) => Math.round(v * 10) / 10;

/** One stroke: a curve whose middle drifts 0.5 to 2 px off the straight line. */
function stroke(rng, x0, y0, x1, y1) {
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    const drift = between(rng, 0.5, 2) * (rng() < 0.5 ? -1 : 1) * Math.min(1, len / 10);
    const t = between(rng, 0.35, 0.65);
    const cx = x0 + (x1 - x0) * t - ((y1 - y0) / len) * drift * 2;
    const cy = y0 + (y1 - y0) * t + ((x1 - x0) / len) * drift * 2;
    return `M${n(x0)} ${n(y0)}Q${n(cx)} ${n(cy)} ${n(x1)} ${n(y1)}`;
}

/** Smooth path through a list of points (used for scribbled loops). */
function smooth(points) {
    let d = `M${n(points[0][0])} ${n(points[0][1])}`;
    for (let i = 1; i < points.length - 1; i++) {
        const mx = (points[i][0] + points[i + 1][0]) / 2;
        const my = (points[i][1] + points[i + 1][1]) / 2;
        d += `Q${n(points[i][0])} ${n(points[i][1])} ${n(mx)} ${n(my)}`;
    }
    const last = points[points.length - 1];
    return `${d}L${n(last[0])} ${n(last[1])}`;
}

/** Merge strokes into one <path> per stroke width to keep the DOM small. */
function toPaths(groups) {
    return Object.entries(groups)
        .map(([width, list]) => `<path d="${list.join('')}" stroke-width="${width}"/>`)
        .join('');
}

function add(groups, width, d) {
    (groups[width] || (groups[width] = [])).push(d);
}

/**
 * Parallel-ish hatching filling a pixel box. The svg is drawn at the box's natural size, so
 * strokes are never stretched. The caller's container crops it (overflow hidden).
 */
export function hatch({ width, height, density = 0.5, angle = -58, seed = 1 }) {
    const rng = prng(hashSeed(`${seed}|${width}x${height}|${density}`));
    const gap = Math.max(4.5, Math.min(16, 14 - (density - 0.2) * (9 / 0.8)));
    const groups = {};
    const corners = [[0, 0], [width, 0], [0, height], [width, height]];
    const base = angle * Math.PI / 180;
    const nx = -Math.sin(base), ny = Math.cos(base);
    const offsets = corners.map(([x, y]) => x * nx + y * ny);
    const max = Math.max(...offsets);

    for (let t = Math.min(...offsets) + gap / 2; t < max; t += gap * between(rng, 0.75, 1.25)) {
        // Clip the line at offset t to the box
        const dx = Math.cos(base), dy = Math.sin(base);
        const px = nx * t, py = ny * t;
        let lo = -1e6, hi = 1e6;
        for (const [p, d, limit] of [[px, dx, width], [py, dy, height]]) {
            if (Math.abs(d) < 1e-6) continue;
            const a = (0 - p) / d, b = (limit - p) / d;
            lo = Math.max(lo, Math.min(a, b));
            hi = Math.min(hi, Math.max(a, b));
        }
        if (hi - lo < 2) continue;

        // Long lines are drawn as several strokes, the way a hand hatches a big area
        let s = lo - between(rng, 0, 2.5);
        while (s < hi - 2) {
            let len = between(rng, 70, 130) * between(rng, 0.88, 1.12);
            if (hi - (s + len) < 30) len = hi - s + between(rng, -1, 3);
            const tilt = between(rng, -4, 4) * Math.PI / 180;
            const mid = s + len / 2;
            const mx = px + dx * mid, my = py + dy * mid;
            const hx = Math.cos(base + tilt) * len / 2, hy = Math.sin(base + tilt) * len / 2;
            const w = WIDTHS[Math.floor(rng() * WIDTHS.length)];
            add(groups, w, stroke(rng, mx - hx, my - hy, mx + hx, my + hy));
            s += len - between(rng, 0, 6);
        }
    }

    return `<svg class="pen" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice" ${SVG_ATTRS}>${toPaths(groups)}</svg>`;
}

/** A dashed, slightly uneven rectangle, for areas where nothing is known yet. */
export function penOutline({ width = 300, height = 120, seed = 1 } = {}) {
    const rng = prng(hashSeed(`${seed}|outline`));
    const j = () => between(rng, -1.5, 1.5);
    const pad = 4;
    const pts = [[pad, pad], [width - pad, pad], [width - pad, height - pad], [pad, height - pad]]
        .map(([x, y]) => [x + j(), y + j()]);
    const d = pts.map((p, i) => {
        const q = pts[(i + 1) % 4];
        return stroke(rng, p[0], p[1], q[0], q[1]);
    }).join('');
    return `<svg class="pen-outline" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" ${SVG_ATTRS}><path d="${d}" stroke-width="1.5" stroke-dasharray="7 6" vector-effect="non-scaling-stroke"/></svg>`;
}

// --- Sky sketches ---

function sun(rng, groups, cx, cy, r) {
    const arc = (from, to) => {
        const pts = [];
        for (let i = 0; i <= 6; i++) {
            const a = from + (to - from) * i / 6;
            const rr = r + between(rng, -0.8, 0.8);
            pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
        }
        add(groups, 1.4, smooth(pts));
    };
    arc(0, Math.PI * 1.15);
    arc(Math.PI * 0.95, Math.PI * 2.1);
    const rays = 5 + Math.floor(rng() * 3);
    for (let i = 0; i < rays; i++) {
        const a = (i / rays) * Math.PI * 2 + between(rng, -0.2, 0.2);
        const r0 = r + 3, r1 = r + between(rng, 6, 9);
        add(groups, 1.1, stroke(rng, cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1));
    }
}

/** A loose looping scribble that reads as a cloud. */
function cloud(rng, groups, cx, cy, w, h) {
    const loops = 3;
    const steps = loops * 7;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const a = f * loops * Math.PI * 2;
        const swell = 0.55 + 0.45 * Math.sin(f * Math.PI);
        pts.push([
            cx - w / 2 + w * f + Math.sin(a) * (w / 7) + between(rng, -1, 1),
            cy - Math.cos(a) * (h / 2) * swell + between(rng, -1, 1)
        ]);
    }
    add(groups, 1.2, smooth(pts));
}

/** Two directions of hatching inside an ellipse: the dark body of a storm cloud. */
function crossHatch(rng, groups, cx, cy, rx, ry) {
    for (const angle of [-55, 40]) {
        const a = angle * Math.PI / 180;
        const dx = Math.cos(a), dy = Math.sin(a);
        for (let t = -rx; t <= rx; t += between(rng, 3, 4.5)) {
            const px = -dy * t, py = dx * t;
            const A = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
            const B = 2 * ((px * dx) / (rx * rx) + (py * dy) / (ry * ry));
            const C = (px * px) / (rx * rx) + (py * py) / (ry * ry) - 1;
            const disc = B * B - 4 * A * C;
            if (disc <= 0) continue;
            const s0 = (-B - Math.sqrt(disc)) / (2 * A), s1 = (-B + Math.sqrt(disc)) / (2 * A);
            add(groups, 1.1, stroke(rng, cx + px + dx * s0, cy + py + dy * s0, cx + px + dx * s1, cy + py + dy * s1));
        }
    }
}

function rain(rng, groups, precipProb, precipMm, windKmh) {
    const count = Math.max(4, Math.min(16, 4 + Math.round((precipProb || 0) / 8)));
    const slant = Math.min(40, windKmh || 0) * Math.PI / 180;
    const length = 8 + Math.min(10, precipMm || 0) * 1.1;
    for (let i = 0; i < count; i++) {
        const col = i % 6;
        const row = Math.floor(i / 6);
        const x = 10 + col * 6.4 + row * 3 + between(rng, -2, 2);
        const y = 37 + row * 10 + between(rng, -2, 3);
        const len = length * between(rng, 0.88, 1.12);
        add(groups, 1.2, stroke(rng, x, y, x - Math.sin(slant) * len, y + Math.cos(slant) * len));
    }
}

/** Three gusting lines with a hook, for a windy day. */
function wind(rng, groups) {
    for (let i = 0; i < 3; i++) {
        const y = 42 + i * 11 + between(rng, -1.5, 1.5);
        const x0 = between(rng, 2, 9), x1 = between(rng, 33, 39);
        add(groups, 1.4, stroke(rng, x0, y, x1, y));
        add(groups, 1.4, smooth([[x1, y], [x1 + 5, y - 1], [x1 + 4, y - 5], [x1, y - 4]]));
    }
}

/**
 * The sketch of one hour, as SVG inner markup (a <g>) in a 48 x 72 box.
 * A CAPE marker is typed by the caller, the sketch does not add one.
 */
export function skyHour({ code, precipProb = 0, precipMm = 0, windKmh = 0, wet = false, windy = false, seed = 1, w = 48, h = 72 }) {
    const rng = prng(hashSeed(`${seed}|${code}|${precipProb}|${precipMm}|${windKmh}`));
    const groups = {};
    let extra = '';

    if (code === 0 || code === 1) {
        sun(rng, groups, 24, 22, 8);
    } else if (code === 2) {
        sun(rng, groups, 29, 17, 7);
        cloud(rng, groups, 20, 30, 30, 13);
    } else if (code === 3 || code === 45 || code === 48) {
        cloud(rng, groups, 22, 17, 30, 12);
        cloud(rng, groups, 27, 32, 32, 13);
        if (code !== 3) {
            let fog = '';
            for (let i = 0; i < 3; i++) {
                const y = 46 + i * 8 + between(rng, -1.5, 1.5);
                fog += stroke(rng, between(rng, 2, 7), y, between(rng, 40, 46), y + between(rng, -1, 1));
            }
            extra = `<path d="${fog}" stroke-width="1.1" opacity="0.55"/>`;
        }
    } else if (THUNDERSTORM_CODES.includes(code)) {
        cloud(rng, groups, 24, 18, 36, 18);
        crossHatch(rng, groups, 24, 18, 16, 8);
        rain(rng, groups, precipProb, precipMm, windKmh);
        const j = () => between(rng, -1.5, 1.5);
        add(groups, 2.8, `M${n(27 + j())} ${n(29 + j())}L${n(20 + j())} ${n(45 + j())}L${n(28 + j())} ${n(45 + j())}L${n(20 + j())} ${n(65 + j())}`);
    } else if (code >= 51) {
        cloud(rng, groups, 24, 20, 36, 16);
        rain(rng, groups, precipProb, precipMm, windKmh);
    }

    // A daily summary can carry rain or wind that its single weather code does not show
    if (wet && !(code >= 51)) rain(rng, groups, precipProb, precipMm, windKmh);
    if (windy) wind(rng, groups);

    const scale = w === 48 && h === 72 ? '' : ` transform="scale(${n(w / 48)} ${n(h / 72)})"`;
    return `<g${scale}>${toPaths(groups)}${extra}</g>`;
}

// Measurable precipitation, 0.01 in. Dashboard choice for drawing only, not a risk threshold.
const MEASURABLE_PRECIP_MM = 0.254;

/** One hour (or one daily summary) as its own small svg. */
export function skyGlyph(hourLike, size = 40) {
    const code = hourLike.weatherCode;
    const sketch = skyHour({
        code,
        precipProb: hourLike.precipProbability ?? hourLike.precipProbMax ?? 0,
        precipMm: hourLike.precipitation ?? hourLike.precipSum ?? 0,
        windKmh: hourLike.windSpeed ?? hourLike.windMax ?? 0,
        // Daily summaries only (precipSum, windMax). Wind uses the NICA YELLOW wind speed.
        wet: hourLike.precipSum >= MEASURABLE_PRECIP_MM,
        windy: hourLike.windMax >= WIND_THRESHOLDS.ADVISORY_KMH,
        seed: hourLike.time ? new Date(hourLike.time).getTime() : hourLike.date || code
    });
    return `<svg class="sky-glyph" width="${size}" height="${Math.round(size * 70 / 48)}" viewBox="0 2 48 70" ${SVG_ATTRS}>${sketch}</svg>`;
}

/** The sky of one hour in the day strip: fills its column without distorting. */
export function skyCell(hour) {
    const sketch = skyHour({
        code: hour.weatherCode,
        precipProb: hour.precipProbability,
        precipMm: hour.precipitation,
        windKmh: hour.windSpeed,
        seed: hour.time.getTime()
    });
    return `<svg class="day__sky-svg" viewBox="0 0 48 72" preserveAspectRatio="xMidYMin meet" ${SVG_ATTRS}>${sketch}</svg>`;
}

/**
 * Small square swatch beside a typed level: hatched for a forecast, solid when issued or
 * detected. Tentative forecasts get lighter hatching.
 */
export function levelSwatch(level, { solid = false, tentative = false, seed = 1 } = {}) {
    const density = tentative ? 0.2 : (LEVEL_DENSITY[level] || 0.45) + 0.1;
    const fill = solid ? '' : hatch({ width: 20, height: 20, density, seed: `${seed}|${level}` });
    return `<span class="swatch swatch--${level}${solid ? ' swatch--solid' : ''}" aria-hidden="true">${fill}</span>`;
}
