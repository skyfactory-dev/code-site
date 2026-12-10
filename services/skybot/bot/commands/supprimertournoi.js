import { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } from "discord.js";
import { loadData, saveData } from "../utils.js";

export default {
  data: new SlashCommandBuilder()
    .setName("supprimertournoi")
    .setDescription("❌ Supprime un tournoi existant")
    .addStringOption(o => o.setName("nom").setDescription("Nom du tournoi à supprimer").setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    const nom  = interaction.options.getString("nom");
    const data = loadData();

    if (!data.tournois?.[nom]) {
      const embed = new EmbedBuilder().setColor("Red")
        .setTitle("❌ Tournoi introuvable")
        .setDescription(`🇫🇷 Aucun tournoi nommé **${nom}**.\n🇬🇧 No tournament named **${nom}**.`);
      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    delete data.tournois[nom];
    saveData(data);

    const embed = new EmbedBuilder().setColor("Red")
      .setTitle("🗑️ Tournoi supprimé")
      .setDescription(`🇫🇷 Le tournoi **${nom}** a été supprimé.\n🇬🇧 Tournament **${nom}** deleted.`)
      .setTimestamp();
    await interaction.reply({ embeds: [embed] });
  },
};
