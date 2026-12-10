import { SlashCommandBuilder, PermissionFlagsBits } from "discord.js";

export default {
  data: new SlashCommandBuilder()
    .setName("annoncecheck")
    .setDescription("📣 Envoie le message de check-in (FR + EN)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const annonceRole = interaction.guild.roles.cache.find(r => r.name === "Annonce tournoi");
    if (!annonceRole)
      return interaction.reply({ content: "⚠️ Rôle **@Annonce tournoi** introuvable.", ephemeral: true });

    await interaction.reply({
      content: `🇲🇫 **@FR**\nLe check-in est là.\nAprès avoir rempli l'équipe, veuillez cliquer sur check-in pour être qualifiés.\n\n🇬🇧 **@EN**\nCheck-in is here.\nAfter completing the team, please click check-in to qualify.\n\n${annonceRole}`,
      allowedMentions: { roles: [annonceRole.id] },
    });
  },
};
