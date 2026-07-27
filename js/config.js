/* ============================================================
   config.js — all external data endpoints and app settings
   ============================================================ */

const CONFIG = {

  /* --- Map defaults --- */
  map: {
    center: [29.5, -85],      // Atlantic/Gulf
    zoom: 5,
    minZoom: 3,
    maxZoom: 18,
  },

  /* --- OpenStreetMap basemap --- */
  basemap: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
    subdomains: ['a', 'b', 'c'],
  },

  /* --- Ocean bathymetry tiles (GEBCO 2022 data via Esri World Ocean Base) ---
       XYZ raster tiles; no CORS restrictions, freely available.
       Data source: GEBCO 2022 grid; rendered and hosted by Esri.
  --- */
  gebco: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Sources: GEBCO, NOAA, National Geographic',
    maxZoom: 13,
    opacity: 0.65,
  },

  /* --- NOAA nowCOAST WMS (tropical cyclone + STOFS layers) ---
       GetCapabilities: https://nowcoast.noaa.gov/geoserver/ows?service=WMS&version=1.3.0&request=GetCapabilities
  --- */
  nowcoast: {
    url: 'https://nowcoast.noaa.gov/geoserver/ows',
    params: {
      service:     'WMS',
      version:     '1.1.1',
      request:     'GetMap',
      styles:      '',
      format:      'image/png',
      transparent: true,
      srs:         'EPSG:3857',
    },
    layers: {
      tcTrack:    'tropical_cyclones:tropical_cyclone_track_forecast',
      tcCone:     'tropical_cyclones:tropical_cyclone_cone_of_uncertainty_forecast',
      tcWind:     'tropical_cyclones:tropical_cyclone_current_wind_extent',
      tcWarnings: 'tropical_cyclones:tropical_cyclone_watches_warnings',
      radar:      'weather_radar:base_reflectivity_mosaic',
    },
  },

  /* --- NOAA CO-OPS public API ---
       Docs: https://api.tidesandcurrents.noaa.gov/api/prod/
  --- */
  coops: {
    apiBase:    'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter',
    mdApiBase:  'https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi',
    datum:      'MLLW',
    timeZone:   'GMT',
    units:      'metric',
    format:     'json',
    /* fetch 24h window */
    windowHours: 24,
  },

  /* --- NHC / NWS Storm Surge WMS layers ---
       Both endpoints confirmed via GetCapabilities; support EPSG:3857.
       NHC_PeakStormSurge:          real-time polygons, updates every 3-6h during active storms.
       StormSurgeRisk:              static vulnerability rasters (Cat 1-5), always available.
       tropical_storm_surge:        NHC Potential Storm Surge Flooding Map — color-filled
                                    inundation heights above ground, updated every 6h with
                                    each NHC Forecast Advisory during active storms.
  --- */
  surgeWms: {
    /* Real-time peak surge inundation (active storms only) */
    peakSurgeUrl:   'https://mapservices.weather.noaa.gov/tropical/services/tropical/NHC_PeakStormSurge/MapServer/WMSServer',
    peakSurgeLayer: '0',  // Polygons — peak surge height coloured by depth

    /* NHC Potential Storm Surge Flooding Map — colour-filled area raster
       Layer naming per GetCapabilities on nowcoast.noaa.gov/geoserver:
         tropical_storm_surge:inundation   — standard colour ramp
         tropical_storm_surge:tidalmask    — same + intertidal zone (grey) + levee (black)
       Colour key (height above ground):
         blue   > 1 ft (0.3 m)
         yellow > 3 ft (0.9 m)
         orange > 6 ft (1.8 m)
         red    > 9 ft (2.7 m)
       Active storms only; blank tile when no storm advisory is current. */
    inundationUrl:   'https://nowcoast.noaa.gov/geoserver/ows',
    inundationLayer: 'tropical_storm_surge:inundation',

    /* Static surge risk by hurricane category — US East + Gulf Coast
       Layer IDs confirmed from StormSurgeRisk MapServer GetCapabilities:
       US East and Gulf Coast group: Cat5=135, Cat4=139, Cat3=143, Cat2=147, Cat1=151 */
    surgeRiskUrl:   'https://mapservices.weather.noaa.gov/tropical/services/tropical/StormSurgeRisk/MapServer/WMSServer',
    surgeRiskLayers: {
      cat1: '151',
      cat2: '147',
      cat3: '143',
      cat4: '139',
      cat5: '135',
    },
  },

  /* --- NHC Active storms (GIS KML/GeoJSON) --- */
  nhc: {
    /* Public GeoJSON proxied via NOAA nowCOAST; use WMS TC layers above.
       For active storm list we parse the NHC RSS: */
    rssAtl: 'https://www.nhc.noaa.gov/index-at.xml',
    /* Active storm KML (publicly accessible) */
    kmlActive: 'https://www.nhc.noaa.gov/gis/kml/nhc_active.kml',
  },

  /* --- Surge color scale (matches CERA legend) ---
       Values in metres above MLLW
  --- */
  surgeColorScale: [
    { value: 0.0,  color: '#313695' },
    { value: 0.3,  color: '#4575b4' },
    { value: 0.6,  color: '#74add1' },
    { value: 1.0,  color: '#abd9e9' },
    { value: 1.5,  color: '#e0f3f8' },
    { value: 2.0,  color: '#fee090' },
    { value: 2.5,  color: '#fdae61' },
    { value: 3.0,  color: '#f46d43' },
    { value: 4.0,  color: '#d73027' },
    { value: 5.0,  color: '#a50026' },
  ],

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

  /* --- Station dot colours by water level (m above MLLW) --- */
  stationColors: [
    { threshold: 0.5,  color: '#00e676' },  // normal
    { threshold: 1.0,  color: '#ffeb3b' },  // elevated
    { threshold: 2.0,  color: '#ff9800' },  // high
    { threshold: Infinity, color: '#f44336' },  // very high
  ],
  stationColorNoData: '#9e9e9e',

  /* --- Refresh intervals (ms) --- */
  refresh: {
    stations: 6 * 60 * 1000,   // 6 min (CO-OPS publishes 6-min data)
    wms:      30 * 60 * 1000,  // 30 min
  },

  /* --- Regions for the jump buttons --- */
  regions: [
    { label: 'ATL/GULF', bbox: [-100, 15, -60, 47], title: 'Atlantic + Gulf of Mexico' },
    { label: 'CARIB',    bbox: [-90, 10, -58, 26],  title: 'Caribbean' },
    { label: 'GULF',     bbox: [-98, 24, -80, 32],  title: 'Gulf Coast' },
    { label: 'SE US',    bbox: [-82, 24, -65, 37],  title: 'Southeast US' },
  ],
};
