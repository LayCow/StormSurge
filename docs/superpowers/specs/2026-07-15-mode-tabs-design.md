# Mode Tabs: Real-Time / Forecast / Historical

**Date:** 2026-07-15
**Status:** Approved

---

## Problem

The three header tabs (Real-Time, Forecast, Historical) currently only toggle a CSS `active` class. No data fetching or layer switching is triggered on click.

---

## Architecture

Four files are touched:

| File | Change |
|---|---|
| `js/modes.js` (new) | `ModesModule` — owns three mode strategy objects, each with `activate()` / `deactivate()`. Exposed as `ModesModule.init(deps)` and `ModesModule.switch(mode)` |
| `js/stations.js` | Two new fetch functions: `fetchForecastPredictions(id)` (next 7 days) and `fetchHistoricalRange(id, begin, end)` |
| `js/app.js` | Tab handler replaced: calls `ModesModule.switch(mode)`. Boot calls `ModesModule.init(...)` passing shared state (map, wmsLayers, stationMarkers, helpers) |
| `index.html` | Add hidden date-picker bar below header; add `<script src="js/modes.js">` before `app.js` |

`ModesModule.switch(mode)` calls `currentMode.deactivate()` then `newMode.activate()`. Shared state (map handle, WMS layer refs, station marker map) is injected once at `init()` time — modes don't reach into `app.js` globals.

---

## Data flow per mode

### Real-Time (current behaviour, minor additions)
- **Station dots:** `fetchLatestWaterLevel` (1h observed window), coloured by water level
- **Map layers:** tcTrack, tcCone, tcWarnings on by default; user toggles respected
- **Station panel chart:** 24h observed + tidal predictions (existing)
- **Record timestamp:** `#last-updated` in header shows timestamp of most-recent data record from CO-OPS (e.g. `Data: 2026-07-15 14:42 UTC`); station panel also shows per-station record time next to Water Level value
- **Auto-refresh:** every 6 min (existing)

### Forecast (new)
- **Station dots:** recoloured by last predicted value from `fetchForecastPredictions`
- **Map layers:** STOFS WMS layer (`surge_inundation:max_coastal_water_level`) added; NHC track/cone/warnings layers remain on
- **Station panel chart:** next 7 days of tidal predictions only (no observed line)
- **Auto-refresh:** none (forecast data updates 4×/day; manual refresh button sufficient)

### Historical (new)
- **Date bar:** slides in below header when tab is active; contains start date input, end date input, "Last Hurricane Season" preset button, and "Load" button
- **"Last Hurricane Season" preset:** fills Jun 1 – Nov 30 of the previous calendar year
- **Station dots:** recoloured by max observed water level over the selected date range
- **Map layers:** all WMS layers hidden (real-time only; meaningless for historical)
- **Station panel chart:** observed water level for the selected date range only
- **Auto-refresh:** none

---

## New API calls

All via existing `CONFIG.coops.apiBase`.

**`fetchForecastPredictions(stationId)`**
- `product=predictions`, `interval=h`, `begin_date=now`, `end_date=now+7days`
- Returns `[{ t, v }]`
- Used to colour station dots and populate the Forecast panel chart

**`fetchHistoricalRange(stationId, beginDate, endDate)`**
- `product=water_level`, `begin_date`, `end_date` (YYYYMMDD HH:MM format)
- Returns `[{ t, v }]`
- Used to colour station dots (by max value) and populate Historical panel chart

---

## Date bar UI (Historical)

```
[ Start date input ] [ End date input ] [ Last Hurricane Season ] [ Load ]
```

- Inputs are `<input type="date">`
- "Last Hurricane Season" button pre-fills start=`YYYY-06-01`, end=`YYYY-11-30` where YYYY = current year − 1
- "Load" triggers `ModesModule.switch('historical')` re-fetch with new dates
- **Validation before fetch:**
  - end < start → inline error: "End date must be after start date"
  - range > 365 days → inline error: "Range cannot exceed 1 year (CO-OPS API limit)"
- Date bar is hidden in Real-Time and Forecast modes

---

## Error handling

| Scenario | Behaviour |
|---|---|
| Historical date end < start | Inline error in date bar, fetch blocked |
| Historical range > 1 year | Inline error in date bar, fetch blocked |
| STOFS WMS layer unavailable | Silent render failure (Leaflet default); status bar shows "STOFS: unavailable" |
| Station fetch error (any mode) | Station dot stays grey (no-data colour) |
| Tab switch mid-load | In-flight fetches complete but results are discarded — each batch update captures the active mode name in a local variable at fetch start and compares to `ModesModule.currentMode` before applying colour/data changes |
| Refresh button | Re-fetches data for the active mode only (Real-Time: live levels; Forecast: predictions; Historical: re-runs current date range) |

---

## Record timestamp display (Real-Time)

- `#last-updated` (header right) updated to show: `Data: YYYY-MM-DD HH:MM UTC` from the `time` field of the most recently fetched station record
- Station panel: record timestamp displayed below the Water Level value card (e.g. `as of 14:42 UTC`)

---

## Files to create / modify

1. **Create** `js/modes.js`
2. **Modify** `js/stations.js` — add `fetchForecastPredictions`, `fetchHistoricalRange`
3. **Modify** `js/app.js` — replace tab handler, call `ModesModule.init(...)` at boot, update `#last-updated` to use record timestamp
4. **Modify** `index.html` — add date bar HTML, add `<script src="js/modes.js">`
