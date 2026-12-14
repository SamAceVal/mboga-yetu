-- Mboga Yetu database schema.
-- Table and column names follow the pilot tracker (tools/data-model.md) so the
-- pilot's CSV exports can be imported as the first records.

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS towns (
  code TEXT PRIMARY KEY,          -- EL, BO, NY
  name TEXT NOT NULL UNIQUE       -- Eldoret, Bomet, Nanyuki
);

CREATE TABLE IF NOT EXISTS crops (
  name TEXT PRIMARY KEY,          -- Sukuma wiki
  unit TEXT NOT NULL DEFAULT 'kg'
);

CREATE TABLE IF NOT EXISTS buyers (
  buyer_id   TEXT PRIMARY KEY,    -- B-EL-001
  phone      TEXT NOT NULL UNIQUE,-- 07XXXXXXXX: login and M-PESA number
  name       TEXT NOT NULL,
  town       TEXT NOT NULL REFERENCES towns(code),
  buyer_type TEXT NOT NULL CHECK (buyer_type IN ('Vendor','Household')),
  location   TEXT,                -- location / landmark
  joined     TEXT,
  source     TEXT,                -- how we found them
  notes      TEXT
);

CREATE TABLE IF NOT EXISTS farmers (
  farmer_id     TEXT PRIMARY KEY, -- F-EL-01
  name          TEXT NOT NULL,
  phone         TEXT NOT NULL UNIQUE,
  town          TEXT NOT NULL REFERENCES towns(code),
  farm_location TEXT,
  crops         TEXT,
  notes         TEXT
);

CREATE TABLE IF NOT EXISTS riders (
  rider_id TEXT PRIMARY KEY,      -- R-EL-01
  name     TEXT NOT NULL,
  phone    TEXT NOT NULL UNIQUE,
  town     TEXT NOT NULL REFERENCES towns(code),
  notes    TEXT
);

CREATE TABLE IF NOT EXISTS admins (
  phone TEXT PRIMARY KEY,
  name  TEXT NOT NULL,
  town  TEXT                      -- NULL = all towns; a local helper gets one town
);

-- "Price list" tab: what each farmer can supply for a delivery date.
CREATE TABLE IF NOT EXISTS daily_prices (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  date          TEXT NOT NULL,    -- delivery date, YYYY-MM-DD
  town          TEXT NOT NULL REFERENCES towns(code),
  crop          TEXT NOT NULL REFERENCES crops(name),
  unit          TEXT NOT NULL,
  farmer_id     TEXT NOT NULL REFERENCES farmers(farmer_id),
  qty_available REAL NOT NULL,
  harvest_date  TEXT,
  farm_price    REAL NOT NULL,    -- KSh per unit to the farmer
  commission    REAL NOT NULL,    -- KSh per unit to Mboga Yetu
  buyer_price   REAL NOT NULL,    -- farm_price + commission
  broker_price  REAL,             -- broker farm-gate price, for the go-ahead check
  market_price  REAL,             -- town market price, for the go-ahead check
  notes         TEXT,
  UNIQUE (date, town, crop, farmer_id)
);

-- "Orders" tab, line 1 fields.
CREATE TABLE IF NOT EXISTS orders (
  order_id        TEXT PRIMARY KEY, -- EL-0001
  date            TEXT NOT NULL,    -- delivery date
  town            TEXT NOT NULL REFERENCES towns(code),
  delivery_method TEXT NOT NULL DEFAULT 'Farm-to-buyer',
  buyer_phone     TEXT NOT NULL REFERENCES buyers(phone),
  buyer_type      TEXT NOT NULL,
  delivery_location TEXT,
  produce_total   REAL NOT NULL,
  delivery_fee    REAL NOT NULL,
  total_charged   REAL NOT NULL,
  mpesa_code      TEXT,             -- buyer's M-PESA code
  status          TEXT NOT NULL,
  rider_id        TEXT REFERENCES riders(rider_id),
  rider_pay       REAL NOT NULL,
  refund          REAL NOT NULL DEFAULT 0,
  promised_by     TEXT,             -- HH:MM
  delivered_at    TEXT,             -- ISO timestamp
  problem         TEXT,
  channel         TEXT NOT NULL DEFAULT 'app', -- app | web | whatsapp
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

-- "Orders" tab, one row per line.
CREATE TABLE IF NOT EXISTS order_items (
  order_id      TEXT NOT NULL REFERENCES orders(order_id),
  line_no       INTEGER NOT NULL,
  price_id      INTEGER REFERENCES daily_prices(id),
  crop          TEXT NOT NULL,
  farmer_id     TEXT NOT NULL REFERENCES farmers(farmer_id),
  qty           REAL NOT NULL,
  unit          TEXT NOT NULL,
  farm_price    REAL NOT NULL,
  buyer_price   REAL NOT NULL,
  qty_rejected  REAL NOT NULL DEFAULT 0,
  farmer_confirmed_at TEXT,
  PRIMARY KEY (order_id, line_no)
);

-- Every shilling in or out: the buyer's payment, payouts and refunds.
CREATE TABLE IF NOT EXISTS payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    TEXT NOT NULL REFERENCES orders(order_id),
  kind        TEXT NOT NULL CHECK (kind IN ('collect','payout_farmer','payout_rider','refund')),
  party_id    TEXT,               -- buyer phone, farmer_id or rider_id
  phone       TEXT NOT NULL,
  amount      REAL NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('pending','sent','completed','failed')),
  method      TEXT NOT NULL,      -- mock | daraja | manual
  mpesa_code  TEXT,
  request_ref TEXT,               -- Daraja CheckoutRequestID / ConversationID
  note        TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS payments_ref ON payments(request_ref);

CREATE TABLE IF NOT EXISTS order_events (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders(order_id),
  status   TEXT NOT NULL,
  actor    TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS otp_codes (
  phone      TEXT PRIMARY KEY,
  code       TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0
);
