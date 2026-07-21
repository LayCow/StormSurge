/* ============================================================
   modes.js — Real-Time / Forecast / Historical mode strategies
   ============================================================ */

const ModesModule = (() => {

  let _deps = null;
  let _currentMode = 'realtime';
  let _activationSeq = 0;

  /* ----------------------------------------------------------
     Shared helpers
  ---------------------------------------------------------- */
  function fromInputDate(str) {
    /* "YYYY-MM-DD" → "YYYYMMDD 00:00" */
    return str.replace(/-/g, '') + ' 00:00';
  }

  function resetStationColors() {
    _deps.stationMarkers.forEach(entry => {
      entry.marker.setStyle({ fillColor: CONFIG.stationColorNoData });
    });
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
      const mySeq = ++_activationSeq;
      showDateBar(false);
      /* WMS: remove peak surge, restore NHC layers that are checked only */
      const { map, wmsLayers, peakSurgeLayer } = _deps;
      if (peakSurgeLayer && map.hasLayer(peakSurgeLayer)) map.removeLayer(peakSurgeLayer);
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

      /* Re-fetch live water levels */
      resetStationColors();
      _deps.showLoading(true);
      const stations = [..._deps.stationMarkers.values()].map(e => e.stn);
      await _deps.updateStationLevels(stations);
      if (_activationSeq !== mySeq) return;
      _deps.showLoading(false);
    },
    deactivate() {},
  };

  /* ----------------------------------------------------------
     Forecast mode
  ---------------------------------------------------------- */
  const forecastMode = {
    async activate() {
      const mySeq = ++_activationSeq;
      showDateBar(false);
      const { map, wmsLayers } = _deps;

      /* Add peak surge layer if checkbox is on */
      const { peakSurgeLayer } = _deps;
      const peakCb = document.getElementById('layer-peak-surge');
      if (peakSurgeLayer && (!peakCb || peakCb.checked) && !map.hasLayer(peakSurgeLayer)) {
        try { map.addLayer(peakSurgeLayer); _deps.setStatus('stofs', 'Surge: forecast active'); }
        catch { _deps.setStatus('stofs', 'Surge: unavailable'); }
      }

      /* Keep NHC layers on — respect checkbox state */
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

      /* Colour stations by first predicted value */
      resetStationColors();
      _deps.showLoading(true);
      const BATCH = 20;
      const entries = [..._deps.stationMarkers.entries()];
      for (let i = 0; i < entries.length; i += BATCH) {
        if (_activationSeq !== mySeq) break;
        await Promise.all(entries.slice(i, i + BATCH).map(async ([id, entry]) => {
          const preds = await StationsModule.fetchForecastPredictions(id);
          if (_activationSeq !== mySeq) return;
          const v = preds.length ? preds[0].v : null;
          entry.marker.setStyle({ fillColor: StationsModule.stationColor(v) });
        }));
      }
      _deps.showLoading(false);
    },
    deactivate() {
      const { map, peakSurgeLayer } = _deps;
      if (peakSurgeLayer && map.hasLayer(peakSurgeLayer)) map.removeLayer(peakSurgeLayer);
    },
  };

  /* ----------------------------------------------------------
     Historical mode
  ---------------------------------------------------------- */
  const historicalMode = {
    async activate() {
      const mySeq = ++_activationSeq;
      showDateBar(true);
      const { map, wmsLayers } = _deps;

      /* Remove all WMS layers */
      const { peakSurgeLayer } = _deps;
      Object.values(wmsLayers).forEach(l => { if (map.hasLayer(l)) map.removeLayer(l); });
      if (peakSurgeLayer && map.hasLayer(peakSurgeLayer)) map.removeLayer(peakSurgeLayer);

      /* Get date range */
      const range = getDateBarRange();
      if (!range) return;

      resetStationColors();
      _deps.showLoading(true);
      const BATCH = 20;
      const entries = [..._deps.stationMarkers.entries()];
      for (let i = 0; i < entries.length; i += BATCH) {
        if (_activationSeq !== mySeq) break;
        await Promise.all(entries.slice(i, i + BATCH).map(async ([id, entry]) => {
          const obs = await StationsModule.fetchHistoricalRange(id, range.begin, range.end);
          if (_activationSeq !== mySeq) return;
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
