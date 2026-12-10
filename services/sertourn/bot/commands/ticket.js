import {
  SlashCommandBuilder, ChannelType, EmbedBuilder, PermissionFlagsBits,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} from "discord.js";

// 🎫 Ticket Discord Tournely — synchronisé avec le système du panel organisateur.
// Flux : /ticket → embed → langue → GROUPE (🏆/📝/🛠️/👮) → catégorie → formulaire de la
// catégorie → création dans tournDB.tickets (visible dans l'onglet Tickets du panel).
// La config (langues, groupes, catégories, formulaires, limites) vient de
// Paramètres → Tickets du panel, via ctx.guildTicketContext(guildId).
const LANGS = {
  fr: {
    name: "Français",
    ticket: "🎫 Ouvrir un ticket",
    notActivated: "🔑 Ce serveur n'est pas encore activé pour Tournely. Exécutez **/activate CODE** (code d'activation dans le panel Tournely → onglet Discord).",
    createTitle: "🎫 Créer un ticket",
    createDesc: "Choisissez la langue, le groupe puis la catégorie. Le formulaire s'adapte automatiquement à la catégorie.",
    createHow: "1. Cliquez sur **Créer ticket**\n2. Choisissez la **langue**\n3. Choisissez le **groupe** puis la **catégorie**\n4. Répondez au **formulaire**\n5. Envoyez une **preuve / capture** si demandée",
    createBtn: "🎫 Créer ticket",
    langPlaceholder: "Choisir la langue du ticket…",
    groupPlaceholder: "Choisir le groupe…",
    catPlaceholder: "Choisir la catégorie…",
    formTitle: "🎫 Ticket — {cat}",
    step: "Étape {n}/{m}",
    confirm: "✅ Confirmer la création",
    noFields: "Cette catégorie ne contient pas de questions. Confirmez-vous la création ?",
    back: "← Retour",
    formCancel: "❌ Formulaire annulé (temps écoulé). Relancez /ticket.",
    fStatut: "Statut",
    statut: "🟢 Ouvert",
    fOuvertPar: "Ouvert par",
    screenshotDemande: "📸 **Merci d'envoyer une preuve / capture** (déposez l'image directement ici). Un organisateur va examiner le ticket.",
    ouvert: "✅ Ticket **{id}** ouvert → <#{channel}>. Le ticket est aussi visible dans le panel organisateur.",
    echec: "⚠️ Impossible de créer le salon de ticket. Ticket **{id}** enregistré — les infos vous ont été envoyées en DM (ajoutez-y la preuve).",
    dm: "🎫 **{id}** — {cat}\n**{summary}**\n\n📸 Répondez à ce message avec une capture / preuve.",
    noGuildCfg: "❌ Aucun tournoi lié à ce serveur. Configurez un tournoi dans le panel Tournely.",
    invalid: "❌ Option invalide.",
    error: "❌ Une erreur est survenue.",
  },
  en: {
    name: "English",
    ticket: "🎫 Open a ticket",
    notActivated: "🔑 This server is not activated for Tournely yet. Run **/activate CODE** (activation code in the Tournely panel → Discord tab).",
    createTitle: "🎫 Create a ticket",
    createDesc: "Choose the language, group then category. The form adapts automatically to the category.",
    createHow: "1. Click **Create ticket**\n2. Choose the **language**\n3. Choose the **group** then the **category**\n4. Fill in the **form**\n5. Send a **proof / screenshot** if required",
    createBtn: "🎫 Create ticket",
    langPlaceholder: "Choose the ticket language…",
    groupPlaceholder: "Choose the group…",
    catPlaceholder: "Choose the category…",
    formTitle: "🎫 Ticket — {cat}",
    step: "Step {n}/{m}",
    confirm: "✅ Confirm creation",
    noFields: "This category has no questions. Do you confirm the creation?",
    back: "← Back",
    formCancel: "❌ Form cancelled (timeout). Run /ticket again.",
    fStatut: "Status",
    statut: "🟢 Open",
    fOuvertPar: "Opened by",
    screenshotDemande: "📸 **Please send a proof / screenshot** (drop the image right here). An organizer will review the ticket.",
    ouvert: "✅ Ticket **{id}** opened → <#{channel}>. The ticket is also visible in the organizer panel.",
    echec: "⚠️ Could not create the ticket channel. Ticket **{id}** recorded — the info was sent to you in DMs (add the proof there).",
    dm: "🎫 **{id}** — {cat}\n**{summary}**\n\n📸 Reply to this message with a screenshot / proof.",
    noGuildCfg: "❌ No tournament linked to this server. Configure a tournament in the Tournely panel.",
    invalid: "❌ Invalid option.",
    error: "❌ An error occurred.",
  },
  es: {
    name: "Español",
    ticket: "🎫 Abrir un ticket",
    notActivated: "🔑 Este servidor aún no está activado para Tournely. Ejecuta **/activate CODE** (código de activación en el panel de Tournely → pestaña Discord).",
    createTitle: "🎫 Crear un ticket",
    createDesc: "Elige el idioma, el grupo y luego la categoría. El formulario se adapta automáticamente a la categoría.",
    createHow: "1. Haz clic en **Crear ticket**\n2. Elige el **idioma**\n3. Elige el **grupo** y luego la **categoría**\n4. Rellena el **formulario**\n5. Envía una **prueba / captura** si se pide",
    createBtn: "🎫 Crear ticket",
    langPlaceholder: "Elige el idioma del ticket…",
    groupPlaceholder: "Elige el grupo…",
    catPlaceholder: "Elige la categoría…",
    formTitle: "🎫 Ticket — {cat}",
    step: "Paso {n}/{m}",
    confirm: "✅ Confirmar la creación",
    noFields: "Esta categoría no tiene preguntas. ¿Confirmas la creación?",
    back: "← Atrás",
    formCancel: "❌ Formulario cancelado (tiempo agotado). Vuelve a ejecutar /ticket.",
    fStatut: "Estado",
    statut: "🟢 Abierto",
    fOuvertPar: "Abierto por",
    screenshotDemande: "📸 **Envía una prueba / captura** (deja la imagen aquí directamente). Un organizador revisará el ticket.",
    ouvert: "✅ Ticket **{id}** abierto → <#{channel}>. El ticket también es visible en el panel de organizador.",
    echec: "⚠️ No se pudo crear el canal de ticket. Ticket **{id}** registrado — la información se te envió por MD (añade allí la prueba).",
    dm: "🎫 **{id}** — {cat}\n**{summary}**\n\n📸 Responde a este mensaje con una captura / prueba.",
    noGuildCfg: "❌ Ningún torneo vinculado a este servidor. Configura un torneo en el panel de Tournely.",
    invalid: "❌ Opción no válida.",
    error: "❌ Se produjo un error.",
  },
  de: {
    name: "Deutsch",
    ticket: "🎫 Ticket öffnen",
    notActivated: "🔑 Dieser Server ist noch nicht für Tournely aktiviert. Führe **/activate CODE** aus (Aktivierungscode im Tournely-Panel → Discord-Tab).",
    createTitle: "🎫 Ticket erstellen",
    createDesc: "Wähle die Sprache, die Gruppe und dann die Kategorie. Das Formular passt sich automatisch an die Kategorie an.",
    createHow: "1. Klicke auf **Ticket erstellen**\n2. Wähle die **Sprache**\n3. Wähle die **Gruppe** und dann die **Kategorie**\n4. Fülle das **Formular** aus\n5. Sende einen **Beweis / Screenshot**, falls verlangt",
    createBtn: "🎫 Ticket erstellen",
    langPlaceholder: "Ticket-Sprache wählen…",
    groupPlaceholder: "Gruppe wählen…",
    catPlaceholder: "Kategorie wählen…",
    formTitle: "🎫 Ticket — {cat}",
    step: "Schritt {n}/{m}",
    confirm: "✅ Erstellung bestätigen",
    noFields: "Diese Kategorie hat keine Fragen. Möchtest du die Erstellung bestätigen?",
    back: "← Zurück",
    formCancel: "❌ Formular abgebrochen (Zeitüberschreitung). Führe /ticket erneut aus.",
    fStatut: "Status",
    statut: "🟢 Offen",
    fOuvertPar: "Geöffnet von",
    screenshotDemande: "📸 **Bitte sende einen Beweis / Screenshot** (Bild direkt hier ablegen). Ein Organisator prüft das Ticket.",
    ouvert: "✅ Ticket **{id}** geöffnet → <#{channel}>. Das Ticket ist auch im Organisator-Panel sichtbar.",
    echec: "⚠️ Ticket-Kanal konnte nicht erstellt werden. Ticket **{id}** gespeichert — die Infos wurden dir per DM gesendet (füge dort den Beweis hinzu).",
    dm: "🎫 **{id}** — {cat}\n**{summary}**\n\n📸 Antworte auf diese Nachricht mit einem Screenshot / Beweis.",
    noGuildCfg: "❌ Kein Turnier mit diesem Server verknüpft. Konfiguriere ein Turnier im Tournely-Panel.",
    invalid: "❌ Ungültige Option.",
    error: "❌ Ein Fehler ist aufgetreten.",
  },
  ar: {
    name: "العربية",
    ticket: "🎫 فتح تذكرة",
    notActivated: "🔑 هذا الخادم غير مفعّل بعد لـ Tournely. نفّذ **/activate CODE** (رمز التفعيل في لوحة Tournely → تبويب Discord).",
    createTitle: "🎫 إنشاء تذكرة",
    createDesc: "اختر اللغة ثم المجموعة ثم الفئة. يتكيف النموذج تلقائيًا مع الفئة.",
    createHow: "1. اضغط على **إنشاء تذكرة**\n2. اختر **اللغة**\n3. اختر **المجموعة** ثم **الفئة**\n4. أجب عن **النموذج**\n5. أرسل **إثباتًا / لقطة** إذا طُلب",
    createBtn: "🎫 إنشاء تذكرة",
    langPlaceholder: "اختر لغة التذكرة…",
    groupPlaceholder: "اختر المجموعة…",
    catPlaceholder: "اختر الفئة…",
    formTitle: "🎫 تذكرة — {cat}",
    step: "خطوة {n}/{m}",
    confirm: "✅ تأكيد الإنشاء",
    noFields: "لا تحتوي هذه الفئة على أسئلة. هل تؤكد الإنشاء؟",
    back: "← رجوع",
    formCancel: "❌ تم إلغاء النموذج (انتهى الوقت). أعد تشغيل /ticket.",
    fStatut: "الحالة",
    statut: "🟢 مفتوحة",
    fOuvertPar: "فُتح بواسطة",
    screenshotDemande: "📸 **يرجى إرسال إثبات / لقطة** (ضع الصورة هنا مباشرة). سيقوم منظم بمراجعة التذكرة.",
    ouvert: "✅ تم فتح التذكرة **{id}** ← <#{channel}>. التذكرة مرئية أيضًا في لوحة المنظم.",
    echec: "⚠️ تعذّر إنشاء قناة التذكرة. تم تسجيل التذكرة **{id}** — تم إرسال المعلومات إليك في الرسائل الخاصة (أضف الإثبات هناك).",
    dm: "🎫 **{id}** — {cat}\n**{summary}**\n\n📸 رد على هذه الرسالة بلقطة / إثبات.",
    noGuildCfg: "❌ لا توجد بطولة مرتبطة بهذا الخادم. قم بإعداد بطولة في لوحة Tournely.",
    invalid: "❌ خيار غير صالح.",
    error: "❌ حدث خطأ.",
  },
  zh: {
    name: "中文",
    ticket: "🎫 打开工单",
    notActivated: "🔑 此服务器尚未为 Tournely 激活。请执行 **/activate CODE**（激活码在 Tournely 面板 → Discord 标签页中）。",
    createTitle: "🎫 创建工单",
    createDesc: "选择语言、分组，然后选择类别。表单会根据类别自动调整。",
    createHow: "1. 点击**创建工单**\n2. 选择**语言**\n3. 选择**分组**，然后选择**类别**\n4. 填写**表单**\n5. 如果需要，发送**证据 / 截图**",
    createBtn: "🎫 创建工单",
    langPlaceholder: "选择工单语言…",
    groupPlaceholder: "选择分组…",
    catPlaceholder: "选择类别…",
    formTitle: "🎫 工单 — {cat}",
    step: "步骤 {n}/{m}",
    confirm: "✅ 确认创建",
    noFields: "此类别没有问题。确认创建吗？",
    back: "← 返回",
    formCancel: "❌ 表单已取消（超时）。请重新运行 /ticket。",
    fStatut: "状态",
    statut: "🟢 已打开",
    fOuvertPar: "开启人",
    screenshotDemande: "📸 **请发送证据 / 截图**（直接将图片放在这里）。组织者将审查工单。",
    ouvert: "✅ 工单 **{id}** 已打开 → <#{channel}>。该工单也会显示在组织者面板中。",
    echec: "⚠️ 无法创建工单频道。工单 **{id}** 已记录 — 信息已通过私信发送给您（请在那里添加证据）。",
    dm: "🎫 **{id}** — {cat}\n**{summary}**\n\n📸 请回复此消息并附上截图 / 证据。",
    noGuildCfg: "❌ 此服务器未关联任何赛事。请在 Tournely 面板中配置赛事。",
    invalid: "❌ 选项无效。",
    error: "❌ 发生错误。",
  },
};

// État intermédiaire du flux (par user, TTL 10 min)
const pending = new Map();
const PENDING_TTL = 10 * 60 * 1000;

function tx(lang, key, vars) {
  let s = (LANGS[lang] && LANGS[lang][key]) || LANGS.fr[key] || key;
  if (vars) for (const k in vars) s = String(s).split("{" + k + "}").join(vars[k]);
  return s;
}

function getPending(userId) {
  const p = pending.get(userId);
  if (p && Date.now() - p.at > PENDING_TTL) { pending.delete(userId); return null; }
  return p;
}

// La config vient du serveur Tournely (Paramètres → Tickets du panel), jamais du client.
function cfgOf(ctx, guildId) {
  if (!ctx || typeof ctx.guildTicketContext !== "function") return null;
  return ctx.guildTicketContext(guildId);
}

function fieldChunks(fields) {
  const chunks = [];
  for (let i = 0; i < fields.length; i += 5) chunks.push(fields.slice(i, i + 5));
  return chunks;
}

function formModal(p, lang, chunkIdx) {
  const chunks = p.chunks;
  const chunk = chunks[chunkIdx] || [];
  const modal = new ModalBuilder().setCustomId("ticket:form").setTitle(
    tx(lang, "formTitle", { cat: p.catName }) + (chunks.length > 1 ? ` (${tx(lang, "step", { n: chunkIdx + 1, m: chunks.length })})` : "")
  );
  chunk.forEach((f, j) => {
    const id = "f_" + (chunkIdx * 5 + j);
    const isArea = f.type === "textarea";
    const isNum = f.type === "number";
    const input = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(String(f.l || f.k || "Champ").slice(0, 45))
      .setStyle(isArea ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setMaxLength(isArea ? 1000 : (isNum ? 20 : 120))
      .setRequired(true);
    if (f.ph) input.setPlaceholder(String(f.ph).slice(0, 100));
    modal.addComponents(new ActionRowBuilder().addComponents(input));
  });
  return modal;
}

export default {
  data: new SlashCommandBuilder()
    .setName("ticket")
    .setDescription(LANGS.fr.ticket)
    .setDescriptionLocalizations({
      "en-US": LANGS.en.ticket,
      "es-ES": LANGS.es.ticket,
      "de": LANGS.de.ticket,
      "zh-CN": LANGS.zh.ticket,
    }),

  async execute(interaction, client, ctx) {
    const gctx = cfgOf(ctx, interaction.guildId);
    if (!gctx || !gctx.user) {
      return interaction.reply({ content: tx("fr", "notActivated"), ephemeral: true });
    }
    const cfg = gctx.config || {};
    const defLang = (cfg.languages && cfg.languages[0]) || "fr";
    const T = LANGS[defLang] || LANGS.fr;
    const embed = new EmbedBuilder()
      .setColor(parseInt((cfg.embedColor || "#f59e0b").replace("#", ""), 16) || 0xf59e0b)
      .setTitle(cfg.embedTitle || T.createTitle)
      .setDescription(cfg.openingMessage || T.createDesc)
      .addFields({ name: "ℹ️", value: T.createHow })
      .setFooter({ text: `Tournely • ${T.name}` })
      .setTimestamp();
    if (cfg.embedImage) embed.setImage(cfg.embedImage);
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("ticket:create").setLabel(T.createBtn).setStyle(ButtonStyle.Primary)
    );
    return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
  },

  async handleComponent(interaction, client, ctx) {
    const gctx = cfgOf(ctx, interaction.guildId);
    if (!gctx || !gctx.user) {
      return interaction.reply({ content: tx("fr", "notActivated"), ephemeral: true }).catch(() => {});
    }
    const cfg = gctx.config || {};
    const p = getPending(interaction.user.id) || { at: Date.now(), serverId: interaction.guildId };

    if (interaction.customId === "ticket:create") {
      // Étape 2 : langue (config du panel)
      const langs = (cfg.languages || ["fr", "en"]).filter(l => LANGS[l]);
      if (!langs.length) return interaction.update({ components: [] }).catch(() => {});
      pending.set(interaction.user.id, { at: Date.now(), serverId: interaction.guildId });
      const select = new StringSelectMenuBuilder()
        .setCustomId("ticket:lang")
        .setPlaceholder(tx(langs[0], "langPlaceholder"))
        .addOptions(langs.map(l => ({ label: LANGS[l].name, value: l })));
      return interaction.update({ components: [new ActionRowBuilder().addComponents(select)] }).catch(() => {});
    }

    if (interaction.customId === "ticket:lang") {
      const lang = interaction.values && interaction.values[0];
      if (!lang || !LANGS[lang]) return interaction.reply({ content: tx("fr", "invalid"), ephemeral: true });
      p.lang = lang;
      // Étape 3 : groupe (🏆/📝/🛠️/👮 — config du panel)
      const groups = (cfg.groups || []).filter(g => g && g.id);
      if (!groups.length) return interaction.update({ components: [] }).catch(() => {});
      pending.set(interaction.user.id, { ...p, at: Date.now() });
      const select = new StringSelectMenuBuilder()
        .setCustomId("ticket:group")
        .setPlaceholder(tx(lang, "groupPlaceholder"))
        .addOptions(groups.map(g => ({ label: `${g.icon || "🎫"} ${g.name || g.id}`.slice(0, 100), value: String(g.id), description: undefined })));
      return interaction.update({ components: [new ActionRowBuilder().addComponents(select)] }).catch(() => {});
    }

    if (interaction.customId === "ticket:group") {
      const gid = interaction.values && interaction.values[0];
      const lang = p.lang || "fr";
      if (!gid) return interaction.reply({ content: tx(lang, "invalid"), ephemeral: true });
      p.groupId = gid;
      // Étape 4 : sous-catégories du groupe
      const cats = (cfg.categories || []).filter(c => String(c.group || "") === String(gid));
      if (!cats.length) return interaction.reply({ content: tx(lang, "invalid"), ephemeral: true });
      pending.set(interaction.user.id, { ...p, at: Date.now() });
      const select = new StringSelectMenuBuilder()
        .setCustomId("ticket:cat")
        .setPlaceholder(tx(lang, "catPlaceholder"))
        .addOptions(cats.map(c => ({ label: `${c.icon || "🎫"} ${c.name || c.id}`.slice(0, 100), value: String(c.id) })));
      return interaction.update({ components: [new ActionRowBuilder().addComponents(select)] }).catch(() => {});
    }

    if (interaction.customId === "ticket:cat") {
      const cid = interaction.values && interaction.values[0];
      const lang = p.lang || "fr";
      if (!cid) return interaction.reply({ content: tx(lang, "invalid"), ephemeral: true });
      const catDef = (cfg.categories || []).find(c => c.id === cid);
      if (!catDef) return interaction.reply({ content: tx(lang, "invalid"), ephemeral: true });
      p.catId = cid;
      p.catName = catDef.name || cid;
      p.data = {};
      const chunks = fieldChunks(catDef.fields || []);
      p.chunks = chunks;
      pending.set(interaction.user.id, { ...p, at: Date.now() });
      if (!chunks.length) {
        // Pas de questions → bouton de confirmation
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId("ticket:confirm").setLabel(tx(lang, "confirm")).setStyle(ButtonStyle.Success)
        );
        return interaction.update({ content: tx(lang, "noFields"), components: [row] }).catch(() => {});
      }
      return interaction.showModal(formModal(p, lang, 0));
    }

    if (interaction.customId === "ticket:confirm") {
      return finishTicket(interaction, client, ctx, p, cfg, true);
    }
    return interaction.reply({ content: tx(p.lang || "fr", "invalid"), ephemeral: true }).catch(() => {});
  },

  async handleModal(interaction, client, ctx) {
    const p = getPending(interaction.user.id);
    if (!p || p.serverId !== interaction.guildId) {
      return interaction.reply({ content: tx("fr", "formCancel"), ephemeral: true }).catch(() => {});
    }
    const gctx = cfgOf(ctx, interaction.guildId);
    if (!gctx || !gctx.user) {
      return interaction.reply({ content: tx("fr", "notActivated"), ephemeral: true }).catch(() => {});
    }
    const cfg = gctx.config || {};
    const lang = p.lang || "fr";
    if (interaction.customId === "ticket:form") {
      const chunkIdx = p.chunkIdx || 0;
      const chunk = p.chunks && p.chunks[chunkIdx] ? p.chunks[chunkIdx] : [];
      chunk.forEach((f, j) => {
        const id = "f_" + (chunkIdx * 5 + j);
        const v = interaction.fields.getTextInputValue(id) || "";
        p.data[String(f.k || id)] = v;
      });
      const nextIdx = chunkIdx + 1;
      if (p.chunks && nextIdx < p.chunks.length) {
        p.chunkIdx = nextIdx;
        pending.set(interaction.user.id, { ...p, at: Date.now() });
        return interaction.showModal(formModal(p, lang, nextIdx));
      }
      pending.delete(interaction.user.id);
      return finishTicket(interaction, client, ctx, p, cfg, false);
    }
    return interaction.reply({ content: tx(lang, "invalid"), ephemeral: true }).catch(() => {});
  },
};

// Création du ticket (serveur Tournely) + salon privé + preuve
async function finishTicket(interaction, client, ctx, p, cfg, noFields) {
  const lang = p.lang || "fr";
  if (!ctx || typeof ctx.createGuildTicket !== "function") {
    return interaction.reply({ content: tx(lang, "error"), ephemeral: true }).catch(() => {});
  }
  const res = ctx.createGuildTicket(interaction.guildId, {
    category: p.catId,
    lang,
    data: p.data || {},
    userName: interaction.user.username,
    discordUserId: interaction.user.id,
  });
  if (!res.success) {
    return interaction.reply({ content: `❌ ${res.message}`, ephemeral: true }).catch(() => {});
  }
  const t = res.ticket;
  const user = interaction.user;
  const guild = interaction.guild;

  const embed = new EmbedBuilder()
    .setColor(parseInt((cfg.embedColor || "#f59e0b").replace("#", ""), 16) || 0xf59e0b)
    .setTitle(`🎫 ${t.categoryName}`)
    .setDescription((t.fields || []).map(f => `**${f.l}** : ${f.v || "—"}`).join("\n") || t.message)
    .addFields(
      { name: "🌍", value: LANGS[t.lang] ? LANGS[t.lang].name : t.lang, inline: true },
      { name: tx(lang, "fStatut"), value: tx(lang, "statut"), inline: true },
      { name: tx(lang, "fOuvertPar"), value: `${user.username} (<@${user.id}>)`, inline: true }
    )
    .setFooter({ text: `Tournely • ${t.id.slice(0, 8).toUpperCase()}` })
    .setTimestamp();  let channelId = "";
  try {
    const baseName = `ticket-${t.categoryName.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20) || "ticket"}`;
    let name = baseName, suffix = 1;
    while (guild.channels.cache.some(c => c.name === name)) name = `${baseName}-${suffix++}`;
    const channel = await guild.channels.create({
      name,
      type: ChannelType.GuildText,
      topic: `Ticket ${t.id.slice(0, 8)} — ${t.categoryName}`,
      permissionOverwrites: [
        { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles] },
      ],
      reason: `Ticket ${t.id.slice(0, 8)} ouvert par ${user.tag}`,
    });
    channelId = channel.id;
    // 📌 EMBED PERSISTANT : le premier message du salon est l'embed du ticket.
    // Il est épinglé et sert de référence — le serveur le met à jour à chaque réponse
    // (statut, messages) via ctx.updateTicketEmbed. On stocke channelId + messageId.
    const sent = await channel.send({ embeds: [embed] });
    await sent.pin().catch(() => {}); // épinglé → jamais perdu dans le flux
    try {
      const stored = (ctx.tournDB.tickets || []).find(x => x.id === t.id);
      if (stored) {
        stored.channelId = channel.id;
        stored.messageId = sent.id;
        ctx.saveTournDB();
      }
    } catch { /* silencieux */ }
    await channel.send(tx(lang, "screenshotDemande"));
    return interaction.reply({ content: tx(lang, "ouvert").replace("{id}", t.id.slice(0, 8).toUpperCase()).replace("{channel}", channel.id), ephemeral: true }).catch(() => {});
  } catch (e) {
    console.error(`[TournelyBot] ❌ /ticket création salon:`, e?.message || e);
    try {
      await user.send({ content: tx(lang, "dm")
        .replace("{id}", t.id.slice(0, 8).toUpperCase())
        .replace("{cat}", t.categoryName)
        .replace("{summary}", (t.fields || []).map(f => `${f.l} : ${f.v}`).join("\n").slice(0, 800)) });
    } catch { /* silencieux */ }
    return interaction.reply({ content: tx(lang, "echec").replace("{id}", t.id.slice(0, 8).toUpperCase()), ephemeral: true }).catch(() => {});
  }


}
