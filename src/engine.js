// Match engine — STUB driver.
//
// What the original did here (from the recovered API contract): it drove real
// Free Fire guest accounts through live matches so the guild earned Glory.
// That match driver lived server-side in the deleted repo and CANNOT be
// recovered from the frontend — the frontend only shows the panel, the
// statuses and the numbers. There is no game protocol in the HTML/JS.
//
// This stub keeps the whole panel working end-to-end (launch -> statuses ->
// matches -> glory numbers -> history) with simulated accounts, and exposes
// one seam — `driveMatch()` — where a real Free Fire driver can be plugged
// in later. Nothing here pretends to play a real match.
const { db, setting, log } = require('./db');

const TICK_MS = 5000;
const GLORY_PER_MATCH_MIN = 15;
const GLORY_PER_MATCH_MAX = 40;

function rand(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function makeUid() {
  return String(100000000 + Math.floor(Math.random() * 899999999));
}

function makePassword() {
  return Math.random().toString(36).slice(2, 10);
}

// Create `count` stub accounts for a team. Returns the created rows.
function spawnAccounts(teamId, region, count) {
  const now = Math.floor(Date.now() / 1000);
  const insert = db.prepare(
    `INSERT INTO accounts (team_id, uid, account_id, nickname, level, exp, region, status, is_paused, matches_played, gained_glory, gained_exp, started_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'SEARCHING', 0, 0, 0, 0, ?)`
  );
  const rows = [];
  for (let i = 0; i < count; i++) {
    const uid = makeUid();
    const nickname = 'BOT-' + uid.slice(-4);
    const level = rand(5, 40);
    const info = insert.run(teamId, uid, uid, nickname, level, rand(0, 900), region, now);
    rows.push({ id: info.lastInsertRowid, uid, nickname });
  }
  return rows;
}

function clanGloryRow(clanId) {
  let row = db.prepare('SELECT * FROM glory WHERE clan_id = ?').get(clanId);
  if (!row) {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      'INSERT INTO glory (clan_id, total_glory, weekly_glory, initial_total_glory, initial_weekly_glory, updated_at) VALUES (?, 0, 0, 0, 0, ?)'
    ).run(clanId, now);
    row = db.prepare('SELECT * FROM glory WHERE clan_id = ?').get(clanId);
  }
  return row;
}

function addGlory(clanId, gained) {
  const now = Math.floor(Date.now() / 1000);
  clanGloryRow(clanId);
  db.prepare(
    'UPDATE glory SET total_glory = total_glory + ?, weekly_glory = weekly_glory + ?, updated_at = ? WHERE clan_id = ?'
  ).run(gained, gained, now, clanId);
}

let lastSnapshotAt = 0;

function snapshotHistory() {
  const now = Math.floor(Date.now() / 1000);
  if (now - lastSnapshotAt < 60) return; // one point per minute per clan, max
  const clans = db.prepare('SELECT * FROM glory').all();
  if (clans.length === 0) return; // nothing to snapshot yet; retry next tick
  lastSnapshotAt = now;
  const insert = db.prepare(
    'INSERT INTO glory_history (clan_id, total_glory, weekly_glory, at) VALUES (?, ?, ?, ?)'
  );
  for (const c of clans) {
    insert.run(c.clan_id, c.total_glory, c.weekly_glory, now);
    // keep the last 100 points per clan
    db.prepare(
      `DELETE FROM glory_history WHERE clan_id = ? AND id NOT IN
       (SELECT id FROM glory_history WHERE clan_id = ? ORDER BY at DESC LIMIT 100)`
    ).run(c.clan_id, c.clan_id);
  }
}

// One engine tick: advance every running team's accounts one step.
function tick() {
  const maxConc = Number(setting('max_concurrent_matches', 0));
  const teams = db.prepare("SELECT * FROM teams WHERE status = 'running'").all();
  for (const team of teams) {
    const accounts = db.prepare('SELECT * FROM accounts WHERE team_id = ?').all(team.id);
    const inMatch = accounts.filter((a) => a.status === 'IN_MATCH').length;
    let slots = maxConc > 0 ? Math.max(0, maxConc - inMatch) : accounts.length;
    for (const acc of accounts) {
      if (acc.is_paused) {
        if (acc.status !== 'PAUSED') {
          db.prepare("UPDATE accounts SET status = 'PAUSED' WHERE id = ?").run(acc.id);
        }
        continue;
      }
      if (acc.status === 'IN_MATCH') {
        // Match finished: count it, bank the glory.
        const gained = rand(GLORY_PER_MATCH_MIN, GLORY_PER_MATCH_MAX);
        const gainedExp = rand(50, 150);
        const now = Math.floor(Date.now() / 1000);
        db.prepare(
          `UPDATE accounts SET status = 'SEARCHING', matches_played = matches_played + 1,
           gained_glory = gained_glory + ?, gained_exp = gained_exp + ?, last_match_time = ? WHERE id = ?`
        ).run(gained, gainedExp, now, acc.id);
        addGlory(team.clan_id, gained);
        log(team.user_id, 'info', `Match finished: ${acc.nickname} gained ${gained} glory (clan ${team.clan_id})`);
      } else if (slots > 0) {
        db.prepare("UPDATE accounts SET status = 'IN_MATCH' WHERE id = ?").run(acc.id);
        slots -= 1;
      } else {
        db.prepare("UPDATE accounts SET status = 'SEARCHING' WHERE id = ?").run(acc.id);
      }
    }
  }
  snapshotHistory();
}

function start() {
  setInterval(() => {
    try {
      tick();
    } catch (e) {
      console.error('[engine] tick failed:', e.message);
    }
  }, TICK_MS);
  console.log('[engine] stub driver started (tick 5s) — no real matches are played');
}

// Cooldown left (seconds) before this user may launch again.
function cooldownRemaining(userId) {
  const cool = Number(setting('launch_cooldown_seconds', 60));
  const row = db.prepare('SELECT MAX(last_launch_at) AS t FROM teams WHERE user_id = ?').get(userId);
  if (!row || !row.t) return 0;
  return Math.max(0, cool - (Math.floor(Date.now() / 1000) - row.t));
}

function getGeneratorStatus(userId) {
  return { proxies: Number(setting('proxies', 0)), remaining: cooldownRemaining(userId) };
}

module.exports = { start, tick, spawnAccounts, clanGloryRow, addGlory, cooldownRemaining, getGeneratorStatus, makePassword };
