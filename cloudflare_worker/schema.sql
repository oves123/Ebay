-- Cloudflare D1 Database Schema (replaces Supabase completely)
CREATE TABLE IF NOT EXISTS live_snipes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    query TEXT,
    region TEXT,
    title TEXT,
    price INTEGER,
    time_left TEXT,
    time_listed TEXT,
    gender TEXT,
    buying_options TEXT,
    condition TEXT,
    health TEXT,
    scrap_value TEXT,
    contacts TEXT,
    seller TEXT,
    link TEXT UNIQUE,
    excel_link TEXT,
    image_url TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_live_snipes_id ON live_snipes(id DESC);

CREATE TABLE IF NOT EXISTS fcm_tokens (
    token TEXT PRIMARY KEY,
    device_info TEXT,
    updated_at TEXT DEFAULT (datetime('now'))
);
