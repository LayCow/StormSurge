/* ============================================================
   app.js — main application logic
   ============================================================ */

(async () => {

  /* --------------------------------------------------------
     1. Initialize map (OSM basemap)
  -------------------------------------------------------- */
  const map = L.map('map', {
    center: CONFIG.map.center,
    zoom:   CONFIG.map.zoom,
    minZoom: CONFIG.map.minZoom,
    maxZoom: CONFIG.map.maxZoom,
    zoomControl: true,
    attributionControl: true,
  });

  L.tileLayer(CONFIG.basemap.url, {
    attribution: CONFIG.basemap.attribution,
    maxZoom:     CONFIG.basemap.maxZoom,
    subdomains:  CONFIG.basemap.subdomains,
  }).addTo(map);

  /* Bathymetry layer (GEBCO 2022 data via Esri Ocean Base XYZ tiles).
     Sits above OSM basemap, below all WMS overlays and station markers.
     Not added to map by default; toggled via sidebar checkbox. */
  const gebcoLayer = L.tileLayer(CONFIG.gebco.url, {
    attribution: CONFIG.gebco.attribution,
    maxZoom:     CONFIG.gebco.maxZoom,
    opacity:     CONFIG.gebco.opacity,
  });

  /* --------------------------------------------------------
     2. nowCOAST WMS layer factory
  -------------------------------------------------------- */
  function makeWmsLayer(layerName) {
    return L.tileLayer.wms(CONFIG.nowcoast.url, {
      ...CONFIG.nowcoast.params,
      layers: layerName,
    });
  }

  /* --------------------------------------------------------
     3. Create WMS layers (not added until checkbox toggled)
  -------------------------------------------------------- */
  const wmsLayers = {
    tcTrack:    makeWmsLayer(CONFIG.nowcoast.layers.tcTrack),
    tcCone:     makeWmsLayer(CONFIG.nowcoast.layers.tcCone),
    tcWind:     makeWmsLayer(CONFIG.nowcoast.layers.tcWind),
    tcWarnings: makeWmsLayer(CONFIG.nowcoast.layers.tcWarnings),
    radar:      makeWmsLayer(CONFIG.nowcoast.layers.radar),
  };

  /* Add layers that start checked */
  wmsLayers.tcTrack.addTo(map);
  wmsLayers.tcCone.addTo(map);
  wmsLayers.tcWarnings.addTo(map);

  /* --------------------------------------------------------
     3b. Surge WMS layers
  -------------------------------------------------------- */
  const wmsOpts = { service: 'WMS', version: '1.1.1', request: 'GetMap',
                    styles: '', format: 'image/png', transparent: true,
                    srs: 'EPSG:3857' };

  /* Real-time: NHC peak surge inundation (active storms only, Forecast mode) */
  const peakSurgeLayer = L.tileLayer.wms(CONFIG.surgeWms.peakSurgeUrl, {
    ...wmsOpts,
    layers:  CONFIG.surgeWms.peakSurgeLayer,
    opacity: 0.75,
  });

  /* NHC Potential Storm Surge Flooding Map — colour-filled area raster.
     Active storms only; returns blank tiles when no advisory is current.
     Colours: blue >1ft, yellow >3ft, orange >6ft, red >9ft above ground. */
  const inundationLayer = L.tileLayer.wms(CONFIG.surgeWms.inundationUrl, {
    service:     'WMS',
    version:     '1.1.1',
    request:     'GetMap',
    styles:      '',
    format:      'image/png',
    transparent: true,
    srs:         'EPSG:3857',
    layers:      CONFIG.surgeWms.inundationLayer,
    opacity:     0.75,
  });

  /* Static: surge risk raster — default Cat 3 */
  let _surgeRiskCat = 'cat3';
  const surgeRiskLayer = L.tileLayer.wms(CONFIG.surgeWms.surgeRiskUrl, {
    ...wmsOpts,
    layers:  CONFIG.surgeWms.surgeRiskLayers[_surgeRiskCat],
    opacity: 0.55,
  });

  /* --------------------------------------------------------
     4. Station marker layer
  -------------------------------------------------------- */
  const stationCluster = L.markerClusterGroup({
    maxClusterRadius: 40,
    spiderfyOnMaxZoom: true,
    showCoverageOnHover: false,
    zoomToBoundsOnClick: true,
    iconCreateFunction(cluster) {
      const count = cluster.getChildCount();
      return L.divIcon({
        html: `<div class="cluster-icon">${count}</div>`,
        className: '',
        iconSize: [32, 32],
      });
    },
  });
  stationCluster.addTo(map);

  /* Inject cluster icon style */
  const clusterStyle = document.createElement('style');
  clusterStyle.textContent = `
    .cluster-icon {
      width: 32px; height: 32px;
      background: #1e4976cc;
      border: 2px solid #4fc3f7;
      border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      font-size: 11px; font-weight: 700; color: #4fc3f7;
    }
  `;
  document.head.appendChild(clusterStyle);

  /* --------------------------------------------------------
     5. Load stations
  -------------------------------------------------------- */
  const stationMarkers = new Map(); // stationId → { marker, data }

  async function loadStations() {
    setStatus('stations', 'loading…');
    showLoading(true);

    let stations;
    try {
      stations = await StationsModule.fetchStationList();
    } catch (e) {
      setStatus('stations', 'error');
      showLoading(false);
      return;
    }

    /* Render markers immediately with grey dots, then update with live data */
    stationCluster.clearLayers();
    stationMarkers.clear();

    stations.forEach(stn => {
      const lat = parseFloat(stn.lat);
      const lng = parseFloat(stn.lng);
      if (isNaN(lat) || isNaN(lng)) return;

      const marker = L.circleMarker([lat, lng], {
        radius: 6,
        color: '#1a2030',
        weight: 1.5,
        fillColor: CONFIG.stationColorNoData,
        fillOpacity: 0.85,
      });

      marker.bindPopup(() => buildPopupContent(stn, null), { maxWidth: 240 });
      marker.on('click', () => openStationPanel(stn));

      stationCluster.addLayer(marker);
      stationMarkers.set(stn.id, { marker, stn, wl: null });
    });

    setStatus('stations', `${stations.length} stations`);
    showLoading(false);

    /* Now fetch live water levels in batches */
    await updateStationLevels(stations);
  }

  async function updateStationLevels(stations) {
    /* Batch requests to avoid hammering the API */
    const BATCH = 20;
    let updated = 0;

    for (let i = 0; i < stations.length; i += BATCH) {
      const batch = stations.slice(i, i + BATCH);
      await Promise.all(batch.map(async stn => {
        const result = await StationsModule.fetchLatestWaterLevel(stn.id);
        const entry = stationMarkers.get(stn.id);
        if (!entry) return;
        const wl = result ? result.value : null;
        entry.wl = wl;
        entry.wlTime = result ? result.time : null;
        const color = StationsModule.stationColor(wl);
        entry.marker.setStyle({ fillColor: color });
        updated++;
      }));
      setStatus('stations', `${updated}/${stations.length} stations`);
    }

    setStatus('stations', `${updated} stations`);
    /* Update timestamp */
    /* Find most recent record timestamp across all stations */
    let latestTime = null;
    stationMarkers.forEach(entry => {
      if (entry.wlTime && (!latestTime || entry.wlTime > latestTime)) {
        latestTime = entry.wlTime;
      }
    });
    document.getElementById('last-updated').textContent =
      latestTime ? `Data: ${latestTime} UTC` : '';
    HeatmapModule.redraw();
  }

  /* --------------------------------------------------------
     6. Station popup
  -------------------------------------------------------- */
  function buildPopupContent(stn, wl) {
    const wlStr = (wl !== null && !isNaN(wl)) ? wl.toFixed(2) + ' m' : 'No data';
    return `
      <div class="popup-station-name">${stn.name}</div>
      <div class="popup-row"><span>ID</span><span class="val">${stn.id}</span></div>
      <div class="popup-row"><span>State</span><span class="val">${stn.state || '—'}</span></div>
      <div class="popup-row"><span>Water Level</span><span class="val">${wlStr}</span></div>
      <button class="popup-btn" onclick="window._openStation('${stn.id}')">View Time Series ↗</button>
    `;
  }

  /* Global hook for popup button */
  window._openStation = (id) => {
    const entry = stationMarkers.get(id);
    if (entry) openStationPanel(entry.stn);
  };

  /* --------------------------------------------------------
     7. Station right panel (time series chart)
  -------------------------------------------------------- */
  let chart = null;

  async function openStationPanel(stn) {
    const panel = document.getElementById('sidebar-right');
    panel.classList.remove('closed');
    panel.classList.add('open');

    document.getElementById('station-panel-name').textContent = stn.name;
    document.getElementById('station-panel-id').textContent = `ID: ${stn.id}`;
    document.getElementById('station-panel-state').textContent = stn.state || '';
    document.getElementById('station-panel-datum').textContent = `Datum: ${CONFIG.coops.datum}`;
    document.getElementById('station-coops-link').href =
      `https://tidesandcurrents.noaa.gov/stationhome.html?id=${stn.id}`;

    /* Reset values */
    ['cv-wl', 'cv-pred', 'cv-surge'].forEach(id => {
      document.getElementById(id).textContent = '…';
    });

    /* Destroy previous chart */
    if (chart) { chart.destroy(); chart = null; }

    /* Fetch time series */
    let series;
    try {
      const mode = (typeof ModesModule !== 'undefined') ? ModesModule.currentMode : 'realtime';
      if (mode === 'forecast') {
        const preds = await StationsModule.fetchForecastPredictions(stn.id);
        series = { observed: [], predictions: preds };
      } else if (mode === 'historical') {
        const range = (() => {
          const s = document.getElementById('date-start')?.value;
          const e = document.getElementById('date-end')?.value;
          if (!s || !e) return null;
          return {
            begin: s.replace(/-/g, '') + ' 00:00',
            end:   e.replace(/-/g, '') + ' 00:00',
          };
        })();
        if (range) {
          const obs = await StationsModule.fetchHistoricalRange(stn.id, range.begin, range.end);
          series = { observed: obs, predictions: [] };
        } else {
          series = { observed: [], predictions: [] };
        }
      } else {
        series = await StationsModule.fetchTimeSeries(stn.id);
      }
    } catch {
      series = { observed: [], predictions: [] };
    }

    /* Current values */
    const entry = stationMarkers.get(stn.id);
    if (entry && entry.wl !== null) {
      document.getElementById('cv-wl').textContent = entry.wl.toFixed(2);
    } else if (series.observed.length) {
      const last = series.observed[series.observed.length - 1];
      document.getElementById('cv-wl').textContent = isNaN(last.v) ? '—' : last.v.toFixed(2);
    }

    if (series.predictions.length) {
      const lastPred = series.predictions[series.predictions.length - 1];
      document.getElementById('cv-pred').textContent = isNaN(lastPred.v) ? '—' : lastPred.v.toFixed(2);
      /* Store latest prediction for surge heatmap */
      const entryForPred = stationMarkers.get(stn.id);
      if (entryForPred && !isNaN(lastPred.v)) {
        entryForPred.predWl = lastPred.v;
      }

      /* Surge = observed - predicted */
      const obsLast = series.observed.length
        ? series.observed[series.observed.length - 1].v
        : null;
      if (obsLast !== null && !isNaN(obsLast)) {
        const surge = obsLast - lastPred.v;
        document.getElementById('cv-surge').textContent = surge.toFixed(2);
        document.getElementById('cv-surge').style.color =
          surge > 0.5 ? '#f44336' : surge > 0.2 ? '#ff9800' : '#3fb950';
      }
    }

    /* Chart */
    const ctx = document.getElementById('station-chart').getContext('2d');
    const obsLabels = series.observed.map(d => d.t);
    const predLabels = series.predictions.map(d => d.t);
    const allLabels = [...new Set([...obsLabels, ...predLabels])].sort();

    const obsMap = Object.fromEntries(series.observed.map(d => [d.t, d.v]));
    const predMap = Object.fromEntries(series.predictions.map(d => [d.t, d.v]));

    chart = new Chart(ctx, {
      type: 'line',
      data: {
        labels: allLabels,
        datasets: [
          {
            label: 'Observed',
            data: allLabels.map(t => obsMap[t] ?? null),
            borderColor: '#4fc3f7',
            backgroundColor: 'rgba(79,195,247,0.08)',
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.3,
            spanGaps: false,
          },
          {
            label: 'Predicted',
            data: allLabels.map(t => predMap[t] ?? null),
            borderColor: '#aaa',
            borderWidth: 1.5,
            borderDash: [4, 4],
            pointRadius: 0,
            tension: 0.3,
            spanGaps: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            labels: { color: '#8b949e', font: { size: 11 }, boxWidth: 12 },
          },
          tooltip: {
            backgroundColor: '#161b22',
            borderColor: '#30363d',
            borderWidth: 1,
            titleColor: '#e6edf3',
            bodyColor: '#8b949e',
            callbacks: {
              label: ctx => `${ctx.dataset.label}: ${ctx.parsed.y !== null ? ctx.parsed.y.toFixed(2) + ' m' : 'N/A'}`,
            },
          },
        },
        scales: {
          x: {
            ticks: {
              color: '#8b949e',
              font: { size: 9 },
              maxTicksLimit: 8,
              maxRotation: 0,
              callback(val, idx) {
                const lbl = this.getLabelForValue(val);
                return lbl ? lbl.slice(11, 16) : '';
              },
            },
            grid: { color: '#21262d' },
          },
          y: {
            ticks: { color: '#8b949e', font: { size: 10 } },
            grid: { color: '#21262d' },
            title: {
              display: true,
              text: 'Water Level (m)',
              color: '#8b949e',
              font: { size: 10 },
            },
          },
        },
      },
    });
  }

  document.getElementById('btn-close-station').addEventListener('click', () => {
    document.getElementById('sidebar-right').classList.add('closed');
    document.getElementById('sidebar-right').classList.remove('open');
  });

  /* --------------------------------------------------------
     8. Layer toggle checkboxes
  -------------------------------------------------------- */
  const layerMap = {
    'layer-gebco':        { layer: gebcoLayer },
    'layer-tc-track':    { layer: wmsLayers.tcTrack },
    'layer-tc-cone':     { layer: wmsLayers.tcCone },
    'layer-tc-wind':     { layer: wmsLayers.tcWind },
    'layer-tc-warnings': { layer: wmsLayers.tcWarnings },
    'layer-radar':       { layer: wmsLayers.radar },
  };

  Object.entries(layerMap).forEach(([cbId, { layer }]) => {
    const cb = document.getElementById(cbId);
    if (!cb) return;
    cb.addEventListener('change', () => {
      if (cb.checked) map.addLayer(layer);
      else map.removeLayer(layer);
    });
  });

  /* Stations toggle */
  document.getElementById('layer-stations').addEventListener('change', function() {
    if (this.checked) map.addLayer(stationCluster);
    else map.removeLayer(stationCluster);
  });

  /* Peak surge toggle — controls whether Forecast mode adds the layer */
  document.getElementById('layer-peak-surge')?.addEventListener('change', function() {
    if (ModesModule.currentMode === 'forecast') {
      if (this.checked) map.addLayer(peakSurgeLayer);
      else map.removeLayer(peakSurgeLayer);
    }
  });

  /* NHC Potential Storm Surge Flooding (inundation colour map) toggle */
  document.getElementById('layer-inundation')?.addEventListener('change', function() {
    if (this.checked) map.addLayer(inundationLayer);
    else map.removeLayer(inundationLayer);
  });

  /* Surge risk toggle */
  const surgeRiskLegend = document.getElementById('surge-risk-legend');
  document.getElementById('layer-surge-risk')?.addEventListener('change', function() {
    if (this.checked) { map.addLayer(surgeRiskLayer); surgeRiskLegend.style.display = ''; }
    else              { map.removeLayer(surgeRiskLayer); surgeRiskLegend.style.display = 'none'; }
  });
  surgeRiskLegend.style.display = document.getElementById('layer-surge-risk')?.checked ? '' : 'none';

  /* Surge risk category selector */
  document.getElementById('surge-risk-cat')?.addEventListener('change', function() {
    _surgeRiskCat = this.value;
    const wasOn = map.hasLayer(surgeRiskLayer);
    if (wasOn) map.removeLayer(surgeRiskLayer);
    surgeRiskLayer.setParams({ layers: CONFIG.surgeWms.surgeRiskLayers[_surgeRiskCat] });
    if (wasOn) map.addLayer(surgeRiskLayer);
  });

  /* Heatmap layer toggles (radio-swap behaviour) */
  function updateHeatmapLegend(mode) {
    const el = document.getElementById('heatmap-legend');
    const bar = document.getElementById('heatmap-gradient-bar');
    const title = document.getElementById('heatmap-legend-title');
    const labels = document.getElementById('heatmap-legend-labels');
    if (!el || !bar || !title || !labels) return;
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

  /* --------------------------------------------------------
     9. Region jump buttons
  -------------------------------------------------------- */
  document.querySelectorAll('.region-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.region-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const [w, s, e, n] = btn.dataset.bbox.split(',').map(Number);
      map.fitBounds([[s, w], [n, e]], { animate: true, duration: 0.5 });
    });
  });

  /* --------------------------------------------------------
     9b. Zoom level indicator
  -------------------------------------------------------- */
  const zoomEl = document.getElementById('status-zoom');
  const updateZoom = () => { zoomEl.textContent = `Z${map.getZoom()}`; };
  map.on('zoomend', updateZoom);
  updateZoom();

  /* --------------------------------------------------------
     10. Header controls
  -------------------------------------------------------- */
  /* Layers sidebar toggle */
  document.getElementById('btn-layers').addEventListener('click', () => {
    const sidebar = document.getElementById('sidebar-left');
    sidebar.classList.toggle('closed');
    sidebar.classList.toggle('open');
  });

  /* Data Sources accordion toggle */
  document.getElementById('btn-attribution-toggle').addEventListener('click', () => {
    const btn = document.getElementById('btn-attribution-toggle');
    const list = document.getElementById('attribution-links');
    const expanded = btn.getAttribute('aria-expanded') === 'true';
    btn.setAttribute('aria-expanded', String(!expanded));
    list.classList.toggle('attribution-collapsed', expanded);
    list.classList.toggle('attribution-expanded', !expanded);
  });

  /* Refresh button */
  document.getElementById('btn-refresh').addEventListener('click', () => {
    if (ModesModule.currentMode === 'realtime') {
      showLoading(true);
      stationMarkers.forEach(({ marker }) => {
        marker.setStyle({ fillColor: CONFIG.stationColorNoData });
      });
      const entries = [...stationMarkers.values()].map(e => e.stn);
      updateStationLevels(entries).then(() => showLoading(false));
      Object.values(wmsLayers).forEach(l => {
        if (map.hasLayer(l)) { map.removeLayer(l); map.addLayer(l); }
      });
    } else {
      ModesModule.refresh();
    }
  });

  /* Mode tabs */
  document.querySelectorAll('.mode-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.mode-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      ModesModule.switch(tab.dataset.mode);
    });
  });

  /* Info modal */
  document.getElementById('btn-info').addEventListener('click', () => {
    document.getElementById('info-modal').classList.remove('hidden');
    document.getElementById('modal-backdrop').classList.remove('hidden');
  });
  ['btn-modal-close', 'modal-backdrop'].forEach(id => {
    document.getElementById(id).addEventListener('click', () => {
      document.getElementById('info-modal').classList.add('hidden');
      document.getElementById('modal-backdrop').classList.add('hidden');
    });
  });

  /* --------------------------------------------------------
     11. NHC active storm indicator
  -------------------------------------------------------- */
  async function checkActiveStorms() {
    try {
      /* Parse NHC GIS RSS for active storms (CORS-friendly via proxy isn't needed
         since nowCOAST WMS handles the actual rendering; here we just try to
         fetch the active KML to display storm names) */
      const res = await fetch('https://www.nhc.noaa.gov/CurrentStorms.json');
      if (!res.ok) throw new Error('No data');
      const data = await res.json();
      const storms = data.currentStorms || [];
      const label = document.getElementById('active-storm-label');
      if (storms.length === 0) {
        label.textContent = 'No Active Storms';
        label.style.color = '#8b949e';
      } else {
        label.textContent = storms.map(s => s.name).join(', ');
        label.style.color = '#f44336';
      }
      setStatus('nhc', `${storms.length} active storms`);
    } catch {
      setStatus('nhc', 'NHC: connected');
    }
  }

  /* --------------------------------------------------------
     12. Helpers
  -------------------------------------------------------- */
  function showLoading(show) {
    document.getElementById('map-loading').classList.toggle('hidden', !show);
  }

  function setStatus(key, text) {
    const el = document.getElementById(`status-${key}`);
    if (el) el.textContent = text;
  }

  /* --------------------------------------------------------
     13. Auto-refresh
  -------------------------------------------------------- */
  function setupAutoRefresh() {
    setInterval(async () => {
      if (ModesModule.currentMode !== 'realtime') return;
      const entries = [...stationMarkers.values()].map(e => e.stn);
      if (entries.length) await updateStationLevels(entries);
    }, CONFIG.refresh.stations);

    setInterval(() => {
      if (ModesModule.currentMode !== 'realtime') return;
      Object.values(wmsLayers).forEach(l => {
        if (map.hasLayer(l)) { map.removeLayer(l); map.addLayer(l); }
      });
    }, CONFIG.refresh.wms);
  }

  /* --------------------------------------------------------
     14. Boot
  -------------------------------------------------------- */
  /* Add layers whose checkboxes start checked */
  if (document.getElementById('layer-inundation')?.checked) {
    inundationLayer.addTo(map);
  }
  if (document.getElementById('layer-surge-risk')?.checked) {
    surgeRiskLayer.addTo(map);
  }

  setStatus('stofs', 'Surge: ready');
  await checkActiveStorms();
  await loadStations();
  ModesModule.init({ map, wmsLayers, peakSurgeLayer, inundationLayer, stationMarkers, setStatus, showLoading, updateStationLevels, stationCluster });
  HeatmapModule.init({ map, stationMarkers });
  setupAutoRefresh();

})();
