-- Trip data. All timestamps are ISO-8601 UTC strings.
CREATE TABLE trips (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE legs (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  seq INTEGER NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('train','bus','ferry','walk','drive','flight')),
  from_name TEXT NOT NULL DEFAULT '',
  from_lat REAL NOT NULL,
  from_lng REAL NOT NULL,
  to_name TEXT NOT NULL DEFAULT '',
  to_lat REAL NOT NULL,
  to_lng REAL NOT NULL,
  depart_at TEXT,
  arrive_at TEXT,
  timezone_from TEXT,
  timezone_to TEXT,
  geometry TEXT NOT NULL,            -- GeoJSON LineString
  original_geometry TEXT,            -- geometry before re-routing / snapping, for reference
  distance_m REAL NOT NULL,          -- computed from geometry (geodesic)
  engine_distance_m REAL,            -- routing engine's own summary distance
  method TEXT NOT NULL CHECK (method IN ('rail_routed','road_routed','ferry_routed','timetable_shape','hand_drawn','straight_line')),
  source TEXT NOT NULL CHECK (source IN ('openrailrouting','valhalla','transitous','manual')),
  operator TEXT,
  service_name TEXT,
  booking_ref TEXT,
  cost_amount REAL,
  cost_currency TEXT,
  notes TEXT,
  color TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX legs_trip ON legs(trip_id, seq);

CREATE TABLE markers (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('stay','sight','food','station','other')),
  icon TEXT,
  color TEXT,
  notes TEXT,
  date_from TEXT,
  date_to TEXT,
  link TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX markers_trip ON markers(trip_id);

CREATE TABLE stays (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  marker_id TEXT NOT NULL REFERENCES markers(id),
  check_in TEXT NOT NULL,
  check_out TEXT NOT NULL,
  country_code TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX stays_trip ON stays(trip_id);

CREATE TABLE settings (
  trip_id TEXT NOT NULL REFERENCES trips(id),
  key TEXT NOT NULL,
  value TEXT,
  updated_at TEXT,
  updated_by TEXT,
  PRIMARY KEY (trip_id, key)
);

-- Simple change log so a mistake can be rolled back.
CREATE TABLE change_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id TEXT NOT NULL,
  entity TEXT NOT NULL,       -- trips | legs | markers | stays | settings
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,       -- create | update | delete | restore | revert
  before_json TEXT,
  after_json TEXT,
  at TEXT NOT NULL,
  by TEXT
);
CREATE INDEX change_log_trip ON change_log(trip_id, id);

-- Cached responses from routing / geocoding / timetable services, keyed by request hash.
CREATE TABLE api_cache (
  key TEXT PRIMARY KEY,
  service TEXT NOT NULL,
  body TEXT NOT NULL,
  status INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT
);

-- Global request slots per upstream service, used to enforce rate limits across Worker isolates.
CREATE TABLE rate_limits (
  service TEXT PRIMARY KEY,
  next_at INTEGER NOT NULL DEFAULT 0     -- epoch ms when the next request may start
);

-- Daily request counters (Transitous high-load threshold is ~720 /plan per 24 h).
CREATE TABLE usage_counters (
  service TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (service, day)
);
