'use strict';
require('dotenv').config();
const { Client, GatewayIntentBits, Collection, REST, Routes } = require('discord.js');
const fs   = require('fs');
const path = require('path');

const BOT_TOKEN = process.env.BOT_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID  = process.env.GUILD_ID;

if (!BOT_TOKEN) {
  console.warn('⚠️  [Bot] BOT_TOKEN manquant — bot Discord désactivé.');
  module.exports = null;
  return;
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.commands = new Collection();

// ── Chargement des commandes ──────────────────────────────
const cmdDir   = path.join(__dirname, 'commandes');
const cmdFiles = fs.readdirSync(cmdDir).filter(f => f.endsWith('.js'));

const slashData = [];
for (const file of cmdFiles) {
  try {
    const cmd = require(path.join(cmdDir, file));
    client.commands.set(cmd.data.name, cmd);
    slashData.push(cmd.data.toJSON());
    console.log(`[Bot] ✅ Commande chargée : /${cmd.data.name}`);
  } catch(e) {
    console.error(`[Bot] ❌ Erreur commande ${file} :`, e.message);
  }
}

// ── Deploy slash commands ─────────────────────────────────
async function deployCommands() {
  try {
    const rest = new REST({ version: '10' }).setToken(BOT_TOKEN);
    if (GUILD_ID && GUILD_ID !== '0') {
      await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: slashData });
      console.log(`[Bot] Commandes slash enregistrées sur le serveur ${GUILD_ID}.`);
    } else {
      await rest.put(Routes.applicationCommands(CLIENT_ID), { body: slashData });
      console.log('[Bot] Commandes slash enregistrées globalement.');
    }
  } catch(e) {
    console.warn('[Bot] Deploy commandes :', e.message);
  }
}

// ── Ready ─────────────────────────────────────────────────
client.once('clientReady', async () => {
  console.log(`[Bot] 🟢 Connecté en tant que ${client.user.tag}`);
  if (CLIENT_ID) await deployCommands();
});

// ── Interactions ──────────────────────────────────────────
client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;
  const cmd = client.commands.get(interaction.commandName);
  if (!cmd) return;
  try {
    await cmd.execute(interaction);
  } catch(e) {
    console.error(`[Bot] Erreur /${interaction.commandName} :`, e.message);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: '❌ Erreur interne.', ephemeral: true }).catch(() => {});
    }
  }
});

// ── Login ─────────────────────────────────────────────────
client.login(BOT_TOKEN)
  .then(() => console.log('[Bot] 🔑 Connexion Discord en cours…'))
  .catch(e => console.error('[Bot] ❌ Login Discord échoué :', e.message));

module.exports = client;