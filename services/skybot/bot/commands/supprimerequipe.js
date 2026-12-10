import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { loadData, saveData } from "../utils.js";

export default {
  data: new SlashCommandBuilder()
    .setName("supprimerequipe")
    .setDescription("🗑️ Supprime une équipe avec mot de passe")
    .addStringOption(o => o.setName("tournoi").setDescription("Nom du tournoi").setRequired(true)),

  async execute(interaction) {
    const tournoiNom = interaction.options.getString("tournoi");
    const user       = interaction.user;
    const data       = loadData();
    const tournoi    = data.tournois?.[tournoiNom];

    if (!tournoi) return interaction.reply({ content: `❌ Tournoi introuvable: ${tournoiNom}`, ephemeral: true });

    await interaction.deferReply({ ephemeral: true }).catch(() => {});

    try {
      const dm     = await user.createDM();
      const filter = m => m.author.id === user.id;

      await dm.send(`🗑️ **Suppression d'équipe — ${tournoiNom}**\n🇫🇷 Entre le **nom de ton équipe** :\n🇬🇧 Enter your **team name**:`);
      const nameMsg  = await dm.awaitMessages({ filter, max: 1, time: 120000 }).catch(() => null);
      const teamName = nameMsg?.first()?.content?.trim();
      if (!teamName) return dm.send("❌ Temps écoulé. Recommence.");

      await dm.send("🔐 Entre le **mot de passe** de ton équipe / Enter your **password**:");
      const passMsg = await dm.awaitMessages({ filter, max: 1, time: 120000 }).catch(() => null);
      const pass    = passMsg?.first()?.content?.trim();
      if (!pass) return dm.send("❌ Temps écoulé. Recommence.");

      if (!tournoi.equipes?.[teamName]) return dm.send("❌ Aucune équipe avec ce nom.");
      if (tournoi.equipes[teamName].password !== pass) return dm.send("❌ Mot de passe incorrect.");

      delete tournoi.equipes[teamName];
      saveData(data);

      const embed = new EmbedBuilder().setColor("Red").setTitle("✅ Équipe supprimée")
        .setDescription(`🇫🇷 L'équipe **${teamName}** supprimée de **${tournoiNom}**.\n🇬🇧 Team **${teamName}** deleted from **${tournoiNom}**.`).setTimestamp();
      await dm.send({ embeds: [embed] });
      await interaction.editReply({ content: "✅ Suppression confirmée en DM." });
    } catch (err) {
      console.error("supprimerequipe:", err);
      try { await interaction.editReply({ content: "❌ Erreur. Vérifie tes DMs." }); } catch {}
    }
  },
};
