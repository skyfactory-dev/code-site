import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } from "discord.js";
import { loadData, saveData, findTournament } from "../utils.js";

export default {
  data: new SlashCommandBuilder()
    .setName("inscriptionjoueur")
    .setDescription("🎮 Envoie l'embed Rejoindre équipe (admin only)")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption(o => o.setName("tournoi").setDescription("Nom du tournoi").setRequired(true)),

  async execute(interaction) {
    const tournoiInput = interaction.options.getString("tournoi");
    const data         = loadData();
    const found        = findTournament(data, tournoiInput);
    if (!found) return interaction.reply({ content: `❌ Tournoi introuvable: "${tournoiInput}"`, ephemeral: true });

    const { key: tournoiKey } = found;

    const embed = new EmbedBuilder().setColor(0x7bd389)
      .setTitle(`🎮 Rejoindre une équipe — ${tournoiKey}`)
      .setDescription("🇫🇷 Clique sur **Rejoindre équipe** pour t'inscrire.\n🇬🇧 Click **Join Team** to register.");

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`rejoindre_equipe::${tournoiKey}`).setLabel("Rejoindre équipe / Join Team").setStyle(ButtonStyle.Primary)
    );

    await interaction.reply({ content: `✅ Embed Rejoindre équipe envoyé pour ${tournoiKey}`, ephemeral: true });
    const message = await interaction.channel.send({ embeds: [embed], components: [row] });

    const collector = message.createMessageComponentCollector({ time: 0 });
    collector.on("collect", async i => {
      if (!i.customId.startsWith("rejoindre_equipe::")) return;
      await i.deferUpdate().catch(() => {});
      const tKey = i.customId.split("::")[1];
      const user = i.user;

      try {
        const dm   = await user.createDM();
        const fdat = loadData();
        const ft   = findTournament(fdat, tKey);
        if (!ft) return dm.send("❌ Le tournoi n'existe plus.");

        const tournoiObj = ft.tournoi;
        await dm.send(`🎮 Inscription pour **${tKey}**.\n🇫🇷 Entre le nom de l'équipe :\n🇬🇧 Enter the team name:`);
        const nameCol  = await dm.awaitMessages({ max: 1, time: 60000 }).catch(() => null);
        const teamName = nameCol?.first()?.content?.trim();
        if (!teamName) return dm.send("⏰ Temps écoulé.");

        if (!tournoiObj.equipes || !Object.keys(tournoiObj.equipes).length)
          return dm.send("❌ Aucune équipe dans ce tournoi.");

        let teamKey = null;
        for (const k of Object.keys(tournoiObj.equipes)) if (k.toLowerCase() === teamName.toLowerCase()) { teamKey = k; break; }
        if (!teamKey) return dm.send("❌ Équipe introuvable. Vérifie le nom exact.");

        await dm.send("🔐 Entre le mot de passe de l'équipe / Enter the team password:");
        const passCol = await dm.awaitMessages({ max: 1, time: 60000 }).catch(() => null);
        const pass    = passCol?.first()?.content?.trim();
        if (!pass) return dm.send("⏰ Temps écoulé.");

        const team = tournoiObj.equipes[teamKey];
        if (team.password !== pass) return dm.send("❌ Mot de passe incorrect.");

        const playerTag = `${user.username}#${user.discriminator}`;
        if (!team.joueurs) team.joueurs = [];
        const maxJ = team.maxJoueurs || tournoiObj.maxJoueurs || 3;
        if (team.joueurs.includes(playerTag)) return dm.send("⚠️ Tu es déjà inscrit !");
        if (team.joueurs.length >= maxJ)       return dm.send("🚫 Équipe complète !");

        team.joueurs.push(playerTag);
        saveData(fdat);

        await dm.send(`✅ Tu as rejoint **${teamKey}** pour **${tKey}** !`);
        await message.channel.send(`🎉 ${playerTag} a rejoint **${teamKey}** dans **${tKey}** !`);

        if (team.chefId) {
          try {
            const chef = await i.client.users.fetch(team.chefId);
            await chef.send(`📢 ${playerTag} vient de rejoindre ton équipe **${teamKey}** pour **${tKey}** !`);
          } catch {}
        }
      } catch (err) {
        console.error("inscriptionjoueur DM:", err);
        try { await user.send("❌ Erreur. Vérifie tes DMs."); } catch {}
      }
    });
  },
};
