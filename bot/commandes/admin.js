'use strict';
const { SlashCommandBuilder } = require('discord.js');

const fetch = (...args) => import('node-fetch').then(({ default: f }) => f(...args));

const SERVER_URL    = 'http://localhost:' + (process.env.PORT || 3000);
const SERVER_SECRET = process.env.SERVER_SECRET || '';

console.log('[Bot /admin] SERVER_URL =', SERVER_URL);

module.exports = {
  data: new SlashCommandBuilder()
    .setName('admin')
    .setDescription('🔐 Obtenir un lien d\'accès sécurisé au panel admin TournAdmin')
    .addStringOption(opt =>
      opt.setName('identity')
         .setDescription('Ton code d\'identité TournAdmin (configuré par un super admin)')
         .setRequired(true)
    ),

  async execute(interaction) {
    const discordId = interaction.user.id;
    const identity  = interaction.options.getString('identity');

    console.log(`[Bot /admin] Demande — discordId=${discordId}`);
    await interaction.deferReply({ ephemeral: true });

    try {
      // ── Étape 1 : Vérifier discordId + identity ──
      const statusRes = await fetch(`${SERVER_URL}/admin/statusadmin`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ discordId, identity, serverSecret: SERVER_SECRET }),
        signal:  AbortSignal.timeout(8000),
      });

      if (!statusRes.ok) {
        const text = await statusRes.text().catch(() => '');
        const data = (() => { try { return JSON.parse(text); } catch { return {}; } })();
        return interaction.editReply(`❌ ${data.error || `Accès refusé (HTTP ${statusRes.status})`}`);
      }

      const statusData = await statusRes.json();
      if (!statusData.success) {
        return interaction.editReply(`❌ ${statusData.error || statusData.message || 'Accès admin refusé.'}`);
      }

      // ── Étape 2 : Générer le lien temporaire ──
      const linkRes = await fetch(`${SERVER_URL}/admin/generate-link`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ discordId, identity, serverSecret: SERVER_SECRET }),
        signal:  AbortSignal.timeout(8000),
      });

      if (!linkRes.ok) {
        return interaction.editReply('❌ Impossible de générer le lien d\'accès.');
      }

      const linkData = await linkRes.json();
      if (!linkData.success || !linkData.link) {
        return interaction.editReply('❌ Le serveur n\'a pas renvoyé de lien valide.');
      }

      const publicUrl = process.env.SERVER_URL || linkData.link;
      const finalLink = linkData.link.replace(/^http:\/\/localhost:\d+/, publicUrl.replace(/\/$/, ''));
      const userName  = linkData.userName || 'Admin';

      // ── Étape 3 : Envoyer en DM ──
      try {
        await interaction.user.send(
          `🔐 **Accès Admin — TournAdmin**\n\n` +
          `Bonjour **${userName}**, voici ton lien sécurisé **(valable 15 minutes)** :\n` +
          `${finalLink}\n\n` +
          `> ⚠️ Ne le partage **jamais**. Utilise-le immédiatement.`
        );
        await interaction.editReply(`✅ Lien admin envoyé en message privé, **${userName}**. Vérifie tes DMs !`);
      } catch {
        await interaction.editReply(
          `🔐 **Ton lien admin (éphémère, 15 min) :**\n\`${finalLink}\`\n\n> ⚠️ Active tes DMs pour plus de sécurité.`
        );
      }

    } catch(e) {
      const errMsg = e.name === 'TimeoutError'
        ? '❌ Le serveur ne répond pas (timeout).'
        : '❌ Erreur lors de la connexion au serveur.';
      await interaction.editReply(errMsg).catch(() => {});
    }
  }
};
