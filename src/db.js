const path = require('path');
const sqlite = require('node:sqlite');

const Database = sqlite.Database || sqlite.DatabaseSync;
const db = new Database(path.join(__dirname, '..', 'local_nh.db'));

// Initialize local SQLite tables (WAL mode improves concurrent read/write stability)
db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS followed_artists (
    tag_name TEXT PRIMARY KEY,
    tag_id INTEGER DEFAULT 0,
    tag_type TEXT DEFAULT 'artist',
    last_seen_id INTEGER DEFAULT 0,
    latest_id INTEGER DEFAULT 0,
    new_count INTEGER DEFAULT 0,
    previews_json TEXT DEFAULT '[]',
    followed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_checked_at DATETIME
  );

  CREATE TABLE IF NOT EXISTS favorites (
    gallery_id INTEGER PRIMARY KEY,
    media_id TEXT DEFAULT '',
    title TEXT DEFAULT '',
    japanese_title TEXT DEFAULT '',
    thumb_url TEXT DEFAULT '',
    num_pages INTEGER DEFAULT 0,
    artist_tags TEXT DEFAULT '',
    group_tags TEXT DEFAULT '',
    parody_tags TEXT DEFAULT '',
    character_tags TEXT DEFAULT '',
    language_tags TEXT DEFAULT '',
    all_tags TEXT DEFAULT '',
    collection_name TEXT DEFAULT 'Uncategorized',
    note TEXT DEFAULT '',
    upload_date INTEGER DEFAULT 0,
    favorited_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS tag_cache (
    id INTEGER PRIMARY KEY,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    slug TEXT DEFAULT '',
    count INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS gallery_cache (
    id INTEGER PRIMARY KEY,
    data_json TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_tag_cache_name ON tag_cache(type, name);
  CREATE INDEX IF NOT EXISTS idx_tag_cache_slug ON tag_cache(type, slug);
`);

module.exports = db;