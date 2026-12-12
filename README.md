# Europe trip planner

A private, two-person web app for planning a multi-week trip across Europe: a map with clear country borders, a route drawn as legs (train, bus, ferry, walk, drive, flight), real timetabled connections, distances measured along the actual travel line, a Schengen 90/180 day counter, and exports for offline phone map apps.

It runs on Cloudflare Pages (static frontend) with Pages Functions (`/api/*`), D1 (SQLite) for trip data, and Cloudflare Access (One-time PIN) so only the two travellers can sign in. Trip data lives only in D1, never in this repository.

## Features

- **Map**: MapLibre GL JS with OpenFreeMap vector tiles. Country (admin level 2) borders are restyled thicker and darker. Switchable overlays: railway lines from the basemap's own vector tiles, and the ÖPNVKarte public transport map.
- **Legs**: tap points on the map, choose a mode, then route along rail (OpenRailRouting) or road (Valhalla), or keep the line as drawn. Snap to rail / snap to road for any existing leg; the previous line is kept and can be restored.
- **Accurate distances**: every distance is computed from the leg's stored geometry using ellipsoidal (WGS84) geodesics via GeographicLib, the same reference algorithm used for geodesy. Routing-engine distances are stored alongside and any difference over 2% is flagged. Routes more than 2× the straight line are flagged for review. Each leg shows its `method`; hand-drawn and straight-line legs are badged and drawn dashed as estimates.
- **Timetables**: search real trains, coaches and buses with Transitous (MOTIS `/api/v6/plan`) and save a chosen connection as legs with times, operator and path. Any geometry with a straight segment over 10 km is re-routed (rail via OpenRailRouting with the stops as via points, bus via Valhalla); the timetable geometry is kept for reference.
- **Itinerary**: legs in order with mode, times, distance, method and notes; totals per mode, per country (surface legs) and overall; reorder; change history with revert; soft-delete with undo.
- **Markers and stays**: icon, colour, category, dates, notes, link; stays (check-in/out) drive the Schengen counter and calendar export.
- **Schengen 90/180**: day-by-day country timeline from stays and dated legs (point-in-polygon on Natural Earth borders), days used/left, the date the limit is reached, overstay warnings. UK ETA rules are shown separately.
- **Sharing**: both users edit the same trip. Every write carries a version; a stale write gets HTTP 409 and the app offers "keep mine / keep theirs". The app refetches on focus and every 30 s while visible and shows who changed what.
- **Export / import**: GPX (one track per leg, waypoints for markers), GeoJSON (everything), CSV (itinerary), ICS (dated legs and stays). Import GeoJSON and GPX.
- **Phone**: full-screen map with a bottom sheet (peek / half / full), 44 px tap targets, tap-to-add-point drawing with an explicit Done button. Installable PWA; the itinerary is readable offline (map tiles are not cached offline; use the GPX export).

## Setup

You need Node.js 20+ and a free Cloudflare account.

### 1. Install and log in

```sh
npm install
npx wrangler login
```

### 2. Create the D1 database

```sh
npx wrangler d1 create trip-planner
```

Copy the printed `database_id` into `wrangler.toml` (it is an identifier, not a secret), then:

```sh
npm run db:migrate:remote
```

### 3. Create the Pages project and deploy

```sh
npm run build
npx wrangler pages project create europe-trip-planner --production-branch main
npx wrangler pages deploy dist
```

### 4. Protect it with Cloudflare Access (One-time PIN)

Access can protect the free `<project>.pages.dev` hostname directly; no custom domain is needed ([Cloudflare docs](https://developers.cloudflare.com/pages/platform/known-issues/)).

1. In Cloudflare Zero Trust, choose a team name and the Free plan (onboarding asks for a payment card; the free plan is not charged). Under **Settings → Authentication**, add the **One-time PIN** login method.
2. In the Pages project, go to **Settings → General → Enable access policy**. This creates an Access application covering preview deployments only.
3. Open that Access application and delete the `*` wildcard from the subdomain, so it now covers `<project>.pages.dev` (production). Set its policy to **Allow** with **Emails** = exactly the two travellers' addresses, login method One-time PIN only.
4. Back in Pages settings, enable the access policy again so previews (`*.<project>.pages.dev`) get their own application. Give it the same two-email policy.
5. Note each application's **AUD tag** (Access → Applications → the app → Overview).

### 5. Set configuration

In the Pages project, **Settings → Variables and Secrets** (Production), or with Wrangler:

```sh
npx wrangler pages secret put ACCESS_TEAM_DOMAIN   # e.g. yourteam.cloudflareaccess.com
npx wrangler pages secret put ACCESS_AUD_PROD      # AUD tag of the production Access app
npx wrangler pages secret put ACCESS_AUD_PREVIEW   # AUD tag of the preview Access app (optional)
npx wrangler pages secret put ALLOWED_EMAILS       # optional second check: a@x.com,b@y.com
npx wrangler pages secret put CONTACT              # email or URL sent in User-Agent strings to the public APIs
```

Redeploy after changing them. The Functions verify the `Cf-Access-Jwt-Assertion` JWT on every `/api/*` request (signature, issuer, audience), so the API cannot be reached around Access. The email in the token is recorded as `updated_by`.

Optional variables: `NOMINATIM_ENABLED=false` switches Nominatim off without a code change (a Nominatim policy requirement); `ORM_ENABLED=true` turns the OpenRailwayMap overlays on (see below); `*_URL` variables point at other instances of each service (see `functions/_lib/env.ts`).

### 6. Check sign-in

Open `https://<project>.pages.dev` in a private window. You should get the Cloudflare Access page, receive a PIN by email, and land in the app with "Signed in as …" at the top of the panel. Do this once for each traveller. Any other email should be refused by Access.

## Local development

```sh
cp .dev.vars.example .dev.vars     # DEV_USER_EMAIL bypasses Access on localhost only
npm run db:migrate:local
npm run build && npx wrangler pages dev dist     # http://localhost:8788
npm test
```

For frontend work with hot reload, run `npx wrangler pages dev dist` and `npm run dev` together; Vite proxies `/api` to port 8788.

Distance fixtures (`tests/fixtures/routed-legs.json`) are real routed legs captured with `CONTACT=you@example.com node scripts/build-fixtures.mjs` (needs network access to the routing servers). Add `published_km` to a fixture after checking an operator's published distance and the tests will check it to within 5%.

## Data sources, terms and limits

Everything below is credited in the app's **Credits** tab and the map attribution control.

| Service | Use | Terms and how this app follows them |
|---|---|---|
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Data behind every service | ODbL; attributed. |
| [OpenFreeMap](https://openfreemap.org/) + [OpenMapTiles](https://openmaptiles.org/) | Basemap and rail-line overlay | No key, no stated limits. |
| [Natural Earth](https://www.naturalearthdata.com/) | Bundled country borders for lookups | Public domain. 1:50m, with 1:10m outlines for microstates and Gibraltar. Regenerate with `npm run fetch:countries`. |
| [OpenRailRouting](https://routing.openrailrouting.org/) (Geofabrik) | Rail routing | Public demo instance, "experimental use only". Called through the Worker, cached for 30 days, at most 1 request/s. |
| [Valhalla on FOSSGIS](https://valhalla1.openstreetmap.de/) | Road, bus, ferry, walking routing | Max 1 request/s, no availability guarantee. Enforced globally in the Worker with a D1-backed request queue; cached; User-Agent with app name, version and `CONTACT`. |
| [Transitous](https://transitous.org/) | Timetabled trips | Open source and non-commercial projects only; light load. Searches run only when Search is pressed; results cached 6 h; a daily cap of 500 `/plan` calls (their high-load threshold is ~720/day); User-Agent with contact; visible link to [transitous.org/sources](https://transitous.org/sources). **This repository must be public** for Transitous use. |
| [Photon](https://photon.komoot.io/) | Search-as-you-type | Fair use. Debounced (300 ms, ≥3 characters), cached 90 days. |
| [Nominatim](https://nominatim.openstreetmap.org/) | Explicit search only (🔎 button) | [Policy](https://operations.osmfoundation.org/policies/nominatim/): max 1 request/s across all users, no autocomplete, cached, can be switched off with `NOMINATIM_ENABLED=false`. |
| [ÖPNVKarte / MeMoMaps](https://memomaps.de/) | Public transport overlay | Free under CC-BY-SA / ODbL with the credit "Map memomaps.de CC-BY-SA, map data OpenStreetMap ODbL". Server capacity is not guaranteed; tiles are proxied with an edge cache. The layer switches itself off if tiles fail. |
| [OpenRailwayMap](https://www.openrailwaymap.org/) | Optional rail overlays, **off by default** | Its [API policy](https://wiki.openstreetmap.org/wiki/OpenRailwayMap/API) requires apps to be free and public without registration, which this Access-protected app is not. The proxy and layers exist but stay disabled unless `ORM_ENABLED=true` (only if the operators approve). |

## Known gaps

- Ferries are not in Transitous's data (tested Holyhead–Dublin). Draw ferry legs by hand; Valhalla can route road ferries.
- Caledonian Sleeper results from Transitous looked wrong in testing; check overnight Scottish trains against the operator.
- Transitous coverage was not tested for Italy, Scandinavia, Central and Eastern Europe, or Spanish and French domestic night trains.
- Days in Monaco, San Marino, Vatican City and Andorra are counted as Schengen days; the rule for them was not verified.
- KML import is not built; convert KML to GeoJSON first.

## License

MIT. See [LICENSE](LICENSE).
