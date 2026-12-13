// User-facing API — shapes recovered from the original frontend contract.
const express = require('express');
const bcrypt = require('bcryptjs');
const { db, setting, setSetting, log } = require('../db');
const engine = require('../engine');
const { requireAuth } = require('./auth');

const router = express.Router();
const nowSec = () => Math.floor(Date.now() / 1000);

function accountView(a) {
  return {
    uid: a.uid,
    account_id: a.account_id,
    auth_uid: a.uid,
    nickname: a.nickname,
    level: a.level,
    exp: a.exp,
    gained_exp: a.gained_exp,
    clan_glory: a.gained_glory,
    gained_glory: a.gained_glory,
    guild_sync_known: true,
    in_guild: true,
    is_paused: Boolean(a.is_paused),
    last_match_time: a.last_match_time,
    matches_played: a.matches_played,
    region: a.region,
    status: a.status,
    active_matches: a.status === 'IN_MATCH' ? 1 : 0,
    token: 'stub_' + a.uid,
    password: 'bot-' + String(a.uid).slice(-6),
  };
}

function teamView(t, accounts) {
  const glory = engine.clanGloryRow(t.clan_id);
  const gained = accounts.reduce((s, a) => s + a.gained_glory, 0);
  const played = accounts.reduce((s, a) => s + a.matches_played, 0);
  const botsLive = accounts.map(accountView);
  return {
    group_id: t.group_id,
    clan_id: t.clan_id,
    guild_id: t.clan_id,
    clan_name: 'Guild ' + t.clan_id,
    clan_info: {
      ok: true,
      clan_name: 'Guild ' + t.clan_id,
      sync_ok: false,
      total_glory: glory.total_glory,
      weekly_glory: glory.weekly_glory,
      initial_total_glory: glory.initial_total_glory,
      initial_weekly_glory: glory.initial_weekly_glory,
      history: db.prepare(
        'SELECT total_glory, weekly_glory, at AS time FROM glory_history WHERE clan_id = ? ORDER BY at ASC LIMIT 100'
      ).all(t.clan_id),
    },
    region: t.region,
    count: t.count,
    accounts: botsLive,
    account_ids: accounts.map((a) => a.uid),
    uids: accounts.map((a) => a.uid),
    bots_live: botsLive,
    active_matches: accounts.filter((a) => a.status === 'IN_MATCH').length,
    matches_played: played,
    group_glory: glory.total_glory,
    group_glory_gained: gained,
    guild_members_matched: accounts.length,
    uptime_seconds: nowSec() - t.created_at,
  };
}

function userTeams(userId) {
  const teams = db.prepare('SELECT * FROM teams WHERE user_id = ? ORDER BY created_at DESC').all(userId);
  return teams.map((t) => {
    const accounts = db.prepare('SELECT * FROM accounts WHERE team_id = ?').all(t.id);
    return { row: t, accounts };
  });
}

router.get('/api/stats', requireAuth, (req, res) => {
  const pairs = userTeams(req.user.id);
  const accounts = pairs.flatMap((p) => p.accounts.map(accountView));
  const logs = db.prepare('SELECT level, message, at FROM logs WHERE user_id = ? OR user_id IS NULL ORDER BY id DESC LIMIT 100')
    .all(req.user.id)
    .reverse();
  return res.json({
    ok: true,
    accounts,
    logs,
    generator_status: engine.getGeneratorStatus(req.user.id),
    clans: {},
    max_concurrent_matches: Number(setting('max_concurrent_matches', 0)),
  });
});

router.get('/api/teams', requireAuth, (req, res) => {
  const teams = userTeams(req.user.id).map((p) => teamView(p.row, p.accounts));
  return res.json({ ok: true, teams });
});

router.get('/api/progress', requireAuth, (req, res) => {
  const launchId = String(req.query.launch_id || '');
  let total = 0;
  let done = 0;
  if (launchId) {
    const t = db.prepare('SELECT * FROM teams WHERE group_id = ? AND user_id = ?').get(launchId, req.user.id);
    if (t) {
      total = t.count;
      done = db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE team_id = ?').get(t.id).n;
    }
  }
  return res.json({ ok: true, step: 3, total, done, stage_text: 'Live · receiving account updates' });
});

router.get('/api/clan/info', requireAuth, (req, res) => {
  const clanId = String(req.query.clan_id || '').trim();
  if (!clanId) return res.json({ ok: false, error: 'clan_id required' });
  const g = engine.clanGloryRow(clanId);
  const history = db.prepare(
    'SELECT total_glory, weekly_glory, at AS time FROM glory_history WHERE clan_id = ? ORDER BY at ASC LIMIT 100'
  ).all(clanId);
  return res.json({
    ok: true,
    clan_name: 'Guild ' + clanId,
    sync_ok: false,
    total_glory: g.total_glory,
    weekly_glory: g.weekly_glory,
    initial_total_glory: g.initial_total_glory,
    initial_weekly_glory: g.initial_weekly_glory,
    history,
  });
});

router.post('/api/clan/reset_baseline', requireAuth, (req, res) => {
  const clanId = String(req.body.clan_id || '').trim();
  if (!clanId) return res.json({ ok: false, error: 'clan_id required' });
  const g = engine.clanGloryRow(clanId);
  db.prepare('UPDATE glory SET initial_total_glory = ?, initial_weekly_glory = ? WHERE clan_id = ?').run(
    g.total_glory,
    g.weekly_glory,
    clanId
  );
  log(req.user.id, 'info', `Baseline reset for clan ${clanId}`);
  return res.json({ ok: true });
});

router.post('/api/team/action', requireAuth, (req, res) => {
  const gid = String(req.body.group_id || '');
  const action = String(req.body.action || '');
  const t = db.prepare('SELECT * FROM teams WHERE group_id = ? AND user_id = ?').get(gid, req.user.id);
  if (!t) return res.json({ ok: false, error: 'Guild not found' });
  if (action === 'toggle_pause') {
    const paused = db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE team_id = ? AND is_paused = 1').get(t.id).n;
    const total = db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE team_id = ?').get(t.id).n;
    const next = paused === total ? 0 : 1;
    db.prepare('UPDATE accounts SET is_paused = ?, status = ? WHERE team_id = ?').run(next, next ? 'PAUSED' : 'SEARCHING', t.id);
    log(req.user.id, 'info', `Guild ${gid} ${next ? 'paused' : 'resumed'}`);
  } else if (action === 'restart') {
    db.prepare("UPDATE accounts SET is_paused = 0, status = 'SEARCHING' WHERE team_id = ?").run(t.id);
    db.prepare("UPDATE teams SET status = 'running' WHERE id = ?").run(t.id);
    log(req.user.id, 'info', `Guild ${gid} restarted`);
  } else {
    return res.json({ ok: false, error: 'Unknown action' });
  }
  return res.json({ ok: true });
});

router.post('/api/team/delete', requireAuth, (req, res) => {
  const gid = String(req.body.group_id || '');
  const t = db.prepare('SELECT * FROM teams WHERE group_id = ? AND user_id = ?').get(gid, req.user.id);
  if (!t) return res.json({ ok: false, error: 'Guild not found' });
  db.prepare('DELETE FROM accounts WHERE team_id = ?').run(t.id);
  db.prepare('DELETE FROM teams WHERE id = ?').run(t.id);
  log(req.user.id, 'info', `Guild ${gid} deleted`);
  return res.json({ ok: true });
});

router.get('/api/user/squad_info', requireAuth, (req, res) => {
  const gid = String(req.query.group_id || '');
  const t = db.prepare('SELECT * FROM teams WHERE group_id = ? AND user_id = ?').get(gid, req.user.id);
  if (!t) return res.json({ ok: false, error: 'Guild not found' });
  const accounts = db.prepare('SELECT * FROM accounts WHERE team_id = ?').all(t.id);
  return res.json({ ok: true, bots: accounts.map(accountView) });
});

router.post('/api/user/start_guild', requireAuth, (req, res) => {
  const clan = String(req.body.guild_id || '').trim();
  const count = parseInt(req.body.count, 10);
  const region = String(req.body.region || 'BD').toUpperCase();
  if (!clan || !/^\d+$/.test(clan)) return res.json({ ok: false, error: 'Enter a valid numeric Clan ID' });
  if (!count || count < 1) return res.json({ ok: false, error: 'Count must be at least 1' });
  const cd = engine.cooldownRemaining(req.user.id);
  if (cd > 0) return res.json({ ok: false, error: 'Cooldown active', cooldown: cd });
  if (req.user.credits < count) return res.json({ ok: false, error: 'Not enough credits' });

  const groupId = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const now = nowSec();
  const info = db.prepare(
    `INSERT INTO teams (group_id, user_id, clan_id, region, count, status, created_at, last_launch_at)
     VALUES (?, ?, ?, ?, ?, 'running', ?, ?)`
  ).run(groupId, req.user.id, clan, region, count, now, now);
  engine.spawnAccounts(info.lastInsertRowid, region, count);
  db.prepare('UPDATE users SET credits = credits - ? WHERE id = ?').run(count, req.user.id);
  db.prepare(
    'INSERT INTO history (user_id, username, guild_id, guild_name, region, count, at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(req.user.id, req.user.username, clan, 'Guild ' + clan, region, count, now);
  log(req.user.id, 'info', `Launched guild ${clan} with ${count} bots (${region})`);
  return res.json({ ok: true, group_id: groupId, launch_id: groupId });
});

router.post('/api/user/redeem', requireAuth, (req, res) => {
  const code = String(req.body.code || '').trim();
  const c = db.prepare('SELECT * FROM coupons WHERE code = ?').get(code);
  if (!c) return res.json({ ok: false, error: 'Invalid coupon' });
  if (c.used_by) return res.json({ ok: false, error: 'Coupon already used' });
  db.prepare('UPDATE coupons SET used_by = ? WHERE code = ?').run(req.user.username, code);
  db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(c.credits, req.user.id);
  log(req.user.id, 'info', `Redeemed coupon ${code} (+${c.credits} credits)`);
  return res.json({ ok: true, credits: c.credits });
});

router.get('/api/user/history', requireAuth, (req, res) => {
  const history = db.prepare('SELECT guild_id, guild_name, region, count, at FROM history WHERE user_id = ? ORDER BY id DESC LIMIT 50')
    .all(req.user.id);
  return res.json({ ok: true, history });
});

router.post('/api/user/change_password', requireAuth, (req, res) => {
  const oldP = String(req.body.old_password || '');
  const newP = String(req.body.new_password || '');
  if (!bcrypt.compareSync(oldP, req.user.password_hash)) {
    return res.json({ ok: false, error: 'Old password is wrong' });
  }
  if (newP.length < 4) return res.json({ ok: false, error: 'New password too short' });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(newP, 10), req.user.id);
  return res.json({ ok: true });
});

router.get('/api/notices', (req, res) => {
  const notices = db.prepare('SELECT id, title, message, created_at FROM notices ORDER BY id DESC LIMIT 20').all();
  return res.json({ ok: true, notices });
});

router.post('/api/account/pause', requireAuth, (req, res) => {
  return res.json({ ok: true });
});

router.post('/api/account/restart', requireAuth, (req, res) => {
  return res.json({ ok: true });
});

module.exports = { router };
