import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } from "discord.js";
import { loadData, saveData, findTournament } from "../utils.js";

export default {
  data: new SlashCommandBuilder()
    .setName("inscriptionauto")
    .setDescription("📋 Envoie les embeds créer + rejoindre équipe (admin only)")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption(o => o.setName("tournoi").setDescription("Nom du tournoi").setRequired(true)),

  async execute(interaction) {
    const tournoiInput = interaction.options.getString("tournoi");
    const data         = loadData();
    const found        = findTournament(data, tournoiInput);
    if (!found) return interaction.reply({ content: `❌ Tournoi introuvable: **${tournoiInput}**`, ephemeral: true });

    const { key: tournoiKey, tournoi } = found;

    const embedChef   = new EmbedBuilder().setColor(0xffd166).setTitle(`👑 Créer une équipe — ${tournoiKey}`)
      .setDescription("🇫🇷 Clique sur **Créer équipe** pour créer ton équipe. Le bot te contactera en DM.\n🇬🇧 Click **Create Team** to create your team. The bot will DM you.");
    const embedJoueur = new EmbedBuilder().setColor(0x7bd389).setTitle(`🎮 Rejoindre une équipe — ${tournoiKey}`)
      .setDescription("🇫🇷 Clique sur **Rejoindre équipe** pour rejoindre une équipe existante.\n🇬🇧 Click **Join Team** to join an existing team.");

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`creer_equipe::${tournoiKey}`).setLabel("Créer équipe / Create Team").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`rejoindre_equipe::${tournoiKey}`).setLabel("Rejoindre équipe / Join Team").setStyle(ButtonStyle.Primary)
    );

    await interaction.reply({ content: `✅ Message inscription pour **${tournoiKey}** publié.`, ephemeral: true });
    const message = await interaction.channel.send({ embeds: [embedChef, embedJoueur], components: [row] });

    const collector = message.createMessageComponentCollector({ time: 0 });
    collector.on("collect", async i => {
      await i.deferUpdate().catch(() => {});
      const [action, tKey] = i.customId.split("::");
      const user = i.user;

      const fdat = loadData();
      const ft   = findTournament(fdat, tKey);
      if (!ft) { try { await user.send("❌ Le tournoi n'existe plus."); } catch {} return; }
      const tournoiObj = ft.tournoi;

      const handleCreate = async () => {
        const dm = await user.createDM();
        if (!tournoiObj.equipes) tournoiObj.equipes = {};
        if (Object.values(tournoiObj.equipes).some(e => e.chefId === user.id))
          return dm.send("❌ Vous êtes déjà chef d'une équipe dans ce tournoi.");

        await dm.send(`👑 Création équipe pour **${tKey}**.\nEntre le nom de ton équipe :`);
        const nc = await dm.awaitMessages({ max: 1, time: 60000 }).catch(() => null);
        const tn = nc?.first()?.content?.trim();
        if (!tn) return dm.send("⏰ Temps écoulé.");
        if (Object.keys(tournoiObj.equipes).some(k => k.toLowerCase() === tn.toLowerCase()))
          return dm.send("❌ Ce nom existe déjà.");

        await dm.send("🔐 Choisis un mot de passe :");
        const pc = await dm.awaitMessages({ max: 1, time: 60000 }).catch(() => null);
        const pp = pc?.first()?.content?.trim();
        if (!pp) return dm.send("⏰ Temps écoulé.");

        tournoiObj.equipes[tn] = {
          password: pp, chefId: user.id,
          joueurs: [`${user.username}#${user.discriminator}`],
          maxJoueurs: tournoiObj.maxJoueurs || 3,
        };
        saveData(fdat);
        const conf = new EmbedBuilder().setColor("Green").setTitle("✅ Équipe créée").setDescription(`Équipe **${tn}** créée pour **${tKey}** !`).setTimestamp();
        await dm.send({ embeds: [conf] });
        await message.channel.send(`🆕 <@${user.id}> a créé l'équipe **${tn}** pour **${tKey}**.`);
      };

      const handleJoin = async () => {
        const dm = await user.createDM();
        await dm.send(`🎮 Rejoindre une équipe pour **${tKey}**.\nEntre le nom de l'équipe :`);
        const nc = await dm.awaitMessages({ max: 1, time: 60000 }).catch(() => null);
        const tn = nc?.first()?.content?.trim();
        if (!tn) return dm.send("⏰ Temps écoulé.");

        if (!tournoiObj.equipes || !Object.keys(tournoiObj.equipes).length)
          return dm.send("❌ Aucune équipe dans ce tournoi.");

        let teamKey = null;
        for (const k of Object.keys(tournoiObj.equipes)) if (k.toLowerCase() === tn.toLowerCase()) { teamKey = k; break; }
        if (!teamKey) return dm.send("❌ Équipe introuvable.");

        await dm.send("🔐 Entre le mot de passe de l'équipe :");
        const pc   = await dm.awaitMessages({ max: 1, time: 60000 }).catch(() => null);
        const pass = pc?.first()?.content?.trim();
        if (!pass) return dm.send("⏰ Temps écoulé.");

        const team = tournoiObj.equipes[teamKey];
        if (team.password !== pass) return dm.send("❌ Mot de passe incorrect.");

        const tag  = `${user.username}#${user.discriminator}`;
        const maxJ = team.maxJoueurs || tournoiObj.maxJoueurs || 3;
        if ((team.joueurs||[]).includes(tag)) return dm.send("⚠️ Déjà inscrit !");
        if ((team.joueurs||[]).length >= maxJ) return dm.send("🚫 Équipe complète !");

        team.joueurs = team.joueurs || [];
        team.joueurs.push(tag);
        saveData(fdat);
        await dm.send(`✅ Tu as rejoint **${teamKey}** pour **${tKey}** !`);
        await message.channel.send(`🎉 ${tag} a rejoint **${teamKey}** dans **${tKey}** !`);
        if (team.chefId) {
          try {
            const chef = await i.client.users.fetch(team.chefId);
            await chef.send(`📢 ${tag} a rejoint ton équipe **${teamKey}** pour **${tKey}** !`);
          } catch {}
        }
      };

      try {
        if (action === "creer_equipe")    await handleCreate();
        if (action === "rejoindre_equipe") await handleJoin();
      } catch (err) {
        console.error("inscriptionauto DM:", err);
        try { await user.send("❌ Erreur. Vérifie tes DMs."); } catch {}
      }
    });
  },
};
