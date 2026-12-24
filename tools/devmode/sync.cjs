// ══════════════════════════════════════════════════════
//  DEVMODE — sync.cjs
//  Recopie et patche index.js → tools/devmode/server/index.js
//  Lance ce script depuis la racine du projet:
//    node tools/devmode/sync.cjs
//
//  Le serveur dev est une SANDBOX : base devdb.json, port 3001,
//  stockage cloud désactivé. Chaque patch est vérifié — si index.js
//  change de forme, le script s'arrête au lieu de générer un serveur
//  qui écrirait dans la base de production.
// ══════════════════════════════════════════════════════
const fs   = require('fs');
const path = require('path');

const ROOT       = path.join(__dirname, '..', '..');
const SERVER_DIR = path.join(__dirname, 'server');
const PUBLIC_DIR = path.join(__dirname, 'public');

[SERVER_DIR, PUBLIC_DIR].forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); });

// ── 1. Copier la DB sandbox (ne pas écraser si elle existe déjà) ──
const mainDb = path.join(ROOT, 'data', 'database.json');
const devDb  = path.join(SERVER_DIR, 'devdb.json');
if (!fs.existsSync(devDb)) {
  fs.copyFileSync(mainDb, devDb);
  console.log('✅ devdb.json créé depuis database.json (sandbox vierge)');
} else {
  console.log('ℹ️  devdb.json existant conservé (état sandbox préservé)');
}

// ── 2. Lire index.js principal ──
let code = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');

function replaceOnce(label, pattern, replacement) {
  const before = code;
  code = code.replace(pattern, replacement);
  if (code === before) {
    console.error(`\n❌ [sync] Ancre introuvable : ${label}`);
    console.error('   index.js a changé de forme — corriger devmode/sync.cjs avant de régénérer.');
    console.error('   Aucun fichier écrit (le serveur dev existant reste intact).\n');
    process.exit(1);
  }
}

// ── 2b. Tous les chemins __dirname de index.js désignent la racine du projet ──
// (index.js vit à la racine). Dans le fichier généré, __dirname vaut
// devmode/server : on les racine tous, sinon '/' et /logo/* renvoient 404.
const dirnameUses = (code.match(/__dirname/g) || []).length;
code = code.replace(/\b__dirname\b/g, 'ROOT_DIR');

// ── 3. En-tête + résolution depuis la racine ──
// require() résout depuis __dirname (devmode/server/), pas le CWD : on racine
// les require() relatifs (étape 5) et on charge .env depuis la racine.
code = `// ⚠️ DEVMODE — généré automatiquement par devmode/sync.cjs
// NE PAS ÉDITER MANUELLEMENT — relancer sync.cjs pour régénérer
// Source : index.js (racine du projet)
// DB sandbox : tools/devmode/server/devdb.json
// Port : 3001
process.env.DEVMODE = 'true';

const ROOT_DIR = require('path').resolve(__dirname, '../../..');
process.chdir(ROOT_DIR);
require('dotenv').config({ path: require('path').join(ROOT_DIR, '.env') });

// Sandbox : aucune session Discord depuis le serveur dev. Deux clients sur le
// même token font tomber la session de production — les bots ne se connectent
// donc jamais ici (les tokens restent dans .env pour la production).
for (const k of Object.keys(process.env)) {
  if (k === 'BOT_TOKEN' || k === 'DISCORD_TOKEN' || k.endsWith('_BOT_TOKEN')) delete process.env[k];
}

` + code;

// ── 4. Port + base sandbox ──
replaceOnce('PORT', /const PORT\s*=\s*portValide\(process\.env\.PORT\) \|\| portValide\(process\.env\.SERVER_PORT\) \|\| 3000;/, 'const PORT = process.env.DEVMODE_PORT || 3001;');
replaceOnce('DB_PATH', /const DB_PATH\s*=\s*path\.join\(DATA_DIR,\s*"database\.json"\);/, 'const DB_PATH = path.join(ROOT_DIR, "tools", "devmode", "server", "devdb.json");');

// ── 5. require() relatifs → chemins absolus depuis la racine ──
code = code.replace(/require\((["'])\.\/([^"']+)\1\)/g, (m, q, rel) =>
  `require(require('path').join(ROOT_DIR, ${JSON.stringify(rel)}))`);

// ── 5b. Données modifiables → sandbox (jamais les fichiers de production) ──
// Les assets (public/, logo/) restent lus à la racine, mais tout ce que le
// serveur dev écrit (ACTTD, incidents, staff, archive, builder, downloads)
// doit rester dans tools/devmode/server pour ne pas polluer la prod.
const SANDBOX = 'ROOT_DIR, "tools", "devmode", "server"';
replaceOnce('ACTTD sandbox', 'const ACTTD_FILE = path.join(DATA_DIR, "acttd", "status.json");',
  `const ACTTD_FILE = path.join(${SANDBOX}, "acttd", "status.json");`);
replaceOnce('incidents sandbox', 'const INCIDENTS_FILE = path.join(DATA_DIR, "incidents", "incidents.json");',
  `const INCIDENTS_FILE = path.join(${SANDBOX}, "incidents", "incidents.json");`);
replaceOnce('staff sandbox', 'const STAFF_FILE = path.join(DATA_DIR, "services-staff.json");',
  `const STAFF_FILE = path.join(${SANDBOX}, "services-staff.json");`);
replaceOnce('archive sandbox', 'const BANNED_ARCHIVE_PATH = path.join(DATA_DIR, "banned-archive.json");',
  `const BANNED_ARCHIVE_PATH = path.join(${SANDBOX}, "banned-archive.json");`);
replaceOnce('builder sandbox', 'const BUILDER_DIR = path.join(DATA_DIR, "builder-data");',
  `const BUILDER_DIR = path.join(${SANDBOX}, "builder-data");`);
replaceOnce('downloads sandbox', "const DOWNLOADS_DIR = path.join(ROOT_DIR, 'downloads');",
  `const DOWNLOADS_DIR = path.join(${SANDBOX}, 'downloads');`);
replaceOnce('mkdir acttd', 'fs.mkdirSync(path.join(DATA_DIR, "acttd"), { recursive: true });',
  'fs.mkdirSync(path.dirname(ACTTD_FILE), { recursive: true });');
replaceOnce('mkdir incidents', 'fs.mkdirSync(path.join(DATA_DIR, "incidents"), { recursive: true });',
  'fs.mkdirSync(path.dirname(INCIDENTS_FILE), { recursive: true });');
replaceOnce('devmode file sandbox', 'const DEV_MODE_FILE = path.join(DATA_DIR, "devmode.json");',
  `const DEV_MODE_FILE = path.join(${SANDBOX}, "devmode.json");`);

// ── 5c. Pas d'auto-démarrage des bots SkyBot (jetons lus dans users/*/env) ──
replaceOnce('autostart bots skybot', 'skybotManager.initAll(db.users);',
  'if (!process.env.DEVMODE) skybotManager.initAll(db.users); // DEVMODE : pas de bots');

// ── 6. Pas de stockage cloud en devmode ──
// La sandbox ne doit jamais lire ni écrire les bases cloud de production :
// persistenceReady reste false, donc tout persistJSON() est un no-op.
replaceOnce('stockage cloud', 'initializePersistentStorage().catch(',
  'Promise.resolve(/* DEVMODE : stockage cloud désactivé */).catch(');

// ── 7. Injection barre développeur AVANT les fichiers statiques ──
const DEVBAR_MIDDLEWARE = `
// ══════════════════════════════════════════════════════
//  DEVMODE — Injection barre développeur dans les pages HTML
// ══════════════════════════════════════════════════════
app.use((req, res, next) => {
  const ext = path.extname(req.path);
  if (ext && ext !== '.html') return next();
  const tryPaths = req.path === '/'
    ? [path.join('public','index.html')]
    : [path.join('public', req.path), path.join('public', req.path, 'index.html')];
  const found = tryPaths.find(p => fs.existsSync(p) && fs.statSync(p).isFile());
  if (!found) return next();
  let html = fs.readFileSync(found, 'utf8');
  const devbarTag = '<link rel="stylesheet" href="/devmode-bar.css">';
  const devbarScript =
    '<script>window.__DEVMODE__=true;</script>' +
    '<script src="/devmode-bar.js" defer></script>';
  html = html.includes('</head>')
    ? html.replace('</head>', devbarTag + '</head>')
    : html;
  html = html.includes('</body>')
    ? html.replace('</body>', devbarScript + '</body>')
    : html + devbarScript;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});
`;

// La barre doit être injectée AVANT la route '/' (sinon l'accueil la contourne).
replaceOnce('middleware devbar', "app.get('/', (req, res) => {",
  DEVBAR_MIDDLEWARE + "app.get('/', (req, res) => {");
// CSS/JS de la barre : servis depuis devmode/public, après les pages statiques.
replaceOnce('static devmode', 'app.use(express.static("public"));',
  'app.use(express.static("public"));\n' +
  '// Barre devmode : CSS/JS servis depuis devmode/public (chemin Windows-safe)\n' +
  'app.use(express.static(path.join(__dirname, "..", "public")));\n');

// ── 8. Routes DEVMODE (aucune auth : port 3001 uniquement) ──
const DEVMODE_ROUTES = `
// ══════════════════════════════════════════════════════
//  DEVMODE — Routes de la sandbox (aucune auth)
// ══════════════════════════════════════════════════════
const DEVMODE_LABELS = {
  user: 'User Dev', beta_tester: 'Bêta Dev', trial_moderateur: 'Trial Modo Dev',
  moderateur: 'Modérateur Dev', admin: 'Admin Dev', superadmin: 'Super Admin Dev', builder: 'Builder Dev'
};
// Source unique des rôles : le catalogue serveur (services/roles.js).
const DEVMODE_ROLES = roles.ROLE_ORDER;

app.get('/devmode/status', (req, res) => {
  const users = db.users.map(u => ({
    id: u.id, username: u.username || u.name, role: u.role,
    email: u.email, skipVerification: u.skipVerification
  }));
  const pending = (db.serviceRequests || []).filter(r => r.status === 'pending');
  res.json({
    devmode: true, port: PORT, db: DB_PATH, sandbox: true,
    users, roles: DEVMODE_ROLES, pendingRequests: pending.length,
    totalRequests: (db.serviceRequests || []).length
  });
});

app.put('/devmode/role', (req, res) => {
  const { userId, role } = req.body || {};
  if (!DEVMODE_ROLES.includes(role)) return res.status(400).json({ error: 'Rôle invalide' });
  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ error: 'User introuvable' });
  const oldRole = user.role;
  user.role = role;
  saveDB();
  console.log('[DEVMODE] 🔧 Rôle ' + (user.username || user.name) + ' : ' + oldRole + ' → ' + role);
  res.json({ ok: true, user: { id: user.id, username: user.username || user.name, role: user.role } });
});

app.put('/devmode/option', (req, res) => {
  const { userId, option, value } = req.body || {};
  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ error: 'User introuvable' });
  if (!['skipVerification'].includes(option)) return res.status(400).json({ error: 'Option invalide' });
  user[option] = value;
  saveDB();
  res.json({ ok: true });
});

app.post('/devmode/approve-all', (req, res) => {
  if (!db.serviceRequests) db.serviceRequests = [];
  let count = 0;
  db.serviceRequests.forEach(r => {
    if (r.status === 'pending') { r.status = 'approved'; r.resolvedAt = Date.now(); count++; }
  });
  saveDB();
  res.json({ ok: true, count });
});

app.post('/devmode/reject-all', (req, res) => {
  if (!db.serviceRequests) db.serviceRequests = [];
  let count = 0;
  db.serviceRequests.forEach(r => {
    if (r.status === 'pending') { r.status = 'rejected'; r.resolvedAt = Date.now(); count++; }
  });
  saveDB();
  res.json({ ok: true, count });
});

app.post('/devmode/reset-db', (req, res) => {
  try {
    const mainData = fs.readFileSync(path.join(ROOT_DIR, 'data', 'database.json'), 'utf8');
    fs.writeFileSync(path.join(ROOT_DIR, 'tools', 'devmode', 'server', 'devdb.json'), mainData);
    loadDB();
    console.log('[DEVMODE] 🔄 DB sandbox réinitialisée depuis data/database.json');
    res.json({ ok: true, msg: 'DB sandbox réinitialisée depuis data/database.json' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Connexion en tant qu'un utilisateur existant (vraie session en mémoire).
app.post('/devmode/login-as', (req, res) => {
  const { userId } = req.body || {};
  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ error: 'User introuvable' });
  const token = createSession(user.id, user.role || 'user');
  console.log('[DEVMODE] 🔑 Login-as: ' + (user.username || user.name) + ' (' + user.role + ')');
  res.json({ ok: true, token, user: {
    id: user.id, name: user.username || user.name, username: user.username || user.name,
    role: user.role, email: user.email, services: user.services || []
  }});
});

// Connexion rapide par rôle (compte sandbox devmode-<role>, sans mot de passe).
app.post('/devmode/login-as-role', (req, res) => {
  const { role } = req.body || {};
  if (!DEVMODE_ROLES.includes(role)) return res.status(400).json({ error: 'Rôle invalide' });
  const devId = 'devmode-' + role;
  let devUser = db.users.find(u => u.id === devId);
  if (!devUser) {
    devUser = {
      id: devId, name: DEVMODE_LABELS[role], username: DEVMODE_LABELS[role],
      email: devId + '@devmode.local', password: uuidv4(), role,
      skipVerification: true, services: ['skybot','patience','sertourn','acting','skweby','skypointy','skymail'],
      createdAt: Date.now()
    };
    db.users.push(devUser);
  } else {
    devUser.role = role;
  }
  saveDB();
  const token = createSession(devId, role);
  console.log('[DEVMODE] 🎭 Login-as-role: ' + role);
  res.json({ ok: true, token, user: {
    id: devId, name: DEVMODE_LABELS[role], username: DEVMODE_LABELS[role],
    role, email: devId + '@devmode.local', services: devUser.services
  }});
});

app.post('/devmode/resync', (req, res) => {
  try {
    require('child_process').execSync('node tools/devmode/sync.cjs', { stdio: 'pipe', cwd: ROOT_DIR });
    res.json({ ok: true, msg: 'Resync effectué — relancez le serveur devmode' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/devmode/logs', (req, res) => {
  res.json({ logs: serverLogs.slice(-200) });
});

app.get('/devmode/panel', (req, res) => {
  const f = path.join(__dirname, '..', 'panel.html');
  if (fs.existsSync(f)) res.sendFile(f);
  else res.send('<h1>Panel not found</h1>');
});

`;

replaceOnce('routes devmode', 'persistenceReadyPromise.then(() => {',
  DEVMODE_ROUTES + '\npersistenceReadyPromise.then(() => {');

// ── 9. Vérifications : rien de destructif ne doit subsister ──
const problems = [];
if (!/process\.env\.DEVMODE_PORT \|\| 3001/.test(code)) problems.push('port 3001 non appliqué');
if (!/const DB_PATH = path\.join\(ROOT_DIR, "tools", "devmode", "server", "devdb\.json"\)/.test(code)) problems.push('base sandbox non appliquée');
if (/const PORT = portValide\(process\.env\.PORT\)/.test(code)) problems.push('port de production encore présent');
if (/const DB_PATH = path\.join\(DATA_DIR, "database\.json"\)/.test(code)) problems.push('base de production encore présente');
if (!/DEVMODE : stockage cloud désactivé/.test(code)) problems.push('stockage cloud encore actif');
if (!/Injection barre développeur/.test(code)) problems.push('barre devmode non injectée');
if (!/path\.join\(__dirname, "\.\.", "public"\)/.test(code)) problems.push('assets de la barre non servis');
if (!/devmode\/login-as-role/.test(code)) problems.push('route login-as-role absente');
if (/require\((["'])\.\//.test(code)) problems.push('require() relatif restant (cassé depuis devmode/server)');
if (!/const ACTTD_FILE = path\.join\(ROOT_DIR, "tools", "devmode", "server"/.test(code)) problems.push('ACTTD non isolé dans la sandbox');
if (!/const STAFF_FILE = path\.join\(ROOT_DIR, "tools", "devmode", "server"/.test(code)) problems.push('staff non isolé dans la sandbox');
const dirnameLeft = code.match(/__dirname/g) || [];
if (dirnameLeft.length !== 3) problems.push('__dirname inattendu : ' + dirnameLeft.length + ' (chemins de données à raciner via ROOT_DIR)');
if (!/if \(!process\.env\.DEVMODE\) skybotManager\.initAll/.test(code)) problems.push('auto-démarrage des bots non désactivé');
if (!/k\.endsWith\('_BOT_TOKEN'\)/.test(code)) problems.push('jetons Discord non neutralisés dans la sandbox');
if (problems.length) {
  console.error('\n❌ [sync] Génération refusée :\n   - ' + problems.join('\n   - '));
  console.error('   Aucun fichier écrit.\n');
  process.exit(1);
}

// ── 10. Acttd sandbox : copie de l'état courant si absente ──
const devActtd = path.join(SERVER_DIR, 'acttd', 'status.json');
if (!fs.existsSync(devActtd)) {
  fs.mkdirSync(path.dirname(devActtd), { recursive: true });
  try { fs.copyFileSync(path.join(ROOT, 'data', 'acttd', 'status.json'), devActtd); } catch {}
}

// ── 11. Écrire le fichier patché ──
fs.writeFileSync(path.join(SERVER_DIR, 'index.js'), code);
console.log('✅ devmode/server/index.js généré avec succès');
console.log('');
console.log('📋 Pour démarrer le serveur devmode:');
console.log('   node tools/devmode/server/index.js');
console.log('');
console.log('🔧 Accéder au panel devmode:');
console.log('   http://localhost:3001/devmode/panel');
