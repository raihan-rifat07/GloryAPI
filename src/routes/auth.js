// Auth routes — cookie session. Roles: user / admin / owner.
// The panel's own accounts are stored as __owner__ (owner) and __admin__
// (admin); the frontend displays them as "Owner" / "Admin".
const express = require('express');
const bcrypt = require('bcryptjs');
const { db, setting, log } = require('../db');
const engine = require('../engine');

const router = express.Router();

function publicUser(u) {
  return { ok: true, username: u.username, credits: u.credits, role: u.role, generator_status: engine.getGeneratorStatus(u.id) };
}

function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) return res.json({ ok: false, error: 'Not authenticated' });
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  if (!u) return res.json({ ok: false, error: 'Not authenticated' });
  req.user = u;
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || (req.user.role !== 'admin' && req.user.role !== 'owner')) {
    return res.json({ ok: false, error: 'Admin only' });
  }
  next();
}

function requireOwner(req, res, next) {
  if (!req.user || req.user.role !== 'owner') {
    return res.json({ ok: false, error: 'Owner only' });
  }
  next();
}

router.post('/api/auth/register', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  if (!username || !password) return res.json({ ok: false, error: 'Username and password required' });
  if (username.length < 3 || password.length < 4) {
    return res.json({ ok: false, error: 'Username min 3, password min 4 characters' });
  }
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) return res.json({ ok: false, error: 'Username already taken' });
  const hash = bcrypt.hashSync(password, 10);
  const credits = Number(setting('signup_credits', 0));
  const info = db.prepare(
    'INSERT INTO users (username, password_hash, credits, role, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(username, hash, credits, 'user', Math.floor(Date.now() / 1000));
  log(info.lastInsertRowid, 'info', `New user registered: ${username}`);
  return res.json({ ok: true });
});

router.post('/api/auth/login', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!u || !bcrypt.compareSync(password, u.password_hash)) {
    return res.json({ ok: false, error: 'Invalid credentials' });
  }
  req.session.userId = u.id;
  return res.json(publicUser(u));
});

router.get('/api/auth/me', requireAuth, (req, res) => {
  return res.json(publicUser(req.user));
});

router.post('/api/auth/logout', (req, res) => {
  req.session = null;
  return res.json({ ok: true });
});

// Admin panel has its own login form (password only, owner/admin accounts).
router.post('/api/admin/login', (req, res) => {
  const password = String(req.body.password || '');
  for (const name of ['__owner__', '__admin__']) {
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(name);
    if (u && bcrypt.compareSync(password, u.password_hash)) {
      req.session.userId = u.id;
      return res.json(publicUser(u));
    }
  }
  return res.json({ ok: false, error: 'Invalid credentials' });
});

module.exports = { router, requireAuth, requireAdmin, requireOwner, publicUser };
