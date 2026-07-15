# Storm Surge Guidance

A real-time coastal hazard visualization web application modelled after [CERA (Coastal Emergency Risks Assessment)](https://cera.coastalrisk.live), using only publicly accessible data sources and OpenStreetMap as the basemap.

---

## Overview

This application provides real-time storm surge, tropical cyclone, and water level information for the **US Atlantic coast and Gulf of Mexico**. It is built as a static web application — no server-side code, no build step, no dependencies to install. Open `index.html` in a browser (via a local HTTP server) and it works.

The architecture is intentionally simple so that adding new regions (e.g. Southeast Asia) is a matter of adding data sources and region presets to `js/config.js`.

---

## Features

| Feature | Description |
|---|---|
| OSM Basemap | OpenStreetMap tiles via Leaflet, dark-toned |
| Storm Track Forecast | NHC track forecast rendered via NOAA nowCOAST WMS |
| Cone of Uncertainty | NHC probabilistic cone via nowCOAST WMS |
| Watches & Warnings | Active tropical cyclone watches/warnings |
| Wind Extent | Current wind radii (34/50/64 kt) |
| Radar Reflectivity | CONUS composite base reflectivity |
| Water Level Stations | 301+ NOAA CO-OPS stations with live observed levels |
| Station Time Series | 24h observed vs predicted chart with surge residual |
| Active Storm Indicator | Header banner showing NHC active storm names |
| Auto Refresh | Stations refresh every 6 min; WMS layers every 30 min |

---

## Data Sources

All data is publicly accessible — no API keys or registration required.

### NOAA nowCOAST WMS
- **URL:** `https://nowcoast.noaa.gov/geoserver/ows`
- **Layers used:**
  - `tropical_cyclones:tropical_cyclone_track_forecast`
  - `tropical_cyclones:tropical_cyclone_cone_of_uncertainty_forecast`
  - `tropical_cyclones:tropical_cyclone_current_wind_extent`
  - `tropical_cyclones:tropical_cyclone_watches_warnings`
  - `weather_radar:base_reflectivity_mosaic`
- **Capabilities:** `https://nowcoast.noaa.gov/geoserver/ows?service=WMS&version=1.3.0&request=GetCapabilities`

### NOAA CO-OPS Water Level API
- **URL:** `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter`
- **Metadata API:** `https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi`
- **Products used:** `water_level` (observed), `predictions` (tidal)
- **Datum:** MLLW | **Units:** metric | **Interval:** 6 minutes
- **Docs:** https://api.tidesandcurrents.noaa.gov/api/prod/

### NHC Active Storms
- **URL:** `https://www.nhc.noaa.gov/CurrentStorms.json`
- Storm names displayed in header; track/cone rendered via nowCOAST WMS above

### OpenStreetMap
- **Tile URL:** `https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`
- **License:** © OpenStreetMap contributors, ODbL

---

## Project Structure

```
StormSurge/
├── index.html          # App shell, HTML layout
├── css/
│   └── style.css       # All styling (dark theme, Leaflet overrides)
└── js/
    ├── config.js       # All endpoints, layer names, colour scales, regions
    ├── stations.js     # CO-OPS API fetching (station list + time series)
    └── app.js          # Map init, layer management, UI logic
```

---

## Running Locally

Because the app fetches external APIs, it must be served over HTTP (not opened as a `file://` URL).

**Python 3 (simplest):**
```bash
cd /path/to/StormSurge
python3 -m http.server 8765
```
Then open `http://localhost:8765` in a browser.

**Node.js (npx):**
```bash
npx serve .
```

**VS Code:** Use the Live Server extension, right-click `index.html` → Open with Live Server.

---

## Configuration

All tunable settings are in `js/config.js`:

| Setting | Description |
|---|---|
| `map.center` / `map.zoom` | Initial map view |
| `nowcoast.layers` | WMS layer names (change to add/swap layers) |
| `coops.windowHours` | Time series window (default 24h) |
| `surgeColorScale` | Colour ramp for surge legend (metres above MLLW) |
| `stationColors` | Dot colours by water level threshold |
| `refresh.stations` | Station data refresh interval (ms) |
| `refresh.wms` | WMS tile refresh interval (ms) |
| `regions` | Region jump buttons (label, bounding box) |

---

## Dependencies (CDN, no install required)

| Library | Version | Purpose |
|---|---|---|
| [Leaflet](https://leafletjs.com/) | 1.9.4 | Interactive map |
| [Leaflet.markercluster](https://github.com/Leaflet/Leaflet.markercluster) | 1.5.3 | Station clustering |
| [Chart.js](https://www.chartjs.org/) | 4.4.0 | Time-series charts |

---

## Roadmap

- [ ] **Southeast Asia region** — add JTWC storm tracks, regional water level stations (IOC SLSMF), and region presets for Singapore, Malaysia, Indonesia, Philippines, Vietnam
- [ ] **STOFS max water level layer** — raster overlay showing forecast peak surge once a suitable public WMS endpoint is confirmed
- [ ] **Storm selector** — dropdown to browse past storms from historical archive
- [ ] **Download** — export station time series as CSV or GeoTIFF for inundation layer
- [ ] **Mobile layout** — responsive sidebar for smaller screens

---

## Background: How CERA Works

CERA runs the [ADCIRC](https://adcirc.org/) hydrodynamic model on LSU/TACC HPC clusters, forced by NHC advisory data. Model output (NetCDF4) is published to a THREDDS server and rendered as contour layers. ADCIRC access requires registration with LSU.

This application uses the equivalent **public** data that CERA itself displays alongside ADCIRC:
- **NOAA STOFS** (Storm Tide Operational Forecast System) — the operational storm surge model run 4×/day by NOAA, rendered via nowCOAST WMS
- **NOAA CO-OPS** — the same observed water level stations CERA shows
- **NHC advisory products** — the same track/cone/warning layers

The visual design and UI layout follow CERA's conventions: dark basemap, coloured station dots, left layer panel, right time-series panel, and a surge colour ramp (blue → red).
