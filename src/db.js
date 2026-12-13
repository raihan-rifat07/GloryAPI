// SQLite storage (Node built-in node:sqlite, no native build needed).
// Tables mirror the API contract the original frontend expects.
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, '..', 'data', 'glory.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  credits INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'user',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS coupons (
  code TEXT PRIMARY KEY,
  credits INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  used_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT UNIQUE NOT NULL,
  user_id INTEGER NOT NULL,
  clan_id TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT 'BD',
  count INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  created_at INTEGER NOT NULL,
  last_launch_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id INTEGER NOT NULL,
  uid TEXT NOT NULL,
  account_id TEXT NOT NULL,
  nickname TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  exp INTEGER NOT NULL DEFAULT 0,
  region TEXT NOT NULL DEFAULT 'BD',
  status TEXT NOT NULL DEFAULT 'SEARCHING',
  is_paused INTEGER NOT NULL DEFAULT 0,
  matches_played INTEGER NOT NULL DEFAULT 0,
  gained_glory INTEGER NOT NULL DEFAULT 0,
  gained_exp INTEGER NOT NULL DEFAULT 0,
  last_match_time INTEGER,
  started_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS glory (
  clan_id TEXT PRIMARY KEY,
  total_glory INTEGER NOT NULL DEFAULT 0,
  weekly_glory INTEGER NOT NULL DEFAULT 0,
  initial_total_glory INTEGER NOT NULL DEFAULT 0,
  initial_weekly_glory INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS glory_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  clan_id TEXT NOT NULL,
  total_glory INTEGER NOT NULL,
  weekly_glory INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  level TEXT NOT NULL DEFAULT 'info',
  message TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  username TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  guild_name TEXT,
  region TEXT NOT NULL DEFAULT 'BD',
  count INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

function setting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  const v = row.value;
  const n = Number(v);
  return Number.isNaN(n) ? v : n;
}

function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

// Defaults (match the original engine tuning knobs).
if (setting('max_concurrent_matches', null) === null) setSetting('max_concurrent_matches', 0);
if (setting('match_idle_timeout', null) === null) setSetting('match_idle_timeout', 22);
if (setting('match_search_timeout', null) === null) setSetting('match_search_timeout', 30);
if (setting('token_cache_ttl', null) === null) setSetting('token_cache_ttl', 3600);
if (setting('signup_credits', null) === null) setSetting('signup_credits', 0);
if (setting('launch_cooldown_seconds', null) === null) setSetting('launch_cooldown_seconds', 60);
if (setting('proxies', null) === null) setSetting('proxies', 0);

function log(userId, level, message) {
  db.prepare('INSERT INTO logs (user_id, level, message, at) VALUES (?, ?, ?, ?)').run(
    userId || null,
    level,
    message,
    Math.floor(Date.now() / 1000)
  );
}

module.exports = { db, setting, setSetting, log };
