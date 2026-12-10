import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Client, GatewayIntentBits, Collection, Partials, REST, Routes, SlashCommandBuilder } from "discord.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BOT_TOKEN  = process.env.BOT_TOKEN  || process.env.DISCORD_TOKEN;
const CLIENT_ID  = process.env.CLIENT_ID;
const GUILD_ID   = process.env.GUILD_ID;
const USER_ID    = process.env.SKYBOT_USER_ID || "unknown";
const DATA_PATH  = process.env.SKYBOT_DATA_PATH;

// Chemin vers les commandes approuvées et messages personnalisés
function getUserDataPath(file) {
  if (DATA_PATH) {
    return path.join(path.dirname(DATA_PATH), file);
  }
  return path.join(__dirname, "..", "..", "..", "users", USER_ID, "database", file);
}

function loadApprovedCmds() {
  try {
    const p = getUserDataPath("skybot-approved-cmds.json");
    if (!fs.existsSync(p)) return [];
    return JSON.parse(fs.readFileSync(p, "utf8")) || [];
  } catch { return []; }
}

function loadCustomMessages() {
  try {
    const p = getUserDataPath("skybot-messages.json");
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, "utf8")) || {};
  } catch { return {}; }
}

if (!BOT_TOKEN) {
  console.error(`[SkyBot:${USER_ID}] ❌ BOT_TOKEN manquant — arrêt.`);
  process.exit(1);
}

// ── Client Discord ──
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Channel],
});

client.commands = new Collection();
// Map pour les commandes personnalisées : trigger → response
const customCommandResponses = new Map();

// ── Chargement des commandes built-in ──
const cmdDir   = path.join(__dirname, "commands");
const cmdFiles = fs.readdirSync(cmdDir).filter(f => f.endsWith(".js"));
const cmdData  = [];

for (const file of cmdFiles) {
  try {
    const mod = await import(`file://${path.join(cmdDir, file)}`);
    const cmd = mod.default;
    if (!cmd?.data || !cmd?.execute) continue;

    // Injecter les messages personnalisés dans la commande
    const customMsgs = loadCustomMessages();
    const cmdName = cmd.data.name;
    if (customMsgs[cmdName]) {
      cmd._customMessage = customMsgs[cmdName];
    }

    client.commands.set(cmdName, cmd);
    cmdData.push(cmd.data.toJSON());
    console.log(`[SkyBot:${USER_ID}] ✅ Cmd built-in: /${cmdName}`);
  } catch (e) {
    console.error(`[SkyBot:${USER_ID}] ❌ Cmd ${file}:`, e.message);
  }
}

// ── Chargement des commandes personnalisées approuvées ──
const approvedCmds = loadApprovedCmds();
if (approvedCmds.length > 0) {
  console.log(`[SkyBot:${USER_ID}] 📋 ${approvedCmds.length} commande(s) personnalisée(s) trouvée(s)`);
  for (const cmd of approvedCmds) {
    try {
      if (!cmd.trigger || !cmd.response) continue;
      // Valider le trigger (lettres/chiffres uniquement)
      const cleanTrigger = cmd.trigger.toLowerCase().replace(/[^a-z0-9_-]/g, "").substring(0, 32);
      if (!cleanTrigger) continue;
      // Ne pas écraser une commande built-in
      if (client.commands.has(cleanTrigger)) {
        console.warn(`[SkyBot:${USER_ID}] ⚠️ Commande /${cleanTrigger} ignorée (conflit avec built-in)`);
        continue;
      }
      const desc = (cmd.description || "Commande personnalisée").substring(0, 100);
      const slashCmd = new SlashCommandBuilder()
        .setName(cleanTrigger)
        .setDescription(desc);
      cmdData.push(slashCmd.toJSON());
      customCommandResponses.set(cleanTrigger, cmd);
      console.log(`[SkyBot:${USER_ID}] ✅ Cmd perso: /${cleanTrigger}`);
    } catch (e) {
      console.error(`[SkyBot:${USER_ID}] ❌ Cmd perso ${cmd.trigger}:`, e.message);
    }
  }
}

// ── Deploy slash commands ──
async function deployCommands() {
  if (!CLIENT_ID) { console.warn(`[SkyBot:${USER_ID}] ⚠️ CLIENT_ID manquant, pas de deploy`); return; }
  try {
    const rest = new REST({ version: "10" }).setToken(BOT_TOKEN);
    if (GUILD_ID) {
      await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: cmdData });
      console.log(`[SkyBot:${USER_ID}] ✅ ${cmdData.length} commande(s) déployée(s) sur guild ${GUILD_ID}`);
    } else {
      await rest.put(Routes.applicationCommands(CLIENT_ID), { body: cmdData });
      console.log(`[SkyBot:${USER_ID}] ✅ ${cmdData.length} commande(s) déployée(s) globalement`);
    }
  } catch (e) {
    console.warn(`[SkyBot:${USER_ID}] ⚠️ Deploy commandes:`, e.message);
  }
}

// ── Auto-créer le rôle "Annonce tournoi" sur le serveur si absent ──
async function ensureAnnonceTournoiRole(guild) {
  try {
    const exists = guild.roles.cache.find(r => r.name === "Annonce tournoi");
    if (!exists) {
      await guild.roles.create({
        name: "Annonce tournoi",
        color: 0x3b82f6,
        reason: "Rôle créé automatiquement par SkyBot pour les annonces de tournois",
        mentionable: true,
      });
      console.log(`[SkyBot:${USER_ID}] ✅ Rôle "Annonce tournoi" créé sur ${guild.name}`);
    } else {
      console.log(`[SkyBot:${USER_ID}] ℹ️ Rôle "Annonce tournoi" déjà présent sur ${guild.name}`);
    }
  } catch(e) {
    console.warn(`[SkyBot:${USER_ID}] ⚠️ Impossible de créer le rôle "Annonce tournoi":`, e.message);
  }
}

// ── Ready ──
client.once("clientReady", async () => {
  console.log(`[SkyBot:${USER_ID}] 🟢 Connecté: ${client.user.tag}`);
  await deployCommands();
  // Vérifier le rôle "Annonce tournoi" sur tous les serveurs actifs
  if (GUILD_ID) {
    const guild = client.guilds.cache.get(GUILD_ID);
    if (guild) await ensureAnnonceTournoiRole(guild);
  } else {
    for (const guild of client.guilds.cache.values()) {
      await ensureAnnonceTournoiRole(guild);
    }
  }
});

// ── Rejoindre un nouveau serveur ──
client.on("guildCreate", async (guild) => {
  console.log(`[SkyBot:${USER_ID}] 🏠 Rejoint le serveur: ${guild.name}`);
  await ensureAnnonceTournoiRole(guild);
});

// ── Interactions ──
client.on("interactionCreate", async interaction => {
  if (!interaction.isChatInputCommand()) return;

  const cmdName = interaction.commandName;

  // Vérifier d'abord les commandes personnalisées
  if (customCommandResponses.has(cmdName)) {
    try {
      const cmd = customCommandResponses.get(cmdName);
      if (cmd && cmd.responseType === "embed" && cmd.embedData) {
        const { EmbedBuilder } = await import("discord.js");
        const colorHex = (cmd.embedData.color||"#5865F2").replace("#","");
        const embed = new EmbedBuilder()
          .setColor(parseInt(colorHex, 16) || 0x5865F2);
        if (cmd.embedData.title) embed.setTitle(cmd.embedData.title);
        if (cmd.embedData.description) embed.setDescription(cmd.embedData.description);
        if (cmd.embedData.thumbnail) embed.setThumbnail(cmd.embedData.thumbnail);
        await interaction.reply({ embeds: [embed] });
      } else {
        const response = cmd?.response || cmd;
        await interaction.reply({ content: String(response) });
      }
    } catch (e) {
      console.error(`[SkyBot:${USER_ID}] ❌ Cmd perso /${cmdName}:`, e.message);
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({ content: "❌ Une erreur est survenue.", ephemeral: true }).catch(() => {});
      }
    }
    return;
  }

  // Commandes built-in
  const cmd = client.commands.get(cmdName);
  if (!cmd) return;
  try {
    await cmd.execute(interaction, client);
  } catch (e) {
    console.error(`[SkyBot:${USER_ID}] ❌ /${cmdName}:`, e.message);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: "❌ Une erreur est survenue.", ephemeral: true }).catch(() => {});
    }
  }
});

// ── Anti-crash ──
process.on("unhandledRejection", err => console.error(`[SkyBot:${USER_ID}] UnhandledRejection:`, err?.message || err));
process.on("uncaughtException",  err => console.error(`[SkyBot:${USER_ID}] UncaughtException:`,  err?.message || err));

// ── Heartbeat pour le manager ──
setInterval(() => {
  process.stdout.write(`[SkyBot:${USER_ID}] 💓 heartbeat\n`);
}, 60000);

// ── Login ──
client.login(BOT_TOKEN)
  .then(() => console.log(`[SkyBot:${USER_ID}] 🔑 Connexion Discord…`))
  .catch(e => {
    console.error(`[SkyBot:${USER_ID}] ❌ Login échoué:`, e.message);
    process.exit(1);
  });
