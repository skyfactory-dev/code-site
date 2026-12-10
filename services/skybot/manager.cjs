'use strict';
const fs         = require('fs');
const path       = require('path');
const { spawn }  = require('child_process');

const BOT_DIR    = path.join(__dirname, 'bot');
const USERS_DIR  = path.join(__dirname, '..', '..', 'users');

// Map: userId → { proc, status, startedAt, restarts, logs[] }
const instances  = new Map();

// ── Parse un fichier .env ──────────────────────────────────────
function parseEnvFile(filePath) {
  const env = {};
  if (!fs.existsSync(filePath)) return env;
  try {
    fs.readFileSync(filePath, 'utf8').split('\n').forEach(line => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const eq = trimmed.indexOf('=');
      if (eq === -1) return;
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (k) env[k] = v;
    });
  } catch {}
  return env;
}

// ── Démarrer un bot pour un utilisateur ───────────────────────
function startBot(userId) {
  if (instances.has(userId)) {
    const inst = instances.get(userId);
    if (inst.status === 'running') return { success: false, message: 'Déjà en cours d\'exécution' };
  }

  const envFile  = path.join(USERS_DIR, userId, 'env', 'skybot.env');
  const dataDir  = path.join(USERS_DIR, userId, 'database');
  const dataFile = path.join(dataDir, 'skybot.json');

  // Restauration automatique depuis skybot.json si le .env a disparu
  if (!fs.existsSync(envFile) && fs.existsSync(dataFile)) {
    try {
      const skybotData = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      if (skybotData.botConfig && (skybotData.botConfig.BOT_TOKEN || skybotData.botConfig.DISCORD_TOKEN)) {
        const envDir = path.join(USERS_DIR, userId, 'env');
        if (!fs.existsSync(envDir)) fs.mkdirSync(envDir, { recursive: true });
        const content = Object.entries(skybotData.botConfig).map(([k,v]) => `${k}=${v}`).join('\n');
        fs.writeFileSync(envFile, content);
        console.log(`[SkybotManager] ✅ skybot.env restauré depuis DB pour user=${userId}`);
      }
    } catch(e) {
      console.warn(`[SkybotManager] Erreur restauration env user=${userId}:`, e.message);
    }
  }

  const userEnv = parseEnvFile(envFile);
  const token   = userEnv.BOT_TOKEN || userEnv.DISCORD_TOKEN;
  if (!token) return { success: false, message: 'BOT_TOKEN manquant. Configurez votre bot dans le dashboard SkyBot.' };

  // Créer dossier data si absent
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(dataFile)) fs.writeFileSync(dataFile, JSON.stringify({ tournois: {} }, null, 2));

  const childEnv = {
    ...process.env,
    BOT_TOKEN:         token,
    DISCORD_TOKEN:     token,
    CLIENT_ID:         userEnv.CLIENT_ID  || process.env.CLIENT_ID || '',
    GUILD_ID:          userEnv.GUILD_ID   || '',
    PREFIX:            userEnv.PREFIX     || '!',
    SKYBOT_DATA_PATH:  dataFile,
    SKYBOT_USER_ID:    userId,
    NODE_OPTIONS:      '',
  };

  const inst = {
    userId,
    status:    'starting',
    startedAt: Date.now(),
    restarts:  (instances.get(userId)?.restarts || 0),
    logs:      [],
    proc:      null,
  };

  console.log(`[SkybotManager] 🚀 Démarrage bot user=${userId}`);

  const proc = spawn('node', ['index.js'], {
    cwd:   BOT_DIR,
    env:   childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  proc.stdout.on('data', chunk => {
    const line = chunk.toString().trim();
    inst.logs.push({ ts: Date.now(), line });
    if (inst.logs.length > 200) inst.logs.shift();
    if (line.includes('🟢 Connecté')) inst.status = 'running';
    console.log(`[SkyBot:${userId}] ${line}`);
  });

  proc.stderr.on('data', chunk => {
    const line = chunk.toString().trim();
    inst.logs.push({ ts: Date.now(), line: '⚠️ ' + line });
    if (inst.logs.length > 200) inst.logs.shift();
    console.error(`[SkyBot:${userId}] ERR: ${line}`);
  });

  proc.on('exit', (code, signal) => {
    console.log(`[SkybotManager] Bot user=${userId} arrêté (code=${code}, signal=${signal})`);
    inst.status = 'stopped';
    inst.proc   = null;
    instances.set(userId, inst);
  });

  proc.on('error', err => {
    console.error(`[SkybotManager] Erreur spawn user=${userId}:`, err.message);
    inst.status = 'error';
    instances.set(userId, inst);
  });

  inst.proc = proc;
  inst.status = 'starting';
  instances.set(userId, inst);

  return { success: true, message: 'Bot démarré' };
}

// ── Arrêter un bot ─────────────────────────────────────────────
function stopBot(userId) {
  const inst = instances.get(userId);
  if (!inst || !inst.proc) return { success: false, message: 'Bot non démarré' };
  try {
    inst.proc.kill('SIGTERM');
    setTimeout(() => {
      if (inst.proc && !inst.proc.killed) inst.proc.kill('SIGKILL');
    }, 5000);
    inst.status = 'stopped';
    return { success: true, message: 'Bot arrêté' };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

// ── Redémarrer un bot ──────────────────────────────────────────
function restartBot(userId) {
  stopBot(userId);
  // Attendre 1.5s pour que le process se termine
  return new Promise(resolve => {
    setTimeout(() => {
      const inst = instances.get(userId);
      if (inst) inst.restarts++;
      const r = startBot(userId);
      resolve(r);
    }, 1500);
  });
}

// ── Statut d'un bot ────────────────────────────────────────────
function getBotStatus(userId) {
  const inst = instances.get(userId);
  if (!inst) return { status: 'stopped', startedAt: null, restarts: 0, logs: [] };
  return {
    status:    inst.status,
    startedAt: inst.startedAt,
    restarts:  inst.restarts,
    logs:      inst.logs.slice(-50),
  };
}

// ── Statut de tous les bots ────────────────────────────────────
function getAllStatus() {
  const result = {};
  for (const [userId, inst] of instances) {
    result[userId] = { status: inst.status, startedAt: inst.startedAt, restarts: inst.restarts };
  }
  return result;
}

// ── Démarrage initial : lire tous les users avec skybot ────────
function initAll(users) {
  let started = 0;
  for (const user of users) {
    if (!user.services?.includes('skybot')) continue;
    const envFile = path.join(USERS_DIR, user.id, 'env', 'skybot.env');
    const env     = parseEnvFile(envFile);
    const token   = env.BOT_TOKEN || env.DISCORD_TOKEN;
    if (!token) {
      console.log(`[SkybotManager] User ${user.id}: skybot.env sans BOT_TOKEN, skip`);
      continue;
    }
    console.log(`[SkybotManager] Auto-démarrage bot: ${user.name} (${user.id})`);
    startBot(user.id);
    started++;
  }
  console.log(`[SkybotManager] ${started} bot(s) démarrés au démarrage`);
}

module.exports = { startBot, stopBot, restartBot, getBotStatus, getAllStatus, initAll, parseEnvFile };
