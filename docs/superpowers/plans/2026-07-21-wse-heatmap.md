# WSE / Surge Heatmap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a client-side IDW interpolation heatmap layer that renders a continuous colour-mapped WSE or surge anomaly field across the map using live CO-OPS station values.

**Architecture:** A new self-contained `js/heatmap.js` IIFE module (`HeatmapModule`) owns a canvas overlay element, handles its own map-event listeners, and exposes `init()`, `setMode()`, and `redraw()`. `app.js` wires the two new checkboxes, calls `init()` at boot, and calls `redraw()` after every station update. The canvas sits absolutely over the Leaflet container with `pointer-events: none` so it never blocks map interaction.

**Tech Stack:** Vanilla JS, HTML5 Canvas 2D, Leaflet 1.9 (already loaded), no new dependencies.

## Global Constraints

- No new external dependencies — pure canvas + existing Leaflet map reference.
- Cell resolution: 4 px per sample cell (one IDW computation per 4×4 px block).
- Search radius: 5° (planar degrees, no haversine).
- IDW epsilon: `ε = 1e-6`.
- Alpha: 180/255 (~70% opacity) on all rendered pixels.
- Debounce: 150 ms for map `moveend`/`zoomend`/`resize` events.
- Minimum valid stations threshold: 5 (fewer → clear canvas + status note).
- Both heatmap toggles default to **unchecked** (off).
- Checking one toggle auto-unchecks the other (radio swap behaviour).
- Script load order in `index.html`: config.js → stations.js → modes.js → **heatmap.js** → app.js.

---

## File Map

| File | Action | Responsibility |
|---|---|---|
| `js/heatmap.js` | **Create** | IIFE module; canvas overlay; IDW algorithm; colour interpolation; `init/setMode/redraw` API |
| `js/config.js` | **Modify** | Add `surgeAnomalyScale` colour stops |
| `index.html` | **Modify** | Two new layer toggle rows; `#heatmap-legend` div; `<script>` tag for heatmap.js |
| `css/style.css` | **Modify** | Canvas overlay positioning; dynamic legend styles |
| `js/app.js` | **Modify** | Call `HeatmapModule.init()` at boot; call `HeatmapModule.redraw()` after station updates; wire two checkbox listeners; store `predWl` per station entry |

---

### Task 1: Add `surgeAnomalyScale` to config.js

**Files:**
- Modify: `js/config.js` (after existing `surgeColorScale`, ~line 122)

**Interfaces:**
- Produces: `CONFIG.surgeAnomalyScale` — an Array of `{ value: number, color: string }` objects used by `HeatmapModule.valueToColor()` in Task 2.

- [ ] **Step 1: Open `js/config.js` and locate the closing `};` of `CONFIG`**

  The last property in CONFIG is `regions` ending at line 145. We'll add `surgeAnomalyScale` before the closing `};`.

- [ ] **Step 2: Add `surgeAnomalyScale` inside CONFIG**

  In `js/config.js`, insert after the `surgeColorScale` block (after line 122's closing `],`):

  ```js
  /* --- Surge anomaly colour scale (diverging, obs − pred)
       Values in metres. Negative = below predicted tide.
  --- */
  surgeAnomalyScale: [
    { value: -2.0, color: '#2166ac' },
    { value: -0.5, color: '#92c5de' },
    { value:  0.0, color: '#f7f7f7' },
    { value:  0.5, color: '#f4a582' },
    { value:  2.0, color: '#d6604d' },
  ],
  ```

- [ ] **Step 3: Verify the file parses (no syntax error)**

  Open the browser dev console or run:
  ```bash
  node -e "const CONFIG = $(cat js/config.js | sed 's/const CONFIG/const x/'); console.log('ok')"
  ```
  Expected: `ok`

- [ ] **Step 4: Commit**

  ```bash
  git add js/config.js
  git commit -m "feat: add surgeAnomalyScale diverging colour scale to config"
  ```

---

### Task 2: Create `js/heatmap.js`

**Files:**
- Create: `js/heatmap.js`

**Interfaces:**
- Consumes: `CONFIG.surgeColorScale`, `CONFIG.surgeAnomalyScale` (from Task 1).
- Produces:
  - `HeatmapModule.init({ map, stationMarkers })` — wires canvas to Leaflet container; registers event listeners. `map` is the Leaflet map instance. `stationMarkers` is `Map<stationId, { marker, stn, wl, wlTime, predWl? }>`.
  - `HeatmapModule.setMode(mode)` — `mode` is `'wse' | 'surge' | null`. Redraws immediately.
  - `HeatmapModule.redraw()` — Repaints the canvas with current station data.

- [ ] **Step 1: Create `js/heatmap.js` with the full module skeleton**

  ```js
  /* ============================================================
     heatmap.js — IDW interpolation heatmap overlay
     Modes: 'wse' (WSE above MLLW) | 'surge' (obs − pred) | null
  ============================================================ */

  const HeatmapModule = (() => {

    const CELL_PX   = 4;
    const RADIUS_DEG = 5;
    const EPSILON    = 1e-6;
    const ALPHA      = 180;
    const MIN_STATIONS = 5;
    const DEBOUNCE_MS  = 150;

    let _map          = null;
    let _stationMarkers = null;
    let _canvas       = null;
    let _ctx          = null;
    let _mode         = null;
    let _debounceTimer = null;

    /* ---- colour helpers ---- */

    function hexToRgb(hex) {
      const n = parseInt(hex.replace('#', ''), 16);
      return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
    }

    function valueToColor(v, scale) {
      if (v <= scale[0].value) return hexToRgb(scale[0].color);
      if (v >= scale[scale.length - 1].value) return hexToRgb(scale[scale.length - 1].color);
      for (let i = 0; i < scale.length - 1; i++) {
        const lo = scale[i], hi = scale[i + 1];
        if (v >= lo.value && v <= hi.value) {
          const t = (v - lo.value) / (hi.value - lo.value);
          const cLo = hexToRgb(lo.color), cHi = hexToRgb(hi.color);
          return [
            Math.round(cLo[0] + t * (cHi[0] - cLo[0])),
            Math.round(cLo[1] + t * (cHi[1] - cLo[1])),
            Math.round(cLo[2] + t * (cHi[2] - cLo[2])),
          ];
        }
      }
      return hexToRgb(scale[scale.length - 1].color);
    }

    /* ---- canvas lifecycle ---- */

    function createCanvas() {
      const container = _map.getContainer();
      _canvas = document.createElement('canvas');
      _canvas.style.cssText = [
        'position:absolute',
        'top:0',
        'left:0',
        'pointer-events:none',
        'display:none',
        'z-index:400',
      ].join(';');
      container.appendChild(_canvas);
      _ctx = _canvas.getContext('2d');
    }

    function resizeCanvas() {
      const size = _map.getSize();
      _canvas.width  = size.x;
      _canvas.height = size.y;
    }

    /* ---- IDW draw ---- */

    function draw() {
      if (!_map || !_canvas || _mode === null) return;

      const scale = _mode === 'surge'
        ? CONFIG.surgeAnomalyScale
        : CONFIG.surgeColorScale;

      /* Collect stations with valid values for this mode */
      const stations = [];
      _stationMarkers.forEach(entry => {
        let val;
        if (_mode === 'surge') {
          if (entry.wl == null || isNaN(entry.wl)) return;
          if (entry.predWl == null || isNaN(entry.predWl)) return;
          val = entry.wl - entry.predWl;
        } else {
          if (entry.wl == null || isNaN(entry.wl)) return;
          val = entry.wl;
        }
        const ll = entry.marker.getLatLng();
        stations.push({ lat: ll.lat, lng: ll.lng, val });
      });

      if (stations.length < MIN_STATIONS) {
        _ctx.clearRect(0, 0, _canvas.width, _canvas.height);
        setHeatmapStatus('Insufficient station data');
        return;
      }
      setHeatmapStatus('');

      const w = _canvas.width;
      const h = _canvas.height;
      const cols = Math.ceil(w / CELL_PX);
      const rows = Math.ceil(h / CELL_PX);
      const imgData = _ctx.createImageData(w, h);
      const buf = imgData.data;

      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const cx = col * CELL_PX + CELL_PX / 2;
          const cy = row * CELL_PX + CELL_PX / 2;
          const ll = _map.containerPointToLatLng([cx, cy]);

          let sumW = 0, sumWV = 0;
          for (let s = 0; s < stations.length; s++) {
            const stn = stations[s];
            const dLat = ll.lat - stn.lat;
            const dLng = ll.lng - stn.lng;
            const d2 = dLat * dLat + dLng * dLng;
            if (d2 > RADIUS_DEG * RADIUS_DEG) continue;
            const w_s = 1 / (d2 + EPSILON);
            sumW  += w_s;
            sumWV += w_s * stn.val;
          }

          if (sumW === 0) continue;

          const value = sumWV / sumW;
          const [r, g, b] = valueToColor(value, scale);

          /* Fill every pixel in the CELL_PX × CELL_PX block */
          const x0 = col * CELL_PX;
          const y0 = row * CELL_PX;
          const x1 = Math.min(x0 + CELL_PX, w);
          const y1 = Math.min(y0 + CELL_PX, h);
          for (let py = y0; py < y1; py++) {
            for (let px = x0; px < x1; px++) {
              const idx = (py * w + px) * 4;
              buf[idx]     = r;
              buf[idx + 1] = g;
              buf[idx + 2] = b;
              buf[idx + 3] = ALPHA;
            }
          }
        }
      }

      _ctx.putImageData(imgData, 0, 0);
    }

    /* ---- status helper ---- */

    function setHeatmapStatus(msg) {
      const el = document.getElementById('status-heatmap');
      if (el) el.textContent = msg;
    }

    /* ---- debounced redraw ---- */

    function scheduleRedraw() {
      clearTimeout(_debounceTimer);
      _debounceTimer = setTimeout(() => {
        resizeCanvas();
        draw();
      }, DEBOUNCE_MS);
    }

    /* ---- public API ---- */

    function init({ map, stationMarkers }) {
      if (!map) return;
      _map = map;
      _stationMarkers = stationMarkers;
      createCanvas();
      resizeCanvas();
      _map.on('moveend zoomend resize', scheduleRedraw);
    }

    function setMode(mode) {
      _mode = mode;
      if (_canvas) {
        _canvas.style.display = mode === null ? 'none' : 'block';
      }
      if (mode !== null) {
        resizeCanvas();
        draw();
      } else {
        if (_ctx) _ctx.clearRect(0, 0, _canvas.width, _canvas.height);
        setHeatmapStatus('');
      }
    }

    function redraw() {
      if (_mode === null) return;
      resizeCanvas();
      draw();
    }

    return { init, setMode, redraw };

  })();
  ```

- [ ] **Step 2: Verify the file exists and is syntactically valid**

  ```bash
  node -e "eval(require('fs').readFileSync('js/heatmap.js','utf8').replace('const HeatmapModule','const x').replace('})();','})(); console.log(\"ok\")');"
  ```
  Expected: `ok`

- [ ] **Step 3: Commit**

  ```bash
  git add js/heatmap.js
  git commit -m "feat: add HeatmapModule with IDW canvas overlay (wse + surge modes)"
  ```

---

### Task 3: Add HTML toggles and legend block

**Files:**
- Modify: `index.html`

**Interfaces:**
- Consumes: nothing new; wires to `layer-wse-heatmap` and `layer-surge-heatmap` checkbox IDs referenced in Task 4.
- Produces:
  - Checkbox `id="layer-wse-heatmap"` (unchecked by default).
  - Checkbox `id="layer-surge-heatmap"` (unchecked by default).
  - Div `id="heatmap-legend"` (hidden by default) inside `#legend-section`.
  - `<script src="js/heatmap.js">` before `js/app.js`.

- [ ] **Step 1: Add two new layer toggle rows inside the Storm Surge group**

  In `index.html`, locate the `Water Level Stations` toggle (the `<label>` ending at line ~119). Insert after the closing `</label>` of that row:

  ```html
  <label class="layer-toggle">
    <input type="checkbox" id="layer-wse-heatmap" />
    <span class="toggle-track"></span>
    <span class="layer-name">WSE Heatmap</span>
    <span class="layer-source">CO-OPS</span>
  </label>
  <label class="layer-toggle">
    <input type="checkbox" id="layer-surge-heatmap" />
    <span class="toggle-track"></span>
    <span class="layer-name">Surge Heatmap</span>
    <span class="layer-source">CO-OPS</span>
  </label>
  ```

- [ ] **Step 2: Add `#heatmap-legend` div inside `#legend-section`**

  In `index.html`, locate the comment `<!-- Legend -->` block (line ~162). Inside `#legend-section`, after the existing `#station-legend` div (line ~181), append:

  ```html
  <div id="heatmap-legend" class="legend-symbols hidden" style="margin-top:8px">
    <div class="legend-title" id="heatmap-legend-title">WSE (m MLLW)</div>
    <div id="heatmap-gradient-bar" class="heatmap-gradient-bar"></div>
    <div class="legend-labels" id="heatmap-legend-labels"></div>
  </div>
  ```

- [ ] **Step 3: Add `<script src="js/heatmap.js">` before `js/app.js`**

  In `index.html`, locate the script block at lines 293–296:
  ```html
  <script src="js/config.js"></script>
  <script src="js/stations.js"></script>
  <script src="js/modes.js"></script>
  <script src="js/app.js"></script>
  ```

  Change it to:
  ```html
  <script src="js/config.js"></script>
  <script src="js/stations.js"></script>
  <script src="js/modes.js"></script>
  <script src="js/heatmap.js"></script>
  <script src="js/app.js"></script>
  ```

- [ ] **Step 4: Open the browser, confirm no JS errors and the two new toggles appear in the sidebar**

  Both toggles should appear in the Storm Surge section, unchecked. No console errors.

- [ ] **Step 5: Commit**

  ```bash
  git add index.html
  git commit -m "feat: add WSE/Surge heatmap toggles and legend block to sidebar"
  ```

---

### Task 4: Add canvas and legend styles to `css/style.css`

**Files:**
- Modify: `css/style.css`

**Interfaces:**
- Produces: styles for `#heatmap-legend`, `.heatmap-gradient-bar`, and the canvas overlay (the canvas is created dynamically in JS so we style via the inline `style` attribute set in Task 2 — no selector needed for the canvas itself).

- [ ] **Step 1: Append the new rules at the end of `css/style.css`**

  ```css
  /* ===========================
     Heatmap legend
  =========================== */
  #heatmap-legend {
    margin-top: 8px;
  }

  .heatmap-gradient-bar {
    height: 14px;
    border-radius: 3px;
    margin-bottom: 3px;
  }
  ```

- [ ] **Step 2: Verify the page still renders correctly**

  Reload the app. The sidebar should look unchanged (heatmap legend is hidden). No style regressions.

- [ ] **Step 3: Commit**

  ```bash
  git add css/style.css
  git commit -m "feat: add heatmap legend styles"
  ```

---

### Task 5: Wire heatmap into `app.js`

This task touches four places in `app.js`:
1. Store `predWl` in each station entry after `fetchTimeSeries` (inside `openStationPanel`).
2. Call `HeatmapModule.init()` at boot.
3. Call `HeatmapModule.redraw()` at the end of `updateStationLevels`.
4. Wire the two checkbox listeners with radio-swap logic and legend updates.

**Files:**
- Modify: `js/app.js`

**Interfaces:**
- Consumes: `HeatmapModule.init`, `HeatmapModule.setMode`, `HeatmapModule.redraw` (produced in Task 2).
- Consumes: checkbox IDs `layer-wse-heatmap`, `layer-surge-heatmap` (produced in Task 3).
- Consumes: `#heatmap-legend`, `#heatmap-gradient-bar`, `#heatmap-legend-title`, `#heatmap-legend-labels` (produced in Task 3).

#### Part A — store `predWl` in stationMarkers

- [ ] **Step 1: In `openStationPanel`, after the `cv-pred` current value block, store `predWl` on the entry**

  Locate the block in `app.js` that sets `cv-pred` (around line 289):

  ```js
  if (series.predictions.length) {
    const lastPred = series.predictions[series.predictions.length - 1];
    document.getElementById('cv-pred').textContent = isNaN(lastPred.v) ? '—' : lastPred.v.toFixed(2);
  ```

  Immediately after the `document.getElementById('cv-pred').textContent = ...` line (inside the `if (series.predictions.length)` block), add:

  ```js
  /* Store latest prediction for surge heatmap */
  const entryForPred = stationMarkers.get(stn.id);
  if (entryForPred && !isNaN(lastPred.v)) {
    entryForPred.predWl = lastPred.v;
  }
  ```

#### Part B — call `HeatmapModule.init()` at boot

- [ ] **Step 2: In the boot section (around line 588), add `HeatmapModule.init()` after `ModesModule.init()`**

  Locate:
  ```js
  ModesModule.init({ map, wmsLayers, peakSurgeLayer, inundationLayer, stationMarkers, setStatus, showLoading, updateStationLevels, stationCluster });
  setupAutoRefresh();
  ```

  Change to:
  ```js
  ModesModule.init({ map, wmsLayers, peakSurgeLayer, inundationLayer, stationMarkers, setStatus, showLoading, updateStationLevels, stationCluster });
  HeatmapModule.init({ map, stationMarkers });
  setupAutoRefresh();
  ```

#### Part C — call `HeatmapModule.redraw()` after station updates

- [ ] **Step 3: At the end of `updateStationLevels()`, after the `last-updated` timestamp block (around line 201), add `HeatmapModule.redraw()`**

  Locate:
  ```js
  document.getElementById('last-updated').textContent =
    latestTime ? `Data: ${latestTime} UTC` : '';
  ```

  After that line (still inside `updateStationLevels`), add:
  ```js
  HeatmapModule.redraw();
  ```

#### Part D — wire the two toggle checkboxes + legend

- [ ] **Step 4: Add a legend helper function and the two checkbox listeners**

  In `app.js`, add the following block after the existing layer toggle section (after the `surge-risk-cat` change listener block, around line 447):

  ```js
  /* Heatmap layer toggles (radio-swap behaviour) */
  function updateHeatmapLegend(mode) {
    const el = document.getElementById('heatmap-legend');
    const bar = document.getElementById('heatmap-gradient-bar');
    const title = document.getElementById('heatmap-legend-title');
    const labels = document.getElementById('heatmap-legend-labels');
    if (!el) return;
    if (mode === null) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    const scale = mode === 'surge' ? CONFIG.surgeAnomalyScale : CONFIG.surgeColorScale;
    const colors = scale.map(s => s.color).join(', ');
    bar.style.background = `linear-gradient(to right, ${colors})`;
    title.textContent = mode === 'surge' ? 'Surge Anomaly (m)' : 'WSE (m MLLW)';
    const lo = scale[0].value, hi = scale[scale.length - 1].value;
    labels.innerHTML = `<span>${lo >= 0 ? lo : lo.toFixed(1)}</span><span>${hi >= 0 ? hi : hi.toFixed(1)}+</span>`;
  }

  document.getElementById('layer-wse-heatmap')?.addEventListener('change', function () {
    if (this.checked) {
      document.getElementById('layer-surge-heatmap').checked = false;
      HeatmapModule.setMode('wse');
      updateHeatmapLegend('wse');
    } else {
      HeatmapModule.setMode(null);
      updateHeatmapLegend(null);
    }
  });

  document.getElementById('layer-surge-heatmap')?.addEventListener('change', function () {
    if (this.checked) {
      document.getElementById('layer-wse-heatmap').checked = false;
      HeatmapModule.setMode('surge');
      updateHeatmapLegend('surge');
    } else {
      HeatmapModule.setMode(null);
      updateHeatmapLegend(null);
    }
  });
  ```

- [ ] **Step 5: Open the browser**

  1. Enable WSE Heatmap toggle — a semi-transparent gradient should render over the map.
  2. Enable Surge Heatmap toggle — WSE toggle deselects; a diverging blue/red gradient renders.
  3. Uncheck the active toggle — canvas clears; legend hides.
  4. Pan and zoom — canvas redraws after 150 ms debounce.
  5. Open a station panel — watch the surge value appear in `cv-surge`; no JS errors.

- [ ] **Step 6: Check the "Insufficient data" edge case**

  In the browser console:
  ```js
  // Temporarily clear all station values
  stationMarkers.forEach(e => e.wl = null);
  HeatmapModule.redraw();
  ```
  Expected: canvas clears; `#status-heatmap` text appears if that element exists (currently there is none — the module's `setHeatmapStatus` targets `#status-heatmap` which does not exist yet; confirm the function no-ops gracefully with no console error).

- [ ] **Step 7: Commit**

  ```bash
  git add js/app.js
  git commit -m "feat: wire HeatmapModule into app boot, station updates, and toggle checkboxes"
  ```

---

### Task 6: Add `#status-heatmap` span to status bar

The `setHeatmapStatus()` helper in `heatmap.js` targets `#status-heatmap`. Without this element the function silently no-ops, which is acceptable, but adding the span makes the "Insufficient data" message visible.

**Files:**
- Modify: `index.html`

**Interfaces:**
- Consumes: `id="status-heatmap"` written by `HeatmapModule.setHeatmapStatus()` (Task 2).

- [ ] **Step 1: Add a new span to `#map-statusbar`**

  In `index.html`, locate:
  ```html
  <div id="map-statusbar">
    <span id="status-stations">Stations: loading…</span>
    <span id="status-stofs">Surge: ready</span>
    <span id="status-nhc">NHC: loading…</span>
  </div>
  ```

  Change to:
  ```html
  <div id="map-statusbar">
    <span id="status-stations">Stations: loading…</span>
    <span id="status-stofs">Surge: ready</span>
    <span id="status-nhc">NHC: loading…</span>
    <span id="status-heatmap"></span>
  </div>
  ```

- [ ] **Step 2: Verify status bar renders — the new span is empty and invisible until a heatmap mode activates with insufficient data**

- [ ] **Step 3: Commit**

  ```bash
  git add index.html
  git commit -m "feat: add status-heatmap span to map statusbar"
  ```

---

## Self-Review

### Spec coverage check

| Spec requirement | Covered by |
|---|---|
| Canvas overlay, pointer-events none | Task 2 `createCanvas()` |
| Sized to match map container | Task 2 `resizeCanvas()` |
| `moveend`, `zoomend` listeners, debounced 150 ms | Task 2 `scheduleRedraw` |
| `resize` event → resize then redraw | Task 2 `scheduleRedraw` (resize also fires `scheduleRedraw`) |
| `init(deps)`, `setMode(mode)`, `redraw()` API | Task 2 public API |
| 4 px cell resolution | Task 2 `CELL_PX = 4` |
| `ImageData` written once per frame | Task 2 `draw()` |
| `containerPointToLatLng` for pixel→LatLng | Task 2 `draw()` inner loop |
| 5° search radius | Task 2 `RADIUS_DEG = 5` |
| Planar distance, no haversine | Task 2 `d2 = dLat*dLat + dLng*dLng` |
| `w = 1 / (d² + ε)`, ε = 1e-6 | Task 2 `w_s = 1 / (d2 + EPSILON)` |
| Transparent if sumW === 0 | Task 2 `if (sumW === 0) continue` |
| <5 valid stations → clear + status note | Task 2 `if (stations.length < MIN_STATIONS)` |
| `surgeColorScale` for WSE mode | Task 2, consuming Task 1 config |
| `surgeAnomalyScale` for surge mode | Task 1 + Task 2 |
| Linear RGB interpolation | Task 2 `valueToColor` |
| Alpha 180/255 | Task 2 `ALPHA = 180` |
| WSE: use `entry.wl` | Task 2 `draw()` wse branch |
| Surge: `entry.wl - entry.predWl` | Task 2 `draw()` surge branch |
| `predWl` stored from `fetchTimeSeries` | Task 5 Part A |
| Two checkboxes, radio-swap | Task 3 (HTML) + Task 5 Part D |
| Both unchecked by default | Task 3 (no `checked` attribute) |
| Dynamic legend gradient from scale | Task 5 `updateHeatmapLegend` |
| Legend hidden when both off | Task 5 `updateHeatmapLegend(null)` |
| `canvas.display:none` when mode null | Task 2 `setMode(null)` |
| Guard: no-op if map not initialised | Task 2 `if (!map) return` in `init` |
| Script load order | Task 3 Step 3 |
| `#status-heatmap` for insufficient data message | Task 6 |

### Placeholder scan

No TBDs, no "implement later", no "add validation" — all steps contain actual code.

### Type consistency

- `valueToColor(v, scale)` defined in Task 2, used in Task 2 — consistent.
- `HeatmapModule.init({ map, stationMarkers })` defined in Task 2, called in Task 5 Part B — consistent.
- `HeatmapModule.setMode('wse' | 'surge' | null)` defined in Task 2, called in Task 5 Part D — consistent.
- `HeatmapModule.redraw()` defined in Task 2, called in Task 5 Parts C — consistent.
- `entry.predWl` written in Task 5 Part A (openStationPanel), read in Task 2 `draw()` — consistent.
- `#heatmap-legend`, `#heatmap-gradient-bar`, `#heatmap-legend-title`, `#heatmap-legend-labels` — created in Task 3, targeted in Task 5 — consistent.
- `#status-heatmap` — targeted in Task 2, created in Task 6 — function silently no-ops before Task 6 is applied (no error).
