import { SlashCommandBuilder, EmbedBuilder } from "discord.js";

export default {
  data: new SlashCommandBuilder()
    .setName("help")
    .setDescription("📜 Affiche la liste des commandes disponibles"),

  async execute(interaction) {
    const isStaff = interaction.member.roles.cache.some(r =>
      ["MODÉRATEUR APTE","MODÉRATEUR","GERANT","Assistance","🛠STAFF🛠"].includes(r.name)
    );

    const embedFR = new EmbedBuilder().setTitle("🇫🇷 Commandes disponibles").setColor("#00AEEF")
      .setThumbnail(interaction.client.user.displayAvatarURL())
      .setDescription(isStaff ? "Commandes disponibles pour le staff :" : "Commandes disponibles :")
      .addFields(
        { name: "🎮 Commandes Tournois", value: "• **/listetournois** → Tous les tournois\n• **/detailtournoi** → Détails d'un tournoi\n• **/ajouterequipe** → Créer une équipe\n• **/supprimerequipe** → Supprimer ton équipe (DM)\n• **/help** → Cette aide" },
        ...(isStaff ? [{ name: "🛠️ Commandes Staff", value: "• **/ajoutertournoi** → Créer un tournoi\n• **/supprimertournoi** → Supprimer un tournoi\n• **/inscriptionauto** → Inscriptions automatiques\n• **/annoncetournoi** → Annonce officielle\n• **/annoncedebut** → Début du tournoi\n• **/annoncecheck** → Check-in\n• **/annoncegagnant** → Annoncer le gagnant" }] : [])
      ).setFooter({ text: "SKYTOURNROOM • Support en DM 💬" });

    const embedEN = new EmbedBuilder().setTitle("🇬🇧 Available Commands").setColor("#FFD700")
      .setThumbnail(interaction.client.user.displayAvatarURL())
      .setDescription(isStaff ? "Commands available for staff:" : "Commands you can use:")
      .addFields(
        { name: "🎮 Tournament Commands", value: "• **/listetournois** → Show all tournaments\n• **/detailtournoi** → Tournament details\n• **/ajouterequipe** → Create a team\n• **/supprimerequipe** → Delete your team (DM)\n• **/help** → This help" },
        ...(isStaff ? [{ name: "🛠️ Staff Commands", value: "• **/ajoutertournoi** → Create a tournament\n• **/supprimertournoi** → Delete a tournament\n• **/inscriptionauto** → Auto-registration\n• **/annoncetournoi** → Official announcement\n• **/annoncedebut** → Tournament start\n• **/annoncecheck** → Check-in message\n• **/annoncegagnant** → Announce winner" }] : [])
      ).setFooter({ text: "SKYTOURNROOM • Support available in DM 💬" });

    await interaction.reply({ embeds: [embedFR, embedEN], ephemeral: true });
  },
};
