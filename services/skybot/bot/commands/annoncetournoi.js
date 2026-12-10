import { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } from "discord.js";

export default {
  data: new SlashCommandBuilder()
    .setName("annoncetournoi")
    .setDescription("📣 Publier une annonce de tournoi")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(o => o.setName("nom").setDescription("Nom du tournoi").setRequired(true))
    .addStringOption(o => o.setName("niveau").setDescription("Niveau du tournoi").setRequired(true)
      .addChoices(
        { name: "Starter", value: "starter" },
        { name: "Bronze", value: "bronze" },
        { name: "Argent", value: "argent" },
        { name: "Or", value: "or" }
      ))
    .addStringOption(o => o.setName("date").setDescription("Date du tournoi").setRequired(true))
    .addStringOption(o => o.setName("heure").setDescription("Heure du tournoi").setRequired(true))
    .addStringOption(o => o.setName("inscription").setDescription("Date d'ouverture des inscriptions").setRequired(true))
    .addStringOption(o => o.setName("format").setDescription("Format (ex: BO3 Power League)").setRequired(true))
    .addStringOption(o => o.setName("lien").setDescription("Lien du tournoi").setRequired(true)),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: false });
    const nom        = interaction.options.getString("nom");
    const niveau     = interaction.options.getString("niveau");
    const date       = interaction.options.getString("date");
    const heure      = interaction.options.getString("heure");
    const inscription= interaction.options.getString("inscription");
    const format     = interaction.options.getString("format");
    const lien       = interaction.options.getString("lien");

    const niveauEmoji = { starter:"<:starter:1394812812555194438>", bronze:"<:bronze:1394812856293261512>", argent:"<:argent:1394812879458406420>", or:"<:or:1394812904393543740>" }[niveau] || "🎮";

    const embedFR = new EmbedBuilder().setColor(0x00AEFF)
      .setTitle(`📣 ${nom} Tournament ${niveauEmoji}`)
      .setDescription(`🗓️ **Détails :**\n- 📅 **Date :** ${date}\n- ⏰ **Heure :** ${heure}\n- 📝 **Inscriptions :** ${inscription}\n- ⚔️ **Format :** ${format}\n\n🔗 **Tournoi :** ${lien}\n💬 **Discord :** https://discord.gg/RskYTaMRAh`)
      .setFooter({ text: "Annonce FR 🇫🇷" }).setTimestamp();

    const embedEN = new EmbedBuilder().setColor(0xFFD700)
      .setTitle(`📣 ${nom} Tournament ${niveauEmoji}`)
      .setDescription(`OPEN TO EVERYONE!\n\n📅 **Date:** ${date}\n⏰ **Time:** ${heure} (UTC+2)\n📝 **Registration:** ${inscription}\n⚔️ **Format:** ${format}\n\nTournament: ${lien}\nDiscord: https://discord.gg/RskYTaMRAh`)
      .setFooter({ text: "Announcement EN 🇬🇧" }).setTimestamp();

    const channelAnnonce  = interaction.guild.channels.cache.find(c => c.name === "📣annonce-tournoi");
    const channelPlanning = interaction.guild.channels.cache.find(c => c.name === "🗓️planning-tournois");

    if (!channelAnnonce || !channelPlanning)
      return interaction.editReply("❌ Salons #📣annonce-tournoi ou #🗓️planning-tournois introuvables.");

    await channelAnnonce.send({ content: "@Annonce tournoi", embeds: [embedFR, embedEN] });
    await channelPlanning.send({ embeds: [new EmbedBuilder().setColor(0x00FF88).setTitle(`📅 ${nom} — ${niveauEmoji}`).setDescription(`**Date :** ${date}\n**Heure :** ${heure}\n**Niveau :** ${niveauEmoji}\n**Lien :** ${lien}`).setFooter({ text: "Planning des tournois" })] });
    await interaction.editReply(`✅ Annonce du tournoi **${nom}** publiée !`);
  },
};
