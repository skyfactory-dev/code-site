import { SlashCommandBuilder, PermissionFlagsBits } from "discord.js";
import { loadData, saveData, findTournament } from "../utils.js";

export default {
  data: new SlashCommandBuilder()
    .setName("ajouterequipe")
    .setDescription("➕ Ajouter une équipe manuellement (admin)")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption(o => o.setName("tournoi").setDescription("Nom du tournoi").setRequired(true))
    .addStringOption(o => o.setName("equipe").setDescription("Nom de l'équipe").setRequired(true))
    .addUserOption(o => o.setName("chef").setDescription("Mention du chef").setRequired(true))
    .addStringOption(o => o.setName("motdepasse").setDescription("Mot de passe de l'équipe").setRequired(true)),

  async execute(interaction) {
    const tournoiNom = interaction.options.getString("tournoi");
    const equipeNom  = interaction.options.getString("equipe");
    const chefUser   = interaction.options.getUser("chef");
    const pass       = interaction.options.getString("motdepasse");

    const data  = loadData();
    const found = findTournament(data, tournoiNom);
    if (!found) return interaction.reply({ content: `❌ Tournoi introuvable: ${tournoiNom}`, ephemeral: true });

    const { key, tournoi } = found;
    if (!tournoi.equipes) tournoi.equipes = {};

    const exists = Object.keys(tournoi.equipes).some(k => k.toLowerCase() === equipeNom.toLowerCase());
    if (exists) return interaction.reply({ content: `⚠️ L'équipe **${equipeNom}** existe déjà.`, ephemeral: true });

    const chefTag = `${chefUser.username}#${chefUser.discriminator}`;
    tournoi.equipes[equipeNom] = {
      password: pass, chefId: chefUser.id, chefTag,
      joueurs: [chefTag], maxJoueurs: tournoi.maxJoueurs || 3,
    };
    saveData(data);

    try { await chefUser.send(`✅ Ton équipe **${equipeNom}** a été ajoutée pour le tournoi **${key}**.\nMot de passe : ${pass}`); } catch {}
    return interaction.reply({ content: `✅ Équipe **${equipeNom}** ajoutée pour **${key}**.`, ephemeral: false });
  },
};
