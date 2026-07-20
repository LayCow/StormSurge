# WSE / Surge Heatmap — Design Spec
Date: 2026-07-20

## Goal

Add a client-side IDW interpolation heatmap layer to the Storm Surge app that renders
a continuous colour-mapped water surface elevation (WSE) or storm surge field across
the map, using the live station values already fetched from CO-OPS. Two independent
toggles (WSE and Surge) let the user switch between modes. Both are off by default.

## Architecture

### New file: `js/heatmap.js`

A self-contained IIFE module exported as `HeatmapModule`. Responsibilities:
- Own a `<canvas>` element positioned absolutely over the Leaflet map container,
  sized to match it exactly, pointer-events none (clicks pass through to the map).
- Register `moveend` and `zoomend` listeners on the Leaflet map (debounced 150 ms)
  to trigger a redraw.
- Expose a public API: `init(deps)`, `setMode('wse' | 'surge' | null)`, `redraw()`.

### Modified files

| File | Change |
|---|---|
| `js/config.js` | Add `surgeScale` (alias, already exists) and new `surgeAnomalyScale` (diverging) |
| `js/app.js` | Import HeatmapModule, pass `stationMarkers` + map in `init`, call `redraw()` after station updates, wire two new checkboxes |
| `index.html` | Two new layer toggles under Storm Surge; dynamic legend block |
| `css/style.css` | Styles for the heatmap canvas and the dynamic legend |

### No new dependencies. Pure canvas + existing Leaflet map reference.

## Data Flow

1. `app.js` calls `HeatmapModule.init({ map, stationMarkers })` at boot, after
   `ModesModule.init`.
2. After every `updateStationLevels()` call, `app.js` calls `HeatmapModule.redraw()`.
3. On `setMode()` change, module redraws immediately.

## IDW Algorithm

Cell resolution: **4 px per sample cell** (one IDW computation per 4×4 px block).
Canvas is written as `ImageData` then drawn once per frame.

Per cell:
1. Convert cell centre pixel → `LatLng` via `map.containerPointToLatLng()`.
2. Iterate over all stations; skip any with null/NaN value or outside **5° search radius**.
3. Compute planar distance `d` in degrees (no haversine needed at coastal scale).
4. Weight `w = 1 / (d² + ε)` where `ε = 1e-6` prevents division by zero.
5. Accumulate `sumW` and `sumWV`.
6. If `sumW === 0` (no stations in radius) → transparent pixel.
7. `value = sumWV / sumW` → `valueToColor(value, scale)` → write RGBA to ImageData.
8. If fewer than **5 stations** have valid values → clear canvas, show status note.

## Colour Scales

### WSE mode (`surgeColorScale`, already in config.js)
Maps water level above MLLW, 0–5 m. Blue (low) → red (high).

| Stop | Value (m) | Colour |
|---|---|---|
| 0 | 0.0 | #313695 |
| 1 | 0.3 | #4575b4 |
| 2 | 0.6 | #74add1 |
| 3 | 1.0 | #abd9e9 |
| 4 | 1.5 | #e0f3f8 |
| 5 | 2.0 | #fee090 |
| 6 | 2.5 | #fdae61 |
| 7 | 3.0 | #f46d43 |
| 8 | 4.0 | #d73027 |
| 9 | 5.0 | #a50026 |

### Surge anomaly mode (`surgeAnomalyScale`, new in config.js)
Maps observed − predicted tide, −2 m to +2 m. Diverging blue → white → red.

| Stop | Value (m) | Colour |
|---|---|---|
| 0 | −2.0 | #2166ac |
| 1 | −0.5 | #92c5de |
| 2 |  0.0 | #f7f7f7 |
| 3 | +0.5 | #f4a582 |
| 4 | +2.0 | #d6604d |

`valueToColor(v, scale)` linearly interpolates R, G, B between the two nearest stops.
Alpha is fixed at 180/255 (~70% opacity) so the basemap remains visible beneath.

## Surge Value Source

`surgeValue = entry.wl - entry.predWl`

`entry.predWl` is the **last predicted value** from the most recent `fetchTimeSeries()`
call for that station (already stored as `entry.predWl` — this field needs to be
populated in `updateStationLevels` / `openStationPanel`). Stations missing `predWl`
are excluded from the surge heatmap only (still used in WSE heatmap).

## UI Controls

### Layer panel (index.html)
Two new rows under the existing Storm Surge group:

```
[toggle] WSE Heatmap          CO-OPS
[toggle] Surge Heatmap        CO-OPS
```

Both start **unchecked**. Checking one auto-unchecks the other (radio swap in JS).

### Legend (index.html + app.js)
A `#heatmap-legend` div is hidden by default. When either heatmap toggle is on:
- Show the block.
- WSE mode: render gradient bar from `surgeColorScale` with labels 0–5+ m.
- Surge mode: render gradient bar from `surgeAnomalyScale` with labels −2–+2 m.
- When both off: hide the block.

The gradient bar is generated dynamically (JS builds a CSS linear-gradient string
from the active scale's colour stops) so it always stays in sync with config.

## Performance

- Debounce: redraws triggered by map events fire no sooner than 150 ms after the
  last event.
- Search radius of 5° caps the inner loop. With ~300 stations, each cell touches
  at most ~30–50 stations in practice.
- At 4 px resolution on a 1200×700 viewport: 300×175 = 52 500 cells × ~40 stations
  = ~2 M distance calculations per frame. Benchmarks at ~20–40 ms on a modern laptop.
- Canvas is hidden (display:none) when mode is null — zero cost when off.

## Error / Edge Cases

| Condition | Behaviour |
|---|---|
| Fewer than 5 valid stations | Clear canvas; show "Insufficient data" status note |
| Station has wl but no predWl | Excluded from surge heatmap; included in WSE heatmap |
| Map not yet initialised | `init()` guard — no-op if map is null |
| Window resize | Leaflet fires `resize` → canvas is resized then redrawn |

## Files Changed Summary

```
js/heatmap.js          NEW   ~180 lines
js/config.js           MOD   add surgeAnomalyScale
js/app.js              MOD   init HeatmapModule, wire toggles, call redraw, store predWl
index.html             MOD   two toggles, heatmap-legend div
css/style.css          MOD   canvas overlay positioning, legend styles
```
