import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { loadData } from "../utils.js";

const levelEmojis = {
  Starter: "<:starter:1394812812555194438>",
  "Starter +": "<:starter:1394812812555194438>",
  Bronze: "<:bronze:1394812856293261512>",
  Argent: "<:argent:1394812879458406420>",
  Or: "<:or:1394812904393543740>",
};

export default {
  data: new SlashCommandBuilder()
    .setName("detailtournoi")
    .setDescription("🔍 Affiche les détails d'un tournoi")
    .addStringOption(o => o.setName("nom").setDescription("Nom du tournoi").setRequired(true)),

  async execute(interaction) {
    const data    = loadData();
    const nom     = interaction.options.getString("nom");
    const tournoi = data.tournois?.[nom];

    if (!tournoi) return interaction.reply({ content: "⚠️ Tournoi introuvable.", ephemeral: true });

    const emoji   = levelEmojis[tournoi.niveau] || "❔";
    const equipes = tournoi.equipes || {};
    const nb      = Object.keys(equipes).length;
    const equipesText = nb ? Object.entries(equipes).map(([n, e]) => `• **${n}** (${(e.joueurs||[]).length}/${e.maxJoueurs||tournoi.maxJoueurs})`).join("\n") : "Aucune équipe";

    const embed = new EmbedBuilder().setTitle("🎯 Détails du tournoi").setColor("#32CD32")
      .addFields(
        { name: "📛 Nom",       value: tournoi.nom,                            inline: true },
        { name: "📅 Date",      value: tournoi.date || "Non définie",           inline: true },
        { name: "🏆 Niveau",    value: `${emoji} ${tournoi.niveau}`,            inline: true },
        { name: "👥 Équipes",   value: `${nb}`,                                 inline: true },
        { name: "🔗 Lien",      value: tournoi.lien || "Aucun",                 inline: false },
        { name: "📋 Équipes",   value: equipesText,                             inline: false }
      ).setTimestamp();

    await interaction.reply({ embeds: [embed] });
  },
};
