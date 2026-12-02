/**
 * Application constants and configuration
 */

export const OPEN_METEO_BASE = 'https://api.open-meteo.com/v1/forecast';
export const OPEN_METEO_AQ_BASE = 'https://air-quality-api.open-meteo.com/v1/air-quality';

// NWS Alerts API
export const NWS_ALERTS_BASE = 'https://api.weather.gov/alerts/active';
export const NWS_USER_AGENT = '(FloridaNICAWeather, contact@floridamtb.org)';

// Overall-level scores used when something forces a level (an NWS alert or a live strike).
// 0-100 scores are dashboard constructs. These sit inside each level's band.
export const LEVEL_OVERRIDE_SCORES = { YELLOW: 40, ORANGE: 70, RED: 100 };

// NWS alert to NICA level. Source: NICA "Weather Reference & Assessment Process for NICA
// Coaches & Staff" matrix plus the NICA Thunderstorm, High Winds, Rainfall Accumulation and
// Heavy Rain fact sheets. A mapped alert raises the overall level to at least this level and
// never lowers it. It applies only when the alert overlaps event hours. Alerts not listed
// here (Heat Advisory, Special Weather Statement, tropical products) have no official
// mapping and are ignored by the scoring.
//   level:  the NICA level the alert maps to
//   hazard: which NICA_ACTIONS category supplies the action text
// Flash Flood Warning is RED in the fact sheets only "for a creek/river that flows in or
// near the trail system". The dashboard cannot check that, so every Flash Flood Warning
// during event hours is treated as RED.
export const NWS_ALERT_LEVELS = {
    'Tornado Warning':            { level: 'RED',    hazard: 'lightning' },
    'Severe Thunderstorm Warning': { level: 'ORANGE', hazard: 'lightning' },
    'Tornado Watch':              { level: 'ORANGE', hazard: 'lightning' },
    'Severe Thunderstorm Watch':  { level: 'YELLOW', hazard: 'lightning' },
    'Flash Flood Warning':        { level: 'RED',    hazard: 'heavyRain' },
    'Flash Flood Watch':          { level: 'YELLOW', hazard: 'heavyRain' },
    'High Wind Warning':          { level: 'RED',    hazard: 'wind' },
    'Wind Advisory':              { level: 'YELLOW', hazard: 'wind' }
};

// Hourly parameters including soil moisture for trail condition assessment
export const HOURLY_PARAMS = [
    'temperature_2m',
    'relative_humidity_2m',
    'precipitation',
    'precipitation_probability',
    'weather_code',
    'wind_speed_10m',
    'wind_direction_10m',
    'wind_gusts_10m',
    'soil_moisture_0_to_7cm',
    'soil_moisture_7_to_28cm',
    'apparent_temperature',
    'uv_index',
    'cape',
    'lifted_index'
].join(',');

// Daily summary parameters
export const DAILY_PARAMS = [
    'temperature_2m_max',
    'temperature_2m_min',
    'precipitation_sum',
    'precipitation_probability_max',
    'wind_speed_10m_max',
    'wind_gusts_10m_max',
    'weather_code'
].join(',');

// Refresh intervals (milliseconds)
// Open-Meteo hourly forecast covers today plus this many days total.
// Races that start beyond the window have no hourly data to score.
export const FORECAST_HORIZON_DAYS = 16;

export const REFRESH_INTERVAL_NORMAL = 15 * 60 * 1000;  // 15 minutes
export const REFRESH_INTERVAL_RACEDAY = 5 * 60 * 1000;  // 5 minutes

// Score bands for the four NICA levels (GREEN, YELLOW, ORANGE, RED). The levels are
// official. The 0-100 score and these band edges are dashboard constructs.
export const RISK_THRESHOLDS = {
    GREEN_MAX: 25,
    YELLOW_MAX: 50,
    ORANGE_MAX: 75
    // Above 75 = RED
};

// CAPE thresholds (J/kg) for thunderstorm potential.
// Dashboard estimate (heuristic). CAPE is not a NICA trigger. It is only a supporting
// signal for reaching YELLOW on forecast-only lightning.
export const CAPE_THRESHOLDS = {
    MODERATE: 1000,
    HIGH: 2000,
    EXTREME: 3500
};

// Forecast-only lightning (no detected strike, no NWS warning).
// NICA's matrix: YELLOW is "high confidence that a storm will affect the venue during a
// specific time". RED is "prolonged thunderstorms expected". ORANGE needs detected
// lightning or an NWS warning, so a forecast alone never reaches ORANGE.
// PROLONGED_HOURS is a dashboard heuristic: NICA does not define "prolonged". Thunderstorm
// weather codes (95/96/99) covering this many consecutive event hours on one day give RED.
export const FORECAST_LIGHTNING = {
    PROLONGED_HOURS: 3
};

// WBGT thresholds (°F). NOT NICA policy: NICA heat rules use the NWS Heat Index only.
// Legacy values kept for reference. Nothing in the UI displays WBGT.
export const WBGT_THRESHOLDS = {
    GREEN_MAX_F: 82,
    YELLOW_MAX_F: 87,
    ORANGE_MAX_F: 90
};

// Heat Index thresholds (F). Official: NICA matrix and Heat fact sheet (95 / 100 / 105).
export const HEAT_INDEX_THRESHOLDS = {
    GREEN_MAX_F: 95,
    YELLOW_MAX_F: 100,
    ORANGE_MAX_F: 105
};

// Heavy rain rate thresholds (mm/hr). Official: NICA Heavy Rain fact sheet.
// YELLOW starts at any forecast rate of 0.01 in/hr (0.254 mm/hr) or more, ORANGE above
// 0.20 in/hr, RED above 0.40 in/hr. The fact sheet's RED also says "prolonged in time";
// the dashboard cannot judge that and treats any forecast hour above 0.40 in/hr as RED.
export const HEAVY_RAIN_RATE_THRESHOLDS = {
    YELLOW_MIN_MM_HR: 0.254,  // 0.01 in/hr
    YELLOW_MAX_MM_HR: 5.08,   // 0.20 in/hr
    ORANGE_MAX_MM_HR: 10.16   // 0.40 in/hr
};

// Air Quality Index thresholds (US AQI). Official: NICA matrix and Air Quality fact sheet.
export const AQI_THRESHOLDS = {
    GREEN_MAX: 50,
    YELLOW_MAX: 100,
    ORANGE_MAX: 150
};

// Actions per category and risk level. Wording follows the NICA "Weather Reference &
// Assessment Process for NICA Coaches & Staff" matrix and fact sheets, the NICA "Inclement
// Weather Training" (lightning, heat scenario) and the Florida weather policy
// (floridamtb.org/weather-and-refund-policy). Where those documents give no action, the
// text defers to league staff. Sources per entry are noted inline.
export const NICA_ACTIONS = {
    // Heat: matrix and Heat fact sheet. ORANGE second line is Inclement Weather Training
    // Scenario 2. RED uses the fact sheet's more specific delay-then-cancel wording.
    heat: {
        GREEN: 'Heat index remains below 95F',
        YELLOW: 'Maximum activity time of 2 hours',
        ORANGE: 'Maximum activity time of 1 hour<br>Races may be modified to 50% of the originally planned distance (NICA Inclement Weather Training)',
        RED: 'Activity is delayed until the heat index drops below 105F. If the heat index is expected to stay above 105F for the whole activity, the activity is canceled'
    },
    // Lightning: matrix and Thunderstorm fact sheet. ORANGE is where NICA's stop-and-shelter
    // action lives (lightning within 10 miles, NWS Severe Thunderstorm Warning, Tornado Watch).
    lightning: {
        GREEN: 'No thunderstorms are expected',
        YELLOW: 'Communicate with your team to adjust as needed if lightning is detected',
        ORANGE: 'Trails are evacuated, attendees seek shelter',
        RED: 'Activity canceled at the discretion of leadership. After a tornado warning expires, event officials decide whether the event can continue'
    },
    // Wind: matrix and High Winds fact sheet.
    wind: {
        GREEN: 'No wind hazards',
        YELLOW: 'The activity continues. Course marshals monitor the trails for fallen trees or limbs',
        ORANGE: 'Activity paused and restarted when winds diminish. Trails are evacuated. Race officials decide whether to continue',
        RED: 'Activity is canceled'
    },
    // Heavy rain: matrix and Heavy Rain fact sheet. The matrix RED says "Activity is canceled
    // at the discretion of leadership". Florida policy overrides that for this league: "We do
    // not cancel because of rain, but we will cancel if the course is so wet that the land
    // managers feel we will cause excessive damage."
    heavyRain: {
        GREEN: 'No rain expected',
        YELLOW: 'Communicate with your team to adjust as needed if heavy rain is detected',
        ORANGE: 'Trails are evacuated. After the rain ends, the event director and course marshals survey the trails and decide whether the activity can continue',
        RED: 'Trails are evacuated. Florida policy: we do not cancel because of rain; league staff and land managers decide whether to continue'
    },
    // Air quality: matrix and Air Quality fact sheet. ORANGE cancels competitive activity,
    // so for a race it is effectively a cancellation.
    aqi: {
        GREEN: 'Air Quality Index is Good',
        YELLOW: 'Check in with individuals who have higher air quality sensitivity',
        ORANGE: 'Competitive activities are canceled, so a race is effectively canceled. Non-competitive activity duration and intensity reduced',
        RED: 'Activity is canceled for both competitive and non-competitive activities'
    },
    // Dashboard estimate. NICA has no numeric trail threshold: it defers to a venue rain
    // threshold set by the local trail manager, and Florida defers to land managers.
    // YELLOW is the matrix heads-up wording. ORANGE and RED are Florida policy wording.
    trailDamage: {
        GREEN: 'No rain accumulation concern',
        YELLOW: 'Communicate with your team to adjust as needed if rain accumulation is detected',
        ORANGE: 'League may use wet-weather course alterations',
        RED: 'Land manager trail check advised. Florida cancels only if land managers judge the course would be excessively damaged'
    }
};

// Nowcast proximity threshold — only fetch for races within this many days
export const NOWCAST_PROXIMITY_DAYS = 2;

// Weather code classifications
export const THUNDERSTORM_CODES = [95, 96, 99];
export const RAIN_CODES = [51, 53, 55, 61, 63, 65, 80, 81, 82];
export const HEAVY_RAIN_CODES = [65, 82];

// Trail condition thresholds. Dashboard estimate: NICA and Florida publish no numeric
// rainfall or soil moisture threshold (NICA defers to a venue rain threshold set by the
// local trail manager, Florida to land managers).
export const TRAIL_THRESHOLDS = {
    SOIL_MOISTURE_HIGH: 0.35,      // m³/m³ — saturated for Florida sandy soils
    SOIL_MOISTURE_CRITICAL: 0.45,
    RAIN_7DAY_HIGH_MM: 75,         // 7-day cumulative rain concern threshold
    RAIN_7DAY_CRITICAL_MM: 125,
    RAIN_INTENSITY_HIGH_MM: 10,    // Hourly rain intensity concern
};

// Wind thresholds (km/h, Open-Meteo default)
// Official: 25 mph (40 km/h) YELLOW and 35 mph (56 km/h) RED, from the NICA matrix. NICA
// does not say whether those are sustained speeds or gusts. The dashboard applies them to
// sustained wind.
// Dashboard estimate (heuristic, no NICA source): the gust thresholds below.
export const WIND_THRESHOLDS = {
    ADVISORY_KMH: 40,     // ~25 mph, official
    WARNING_KMH: 56,      // ~35 mph, official
    GUST_ADVISORY_KMH: 56,  // heuristic
    GUST_WARNING_KMH: 72    // ~45 mph, heuristic
};

// WMO weather code descriptions
export const WEATHER_CODES = {
    0: 'Clear sky',
    1: 'Mainly clear',
    2: 'Partly cloudy',
    3: 'Overcast',
    45: 'Foggy',
    48: 'Depositing rime fog',
    51: 'Light drizzle',
    53: 'Moderate drizzle',
    55: 'Dense drizzle',
    61: 'Slight rain',
    63: 'Moderate rain',
    65: 'Heavy rain',
    71: 'Slight snow',
    73: 'Moderate snow',
    75: 'Heavy snow',
    77: 'Snow grains',
    80: 'Slight rain showers',
    81: 'Moderate rain showers',
    82: 'Violent rain showers',
    85: 'Slight snow showers',
    86: 'Heavy snow showers',
    95: 'Thunderstorm',
    96: 'Thunderstorm w/ slight hail',
    99: 'Thunderstorm w/ heavy hail'
};

export const WEATHER_ICONS = {
    0: { icon: '\u2600\uFE0F', class: 'sunny' },
    1: { icon: '\uD83C\uDF24\uFE0F', class: 'sunny' },
    2: { icon: '\u26C5', class: 'cloudy' },
    3: { icon: '\u2601\uFE0F', class: 'cloudy' },
    45: { icon: '\uD83C\uDF2B\uFE0F', class: 'cloudy' },
    48: { icon: '\uD83C\uDF2B\uFE0F', class: 'cloudy' },
    51: { icon: '\uD83C\uDF27\uFE0F', class: 'rainy' },
    53: { icon: '\uD83C\uDF27\uFE0F', class: 'rainy' },
    55: { icon: '\uD83C\uDF27\uFE0F', class: 'rainy' },
    61: { icon: '\uD83C\uDF27\uFE0F', class: 'rainy' },
    63: { icon: '\uD83C\uDF27\uFE0F', class: 'rainy' },
    65: { icon: '\uD83C\uDF27\uFE0F', class: 'rainy' },
    80: { icon: '\uD83C\uDF26\uFE0F', class: 'rainy' },
    81: { icon: '\uD83C\uDF26\uFE0F', class: 'rainy' },
    82: { icon: '\uD83C\uDF26\uFE0F', class: 'rainy' },
    95: { icon: '\u26C8\uFE0F', class: 'stormy' },
    96: { icon: '\u26C8\uFE0F', class: 'stormy' },
    99: { icon: '\u26C8\uFE0F', class: 'stormy' }
};

// Wind direction labels
export const WIND_DIRECTIONS = [
    { min: 11.25, max: 33.75, label: 'NNE' },
    { min: 33.75, max: 56.25, label: 'NE' },
    { min: 56.25, max: 78.75, label: 'ENE' },
    { min: 78.75, max: 101.25, label: 'E' },
    { min: 101.25, max: 123.75, label: 'ESE' },
    { min: 123.75, max: 146.25, label: 'SE' },
    { min: 146.25, max: 168.75, label: 'SSE' },
    { min: 168.75, max: 191.25, label: 'S' },
    { min: 191.25, max: 213.75, label: 'SSW' },
    { min: 213.75, max: 236.25, label: 'SW' },
    { min: 236.25, max: 258.75, label: 'WSW' },
    { min: 258.75, max: 281.25, label: 'W' },
    { min: 281.25, max: 303.75, label: 'WNW' },
    { min: 303.75, max: 326.25, label: 'NW' },
    { min: 326.25, max: 348.75, label: 'NNW' }
];

// UV Index thresholds
export const UV_THRESHOLDS = [
    { max: 2, label: 'Low', color: 'var(--uv-low, #4ade80)' },
    { max: 5, label: 'Moderate', color: 'var(--uv-moderate, #facc15)' },
    { max: 7, label: 'High', color: 'var(--uv-high, #fb923c)' },
    { max: 10, label: 'Very High', color: 'var(--uv-very-high, #ef4444)' },
    { max: Infinity, label: 'Extreme', color: 'var(--uv-extreme, #a855f7)' }
];

// Lightning monitor configuration
export const LIGHTNING_MONITOR = {
    ACTIVATION_DAYS: 1,            // Connect WS from 1 day before the event through its last day
    DANGER_RADIUS_MILES: 10,       // NICA lightning distance (10 miles of the venue)
    WATCH_RADIUS_MILES: 30,        // Secondary approaching-storm ring
    NICA_CLEAR_MINUTES: 30,        // NICA Inclement Weather Training: wait after last strike
    STRIKE_TTL_MINUTES: 60,        // Age out all strikes after 60 min
    DANGER_STRIKE_TTL_MINUTES: 30, // Danger zone window
    COUNTDOWN_TICK_MS: 1000,       // 1s timer tick
};

// localStorage keys
export const STORAGE_KEYS = {
    TEMP_UNIT: 'nicaWeather_tempUnit',
    SPEED_UNIT: 'nicaWeather_speedUnit',
    NOTIFICATION_PREFS: 'nicaWeather_notifPrefs',
    PREVIOUS_RISK_LEVELS: 'nicaWeather_prevRiskLevels',
    EVENTS_VIEW: 'nicaWeather_eventsView',
    CLIMATE_NORMALS: 'nicaWeather_climateNormals_v1',
    RACE_DAY_MUTE: 'nicaWeather_raceDayMute',
    WEATHER_SNAPSHOT: 'nicaWeather_lastGoodSnapshot_v1'
};

// Race-day lightning panel. The 30-minute wait and the 10-mile radius are official
// (LIGHTNING_MONITOR above, NICA Inclement Weather Training). Everything below is a
// dashboard estimate, not NICA or Florida policy.
export const RACE_DAY_LIGHTNING = {
    // How long the "awaiting league decision" state stays visible after the last strike
    // within 10 miles before the panel returns to the calm state. Dashboard estimate.
    AWAIT_DISPLAY_MINUTES: 60,
    // Minimum gap between sound/notification alerts during a strike burst. Every new strike
    // still resets the clock on screen. Dashboard estimate.
    ALERT_MIN_GAP_SECONDS: 60,
    // How long the feed may be down (or still connecting) before the panel says it is
    // disconnected. Dashboard estimate.
    FEED_DISCONNECT_GRACE_SECONDS: 30,
    // Hours of upcoming event hours listed in the panel. Dashboard choice.
    NEXT_HOURS: 3
};

// Data staleness. All thresholds are dashboard estimates (not NICA or Florida policy).
export const DATA_STALENESS = {
    STALE_REFRESH_MULTIPLE: 2,          // stale once data is 2x the current refresh interval old
    VERY_STALE_EVENT_DAY_MINUTES: 60,   // very stale: over 60 min old on an event day
    VERY_STALE_OTHER_HOURS: 6,          // very stale: over 6 hours old otherwise
    SNAPSHOT_MAX_AGE_HOURS: 48          // a saved snapshot older than this is discarded
};
