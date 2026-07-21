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
    if (_canvas.width === size.x && _canvas.height === size.y) return;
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
      setHeatmapStatus(_mode === 'surge'
        ? 'Surge heatmap: open station panels to load predictions'
        : 'Insufficient station data');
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
    if (_mode === null || !_canvas) return;
    resizeCanvas();
    draw();
  }

  return { init, setMode, redraw };

})();
