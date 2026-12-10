// 🤖 Tournely Bot — bot Discord dédié à Tournely (Tournament Manager)
// Config via env (injectée par services/sertourn/manager.cjs depuis users/{id}/env/sertourn.env) :
//   BOT_TOKEN, CLIENT_ID, GUILD_ID, API_SECRET, SITE_URL, ADMIN_ROLE_ID, SERTOURN_DATA_PATH
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Client, GatewayIntentBits, Collection, REST, Routes, SlashCommandBuilder } from "discord.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BOT_TOKEN = process.env.BOT_TOKEN || process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID  = process.env.GUILD_ID;
const USER_ID   = process.env.SERTOURN_USER_ID || "unknown";
const ADMIN_ROLE_ID = process.env.ADMIN_ROLE_ID || "";

if (!BOT_TOKEN) {
  console.error(`[TournelyBot:${USER_ID}] ❌ BOT_TOKEN manquant — arrêt. Configurez sertourn.env.`);
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ],
});

client.commands = new Collection();

// ── Chargement des commandes ──
const cmdDir   = path.join(__dirname, "commands");
const cmdFiles = fs.existsSync(cmdDir) ? fs.readdirSync(cmdDir).filter(f => f.endsWith(".js")) : [];
const cmdData  = [];

for (const file of cmdFiles) {
  try {
    const mod = await import(`file://${path.join(cmdDir, file)}`);
    const cmd = mod.default;
    if (!cmd?.data || !cmd?.execute) continue;
    client.commands.set(cmd.data.name, cmd);
    cmdData.push(cmd.data.toJSON());
    console.log(`[TournelyBot:${USER_ID}] ✅ Cmd: /${cmd.data.name}`);
  } catch (e) {
    console.error(`[TournelyBot:${USER_ID}] ❌ Cmd ${file}:`, e.message);
  }
}

// ── Deploy slash commands ──
async function deployCommands() {
  if (!CLIENT_ID) { console.warn(`[TournelyBot:${USER_ID}] ⚠️ CLIENT_ID manquant, pas de deploy`); return; }
  try {
    const rest = new REST({ version: "10" }).setToken(BOT_TOKEN);
    if (GUILD_ID) {
      await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: cmdData });
      console.log(`[TournelyBot:${USER_ID}] ✅ ${cmdData.length} commande(s) déployée(s) sur guild ${GUILD_ID}`);
    } else {
      await rest.put(Routes.applicationCommands(CLIENT_ID), { body: cmdData });
      console.log(`[TournelyBot:${USER_ID}] ✅ ${cmdData.length} commande(s) déployée(s) globalement`);
    }
  } catch (e) {
    console.warn(`[TournelyBot:${USER_ID}] ⚠️ Deploy commandes:`, e.message);
  }
}

client.once("clientReady", async () => {
  console.log(`[TournelyBot:${USER_ID}] 🟢 Connecté: ${client.user.tag}`);
  await deployCommands();
});

// ── Interactions ──
client.on("interactionCreate", async interaction => {
  if (!interaction.isChatInputCommand()) return;
  const cmd = client.commands.get(interaction.commandName);
  if (!cmd) return;
  try {
    await cmd.execute(interaction, client);
  } catch (e) {
    console.error(`[TournelyBot:${USER_ID}] ❌ /${interaction.commandName}:`, e.message);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: "❌ Une erreur est survenue.", ephemeral: true }).catch(() => {});
    }
  }
});

// ── Anti-crash ──
process.on("unhandledRejection", err => console.error(`[TournelyBot:${USER_ID}] UnhandledRejection:`, err?.message || err));
process.on("uncaughtException",  err => console.error(`[TournelyBot:${USER_ID}] UncaughtException:`,  err?.message || err));

// ── Heartbeat pour le manager ──
setInterval(() => {
  process.stdout.write(`[TournelyBot:${USER_ID}] 💓 heartbeat\n`);
}, 60000);

// ── Login ──
client.login(BOT_TOKEN)
  .then(() => console.log(`[TournelyBot:${USER_ID}] 🔑 Connexion Discord…`))
  .catch(e => {
    console.error(`[TournelyBot:${USER_ID}] ❌ Login échoué:`, e.message);
    process.exit(1);
  });
