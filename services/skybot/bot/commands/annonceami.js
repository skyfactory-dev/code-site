import { SlashCommandBuilder, PermissionFlagsBits } from "discord.js";

export default {
  data: new SlashCommandBuilder()
    .setName("annonceami")
    .setDescription("📢 Rappel d'ajouter les comptes amis (FR + EN)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const annonceRole = interaction.guild.roles.cache.find(r => r.name === "Annonce tournoi");
    if (!annonceRole)
      return interaction.reply({ content: "⚠️ Rôle **@Annonce tournoi** introuvable.", ephemeral: true });

    const salonComptes = "<#1399474034734927942>";
    await interaction.reply({
      content: `🇲🇫 @FR\nN'oubliez pas de **mettre en ami les comptes** dans le salon ${salonComptes} 🤝\n\n🇬🇧 @EN\nDon't forget to **friend the accounts** in ${salonComptes} 💬\n\n${annonceRole}`,
      allowedMentions: { roles: [annonceRole.id] },
    });
  },
};
