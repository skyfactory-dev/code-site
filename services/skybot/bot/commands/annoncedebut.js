import { SlashCommandBuilder, PermissionFlagsBits } from "discord.js";

export default {
  data: new SlashCommandBuilder()
    .setName("annoncedebut")
    .setDescription("📣 Annonce le début du tournoi (FR + EN)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const annonceRole = interaction.guild.roles.cache.find(r => r.name === "Annonce tournoi");
    if (!annonceRole)
      return interaction.reply({ content: "⚠️ Rôle **@Annonce tournoi** introuvable.", ephemeral: true });

    await interaction.reply({
      content: `🇲🇫 **@FR**\n**LE TOURNOI A COMMENCÉ !**\nVeuillez accepter l'invitation dans le jeu 🎮\n\n🇬🇧 **@EN**\n**THE TOURNAMENT HAS STARTED!**\nPlease accept the in-game invitation 🎮\n\n${annonceRole}`,
      allowedMentions: { roles: [annonceRole.id] },
    });
  },
};
