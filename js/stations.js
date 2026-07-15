/* ============================================================
   stations.js — NOAA CO-OPS station data fetching
   ============================================================ */

const StationsModule = (() => {

  /* ----------------------------------------------------------
     Fetch the list of all active CO-OPS water level stations
  ---------------------------------------------------------- */
  async function fetchStationList() {
    const url = `${CONFIG.coops.mdApiBase}/stations.json?type=waterlevels&status=active`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Station list fetch failed: ${res.status}`);
    const data = await res.json();
    return data.stations || [];
  }

  /* ----------------------------------------------------------
     Fetch latest observed water level for one station
     Returns { value, time } or null
  ---------------------------------------------------------- */
  async function fetchLatestWaterLevel(stationId) {
    const now = new Date();
    const end = formatDate(now);
    const start = formatDate(new Date(now - 60 * 60 * 1000)); // 1h back

    const params = new URLSearchParams({
      station:   stationId,
      product:   'water_level',
      datum:     CONFIG.coops.datum,
      time_zone: CONFIG.coops.timeZone,
      units:     CONFIG.coops.units,
      format:    CONFIG.coops.format,
      begin_date: start,
      end_date:   end,
    });

    try {
      const res = await fetch(`${CONFIG.coops.apiBase}?${params}`);
      if (!res.ok) return null;
      const data = await res.json();
      if (data.error || !data.data || !data.data.length) return null;
      const latest = data.data[data.data.length - 1];
      return { value: parseFloat(latest.v), time: latest.t };
    } catch {
      return null;
    }
  }

  /* ----------------------------------------------------------
     Fetch 24h time series for station panel chart
     Returns { observed: [{t,v}], predictions: [{t,v}] }
  ---------------------------------------------------------- */
  async function fetchTimeSeries(stationId) {
    const now = new Date();
    const endDate = formatDate(now);
    const startDate = formatDate(new Date(now - CONFIG.coops.windowHours * 60 * 60 * 1000));

    const base = {
      station:    stationId,
      datum:      CONFIG.coops.datum,
      time_zone:  CONFIG.coops.timeZone,
      units:      CONFIG.coops.units,
      format:     CONFIG.coops.format,
      begin_date: startDate,
      end_date:   endDate,
    };

    const [obsRes, predRes] = await Promise.all([
      fetch(`${CONFIG.coops.apiBase}?${new URLSearchParams({ ...base, product: 'water_level' })}`),
      fetch(`${CONFIG.coops.apiBase}?${new URLSearchParams({ ...base, product: 'predictions', interval: 'h' })}`),
    ]);

    const [obsJson, predJson] = await Promise.all([
      obsRes.ok ? obsRes.json() : null,
      predRes.ok ? predRes.json() : null,
    ]);

    return {
      observed:    (obsJson?.data || []).map(d => ({ t: d.t, v: parseFloat(d.v) })),
      predictions: (predJson?.predictions || []).map(d => ({ t: d.t, v: parseFloat(d.v) })),
    };
  }

  /* ----------------------------------------------------------
     Fetch 7-day forecast predictions
     Returns [{t, v}] objects
  ---------------------------------------------------------- */
  async function fetchForecastPredictions(stationId) {
    const now = new Date();
    const begin = formatDate(now);
    const end = formatDate(new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000));
    const params = new URLSearchParams({
      station:    stationId,
      product:    'predictions',
      interval:   'h',
      datum:      CONFIG.coops.datum,
      time_zone:  CONFIG.coops.timeZone,
      units:      CONFIG.coops.units,
      format:     CONFIG.coops.format,
      begin_date: begin,
      end_date:   end,
    });
    try {
      const res = await fetch(`${CONFIG.coops.apiBase}?${params}`);
      if (!res.ok) return [];
      const data = await res.json();
      return (data.predictions || []).map(d => ({ t: d.t, v: parseFloat(d.v) }));
    } catch {
      return [];
    }
  }

  /* ----------------------------------------------------------
     Fetch historical water level range for date interval
     Returns [{t, v}] objects
  ---------------------------------------------------------- */
  async function fetchHistoricalRange(stationId, beginDate, endDate) {
    const params = new URLSearchParams({
      station:    stationId,
      product:    'water_level',
      datum:      CONFIG.coops.datum,
      time_zone:  CONFIG.coops.timeZone,
      units:      CONFIG.coops.units,
      format:     CONFIG.coops.format,
      begin_date: beginDate,
      end_date:   endDate,
    });
    try {
      const res = await fetch(`${CONFIG.coops.apiBase}?${params}`);
      if (!res.ok) return [];
      const data = await res.json();
      return (data.data || []).map(d => ({ t: d.t, v: parseFloat(d.v) }));
    } catch {
      return [];
    }
  }

  /* ----------------------------------------------------------
     Colour helper: water level → hex colour
  ---------------------------------------------------------- */
  function stationColor(wl) {
    if (wl === null || isNaN(wl)) return CONFIG.stationColorNoData;
    for (const { threshold, color } of CONFIG.stationColors) {
      if (wl < threshold) return color;
    }
    return CONFIG.stationColors[CONFIG.stationColors.length - 1].color;
  }

  /* ----------------------------------------------------------
     Format Date → YYYYMMDD HH:MM  (CO-OPS date format)
  ---------------------------------------------------------- */
  function formatDate(d) {
    const pad = n => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())} `
         + `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  }

  return { fetchStationList, fetchLatestWaterLevel, fetchTimeSeries,
           fetchForecastPredictions, fetchHistoricalRange, stationColor };
})();
