import { SlashCommandBuilder, StringSelectMenuBuilder, ActionRowBuilder, EmbedBuilder } from "discord.js";
import { loadData } from "../utils.js";

export default {
  data: new SlashCommandBuilder()
    .setName("annoncegagnant")
    .setDescription("📢 Annonce l'équipe gagnante d'un tournoi"),

  async execute(interaction) {
    const data    = loadData();
    const tournois = Object.keys(data.tournois || {});
    if (!tournois.length) return interaction.reply({ content: "❌ Aucun tournoi trouvé.", ephemeral: true });

    const menuTournoi = new StringSelectMenuBuilder()
      .setCustomId("select_tournoi_gagnant")
      .setPlaceholder("Sélectionne un tournoi")
      .addOptions(tournois.map(t => ({ label: t, value: t })));

    await interaction.reply({ content: "🏆 Choisis le tournoi :", components: [new ActionRowBuilder().addComponents(menuTournoi)], ephemeral: true });

    const colT = interaction.channel.createMessageComponentCollector({ componentType: 3, time: 60000 });
    colT.on("collect", async i => {
      if (i.user.id !== interaction.user.id) return i.reply({ content: "❌ Ce menu n'est pas pour toi.", ephemeral: true });
      await i.deferUpdate().catch(() => {});
      const tournoiNom = i.values[0];
      const tournoi    = data.tournois[tournoiNom];
      if (!tournoi?.equipes || !Object.keys(tournoi.equipes).length)
        return interaction.followUp({ content: "❌ Aucune équipe dans ce tournoi.", ephemeral: true });

      const menuEquipe = new StringSelectMenuBuilder()
        .setCustomId("select_equipe_gagnante")
        .setPlaceholder("Sélectionne l'équipe gagnante")
        .addOptions(Object.keys(tournoi.equipes).map(eq => ({ label: eq, value: eq })));

      await interaction.followUp({ content: `Tournoi : **${tournoiNom}**. Choisis l'équipe gagnante :`, components: [new ActionRowBuilder().addComponents(menuEquipe)], ephemeral: true });

      const colE = interaction.channel.createMessageComponentCollector({ componentType: 3, time: 60000 });
      colE.on("collect", async i2 => {
        if (i2.user.id !== interaction.user.id) return i2.reply({ content: "❌ Ce menu n'est pas pour toi.", ephemeral: true });
        await i2.deferUpdate().catch(() => {});
        const teamName = i2.values[0];
        const team     = tournoi.equipes[teamName];
        const joueurs  = (team.joueurs || []).length ? team.joueurs : ["Aucun"];

        const msg = `🇫🇷 @FR\nL'équipe gagnante du tournoi est **${teamName}**.\nJoueurs :\n- ${joueurs.join("\n- ")}\nN'hésitez pas à les applaudir 👏\n\n🇬🇧 @EN\nThe winning team is **${teamName}**.\nPlayers:\n- ${joueurs.join("\n- ")}\n@everyone`;
        await interaction.channel.send(msg);
        colE.stop();
      });
    });
  },
};

process.on("unhandledRejection", err => console.error("UnhandledRejection:", err));
process.on("uncaughtException",  err => console.error("UncaughtException:",  err));
