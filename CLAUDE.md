# Europe Trip Planner — project spec

Private web app for planning a 4–5 week trip across most of Europe (including Ireland, the UK, Spain and Portugal). Two users: Gabe (Boulder, CO; laptop primary, phone often) and his travel partner (Boston). Both must be able to view and edit the same trip.

Read this whole file before writing code. All VERIFY items were checked on 2026-12-12; results are in the "Verification log" at the bottom. Mark any new unconfirmed item VERIFY and log it there when checked.

## Goals (all in scope for v1)

1. Map with clear country borders, plus overlays for rail lines and public transport routes that can be switched on and off.
2. Draw the route as legs. Each leg has a mode (train, bus, ferry, walk, drive, flight). Distance is measured along the real travel line, not as a straight line.
3. Custom markers with icon, color, name, notes, dates and category.
4. Itinerary sidebar: legs in order with mode, date and time, distance and notes, plus totals per mode, per country and overall.
5. Real timetabled connections: search for actual trains and buses between two places, then save a chosen trip as a leg with its times and path.
6. Schengen 90/180 day counter driven by itinerary dates and countries.
7. Shared, private, hosted: both users sign in with an emailed one-time PIN; everyone else is blocked.
8. Export to GPX, GeoJSON and CSV (and ICS for dated legs) so the route can go into offline phone map apps.
9. Usable on a laptop and on a phone.

## Accuracy requirement (the core of this project)

Distance must follow the actual travel line, and be accurate.

- Compute every distance from the leg's stored geometry, using geodesic length (turf.js `length` or an equivalent; this build uses GeographicLib's ellipsoidal WGS84 geodesics, see the verification log). Never use routing-engine summary distances alone; store both and flag any difference over 2%.
- Each leg stores `method`, one of: `rail_routed`, `road_routed`, `ferry_routed`, `timetable_shape`, `hand_drawn`, `straight_line`. Show it in the UI. Badge `straight_line` and `hand_drawn` legs as estimates.
- If any segment of a timetable leg's geometry is longer than 10 km, treat it as straight-line and re-route it: send rail modes through OpenRailRouting (`/route` with the stop sequence as via points; use `/match` only when the geometry has dense points), and bus through Valhalla. Keep the original geometry for reference.
- Give the user a "snap to rail" and "snap to road" action for hand-drawn legs.
- Tests: unit-test the distance math against known geodesic distances. Add a small fixtures file of routed legs and check that routed length is at least the straight-line length and that the ratio is plausible (flag ratios above 2.0 for review). Gabe will spot-check a few legs against distances operators publish.

## Hosting and access

- Cloudflare Pages for the static frontend.
- Pages Functions (Workers) for `/api/*`: proxy to routing services, caching, data storage.
- Cloudflare D1 (SQLite) for trip data. Use the Workers Cache API or KV for cached routing responses, keyed by a hash of the request.
- Cloudflare Access (Zero Trust free plan, under 50 users) with the One-time PIN login method. Policy: allow exactly Gabe's email and his partner's email.
- Access protects the free `<project>.pages.dev` hostname directly; no custom domain is needed (verified 2026-12-12). Steps (Cloudflare "Pages known issues"): in the Pages project select Settings > Enable access policy; open that Access application and delete the `*` wildcard from the subdomain so it covers `<project>.pages.dev`; then re-enable the access policy so previews (`*.<project>.pages.dev`) get their own application. Put the two-email One-time PIN policy on the production app (and on the preview app if both users need previews).
- There are two Access applications, each with its own AUD tag. The JWT check must accept both AUDs (store them as `ACCESS_AUD_PROD` and `ACCESS_AUD_PREVIEW`).
- The Functions must also validate the `Cf-Access-Jwt-Assertion` header (Access JWT) so the API can't be reached around Access. Get the user's email from the JWT and use it for `updated_by`.
- Secrets and config go in environment variables and Wrangler secrets, never in the repo: `CONTACT` (contact email or URL for API User-Agent strings; Gabe chooses it), the Access team domain, and the AUD tags.

## Repo

- Public GitHub repo (Transitous requires the project to be open source and non-commercial). Trip data lives only in D1, never in the repo.
- Add a README with setup steps and an MIT license.
- `.gitignore` must exclude `.dev.vars`, `.wrangler/` and any exported trip files.

## Data sources and their terms

Show every attribution in a visible credits panel and in the map attribution control.

Basemap with borders
- OpenFreeMap vector tiles with MapLibre GL JS. Style: `https://tiles.openfreemap.org/styles/liberty` (or `positron` for a calmer base). No key and no stated limits.
- Make country borders more visible by restyling the boundary layers in the style JSON (thicker, darker admin level 2).
- For country lookups (per-country totals, Schengen), bundle a Natural Earth admin-0 countries GeoJSON (1:10m or 1:50m) and do point-in-polygon with turf.

Rail overlay
- Do not use OpenRailwayMap tiles. Their policy requires apps to be "free and open to the public without registration", which a private, Access-gated app is not (verified 2026-12-12).
- Decision (Gabe, 2026-12-12): draw the rail overlay from the OpenFreeMap basemap's own vector data. Add a toggleable MapLibre line layer filtered to the rail class of the OpenMapTiles `transportation` layer, styled thicker and in a distinct color. Confirm the class and field names against the style JSON in build step 1 and note the result in the verification log.

Public transport overlay
- ÖPNVKarte raster tiles: `https://tile.memomaps.de/tilegen/{z}/{x}/{y}.png`. Free use is allowed under CC-BY-SA and ODbL; attribution "Map memomaps.de CC-BY-SA, map data OpenStreetMap ODbL". Server capacity is not guaranteed and high-traffic sites must self-host (verified 2026-12-12).
- Proxy through the Worker with caching and the User-Agent. If tiles fail, hide the layer and show a short notice. Do not reuse the API key that öpnvkarte.de uses for its own vector tiles; MeMoMaps now sells that layer commercially, so the free raster endpoint may change.

Rail routing (distance along tracks)
- OpenRailRouting (Geofabrik; GraphHopper 11.1). Public demo instance at `https://routing.openrailrouting.org`, "for experimental use only, not for production". No published rate limit; OSM attribution required. Verified 2026-12-12:
  - Profiles (from `GET /info`): `tgv_all`, `non_tgv`, `tramtrain`, `all_tracks`, `all_tracks_1435`. Default to `all_tracks`.
  - `GET /route?point=lat,lng&point=lat,lng&profile=all_tracks&points_encoded=false` returns `paths[0].distance` (m), `time` (ms), `points` (GeoJSON LineString), `snapped_waypoints`.
  - `POST /match?profile=all_tracks&points_encoded=false&gps_accuracy=100` with a GPX 1.1 body (`application/gpx+xml`). Needs dense points (about every 2 km worked; 30 km apart failed). `gps_accuracy` range 5 to 100 m. `fill_gaps=true` is available but untested.
  - CORS is open (`*`), but still call it through the Worker for caching and the User-Agent.
- Cache responses aggressively. Handle downtime: fall back to the stored geometry and show a warning.

Road, bus, ferry and walking routing
- Valhalla on the FOSSGIS server: `https://valhalla1.openstreetmap.de`. Terms: at most 1 request per second; one server, no availability guarantee. Enforce 1 rps in the Worker with a queue, cache results, and send a User-Agent with app name, version and `CONTACT`.
- Use `bus` costing for coach legs, `pedestrian` for walking, `auto` for driving. Ferries are included unless excluded. Coach legs routed this way approximate the real road path; mark them `road_routed`.

Timetabled trips
- Transitous (MOTIS 2 API) at `https://api.transitous.org/api/`. Don't use staging or internal endpoints.
- Terms: open source, non-commercial, light on resources. Usage above about 720 requests per 24 hours to `/plan`, `/one-to-many` or `/one-to-all` counts as high load. Send a User-Agent with app name, version and contact (call through the Worker). Link visibly to https://transitous.org/sources and follow OSM attribution. Consider linking their donation page.
- Use `/api/v6/plan` (current in the MOTIS v2.11.4 OpenAPI that Transitous links; polylines precision 6, read `legGeometry.precision`).
- Verified 2026-12-12: rail and coach leg geometries follow the real line (thousands of points). Present: FlixBus (EU and GB), BlaBlaCar Bus, National Express, Citylink, Goldline, ÖBB Nightjet, European Sleeper, Caledonian Sleeper, Eurostar, Renfe, SNCF, DB, SBB.
- Known gaps: ferries (Holyhead to Dublin returned no ferry; a Cairnryan–Belfast crossing came back as a 66.7 km straight segment), so ferry legs stay manual plus Valhalla. Caledonian Sleeper results to Edinburgh looked wrong; check against the operator. Not tested: Italy, Scandinavia, Central and Eastern Europe, domestic night trains in Spain and France.
- `transitModes` filters every leg including local access; for coach searches use `transitModes=BUS,COACH`.
- Debounce searches; only call `/plan` when the user clicks Search, never on drag or keystroke.

Place search
- Photon (`https://photon.komoot.io/api/`) for search-as-you-type: debounce (300 ms, at least 3 characters), through the Worker with caching and a User-Agent. Terms: fair use, extensive use is throttled, no availability guarantee (verified 2026-12-12).
- Nominatim only on an explicit Search click, never autocomplete. Policy (https://operations.osmfoundation.org/policies/nominatim/): at most 1 request per second across all users, custom User-Agent, cache results, OSM attribution, and the app must be able to turn it off without a code change. Add a `NOMINATIM_ENABLED` environment variable and link the policy in the credits panel.
- Transitous `/api/v1/geocode` can serve station search.

## Data model (D1)

trips: id, name, start_date, end_date, created_at, updated_at, updated_by
legs: id, trip_id, seq, mode, from_name, from_lat, from_lng, to_name, to_lat, to_lng, depart_at, arrive_at, timezone_from, timezone_to, geometry (GeoJSON LineString), distance_m (computed from geometry), engine_distance_m, method, source (openrailrouting | valhalla | transitous | manual), operator, service_name, booking_ref, cost_amount, cost_currency, notes, color, created_at, updated_at, updated_by, version
markers: id, trip_id, lat, lng, name, category (stay, sight, food, station, other), icon, color, notes, date_from, date_to, link, created_at, updated_at, updated_by, version
stays: id, trip_id, marker_id, check_in, check_out, country_code (derived), notes, version
settings: trip_id, key, value (for example the passport type used by the Schengen counter)

- Every write sends the record's `version`. Reject stale writes (HTTP 409) and show the newer copy with a "keep mine / keep theirs" choice. Two users rarely collide, so this is enough.
- Sync: refetch on window focus and every 30 seconds while the tab is visible. Show who last changed what.
- Soft-delete with an undo, and keep a simple change log table so a mistake can be rolled back.

## Schengen 90/180 counter

- Rule: at most 90 days in any rolling 180-day window across all Schengen countries combined. The Entry/Exit System (EES) records non-EU arrivals and departures digitally. ETIAS is not operating yet and has no launch date; show a small note linking to the official ETIAS site instead of hard-coding a date.
- Ireland and the UK are not in Schengen; days there don't count toward the 90.
- Gibraltar: since 15 July 2026 (EU-UK agreement) days spent there by non-EU visitors count toward the Schengen 90; Spanish officers run Schengen checks at its airport and port. Treat Gibraltar as a Schengen-counting territory (UK Commons Library briefing CBP-10980).
- Cyprus: Commission found it ready on 1 December 2026; Council decision pending, no date. Keep it in the config as `pending` (not counted) until it joins.
- Open: how to count days in Monaco, San Marino, Vatican City and Andorra was not verified; flag those days in the UI.
- Build a day-by-day location timeline from stays and dated legs, using point-in-polygon for the country. A day spent partly in a Schengen country counts as a Schengen day (entry and exit days both count). Verified 2026-12-12 against the EU short-stay calculator manual: the entry date is the first day and the exit date the last day of stay; the 180-day window ends on (and includes) each day checked.
- Keep the country list in one config file with a "last verified" date (2026-12-12). Members (29): Austria, Belgium, Bulgaria, Croatia, Czech Republic, Denmark, Estonia, Finland, France, Germany, Greece, Hungary, Iceland, Italy, Latvia, Liechtenstein, Lithuania, Luxembourg, Malta, Netherlands, Norway, Poland, Portugal, Romania, Slovakia, Slovenia, Spain, Sweden, Switzerland. Plus Gibraltar (counting) and Cyprus (pending).
- Show: days used, days remaining at each point in the trip, the date the limit would be hit, and a warning if any 180-day window goes over 90.
- UK note for US passport holders (separate from the Schengen count; verified 2026-12-12 at https://www.gov.uk/eta): an Electronic Travel Authorisation (ETA) is required, £20, valid 2 years or until the passport expires, any number of trips, up to 6 months per visit. Decision usually within a day, up to 3 working days. Also needed when entering from Ireland unless you live there. Not needed for airside transit.
- Show the disclaimer "Planning aid only — confirm with official sources."

## UI

Laptop (≥ 900px): map fills the screen; collapsible left sidebar with tabs (Itinerary, Markers, Search trains/buses, Layers, Schengen, Export). Toolbar on the map: Add marker, Draw leg (choose mode first), Snap to rail/road, Measure (temporary line, not saved).

Phone: full-screen map with a bottom sheet (peek / half / full) holding the same tabs. 44px tap targets. Drawing on a phone uses tap-to-add-point with an explicit Done button; no drag-to-draw.

Leg colors by mode (train, bus, ferry, walk, drive, flight), with a dashed style for estimates (`hand_drawn`, `straight_line`). Units: km and miles toggle, km by default, saved per user in localStorage.

Drawing library: Terra Draw (works with MapLibre) or a small custom click handler. Keep it simple.

Installable PWA with an app manifest. The service worker caches the app shell and the last-synced trip so the itinerary can be read offline. Map tiles are not cached offline; the GPX export covers offline navigation.

## Export

- GPX: one track per leg, waypoints for markers.
- GeoJSON: everything.
- CSV: the itinerary table.
- ICS: dated legs and stays.
- Import GeoJSON and GPX (for example from Google My Maps KML converted to GeoJSON; KML import is a nice-to-have).

## Build order

1. Scaffold: Vite + vanilla TypeScript (or a light framework; no heavy UI kits), MapLibre, OpenFreeMap basemap, border styling, layer toggles. Deploy to Pages early.
2. Cloudflare Access with One-time PIN for both emails; JWT check in Functions. Confirm Gabe and his partner can each log in.
3. D1 schema and migrations, CRUD API, version checks, sync loop.
4. Markers: add, edit, icons, colors, list.
5. Legs: hand-drawn legs with geodesic distance; itinerary sidebar and totals.
6. Rail routing proxy plus snap-to-rail; road/bus/ferry routing proxy plus snap-to-road; caching and rate limits; method badges.
7. Transitous search and save-as-leg, re-routing straight-line geometries.
8. Country lookup, per-country totals, Schengen counter.
9. Exports and imports.
10. Phone layout polish, PWA, credits panel.
11. Verification log filled in; README updated.

After each step, run it locally (`wrangler pages dev`) and check it in a browser at laptop and phone widths before moving on.

## Setup Gabe has to do

- Create a free Cloudflare account and enable Zero Trust (free plan). Choose a team name. Cloudflare asks for a payment card during Zero Trust onboarding even on the free plan; the free plan is not charged.
- Give the partner's email for the Access policy.
- Create the GitHub repo (or let Claude Code create it with `gh`).
- Choose the `CONTACT` value for User-Agent strings.
- Run `npx wrangler login` once in the browser.

## Working agreements

- Ask before buying anything (domain, paid plans).
- Never commit secrets or trip data.
- Respect every service's rate limits; cache everything cacheable.
- When something in this file turns out to be wrong, fix this file and note it in the verification log.

## Verification log

(Fill in as items are checked: date, item, result, source URL.) Full write-up with test details: https://claude.ai/artifact/6WDKwgcZ1o3Nk8EYosUNRk

| Date | Item | Result | Source |
| --- | --- | --- | --- |
| 2026-12-12 | Access on free pages.dev | Supported, no custom domain needed; two Access apps (prod and preview). Zero Trust onboarding asks for a card (free plan not charged). | https://developers.cloudflare.com/pages/platform/known-issues/ ; https://developers.cloudflare.com/learning-paths/dns-filtering/account/create-zero-trust-org/ |
| 2026-12-12 | OpenRailwayMap tiles | Policy requires public apps without registration; not usable here. Replaced by OpenFreeMap rail lines (Gabe's decision). | https://wiki.openstreetmap.org/wiki/OpenRailwayMap/API |
| 2026-12-12 | ÖPNVKarte tiles | `tile.memomaps.de/tilegen` serves; free under CC-BY-SA/ODbL with attribution; capacity not guaranteed. No Geofabrik-hosted version found. | https://xn--pnvkarte-m4a.de/ ; https://wiki.openstreetmap.org/wiki/Raster_tile_provider |
| 2026-12-12 | OpenRailRouting API | `/info`, `/route`, `/match` tested live; profiles listed above; CORS `*`; demo is experimental only. | https://routing.openrailrouting.org/railway_routing/docs/ ; https://www.geofabrik.de/media/2024-07-19-openrailrouting_1.0.pdf |
| 2026-12-12 | Transitous geometry and coverage | Shaped geometry for rail and coach; FlixBus, BlaBlaCar, night trains present; ferries missing; use `/api/v6/plan`. | https://transitous.org/api/ ; https://raw.githubusercontent.com/motis-project/motis/refs/tags/v2.11.4/openapi.yaml |
| 2026-12-12 | Photon and Nominatim terms | Photon fair use; Nominatim 1 req/s, no autocomplete, must be switchable off. | https://photon.komoot.io/ ; https://operations.osmfoundation.org/policies/nominatim/ |
| 2026-12-12 | Schengen counting and members | Entry and exit days count; 29 members; Gibraltar counts since 15 Jul 2026; Cyprus pending. | https://home-affairs.ec.europa.eu/system/files/2020-09/short_stay_schengen_calculator_user_manual_en.pdf ; https://researchbriefings.files.parliament.uk/documents/CBP-10980/CBP-10980.pdf ; https://home-affairs.ec.europa.eu/news/commission-concludes-cyprus-ready-fully-integrate-schengen-area-2026-12-01_en |
| 2026-12-12 | UK rule for US passport holders | ETA required, £20, 2 years, up to 6 months per visit. | https://www.gov.uk/eta |
| 2026-12-12 | ETIAS | Not operating; no confirmed date. Keep the link-only note. | https://home-affairs.ec.europa.eu/news/ees-vs-etias-main-differences-know-travellers-2026-01-29_en |

- 2026-12-12 — Access on the free `*.pages.dev` production hostname: supported, no custom domain needed. Enable the preview access policy, then edit the generated Access application and remove the `*` subdomain so it covers `<project>.pages.dev`; re-enable the preview policy afterwards so both exist. Source: https://developers.cloudflare.com/pages/platform/known-issues/ and https://developers.cloudflare.com/pages/configuration/preview-deployments/
- 2026-12-12 — Zero Trust Free plan: $0, up to 50 users; onboarding still asks for payment details but does not charge. Source: https://www.cloudflare.com/plans/sase-zero-trust/ and https://developers.cloudflare.com/cloudflare-one/setup
- 2026-12-12 — Build: OpenFreeMap rail class confirmed against the Liberty style JSON (OpenFreeMap styles repo): `transportation` layer, `class = "rail"`, with `brunnel` for bridges/tunnels. The overlay filters `class=rail` and drops `service` yard/siding. Source: https://github.com/hyperknot/openfreemap-styles (styles/liberty/style.json)
- 2026-12-12 — Build, spec correction: distances use GeographicLib (Karney, WGS84 ellipsoid) instead of turf.length, whose spherical haversine is off by up to ~0.5%. Unit tests check 111319.491 m per equatorial degree, 110574.389 m per meridian degree at the equator and Vincenty's Flinders Peak–Buninyong line (54972.271 m). turf is still used for point-in-polygon. Source: https://geographiclib.sourceforge.io/
- 2026-12-12 — Build: re-routing is triggered by any straight segment over 10 km (not only fully stop-to-stop geometry), per the Transitous finding of a 66.7 km sea segment.
- 2026-12-12 — Build: Natural Earth 1:50m has no Gibraltar and coarse microstates; the bundled file uses 1:10m outlines for GI, VA, MC, SM, LI, AD, MT, LU, and snaps coastal points up to 15 km to the nearest country.
- 2026-12-12 — Open: Monaco, San Marino, Vatican City and Andorra are counted as Schengen days (conservative). Not verified.

- 2026-12-13 — Build: when OpenRailRouting answers "Cannot find point N", a via point is dropped and a start/end point is joined by a straight connector to the nearest rail station within 10 km, found with Transitous `/api/v1/reverse-geocode?type=STOP` (stop `modes` filtered to rail). The endpoint and `modes` field come from the MOTIS v2.11.4 OpenAPI. VERIFY live: not yet tested against api.transitous.org from the deployed app. Source: https://raw.githubusercontent.com/motis-project/motis/refs/tags/v2.11.4/openapi.yaml
