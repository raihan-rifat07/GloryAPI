# GloryAPI — Rahat Glory Panel (Rebuild)

<div align="center">
  <img src="https://img.shields.io/badge/Node-24-green?style=for-the-badge&logo=node.js" alt="Node" />
  <img src="https://img.shields.io/badge/Express-4-black?style=for-the-badge&logo=express" alt="Express" />
  <img src="https://img.shields.io/badge/SQLite-built--in-blue?style=for-the-badge&logo=sqlite" alt="SQLite" />
  <img src="https://img.shields.io/badge/Railway-ready-purple?style=for-the-badge&logo=railway" alt="Railway" />
</div>

<br/>

Free Fire guild-glory farming panel, rebuilt from the live deployment after the
original repo was lost. Users spend credits to launch bot squads into a guild;
the bots play matches and the guild's Glory climbs. The panel tracks every
account live (Searching / In Match / Paused), the guild's glory numbers and
history, and an admin panel runs users, credits, coupons and notices.

> [!NOTE]
> The original repo is gone — this rebuild was reverse engineered from the
> live Railway app's own frontend (pages + API contract). The panel, the API
> surface and the flows match the original. The one part that cannot be
> recovered from a frontend is the original Free Fire match driver (it lived
> server-side), so the engine here is a clearly-marked stub that simulates
> matches. See [The engine](#the-engine).

## How it works

```mermaid
flowchart LR
    U[User] -->|credits| L[Launch guild]
    L --> E[Engine tick · 5s]
    E --> B[Bot accounts]
    B -->|matches| G[Guild glory]
    G --> P[Panel: live stats, chart, history]
    A[Admin] -->|credits / coupons / notices| U
```

1. **Register / login** — cookie session, bcrypt passwords. Staff accounts are
   `__owner__` (Owner) and `__admin__` (Admin), seeded from env.
2. **Credits** — launching costs 1 credit per bot. Credits come from the
   admin, from coupons (`/api/user/redeem`), or from signup bonus
   (`signup_credits`, set by the owner).
3. **Launch** — enter a numeric Clan ID, bot count and region
   (`POST /api/user/start_guild`). A per-user cooldown applies between
   launches (default 60s).
4. **Live tracking** — `/api/stats` + `/api/teams` feed the dashboard:
   per-account status, matches played, glory gained, uptime, and the guild's
   live glory with a history chart (`/api/clan/info`). Baseline reset
   (`/api/clan/reset_baseline`) measures glory gained since a point in time.
5. **Admin** — users, credits, coupons, squads, logs, history, notices,
   engine tuning (`max_concurrent_matches`, timeouts, token TTL).

## The engine

`src/engine.js` ticks every 5 seconds and advances every running squad:
`SEARCHING → IN_MATCH → match completes → glory banked → SEARCHING`.
It honours `max_concurrent_matches` (0 = unlimited) and the pause state.

This is a **stub driver**: it simulates matches so the whole panel works
end-to-end, but it does not play a real Free Fire match. The real driver
plugs in at one seam — replace the match-completion step in `tick()` with a
call to your game driver. Nothing here pretends otherwise.

## API

Base: same origin. Auth is a signed cookie session; all `/api/*` except
`/api/notices` and the auth login/register calls need it.

| Method & path | What it does |
| --- | --- |
| `POST /api/auth/register` | `{username, password}` → create user (+ signup credits) |
| `POST /api/auth/login` | `{username, password}` → session |
| `GET /api/auth/me` | Current user + credits + `generator_status` |
| `POST /api/auth/logout` | Clear session |
| `GET /api/stats` | Own accounts, logs, `generator_status`, `max_concurrent_matches` |
| `GET /api/teams` | Own guild squads (full team view) |
| `GET /api/progress?launch_id=` | Launch progress `{step, total, done, stage_text}` |
| `GET /api/clan/info?clan_id=&region=` | Live glory `{total_glory, weekly_glory, initial_*, history}` |
| `POST /api/clan/reset_baseline` | `{clan_id, region}` → reset glory baseline |
| `POST /api/team/action` | `{group_id, action: toggle_pause \| restart}` |
| `POST /api/team/delete` | `{group_id}` |
| `GET /api/user/squad_info?group_id=` | Bots with nickname/uid/token/password (export) |
| `POST /api/user/start_guild` | `{guild_id, count, region}` → launch (costs credits) |
| `POST /api/user/redeem` | `{code}` → coupon credits |
| `GET /api/user/history` | Own launch history |
| `POST /api/user/change_password` | `{old_password, new_password}` |
| `GET /api/notices` | Public notices |
| `POST /api/account/pause` · `restart` | Per-account controls (compat) |
| `POST /api/admin/login` | `{password}` → owner/admin session |
| `GET /api/admin/stats` | Totals: users, credits, bots, matches, glory, coupons |
| `GET /api/admin/users` | Users + squad counts |
| `POST /api/admin/user/action` | `reset_password` / `create_user` / `delete_user` |
| `POST /api/admin/credits/add` | `{username, amount}` |
| `GET/POST /api/admin/coupons` · `coupon/create` · `coupon/delete` | Coupon shop |
| `GET/POST /api/admin/notices` · `notice/create` · `notice/dismiss` | Notices |
| `GET /api/admin/history` · `/api/admin/logs` · `/api/admin/squads` | Oversight |
| `GET/POST /api/admin/settings` | Engine tuning |
| `GET/POST /api/admin/owner/signup_credits` | Signup bonus (owner only) |
| `POST /api/admin/bulk` | `{action: pause_all \| resume_all}` |

## Pages

| Route | File | What it is |
| --- | --- | --- |
| `/` | `public/index.html` | Login / register |
| `/dashboard` | `public/dashboard.html` | User panel: launch, squads, glory, history |
| `/admin-panel` | `public/admin.html` | Admin & owner panel |

The pages are the recovered originals; the backend implements exactly the
API contract they call.

## Project structure

```text
server.js                 # Express app, static pages, staff seeding
src/
├── db.js                 # SQLite schema + settings + logging
├── engine.js             # Match engine (stub driver, 5s tick)
└── routes/
    ├── auth.js           # register / login / me / logout / admin login
    ├── user.js           # stats, teams, launch, redeem, clan, history
    └── admin.js          # stats, users, credits, coupons, notices, settings
public/
├── index.html            # login / register
├── dashboard.html        # user panel
├── admin.html            # admin panel
└── assets/logo.png
```

## Setup

```bash
npm install
cp .env.example .env   # fill SESSION_SECRET + OWNER_PASSWORD / ADMIN_PASSWORD
npm start              # http://localhost:3000
```

### Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | Listen port (default 3000) |
| `SESSION_SECRET` | Cookie signing secret — set a long random value in production |
| `OWNER_PASSWORD` | Seeds the `__owner__` account on first boot |
| `ADMIN_PASSWORD` | Seeds the `__admin__` account on first boot |
| `DATABASE_PATH` | SQLite file (default `./data/glory.db`) |

First run: set `OWNER_PASSWORD`, start once, log in to `/admin-panel`
with it, then set the signup credits and create coupons. The owner can
rotate staff passwords from the server (delete the user row + re-seed), or
change them via the admin user actions.

## Deploy (Railway)

1. Push this repo to GitHub, create a Railway project from it.
2. Set env vars: `SESSION_SECRET`, `OWNER_PASSWORD`, `ADMIN_PASSWORD`.
3. Railway runs `npm start` (`railway.json` is included). SQLite lives in
   `./data/` — attach a Railway volume at `/app/data` so the database
   survives restarts, or set `DATABASE_PATH` to the volume path.

## License

MIT — see [LICENSE](LICENSE).
