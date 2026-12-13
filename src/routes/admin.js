// Admin + owner API — shapes recovered from the original admin panel.
const express = require('express');
const bcrypt = require('bcryptjs');
const { db, setting, setSetting, log } = require('../db');
const engine = require('../engine');
const { requireAuth, requireAdmin, requireOwner } = require('./auth');

const router = express.Router();
const nowSec = () => Math.floor(Date.now() / 1000);

function makeCode() {
  return 'GLORY-' + Math.random().toString(36).slice(2, 8).toUpperCase();
}

router.get('/api/admin/stats', requireAuth, requireAdmin, (req, res) => {
  const totalUsers = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  const totalCredits = db.prepare('SELECT COALESCE(SUM(credits), 0) AS s FROM users').get().s;
  const totalBots = db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;
  const onlineBots = db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE status IN ('SEARCHING', 'IN_MATCH') AND is_paused = 0").get().n;
  const activeMatches = db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE status = 'IN_MATCH'").get().n;
  const totalGlory = db.prepare('SELECT COALESCE(SUM(total_glory), 0) AS s FROM glory').get().s;
  const totalCoupons = db.prepare('SELECT COUNT(*) AS n FROM coupons WHERE used_by IS NULL').get().n;
  return res.json({
    ok: true,
    role: req.user.role,
    is_owner: req.user.role === 'owner',
    total_users: totalUsers,
    total_credits: totalCredits,
    online_bots: onlineBots,
    total_bots: totalBots,
    active_matches: activeMatches,
    total_glory: totalGlory,
    total_coupons: totalCoupons,
    signup_credits: Number(setting('signup_credits', 0)),
  });
});

router.get('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
  const users = db.prepare('SELECT username, credits FROM users ORDER BY created_at ASC').all();
  const guilds = db.prepare('SELECT user_id, COUNT(*) AS n FROM teams GROUP BY user_id').all();
  const byUser = new Map(guilds.map((g) => [g.user_id, g.n]));
  const ids = db.prepare('SELECT id, username FROM users').all();
  const idByName = new Map(ids.map((u) => [u.username, u.id]));
  return res.json({
    ok: true,
    users: users.map((u) => ({
      username: u.username,
      credits: u.credits,
      guilds: Array(byUser.get(idByName.get(u.username)) || 0).fill(0),
    })),
  });
});

router.post('/api/admin/user/action', requireAuth, requireAdmin, (req, res) => {
  const username = String(req.body.username || '').trim();
  const action = String(req.body.action || '');
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (action === 'create_user') {
    const password = String(req.body.password || '');
    const credits = parseInt(req.body.credits, 10) || 0;
    if (!username || !password) return res.json({ ok: false, error: 'Username and password required' });
    if (u) return res.json({ ok: false, error: 'Username already taken' });
    db.prepare('INSERT INTO users (username, password_hash, credits, role, created_at) VALUES (?, ?, ?, ?, ?)').run(
      username, bcrypt.hashSync(password, 10), credits, 'user', nowSec()
    );
    return res.json({ ok: true });
  }
  if (!u) return res.json({ ok: false, error: 'User not found' });
  if (action === 'reset_password') {
    const password = String(req.body.password || '').trim();
    if (password.length < 4) return res.json({ ok: false, error: 'Password too short' });
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(password, 10), u.id);
    return res.json({ ok: true });
  }
  if (action === 'delete_user') {
    if (u.role !== 'user') return res.json({ ok: false, error: 'Cannot delete staff accounts' });
    db.prepare('DELETE FROM accounts WHERE team_id IN (SELECT id FROM teams WHERE user_id = ?)').run(u.id);
    db.prepare('DELETE FROM teams WHERE user_id = ?').run(u.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    return res.json({ ok: true });
  }
  return res.json({ ok: false, error: 'Unknown action' });
});

router.post('/api/admin/credits/add', requireAuth, requireAdmin, (req, res) => {
  const username = String(req.body.username || '').trim();
  const amount = parseInt(req.body.amount, 10);
  if (!username || Number.isNaN(amount)) return res.json({ ok: false, error: 'Username and amount required' });
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!u) return res.json({ ok: false, error: 'User not found' });
  db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(amount, u.id);
  log(req.user.id, 'info', `Admin added ${amount} credits to ${username}`);
  return res.json({ ok: true });
});

router.get('/api/admin/coupons', requireAuth, requireAdmin, (req, res) => {
  const coupons = db.prepare('SELECT code, credits, used_by FROM coupons ORDER BY created_at DESC').all();
  return res.json({ ok: true, coupons });
});

router.post('/api/admin/coupon/create', requireAuth, requireAdmin, (req, res) => {
  const credits = parseInt(req.body.credits, 10) || 0;
  const count = Math.min(100, Math.max(1, parseInt(req.body.count, 10) || 1));
  const codes = [];
  for (let i = 0; i < count; i++) {
    const code = makeCode();
    db.prepare('INSERT INTO coupons (code, credits, created_by, created_at) VALUES (?, ?, ?, ?)').run(
      code, credits, req.user.username, nowSec()
    );
    codes.push(code);
  }
  return res.json({ ok: true, codes });
});

router.post('/api/admin/coupon/delete', requireAuth, requireAdmin, (req, res) => {
  if (req.body.mode === 'used') {
    db.prepare('DELETE FROM coupons WHERE used_by IS NOT NULL').run();
    return res.json({ ok: true });
  }
  const code = String(req.body.code || '').trim();
  db.prepare('DELETE FROM coupons WHERE code = ?').run(code);
  return res.json({ ok: true });
});

router.get('/api/admin/notices', requireAuth, requireAdmin, (req, res) => {
  const notices = db.prepare('SELECT id, title, message, created_at FROM notices ORDER BY id DESC').all();
  return res.json({ ok: true, notices });
});

router.post('/api/admin/notice/create', requireAuth, requireAdmin, (req, res) => {
  const title = String(req.body.title || '').trim();
  const message = String(req.body.message || '').trim();
  if (!title || !message) return res.json({ ok: false, error: 'Title and message required' });
  db.prepare('INSERT INTO notices (title, message, created_at) VALUES (?, ?, ?)').run(title, message, nowSec());
  return res.json({ ok: true });
});

router.post('/api/admin/notice/dismiss', requireAuth, requireAdmin, (req, res) => {
  const id = parseInt(req.body.id, 10);
  db.prepare('DELETE FROM notices WHERE id = ?').run(id);
  return res.json({ ok: true });
});

router.get('/api/admin/history', requireAuth, requireAdmin, (req, res) => {
  const history = db.prepare('SELECT username, guild_id, guild_name, region, count, at FROM history ORDER BY id DESC LIMIT 100').all();
  return res.json({ ok: true, history });
});

router.get('/api/admin/logs', requireAuth, requireAdmin, (req, res) => {
  const logs = db.prepare('SELECT level, message, at FROM logs ORDER BY id DESC LIMIT 200').all().reverse();
  return res.json({ ok: true, logs });
});

router.post('/api/admin/bulk', requireAuth, requireAdmin, (req, res) => {
  const action = String(req.body.action || '');
  if (action === 'pause_all') {
    db.prepare("UPDATE accounts SET is_paused = 1, status = 'PAUSED'").run();
    return res.json({ ok: true });
  }
  if (action === 'resume_all') {
    db.prepare("UPDATE accounts SET is_paused = 0, status = 'SEARCHING'").run();
    return res.json({ ok: true });
  }
  return res.json({ ok: false, error: 'Unknown bulk action' });
});

router.get('/api/admin/squads', requireAuth, requireAdmin, (req, res) => {
  const teams = db.prepare('SELECT * FROM teams ORDER BY created_at DESC').all();
  const out = teams.map((t) => {
    const accounts = db.prepare('SELECT * FROM accounts WHERE team_id = ?').all(t.id);
    const glory = engine.clanGloryRow(t.clan_id);
    return {
      group_id: t.group_id,
      clan_id: t.clan_id,
      guild_id: t.clan_id,
      clan_name: 'Guild ' + t.clan_id,
      clan_info: { clan_name: 'Guild ' + t.clan_id, total_glory: glory.total_glory, weekly_glory: glory.weekly_glory },
      region: t.region,
      count: t.count,
      accounts: accounts.map((a) => ({ uid: a.uid, status: a.status, is_paused: Boolean(a.is_paused) })),
      account_ids: accounts.map((a) => a.uid),
      uids: accounts.map((a) => a.uid),
      bots_live: accounts.map((a) => ({ uid: a.uid, status: a.status, is_paused: Boolean(a.is_paused) })),
      active_matches: accounts.filter((a) => a.status === 'IN_MATCH').length,
      matches_played: accounts.reduce((s, a) => s + a.matches_played, 0),
      group_glory: glory.total_glory,
      group_glory_gained: accounts.reduce((s, a) => s + a.gained_glory, 0),
      uptime_seconds: nowSec() - t.created_at,
    };
  });
  return res.json({ ok: true, teams: out });
});

router.get('/api/admin/settings', requireAuth, requireAdmin, (req, res) => {
  return res.json({
    ok: true,
    max_concurrent_matches: Number(setting('max_concurrent_matches', 0)),
    match_idle_timeout: Number(setting('match_idle_timeout', 22)),
    match_search_timeout: Number(setting('match_search_timeout', 30)),
    token_cache_ttl: Number(setting('token_cache_ttl', 3600)),
  });
});

router.post('/api/admin/settings', requireAuth, requireAdmin, (req, res) => {
  for (const k of ['max_concurrent_matches', 'match_idle_timeout', 'match_search_timeout', 'token_cache_ttl']) {
    if (req.body[k] !== undefined) setSetting(k, req.body[k]);
  }
  return res.json({ ok: true });
});

router.get('/api/admin/owner/signup_credits', requireAuth, requireOwner, (req, res) => {
  return res.json({ ok: true, signup_credits: Number(setting('signup_credits', 0)) });
});

router.post('/api/admin/owner/signup_credits', requireAuth, requireOwner, (req, res) => {
  const val = parseInt(req.body.signup_credits, 10);
  if (Number.isNaN(val) || val < 0) return res.json({ ok: false, error: 'Invalid value' });
  setSetting('signup_credits', val);
  return res.json({ ok: true, signup_credits: val });
});

module.exports = { router };
