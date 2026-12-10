import { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } from "discord.js";
import { loadData, saveData } from "../utils.js";

const levelEmojis = {
  Starter: "<:starter:1394812812555194438>",
  "Starter +": "<:starter:1394812812555194438>",
  Bronze: "<:bronze:1394812856293261512>",
  Argent: "<:argent:1394812879458406420>",
  Or: "<:or:1394812904393543740>",
};

export default {
  data: new SlashCommandBuilder()
    .setName("ajoutertournoi")
    .setDescription("➕ Ajoute un tournoi dans la base de données")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption(o => o.setName("nom").setDescription("Nom du tournoi").setRequired(true))
    .addStringOption(o => o.setName("date").setDescription("Date du tournoi").setRequired(true))
    .addStringOption(o => o.setName("lien").setDescription("Lien du tournoi (https://)").setRequired(true))
    .addIntegerOption(o => o.setName("joueurs").setDescription("Joueurs par équipe").setMinValue(1).setMaxValue(10).setRequired(true))
    .addStringOption(o => o.setName("niveau").setDescription("Niveau du tournoi").setRequired(true)
      .addChoices(
        { name: "Starter", value: "Starter" },
        { name: "Starter +", value: "Starter +" },
        { name: "Bronze", value: "Bronze" },
        { name: "Argent", value: "Argent" },
        { name: "Or", value: "Or" }
      )),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });
    const nom     = interaction.options.getString("nom");
    const date    = interaction.options.getString("date");
    const lien    = interaction.options.getString("lien");
    const joueurs = interaction.options.getInteger("joueurs");
    const niveau  = interaction.options.getString("niveau");

    if (!/^https?:\/\//i.test(lien))
      return interaction.editReply("❌ Le lien doit commencer par `https://`.");

    const data = loadData();
    if (!data.tournois) data.tournois = {};
    if (data.tournois[nom])
      return interaction.editReply(`⚠️ Le tournoi **${nom}** existe déjà !`);

    data.tournois[nom] = { nom, date, lien, maxJoueurs: joueurs, niveau, equipes: {} };
    if (!saveData(data)) return interaction.editReply("❌ Erreur de sauvegarde !");

    const emoji = levelEmojis[niveau] || "⚔️";
    const embedFR = new EmbedBuilder().setColor(0x00ff00)
      .setTitle(`✅ Tournoi ajouté : ${nom}`)
      .setDescription(`${emoji} **${nom}** ajouté !\n\n📅 **Date :** ${date}\n👥 **Joueurs/équipe :** ${joueurs}\n🔗 **Lien :** [Clique ici](${lien})`)
      .setFooter({ text: "Ajouté par " + interaction.user.username }).setTimestamp();

    const embedEN = new EmbedBuilder().setColor(0x00ff00)
      .setTitle(`✅ Tournament added: ${nom}`)
      .setDescription(`${emoji} **${nom}** added!\n\n📅 **Date:** ${date}\n👥 **Players/team:** ${joueurs}\n🔗 **Link:** [Click here](${lien})`)
      .setFooter({ text: "Added by " + interaction.user.username }).setTimestamp();

    await interaction.editReply({ embeds: [embedFR] });
    await interaction.channel.send({ embeds: [embedEN] });
  },
};
