/* ============================================================
   modes.js — Real-Time / Forecast / Historical mode strategies
   ============================================================ */

const ModesModule = (() => {

  let _deps = null;
  let _currentMode = 'realtime';
  let _stofsLayer = null;

  /* ----------------------------------------------------------
     Shared helpers
  ---------------------------------------------------------- */
  function formatDate(d) {
    const pad = n => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())} `
         + `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  }

  function toInputDate(d) {
    const pad = n => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  function fromInputDate(str) {
    /* "YYYY-MM-DD" → "YYYYMMDD 00:00" */
    return str.replace(/-/g, '') + ' 00:00';
  }

  function setStationColors(colorFn) {
    _deps.stationMarkers.forEach(entry => {
      const color = colorFn(entry);
      entry.marker.setStyle({ fillColor: color });
    });
  }

  function resetStationColors() {
    _deps.stationMarkers.forEach(entry => {
      entry.marker.setStyle({ fillColor: CONFIG.stationColorNoData });
    });
  }

  /* ----------------------------------------------------------
     STOFS WMS layer (Forecast only)
  ---------------------------------------------------------- */
  function getStofsLayer() {
    if (!_stofsLayer) {
      _stofsLayer = L.tileLayer.wms(CONFIG.nowcoast.url, {
        ...CONFIG.nowcoast.params,
        layers: CONFIG.stofs.layer,
      });
    }
    return _stofsLayer;
  }

  /* ----------------------------------------------------------
     Date bar helpers
  ---------------------------------------------------------- */
  function showDateBar(visible) {
    const bar = document.getElementById('date-bar');
    if (bar) bar.classList.toggle('hidden', !visible);
    document.body.classList.toggle('historical-mode', visible);
  }

  function getDateBarRange() {
    const startEl = document.getElementById('date-start');
    const endEl   = document.getElementById('date-end');
    const errEl   = document.getElementById('date-bar-error');
    errEl.textContent = '';

    const start = startEl.value;
    const end   = endEl.value;

    if (!start || !end) {
      errEl.textContent = 'Please select both start and end dates.';
      return null;
    }

    const startMs = new Date(start).getTime();
    const endMs   = new Date(end).getTime();

    if (endMs <= startMs) {
      errEl.textContent = 'End date must be after start date.';
      return null;
    }

    const days = (endMs - startMs) / (1000 * 60 * 60 * 24);
    if (days > 365) {
      errEl.textContent = 'Range cannot exceed 1 year (CO-OPS API limit).';
      return null;
    }

    return { begin: fromInputDate(start), end: fromInputDate(end) };
  }

  /* ----------------------------------------------------------
     Real-Time mode
  ---------------------------------------------------------- */
  const realtimeMode = {
    async activate() {
      showDateBar(false);
      /* WMS: remove STOFS, restore default NHC layers */
      const { map, wmsLayers } = _deps;
      if (_stofsLayer && map.hasLayer(_stofsLayer)) map.removeLayer(_stofsLayer);
      if (!map.hasLayer(wmsLayers.tcTrack))    map.addLayer(wmsLayers.tcTrack);
      if (!map.hasLayer(wmsLayers.tcCone))     map.addLayer(wmsLayers.tcCone);
      if (!map.hasLayer(wmsLayers.tcWarnings)) map.addLayer(wmsLayers.tcWarnings);

      /* Re-fetch live water levels */
      resetStationColors();
      _deps.showLoading(true);
      const stations = [..._deps.stationMarkers.values()].map(e => e.stn);
      await _deps.updateStationLevels(stations);
      _deps.showLoading(false);
    },
    deactivate() {},
  };

  /* ----------------------------------------------------------
     Forecast mode
  ---------------------------------------------------------- */
  const forecastMode = {
    async activate() {
      const modeAtStart = _currentMode;
      showDateBar(false);
      const { map, wmsLayers } = _deps;

      /* Add STOFS layer */
      const stofs = getStofsLayer();
      if (!map.hasLayer(stofs)) {
        try { map.addLayer(stofs); _deps.setStatus('stofs', 'STOFS: via WMS'); }
        catch { _deps.setStatus('stofs', 'STOFS: unavailable'); }
      }

      /* Keep NHC layers on */
      if (!map.hasLayer(wmsLayers.tcTrack))    map.addLayer(wmsLayers.tcTrack);
      if (!map.hasLayer(wmsLayers.tcCone))     map.addLayer(wmsLayers.tcCone);
      if (!map.hasLayer(wmsLayers.tcWarnings)) map.addLayer(wmsLayers.tcWarnings);

      /* Colour stations by first predicted value */
      resetStationColors();
      _deps.showLoading(true);
      const BATCH = 20;
      const entries = [..._deps.stationMarkers.entries()];
      for (let i = 0; i < entries.length; i += BATCH) {
        if (_currentMode !== modeAtStart) break;
        await Promise.all(entries.slice(i, i + BATCH).map(async ([id, entry]) => {
          const preds = await StationsModule.fetchForecastPredictions(id);
          if (_currentMode !== modeAtStart) return;
          const v = preds.length ? preds[0].v : null;
          entry.marker.setStyle({ fillColor: StationsModule.stationColor(v) });
        }));
      }
      _deps.showLoading(false);
    },
    deactivate() {
      const { map } = _deps;
      if (_stofsLayer && map.hasLayer(_stofsLayer)) map.removeLayer(_stofsLayer);
    },
  };

  /* ----------------------------------------------------------
     Historical mode
  ---------------------------------------------------------- */
  const historicalMode = {
    async activate() {
      const modeAtStart = _currentMode;
      showDateBar(true);
      const { map, wmsLayers } = _deps;

      /* Remove all WMS layers */
      Object.values(wmsLayers).forEach(l => { if (map.hasLayer(l)) map.removeLayer(l); });
      if (_stofsLayer && map.hasLayer(_stofsLayer)) map.removeLayer(_stofsLayer);

      /* Get date range */
      const range = getDateBarRange();
      if (!range) return;

      resetStationColors();
      _deps.showLoading(true);
      const BATCH = 20;
      const entries = [..._deps.stationMarkers.entries()];
      for (let i = 0; i < entries.length; i += BATCH) {
        if (_currentMode !== modeAtStart) break;
        await Promise.all(entries.slice(i, i + BATCH).map(async ([id, entry]) => {
          const obs = await StationsModule.fetchHistoricalRange(id, range.begin, range.end);
          if (_currentMode !== modeAtStart) return;
          const vals = obs.map(d => d.v).filter(v => !isNaN(v));
          const maxVal = vals.length ? Math.max(...vals) : null;
          entry.wl = maxVal;
          entry.marker.setStyle({ fillColor: StationsModule.stationColor(maxVal) });
        }));
      }
      _deps.showLoading(false);
    },
    deactivate() {
      /* Restore NHC layers that were on by default */
      const { map, wmsLayers } = _deps;
      const checkboxIds = ['layer-tc-track', 'layer-tc-cone', 'layer-tc-warnings'];
      checkboxIds.forEach(id => {
        const cb = document.getElementById(id);
        if (cb && cb.checked) {
          const key = id === 'layer-tc-track'    ? 'tcTrack'
                    : id === 'layer-tc-cone'     ? 'tcCone'
                    : 'tcWarnings';
          if (!map.hasLayer(wmsLayers[key])) map.addLayer(wmsLayers[key]);
        }
      });
    },
  };

  const MODES = { realtime: realtimeMode, forecast: forecastMode, historical: historicalMode };

  /* ----------------------------------------------------------
     Public API
  ---------------------------------------------------------- */
  function init(deps) {
    _deps = deps;

    /* Last Hurricane Season button */
    const btn = document.getElementById('btn-last-hurricane');
    if (btn) {
      btn.addEventListener('click', () => {
        const prevYear = new Date().getUTCFullYear() - 1;
        document.getElementById('date-start').value = `${prevYear}-06-01`;
        document.getElementById('date-end').value   = `${prevYear}-11-30`;
      });
    }

    /* Load button */
    const loadBtn = document.getElementById('btn-date-load');
    if (loadBtn) {
      loadBtn.addEventListener('click', () => {
        if (_currentMode === 'historical') historicalMode.activate();
      });
    }
  }

  async function switchMode(modeName) {
    if (!MODES[modeName]) return;
    const prev = MODES[_currentMode];
    if (prev && prev.deactivate) prev.deactivate();
    _currentMode = modeName;
    await MODES[modeName].activate();
  }

  function refresh() {
    if (MODES[_currentMode] && MODES[_currentMode].activate) {
      MODES[_currentMode].activate();
    }
  }

  return {
    init,
    switch: switchMode,
    get currentMode() { return _currentMode; },
    refresh,
  };

})();
