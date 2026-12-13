// GloryAPI — Rahat Glory panel rebuild.
// Serves the recovered frontend (public/) + the rebuilt JSON API (src/routes).
// Deploy: Railway / Render / any Node host. `npm start`.
const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const cookieSession = require('cookie-session');
const { db, setting } = require('./src/db');
const engine = require('./src/engine');
const { router: authRouter } = require('./src/routes/auth');
const { router: userRouter } = require('./src/routes/user');
const { router: adminRouter } = require('./src/routes/admin');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(
  cookieSession({
    name: 'glory_session',
    keys: [process.env.SESSION_SECRET || 'glory-dev-secret-change-me'],
    maxAge: 7 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
  })
);

// API first, then static pages.
app.use(authRouter);
app.use(userRouter);
app.use(adminRouter);

const pub = path.join(__dirname, 'public');
app.use('/assets', express.static(path.join(pub, 'assets')));
app.get('/', (req, res) => res.sendFile(path.join(pub, 'index.html')));
app.get('/login', (req, res) => res.sendFile(path.join(pub, 'index.html')));
app.get('/dashboard', (req, res) => res.sendFile(path.join(pub, 'dashboard.html')));
app.get('/admin-panel', (req, res) => res.sendFile(path.join(pub, 'admin.html')));
app.get('/index', (req, res) => res.sendFile(path.join(pub, 'index.html')));
app.use(express.static(pub));

app.use((req, res) => res.status(404).type('text/plain').send('Not found'));

// Seed staff accounts from env on boot (never commit real passwords).
function seedStaff(username, password, role) {
  if (!password) return;
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) return;
  db.prepare(
    'INSERT INTO users (username, password_hash, credits, role, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(username, bcrypt.hashSync(password, 10), 0, role, Math.floor(Date.now() / 1000));
  console.log(`[seed] created ${role} account: ${username}`);
}
seedStaff('__owner__', process.env.OWNER_PASSWORD, 'owner');
seedStaff('__admin__', process.env.ADMIN_PASSWORD, 'admin');

engine.start();

app.listen(PORT, () => {
  console.log(`[gloryapi] listening on :${PORT} (signup credits: ${setting('signup_credits', 0)})`);
});
