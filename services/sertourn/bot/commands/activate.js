import { SlashCommandBuilder, EmbedBuilder } from "discord.js";

// 🔑 /activate CODE — associe CE serveur Discord au compte Tournely correspondant.
// Le code est vérifié côté serveur Tournely (ctx.activateGuild) : jamais les infos du compte
// dans le bot. Après activation, la commande est désactivée UNIQUEMENT sur ce serveur
// (elle continue d'exister sur les serveurs non encore activés).
export default {
  data: new SlashCommandBuilder()
    .setName("activate")
    .setDescription("🔑 Activer Tournely sur ce serveur (code d'activation du panel)")
    .addStringOption(o => o.setName("code").setDescription("Ton code d'activation (ex. SKY-7F42-X9)").setRequired(true)),

  async execute(interaction, client, ctx) {
    const code = interaction.options.getString("code");
    const guildId = interaction.guildId;

    // Désactivé sur les serveurs déjà activés (mais actif sur les autres)
    const servers = (ctx && ctx.tournDB && ctx.tournDB.discordServers) || [];
    if (servers.some(s => s.serverId === guildId)) {
      return interaction.reply({ content: "✅ Ce serveur est **déjà activé** pour Tournely.", ephemeral: true });
    }

    if (!ctx || typeof ctx.activateGuild !== "function") {
      return interaction.reply({ content: "❌ Service Tournely indisponible. Réessayez plus tard.", ephemeral: true });
    }

    const guild = interaction.guild;
    const res = ctx.activateGuild(code, {
      id: guildId,
      name: guild ? guild.name : "",
      ownerId: guild ? guild.ownerId : "",
    });

    if (!res.success) {
      return interaction.reply({ content: `❌ ${res.message}`, ephemeral: true });
    }

    const embed = new EmbedBuilder()
      .setColor(0x4ade80)
      .setTitle("✅ Serveur activé — Tournely")
      .setDescription(`Ce serveur est maintenant associé au compte **${res.user.name}**.`)
      .addFields(
        { name: "Serveur", value: guild ? guild.name : "—", inline: true },
        { name: "Compte", value: res.user.name, inline: true }
      )
      .setFooter({ text: "Tournely — Tournament Manager" })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
    try {
      await interaction.followUp("📌 Fonctionnalités déployées sur ce serveur : commande `/ticket` (problème d'équipe), rôles et annonces tournoi.");
    } catch { /* silencieux */ }
  },
};
