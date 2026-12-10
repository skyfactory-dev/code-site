import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { loadData } from "../utils.js";

const emojisNiveaux = {
  Starter: "<:starter:1394812812555194438>",
  "Starter +": "<:starter:1394812812555194438>",
  Bronze: "<:bronze:1394812856293261512>",
  Argent: "<:argent:1394812879458406420>",
  Or: "<:or:1394812904393543740>",
};

export default {
  data: new SlashCommandBuilder()
    .setName("listetournois")
    .setDescription("📜 Affiche la liste complète des tournois"),

  async execute(interaction) {
    const data     = loadData();
    const tournois = data.tournois || {};

    if (!Object.keys(tournois).length)
      return interaction.reply({ content: "❌ Aucun tournoi créé.", ephemeral: true });

    const embedFR = new EmbedBuilder().setColor(0x00aeff).setTitle("📋 Liste des tournois").setDescription("Tournois actuellement disponibles :").setTimestamp();
    const embedEN = new EmbedBuilder().setColor(0x00aeff).setTitle("📋 Tournament List").setDescription("Currently available tournaments:").setTimestamp();

    for (const [nom, t] of Object.entries(tournois)) {
      const emoji = emojisNiveaux[t.niveau] || "⚔️";
      embedFR.addFields({ name: `${emoji} ${nom}`, value: `📅 **Date :** ${t.date}\n👥 **Joueurs/équipe :** ${t.maxJoueurs}\n🔗 [Lien](${t.lien})` });
      embedEN.addFields({ name: `${emoji} ${nom}`, value: `📅 **Date:** ${t.date}\n👥 **Players/team:** ${t.maxJoueurs}\n🔗 [Link](${t.lien})` });
    }

    await interaction.reply({ embeds: [embedFR] });
    await interaction.channel.send({ embeds: [embedEN] });
  },
};
