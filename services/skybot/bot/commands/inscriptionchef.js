import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } from "discord.js";
import { loadData, saveData, findTournament } from "../utils.js";

export default {
  data: new SlashCommandBuilder()
    .setName("inscriptionchef")
    .setDescription("👑 Envoie l'embed Créer équipe (admin only)")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption(o => o.setName("tournoi").setDescription("Nom du tournoi").setRequired(true)),

  async execute(interaction) {
    const tournoiInput = interaction.options.getString("tournoi");
    const data         = loadData();
    const found        = findTournament(data, tournoiInput);
    if (!found) return interaction.reply({ content: `❌ Tournoi introuvable: "${tournoiInput}"`, ephemeral: true });

    const { key: tournoiKey } = found;

    const embed = new EmbedBuilder().setColor(0xffd166)
      .setTitle(`👑 Créer une équipe — ${tournoiKey}`)
      .setDescription("🇫🇷 Si tu es chef d'équipe, clique sur **Créer équipe**. Le bot te contactera en DM.\n🇬🇧 If you are the team leader, click **Create Team**. The bot will DM you.");

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`creer_equipe::${tournoiKey}`).setLabel("Créer équipe / Create Team").setStyle(ButtonStyle.Success)
    );

    await interaction.reply({ content: `✅ Embed Créer équipe envoyé pour ${tournoiKey}`, flags: 64 });
    const message = await interaction.channel.send({ embeds: [embed], components: [row] });

    const collector = message.createMessageComponentCollector({ time: 0 });
    collector.on("collect", async i => {
      if (!i.customId.startsWith("creer_equipe::")) return;
      await i.deferUpdate().catch(() => {});
      const tKey = i.customId.split("::")[1];
      const user = i.user;

      try {
        const dm   = await user.createDM();
        const fdat = loadData();
        const ft   = findTournament(fdat, tKey);
        if (!ft) return dm.send("❌ Le tournoi n'existe plus.");

        const tournoiObj = ft.tournoi;
        if (!tournoiObj.equipes) tournoiObj.equipes = {};
        if (Object.values(tournoiObj.equipes).some(e => e.chefId === user.id))
          return dm.send("❌ Vous êtes déjà chef d'une équipe dans ce tournoi.");

        await dm.send(`👑 Création d'équipe pour **${tKey}**.\n🇫🇷 Entre le nom de ton équipe :\n🇬🇧 Enter your team name:`);
        const nameCol = await dm.awaitMessages({ max: 1, time: 60000 }).catch(() => null);
        const teamName = nameCol?.first()?.content?.trim();
        if (!teamName) return dm.send("⏰ Temps écoulé.");

        if (Object.keys(tournoiObj.equipes).some(k => k.toLowerCase() === teamName.toLowerCase()))
          return dm.send("❌ Une équipe avec ce nom existe déjà.");

        await dm.send("🔐 Choisis un mot de passe pour ton équipe / Choose a team password:");
        const passCol = await dm.awaitMessages({ max: 1, time: 60000 }).catch(() => null);
        const pass    = passCol?.first()?.content?.trim();
        if (!pass) return dm.send("⏰ Temps écoulé.");

        tournoiObj.equipes[teamName] = {
          password: pass, chefId: user.id,
          joueurs: [`${user.username}#${user.discriminator}`],
          maxJoueurs: tournoiObj.maxJoueurs || 3,
        };
        saveData(fdat);

        const conf = new EmbedBuilder().setColor("Green").setTitle("✅ Équipe créée")
          .setDescription(`🇫🇷 Équipe **${teamName}** créée pour **${tKey}**.\n🇬🇧 Team **${teamName}** created for **${tKey}**.`).setTimestamp();
        await dm.send({ embeds: [conf] });
        await message.channel.send(`🆕 <@${user.id}> a créé l'équipe **${teamName}** pour **${tKey}**.`);
      } catch (err) {
        console.error("inscriptionchef DM:", err);
        try { await user.send("❌ Erreur lors de la création. Vérifie tes DMs."); } catch {}
      }
    });
  },
};
