require("dotenv").config();
const express = require("express");
const fs = require("fs");
const path = require("path");
const session = require("express-session");
const {
  Client, GatewayIntentBits, PermissionFlagsBits, ChannelType,
  Routes, REST, SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle
} = require("discord.js");

const required = ["DISCORD_TOKEN", "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "DISCORD_REDIRECT_URI", "SESSION_SECRET"];
for (const key of required) if (!process.env[key]) throw new Error(`Variável ausente: ${key}`);

const app = express();
const store = require("./store");
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });
const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);

app.set("trust proxy", 1);
app.use(express.json({ limit: "32kb" }));
app.use(session({
  name: "nigeria.sid",
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static("public"));

const OAUTH = "https://discord.com/oauth2/authorize";
const API = "https://discord.com/api/v10";
const redirect = process.env.DISCORD_REDIRECT_URI;

function safeEqual(a, b) {
  const crypto = require("crypto");
  const aa = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function requireLogin(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: "Faça login pelo Discord." });
  next();
}
async function discordFetch(path, token) {
  const r = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) {
    const error = new Error(`Discord API respondeu ${r.status}`);
    error.status = r.status;
    error.retryAfter = Number(r.headers.get("retry-after") || 0);
    throw error;
  }
  return r.json();
}
// Cache por sessão para evitar consultar /users/@me/guilds em cada carregamento e validação.
async function getUserGuilds(req) {
  const cached = req.session.guildsCache;
  if (cached && cached.expiresAt > Date.now() && Array.isArray(cached.guilds)) return cached.guilds;
  const guilds = await discordFetch("/users/@me/guilds", req.session.accessToken);
  req.session.guildsCache = { guilds, expiresAt: Date.now() + 5 * 60 * 1000 };
  return guilds;
}
async function requireGuildAdmin(req, res, next) {
  try {
    const guildId = req.params.guildId || req.body.guildId;
    if (!guildId || !req.session.user) return res.status(400).json({ error: "Servidor inválido." });
    const guilds = await getUserGuilds(req);
    const g = guilds.find(x => x.id === guildId);
    const admin = g && ((BigInt(g.permissions) & BigInt(PermissionFlagsBits.Administrator)) !== 0n ||
      (BigInt(g.permissions) & BigInt(PermissionFlagsBits.ManageGuild)) !== 0n);
    if (!admin) return res.status(403).json({ error: "Você precisa ter Administrador ou Gerenciar servidor." });
    const botGuild = await client.guilds.fetch(guildId).catch(() => null);
    if (!botGuild) return res.status(404).json({ error: "O bot ainda não está nesse servidor." });
    req.guild = botGuild;
    next();
  } catch (e) { res.status(e.status || 500).json({ error: e.status === 429 ? "O Discord limitou temporariamente as consultas. Aguarde e tente novamente." : e.message }); }
}
async function audit(guild, text) {
  try {
    await store.addLogRecord(guild, { event:"Ação do painel", message:text }, "bot");
  } catch (error) {
    console.error("Falha ao salvar registro no painel administrativo:", error.message);
  }
}
function cleanName(s) {
  return String(s || "").trim().replace(/\s+/g, "-").toLowerCase().slice(0, 90);
}
function checkText(s, max = 1800) {
  return typeof s === "string" && s.trim().length > 0 && s.length <= max;
}

const NIGERIA_SECTORS_GIF_PATH = path.join(__dirname, "..", "public", "nigeria-setores.gif");
const NIGERIA_SECTORS_GIF_NAME = "nigeria-setores.gif";
const NIGERIA_RECRUITMENT_GIF_PATH = path.join(__dirname, "..", "public", "nigeria-recrutamento.gif");
const NIGERIA_RECRUITMENT_GIF_NAME = "nigeria-recrutamento.gif";
// Keep ordinary bot messages free of decorative images. Each main panel has its own GIF.
function withFlag(payload) {
  return typeof payload === "string" ? { content: payload } : { ...payload };
}
function requirePanelGifs() {
  for (const file of [NIGERIA_SECTORS_GIF_PATH, NIGERIA_RECRUITMENT_GIF_PATH]) {
    if (!fs.existsSync(file)) throw new Error("Arquivo de GIF ausente: " + path.basename(file));
  }
}

app.get("/login", (req, res) => {
  const crypto = require("crypto");
  const state = crypto.randomBytes(24).toString("hex");
  req.session.oauthState = state;
  const u = new URL(OAUTH);
  u.searchParams.set("client_id", process.env.DISCORD_CLIENT_ID);
  u.searchParams.set("redirect_uri", redirect);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", "identify guilds");
  u.searchParams.set("state", state);
  res.redirect(u.toString());
});
app.get("/callback", async (req, res) => {
  try {
    if (!req.query.code || !safeEqual(req.query.state, req.session.oauthState)) return res.status(400).send("Login inválido. Volte e tente novamente.");
    const body = new URLSearchParams({
      client_id: process.env.DISCORD_CLIENT_ID,
      client_secret: process.env.DISCORD_CLIENT_SECRET,
      grant_type: "authorization_code",
      code: req.query.code,
      redirect_uri: redirect
    });
    const tokenRes = await fetch(`${API}/oauth2/token`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body
    });
    if (!tokenRes.ok) throw new Error("Não foi possível concluir o login OAuth2.");
    const token = await tokenRes.json();
    const user = await discordFetch("/users/@me", token.access_token);
    req.session.user = { id: user.id, username: user.global_name || user.username, avatar: user.avatar };
    req.session.accessToken = token.access_token;
    delete req.session.oauthState;
    res.redirect("/");
  } catch (e) { res.status(500).send(e.message); }
});
app.post("/logout", (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get("/api/me", (req, res) => res.json({ user: req.session.user || null }));

app.get("/api/guilds", requireLogin, async (req, res) => {
  try {
    const cached = req.session.panelGuildsCache;
    if (cached && cached.expiresAt > Date.now() && Array.isArray(cached.guilds)) return res.json(cached.guilds);
    const userGuilds = await getUserGuilds(req);
    const list = [];
    for (const g of userGuilds) {
      const perms = BigInt(g.permissions);
      const allowed = (perms & BigInt(PermissionFlagsBits.Administrator)) !== 0n ||
        (perms & BigInt(PermissionFlagsBits.ManageGuild)) !== 0n;
      if (!allowed) continue;
      const botGuild = await client.guilds.fetch(g.id).catch(() => null);
      if (botGuild) list.push({ id: g.id, name: g.name, icon: g.icon });
    }
    req.session.panelGuildsCache = { guilds: list, expiresAt: Date.now() + 5 * 60 * 1000 };
    res.set("Cache-Control", "private, max-age=60");
    res.json(list);
  } catch (e) {
    if (e.status === 429) {
      if (e.retryAfter > 0) res.set("Retry-After", String(Math.ceil(e.retryAfter)));
      return res.status(429).json({ error: "O Discord limitou temporariamente a consulta de servidores. Aguarde antes de tentar novamente." });
    }
    res.status(e.status || 500).json({ error: e.message });
  }
});
app.get("/api/:guildId/overview", requireLogin, requireGuildAdmin, async (req, res) => {
  const g = req.guild;
  const channels = await g.channels.fetch();
  const roles = await g.roles.fetch();
  res.json({
    name: g.name,
    channels: channels.filter(Boolean).map(c => ({ id: c.id, name: c.name, type: c.type, parentId: c.parentId })),
    roles: roles.filter(r => r.id !== g.id).map(r => ({ id: r.id, name: r.name, color: r.hexColor, position: r.position, managed: r.managed }))
  });
});
app.post("/api/:guildId/channels", requireLogin, requireGuildAdmin, async (req, res) => {
  try {
    const { name, kind, parentId } = req.body;
    if (!checkText(name, 90) || !["text", "voice", "category"].includes(kind)) return res.status(400).json({ error: "Nome ou tipo inválido." });
    const type = kind === "text" ? ChannelType.GuildText : kind === "voice" ? ChannelType.GuildVoice : ChannelType.GuildCategory;
    const ch = await req.guild.channels.create({ name: cleanName(name), type, ...(parentId ? { parent: parentId } : {}) });
    await audit(req.guild, `Canal criado: #${ch.name} (${ch.id})`);
    res.json({ ok: true, id: ch.id, name: ch.name });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.patch("/api/:guildId/channels/:channelId", requireLogin, requireGuildAdmin, async (req, res) => {
  try {
    const ch = await req.guild.channels.fetch(req.params.channelId);
    if (!ch) return res.status(404).json({ error: "Canal não encontrado." });
    if (!checkText(req.body.name, 90)) return res.status(400).json({ error: "Nome inválido." });
    await ch.setName(cleanName(req.body.name));
    await audit(req.guild, `Canal renomeado: ${ch.id} → ${ch.name}`);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.delete("/api/:guildId/channels/:channelId", requireLogin, requireGuildAdmin, async (req, res) => {
  try {
    if (req.body.confirm !== "EXCLUIR") return res.status(400).json({ error: "Confirmação ausente." });
    const ch = await req.guild.channels.fetch(req.params.channelId);
    if (!ch) return res.status(404).json({ error: "Canal não encontrado." });
    const name = ch.name;
    await ch.delete("Exclusão confirmada pelo painel");
    await audit(req.guild, `Canal excluído: ${name}`);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post("/api/:guildId/roles", requireLogin, requireGuildAdmin, async (req, res) => {
  try {
    if (!checkText(req.body.name, 90)) return res.status(400).json({ error: "Nome inválido." });
    const role = await req.guild.roles.create({ name: req.body.name.trim(), reason: "Criado pelo painel" });
    await audit(req.guild, `Cargo criado: ${role.name}`);
    res.json({ ok: true, id: role.id, name: role.name });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.patch("/api/:guildId/roles/:roleId", requireLogin, requireGuildAdmin, async (req, res) => {
  try {
    const role = await req.guild.roles.fetch(req.params.roleId);
    if (!role || role.managed || role.id === req.guild.id) return res.status(400).json({ error: "Cargo não editável." });
    if (!checkText(req.body.name, 90)) return res.status(400).json({ error: "Nome inválido." });
    await role.setName(req.body.name.trim());
    await audit(req.guild, `Cargo renomeado: ${role.id} → ${role.name}`);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.delete("/api/:guildId/roles/:roleId", requireLogin, requireGuildAdmin, async (req, res) => {
  try {
    if (req.body.confirm !== "EXCLUIR") return res.status(400).json({ error: "Confirmação ausente." });
    const role = await req.guild.roles.fetch(req.params.roleId);
    if (!role || role.managed || role.id === req.guild.id) return res.status(400).json({ error: "Cargo não editável." });
    const name = role.name;
    await role.delete("Exclusão confirmada pelo painel");
    await audit(req.guild, `Cargo excluído: ${name}`);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post("/api/:guildId/announce", requireLogin, requireGuildAdmin, async (req, res) => {
  try {
    const { channelId, message } = req.body;
    if (!checkText(message, 1800)) return res.status(400).json({ error: "Mensagem vazia ou muito longa." });
    const ch = await req.guild.channels.fetch(channelId);
    if (!ch || !ch.isTextBased()) return res.status(400).json({ error: "Escolha um canal de texto." });
    await ch.send(withFlag({ content: message, allowedMentions: { parse: [] } }));
    await audit(req.guild, `Aviso publicado em #${ch.name}`);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});


const DATA_KINDS = new Set(["warnings","departments","applications","actions","logs"]);
app.get("/api/:guildId/members", requireLogin, requireGuildAdmin, async (req,res) => {
  try {
    const members = await req.guild.members.fetch({limit:1000});
    res.json(members.map(m=>({id:m.id,username:m.user.username,displayName:m.displayName,bot:m.user.bot,joinedAt:m.joinedAt})).sort((a,b)=>a.displayName.localeCompare(b.displayName)));
  } catch(e) { res.status(400).json({error:"Não consegui listar os membros. Ative 'Server Members Intent' (Intenção de membros do servidor) na aba Bot do Developer Portal e faça novo deploy."}); }
});
app.get("/api/:guildId/data/:kind", requireLogin, requireGuildAdmin, async (req,res) => {
  try {
    if(!DATA_KINDS.has(req.params.kind)) return res.status(404).json({error:"Área não encontrada."});
    res.json(await store.allRecords(req.guild,req.params.kind));
  } catch(e) { res.status(500).json({error:e.message}); }
});
app.post("/api/:guildId/data/:kind", requireLogin, requireGuildAdmin, async (req,res) => {
  try {
    const kind=req.params.kind, d=req.body||{};
    if(!["warnings","departments","applications","actions"].includes(kind)) return res.status(400).json({error:"Área inválida."});
    const fields = Object.values(d).filter(v=>typeof v==="string");
    if(!fields.length || fields.some(v=>v.length>700)) return res.status(400).json({error:"Preencha os campos e use textos curtos."});
    const record=await store.addRecord(req.guild,kind,d,req.session.user.id);
    await audit(req.guild, "Novo registro em "+kind);
    res.json(record);
  } catch(e) { res.status(400).json({error:e.message}); }
});
app.delete("/api/:guildId/data/:kind/:id", requireLogin, requireGuildAdmin, async (req,res) => {
  try {
    if(!["warnings","departments","applications","actions"].includes(req.params.kind)) return res.status(400).json({error:"Área inválida."});
    await store.removeRecord(req.guild,req.params.kind,req.params.id,req.session.user.id);
    await audit(req.guild, "Registro removido de "+req.params.kind);
    res.json({ok:true});
  } catch(e) { res.status(400).json({error:e.message}); }
});


const SECTORS = [
  { key: "inteligencia", name: "Inteligência e Gestão", emoji: "🧠", description: "Responsável por organizar informações, supervisionar decisões e garantir a gestão estratégica da Nigéria." },
  { key: "recursos", name: "Recursos e Patrimônio", emoji: "💰", description: "Responsável por controlar e administrar os recursos, materiais, veículos e bens pertencentes à Nigéria." },
  { key: "desenvolvimento", name: "Desenvolvimento Humano", emoji: "👥", description: "Responsável pelo recrutamento, integração, orientação e desenvolvimento dos membros da Nigéria." },
  { key: "operacoes", name: "Operações e Coordenação", emoji: "📋", description: "Coordena as atividades, organiza os setores e acompanha as demandas internas da Nigéria." }
];
const SECTOR_IMAGE = "https://flagcdn.com/w1280/ng.png";
async function getSectorConfig(guild) {
  const rows = await store.allRecords(guild, "departments");
  const saved = rows.find(x => x.type === "sector_config");
  return saved?.config || { roleIds: {} };
}
function sectorPanelPayload(config) {
  const configured = SECTORS.filter(s => config.roleIds?.[s.key]);
  if (!configured.length) throw new Error("Selecione e salve pelo menos um cargo para os setores no painel administrativo.");
  const description = [
    "🇳🇬 **SETORES OFICIAIS — NIGÉRIA**",
    "Escolha um setor para solicitar sua entrada. A liderança analisará sua solicitação antes da atribuição do cargo.",
    ...configured.map(s => `${s.emoji} **${s.name}**\n${s.description}`)
  ].join("\n\n");
  const embed = new EmbedBuilder()
    .setColor(0x168447)
    .setTitle("🇳🇬 CENTRAL DE SETORES")
    .setDescription(description)
    .setImage(`attachment://${NIGERIA_SECTORS_GIF_NAME}`)
    .setFooter({ text: "NIGÉRIA • CENTRAL DE SETORES" });
  const menu = new StringSelectMenuBuilder()
    .setCustomId("nigeria:sector")
    .setPlaceholder("Solicitar entrada em um setor...")
    .setMinValues(1).setMaxValues(1)
    .addOptions(...configured.map(s => ({ label: s.name, value: s.key, description: s.description.slice(0, 100), emoji: s.emoji })), { label: "Selecionar equipe bala", value: "equipe_bala", description: "Candidatura para a equipe de PvP e P1", emoji: "🎯" });
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
}
async function publishSectorPanel(guild, channelId) {
  const channel = await guild.channels.fetch(channelId);
  if (!channel || !channel.isTextBased() || !channel.send) throw new Error("Escolha um canal de texto válido.");
  const botMember = guild.members.me;
  if (!botMember.permissionsIn(channel).has(["ViewChannel", "SendMessages", "EmbedLinks", "AttachFiles"])) throw new Error("O bot precisa de Ver canal, Enviar mensagens, Incorporar links e Anexar arquivos nesse canal.");
  requirePanelGifs();
  const config = await getSectorConfig(guild);
  const message = await channel.send({ ...sectorPanelPayload(config), files: [{ attachment: NIGERIA_SECTORS_GIF_PATH, name: NIGERIA_SECTORS_GIF_NAME }] });
  return { channel: channel.name, messageId: message.id };
}

app.get("/api/:guildId/sectors/config", requireLogin, requireGuildAdmin, async (req, res) => {
  try { res.json(await getSectorConfig(req.guild)); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.put("/api/:guildId/sectors/config", requireLogin, requireGuildAdmin, async (req, res) => {
  try {
    const input = req.body?.roleIds || {};
    const roleIds = {};
    for (const sector of SECTORS) {
      const id = input[sector.key];
      if (!id) continue;
      const role = await req.guild.roles.fetch(id).catch(() => null);
      if (!role || role.managed || role.id === req.guild.id) return res.status(400).json({ error: "Selecione cargos válidos e não gerenciados pelo Discord." });
      if (!role.editable) return res.status(400).json({ error: `O cargo "${role.name}" está acima ou no mesmo nível do bot. Ajuste a hierarquia de cargos.` });
      roleIds[sector.key] = role.id;
    }
    if (!Object.keys(roleIds).length) return res.status(400).json({ error: "Escolha pelo menos um cargo para os setores." });
    await store.addRecord(req.guild, "departments", { type: "sector_config", config: { roleIds } }, req.session.user.id);
    await audit(req.guild, "Configuração de cargos dos setores atualizada");
    res.json({ ok: true, config: { roleIds } });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post("/api/:guildId/sectors/publish", requireLogin, requireGuildAdmin, async (req, res) => {
  try {
    const result = await publishSectorPanel(req.guild, req.body.channelId);
    await audit(req.guild, `Painel de setores publicado em #${result.channel}`);
    res.json({ ok: true, ...result });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

async function canReviewRecruitment(interaction, config) {
  if (interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) || interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return true;
  return (config.reviewerRoleIds||[]).some(id=>interaction.member?.roles?.cache?.has(id));
}

const recruitmentDrafts = new Map();
const RECRUITMENT_DRAFT_TTL = 30 * 60 * 1000;
function recruitmentDraftKey(interaction, token) {
  return interaction.guildId + ":" + interaction.user.id + ":" + token;
}
function recruitmentModal(config, token, step) {
  const ModalBuilder = require("discord.js").ModalBuilder;
  const TextInputBuilder = require("discord.js").TextInputBuilder;
  const start = step * 5;
  const questions = config.questions.slice(start, start + 5);
  const modal = new ModalBuilder()
    .setCustomId("nigeria:recruitment:step:" + step + ":" + token)
    .setTitle((config.title + " • " + (step + 1) + "/" + Math.ceil(config.questions.length / 5)).slice(0, 45));
  modal.addComponents(...questions.map((q, i) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId("q" + (start + i))
      .setLabel(q.label.slice(0, 45))
      .setStyle(q.style === "paragraph" ? 2 : 1)
      .setRequired(q.required !== false).setMinLength(1).setMaxLength(q.style === "paragraph" ? 1000 : 200)
  )));
  return modal;
}
client.on("interactionCreate", async interaction => {
  try {

  if (interaction.isButton() && interaction.customId === "nigeria:recruitment:apply") {
    const c = await getRecruitmentConfig(interaction.guild);
    if (!c.questions?.length) return interaction.reply({content:"As inscrições ainda não estão configuradas.",ephemeral:true});
    const token = require("crypto").randomBytes(12).toString("hex");
    const key = recruitmentDraftKey(interaction, token);
    recruitmentDrafts.set(key, {config:c,answers:[],expiresAt:Date.now()+RECRUITMENT_DRAFT_TTL});
    return interaction.showModal(recruitmentModal(c, token, 0));
  }
  if (interaction.isModalSubmit() && interaction.customId.startsWith("nigeria:recruitment:step:")) {
    const parts = interaction.customId.split(":");
    const step = Number(parts[3]), token = parts[4];
    const key = recruitmentDraftKey(interaction, token);
    const draft = recruitmentDrafts.get(key);
    if (!draft || draft.expiresAt < Date.now()) {
      recruitmentDrafts.delete(key);
      return interaction.reply({content:"Sua inscrição expirou. Clique em **Iniciar inscrição** para começar novamente.",ephemeral:true});
    }
    const start = step * 5;
    const batch = draft.config.questions.slice(start, start + 5);
    for (let i = 0; i < batch.length; i++) {
      const q = batch[i];
      const answer = interaction.fields.getTextInputValue("q" + (start + i));
      draft.answers.push({question:q.label,answer});
    }
    draft.expiresAt = Date.now() + RECRUITMENT_DRAFT_TTL;
    const totalSteps = Math.ceil(draft.config.questions.length / 5);
    if (step + 1 < totalSteps) {
      recruitmentDrafts.set(key, draft);
      const next = step + 1;
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("nigeria:recruitment:continue:" + next + ":" + token)
          .setStyle(ButtonStyle.Primary)
          .setLabel("Continuar (" + (next + 1) + "/" + totalSteps + ")")
      );
      return interaction.reply({content:"✅ Etapa " + (step + 1) + " de " + totalSteps + " concluída. Clique abaixo para responder às próximas perguntas.",components:[row],ephemeral:true});
    }
    await interaction.deferReply({ephemeral:true});
    try {
      const c = draft.config, answers = draft.answers;
      const record = await store.addRecord(interaction.guild,"applications",{type:"recruitment_submission",candidate:interaction.user.username,discord:interaction.user.id,status:"Pendente",answers});
      const ch = await interaction.guild.channels.fetch(c.reviewChannelId);
      const embeds = [];
      for (let i = 0; i < answers.length; i += 5) {
        const fields = answers.slice(i,i+5).map(a=>({name:a.question.slice(0,256),value:(a.answer||"—").slice(0,1024)}));
        const embed = new EmbedBuilder().setColor(0xc7a64b)
          .setTitle(i===0 ? "📨 Nova inscrição — Nigéria" : "Continuação da inscrição")
          .setDescription(i===0 ? "Candidato: <@"+interaction.user.id+">\nStatus: **Pendente**" : "Candidato: <@"+interaction.user.id+">");
        embed.addFields(fields);
        if (i + 5 >= answers.length) embed.setFooter({text:"ID: "+record.id});
        embeds.push(embed);
      }
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("nigeria:recruitment:approve:"+record.id).setStyle(ButtonStyle.Success).setLabel("Aprovar"),
        new ButtonBuilder().setCustomId("nigeria:recruitment:reject:"+record.id).setStyle(ButtonStyle.Danger).setLabel("Reprovar")
      );
      for (let i = 0; i < embeds.length; i++) {
        await ch.send(withFlag({
          embeds:[embeds[i]],
          ...(i === 0 ? {components:[row]} : {}),
          allowedMentions:{users:[]}
        }));
      }
      recruitmentDrafts.delete(key);
      return interaction.editReply(withFlag("✅ Inscrição enviada! A equipe responsável irá analisar suas respostas."));
    } catch(e) {
      recruitmentDrafts.delete(key);
      return interaction.editReply(withFlag("❌ Não foi possível enviar sua inscrição: "+e.message));
    }
  }
  if (interaction.isButton() && interaction.customId.startsWith("nigeria:recruitment:continue:")) {
    const parts = interaction.customId.split(":");
    const step = Number(parts[3]), token = parts[4];
    const key = recruitmentDraftKey(interaction, token);
    const draft = recruitmentDrafts.get(key);
    if (!draft || draft.expiresAt < Date.now()) {
      recruitmentDrafts.delete(key);
      return interaction.reply({content:"Sua inscrição expirou. Clique em **Iniciar inscrição** para começar novamente.",ephemeral:true});
    }
    return interaction.showModal(recruitmentModal(draft.config, token, step));
  }
  if (interaction.isButton() && interaction.customId.startsWith("nigeria:recruitment:")) {
    const parts=interaction.customId.split(":");
    if (parts[2]==="apply") return;
    const action=parts[2], id=parts.slice(3).join(":");
    const c=await getRecruitmentConfig(interaction.guild);
    if (!await canReviewRecruitment(interaction,c)) return interaction.reply(withFlag({content:"⛔ Você não tem permissão para analisar inscrições.",ephemeral:true}));
    await interaction.deferReply({ephemeral:true});
    try {
      const rows=await store.allRecords(interaction.guild,"applications");
      const rec=rows.find(x=>x.id===id && x.type==="recruitment_submission");
      if(!rec) throw new Error("Inscrição não encontrada.");
      if(rec.status!=="Pendente") throw new Error("Esta inscrição já foi analisada.");
      if(action==="approve" && c.approvedRoleId) {
        const member=await interaction.guild.members.fetch(rec.discord);
        const role=await interaction.guild.roles.fetch(c.approvedRoleId);
        if(!role?.editable) throw new Error("Cargo de aprovado não está abaixo do cargo do bot.");
        await member.roles.add(role,"Inscrição aprovada pela equipe de recrutamento");
      }
      await store.addRecord(interaction.guild,"applications",{type:"recruitment_decision",submissionId:id,status:action==="approve"?"Aprovado":"Reprovado",reviewer:interaction.user.id});
      await interaction.message.edit({components:[]});
      return interaction.editReply(withFlag(action==="approve"?"✅ Inscrição aprovada.":"Inscrição reprovada."));
    } catch(e) { return interaction.editReply(withFlag("❌ "+e.message)); }
  }

  if (interaction.isChatInputCommand() && interaction.commandName === "equipebnc") {
    try {
      await interaction.deferReply({ ephemeral: true });
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
        return interaction.editReply(withFlag("⛔ Este comando é exclusivo para administradores."));
      }
      await publishTeamBalaPanel(interaction.guild, interaction.channelId, interaction.channel);
      return interaction.editReply(withFlag(`✅ Painel da Equipe BNC publicado em <#${interaction.channelId}>.`));
    } catch (e) {
      console.error("[/equipebnc] Erro ao publicar painel:", e);
      if (interaction.deferred || interaction.replied) return interaction.editReply(withFlag(`❌ Não consegui publicar: ${e.message}`)).catch(() => {});
      return interaction.reply(withFlag({ content: `❌ Não consegui publicar: ${e.message}`, ephemeral: true })).catch(() => {});
    }
  }
  if (interaction.isChatInputCommand() && interaction.commandName === "recrutamento") {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply(withFlag({ content: "⛔ Este comando é exclusivo para administradores.", ephemeral: true }));
    }
    try {
      await publishRecruitmentPanel(interaction.guild, interaction.channelId);
      return interaction.reply(withFlag({ content: `✅ Painel de recrutamento publicado em <#${interaction.channelId}>.`, ephemeral: true }));
    } catch (e) {
      return interaction.reply(withFlag({ content: `❌ Não consegui publicar: ${e.message}`, ephemeral: true }));
    }
  }
  if (interaction.isChatInputCommand() && interaction.commandName === "setorla") {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply(withFlag({ content: "⛔ Este comando é exclusivo para administradores.", ephemeral: true }));
    }
    try {
      const result = await publishSectorPanel(interaction.guild, interaction.channelId);
      return interaction.reply(withFlag({ content: `✅ Painel de setores publicado em <#${interaction.channelId}>.`, ephemeral: true }));
    } catch (e) {
      return interaction.reply(withFlag({ content: `❌ Não consegui publicar: ${e.message}`, ephemeral: true }));
    }
  }
  if (interaction.isButton() && interaction.customId === "nigeria:equipe-bnc:start") {
    // Confirma a interação imediatamente para evitar o timeout de 3 segundos do Discord.
    await interaction.deferReply({ ephemeral: true });
    const menu = new StringSelectMenuBuilder()
      .setCustomId("nigeria:equipe-bnc:choose")
      .setPlaceholder("Selecione a equipe para se candidatar")
      .addOptions(
        { label: "EQUIPE BALA", value: "bala", description: "Candidatura para a Equipe Bala", emoji: "💀" },
        { label: "EQUIPE FUGA", value: "fuga", description: "Candidatura para a Equipe Fuga", emoji: "🚗" }
      );
    return interaction.editReply({ content: "🎯 **Qual equipe deseja escolher?**", components: [new ActionRowBuilder().addComponents(menu)] });
  }
  if (interaction.isStringSelectMenu() && interaction.customId === "nigeria:equipe-bnc:choose") {
    const team = interaction.values[0];
    if (!["bala", "fuga"].includes(team)) {
      return interaction.reply({ content: "❌ Equipe inválida.", ephemeral: true });
    }
    const ModalBuilder = require("discord.js").ModalBuilder;
    const TextInputBuilder = require("discord.js").TextInputBuilder;
    const teamName = team === "bala" ? "Equipe Bala" : "Equipe Fuga";
    const modal = new ModalBuilder().setCustomId("nigeria:equipe-bnc:apply:" + team).setTitle("Candidatura • " + teamName);
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("pvp_experience").setLabel("Experiência em PvP/P1").setPlaceholder("Informe sua experiência em PvP/P1").setStyle(2).setRequired(true).setMaxLength(1000)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("pvp_availability_reason").setLabel("Disponibilidade e motivo").setPlaceholder("Disponibilidade e por que deseja entrar na equipe").setStyle(2).setRequired(true).setMaxLength(1000))
    );
    return interaction.showModal(modal);
  }
  if (interaction.isStringSelectMenu() && interaction.customId === "nigeria:sector" && interaction.values[0] === "equipe_bala") {
    const ModalBuilder = require("discord.js").ModalBuilder;
    const TextInputBuilder = require("discord.js").TextInputBuilder;
    const modal = new ModalBuilder().setCustomId("nigeria:equipe-bala:apply").setTitle("Candidatura • Equipe Bala");
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("pvp_experience").setLabel("Experiência em PvP/P1").setPlaceholder("Informe sua experiência em PvP/P1").setStyle(2).setRequired(true).setMaxLength(1000)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("pvp_availability_reason").setLabel("Disponibilidade e motivo").setPlaceholder("Disponibilidade e por que deseja entrar na equipe de PvP").setStyle(2).setRequired(true).setMaxLength(1000))
    );
    return interaction.showModal(modal);
  }
  if (interaction.isModalSubmit() && (interaction.customId === "nigeria:equipe-bala:apply" || interaction.customId.startsWith("nigeria:equipe-bnc:apply:"))) {
    await interaction.deferReply({ ephemeral: true });
    try {
      const guild = interaction.guild;
      const member = await guild.members.fetch(interaction.user.id);
      const teamKey = interaction.customId.startsWith("nigeria:equipe-bnc:apply:") ? interaction.customId.split(":").pop() : "bala";
      const teamName = teamKey === "fuga" ? "Equipe Fuga" : "Equipe Bala";
      const teamSlug = teamKey === "fuga" ? "equipe-fuga" : "equipe-bala";
      await guild.channels.fetch();
      const existing = guild.channels.cache.find(ch => ch.type === ChannelType.GuildText && ch.topic === "nigeria:" + teamSlug + ":" + interaction.user.id);
      if (existing) return interaction.editReply({ content: "Você já possui uma candidatura aberta: " + existing.toString() });
      const gifPath = path.join(__dirname, "..", "public", "equipe-bala.gif");
      if (!fs.existsSync(gifPath)) throw new Error("O GIF da equipe ainda não foi enviado para o projeto.");
      const safeName = interaction.user.username.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").slice(0, 18) || "candidato";
      const sourceOverwrites = interaction.channel?.permissionOverwrites?.cache;
      const staffRoleIds = new Set(
        [...(sourceOverwrites?.values?.() || [])]
          .filter(overwrite => overwrite.type === 0 && overwrite.id !== guild.roles.everyone.id && overwrite.id !== client.user.id && overwrite.allow.has(PermissionFlagsBits.ViewChannel))
          .map(overwrite => overwrite.id)
      );
      guild.roles.cache
        .filter(role => role.id !== guild.roles.everyone.id && (role.permissions.has(PermissionFlagsBits.Administrator) || role.permissions.has(PermissionFlagsBits.ManageChannels)))
        .forEach(role => staffRoleIds.add(role.id));
      const overwrites = [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: member.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles] },
        ...[...staffRoleIds].map(id => ({ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] })),
        { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ManageChannels] }
      ];
      const ticket = await guild.channels.create({ name: teamSlug + "-" + safeName, type: ChannelType.GuildText, parent: interaction.channel?.parentId || undefined, topic: "nigeria:" + teamSlug + ":" + interaction.user.id, permissionOverwrites: overwrites, reason: "Candidatura para " + teamName });
      const answers = [
        { name: "Informe sua experiência em PvP/P1", value: interaction.fields.getTextInputValue("pvp_experience").slice(0, 1024) },
        { name: "Disponibilidade e por que deseja entrar na equipe", value: interaction.fields.getTextInputValue("pvp_availability_reason").slice(0, 1024) }
      ];
      const embed = new EmbedBuilder().setColor(0xc7a64b).setTitle("🎯 CANDIDATURA — " + teamName.toUpperCase()).setDescription("Olá, " + member.toString() + "! Sua candidatura para **" + teamName + "** foi recebida.").addFields(answers).setImage("attachment://equipe-bala.gif").setFooter({ text: "NIGÉRIA • RECRUTAMENTO DA EQUIPE BALA" });
      const closeRow = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("nigeria:equipe-bala:close").setStyle(ButtonStyle.Danger).setLabel("Fechar candidatura"));
      await ticket.send({ content: member.toString(), embeds: [embed], components: [closeRow], files: [{ attachment: gifPath, name: "equipe-bala.gif" }], allowedMentions: { users: [member.id] } });
      await audit(guild, member.user.username + " enviou candidatura para " + teamName);
      return interaction.editReply({ content: "✅ Sua candidatura foi enviada! A equipe responsável vai analisar suas respostas: " + ticket.toString() });
    } catch (e) { return interaction.editReply({ content: "❌ Não consegui enviar sua candidatura: " + e.message }); }
  }
  if (interaction.isButton() && interaction.customId === "nigeria:equipe-bala:close") {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) return interaction.reply({ content: "Somente a equipe responsável pode fechar esta candidatura.", ephemeral: true });
    await interaction.reply({ content: "🔒 Candidatura encerrada. Este canal será excluído em alguns segundos." });
    setTimeout(() => interaction.channel?.delete("Candidatura da Equipe Bala encerrada").catch(() => {}), 3000);
    return;
  }
  if (interaction.isStringSelectMenu() && interaction.customId === "nigeria:sector") {
    const selected = SECTORS.find(s => s.key === interaction.values[0]);
    if (!selected || !interaction.guild || !interaction.member) return;
    const ModalBuilder = require("discord.js").ModalBuilder;
    const TextInputBuilder = require("discord.js").TextInputBuilder;
    const modal = new ModalBuilder().setCustomId("nigeria:sector:apply:" + selected.key).setTitle(("Solicitação • " + selected.name).slice(0,45));
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("sector_experience").setLabel("Experiência / qualificações").setPlaceholder("Conte sua experiência para este setor").setStyle(2).setRequired(true).setMaxLength(1000)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("sector_reason").setLabel("Disponibilidade e motivo").setPlaceholder("Por que deseja entrar e qual sua disponibilidade?").setStyle(2).setRequired(true).setMaxLength(1000))
    );
    return interaction.showModal(modal);
  }
  if (interaction.isModalSubmit() && interaction.customId.startsWith("nigeria:sector:apply:")) {
    await interaction.deferReply({ ephemeral: true });
    try {
      const guild = interaction.guild;
      const selected = SECTORS.find(s => s.key === interaction.customId.split(":").pop());
      if (!selected) throw new Error("Setor inválido.");
      const member = await guild.members.fetch(interaction.user.id);
      const config = await getSectorConfig(guild);
      const role = config.roleIds?.[selected.key] ? await guild.roles.fetch(config.roleIds[selected.key]).catch(() => null) : null;
      if (!role) throw new Error("Este setor ainda não tem cargo configurado. Avise um administrador.");
      if (!role.editable) throw new Error("O cargo do setor está acima do cargo do bot. Ajuste a hierarquia.");
      await guild.channels.fetch();
      const topic = "nigeria:sector:" + selected.key + ":" + member.id;
      const existing = guild.channels.cache.find(ch => ch.type === ChannelType.GuildText && ch.topic === topic);
      if (existing) return interaction.editReply(withFlag("Você já tem uma solicitação pendente neste setor: " + existing.toString()));
      const source = interaction.channel;
      const staffRoleIds = new Set(
        [...(source?.permissionOverwrites?.cache?.values?.() || [])]
          .filter(o => o.type === 0 && o.id !== guild.roles.everyone.id && o.id !== client.user.id && o.allow.has(PermissionFlagsBits.ViewChannel))
          .map(o => o.id)
      );
      guild.roles.cache.filter(r => r.id !== guild.roles.everyone.id && (r.permissions.has(PermissionFlagsBits.Administrator) || r.permissions.has(PermissionFlagsBits.ManageChannels))).forEach(r => staffRoleIds.add(r.id));
      const safeName = interaction.user.username.toLowerCase().replace(/[^a-z0-9-]/g,"-").replace(/-+/g,"-").slice(0,18) || "membro";
      const overwrites = [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: member.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
        ...[...staffRoleIds].map(id => ({ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] })),
        { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ManageChannels] }
      ];
      const ticket = await guild.channels.create({ name: "setor-" + selected.key + "-" + safeName, type: ChannelType.GuildText, parent: source?.parentId || undefined, topic, permissionOverwrites: overwrites, reason: "Solicitação de entrada no setor " + selected.name });
      const answers = [
        { name: "Experiência / qualificações", value: interaction.fields.getTextInputValue("sector_experience").slice(0,1024) },
        { name: "Disponibilidade e motivo", value: interaction.fields.getTextInputValue("sector_reason").slice(0,1024) }
      ];
      const record = await store.addRecord(guild, "departments", { type:"sector_request", candidate: member.user.username, discord: member.id, sectorKey:selected.key, sectorName:selected.name, status:"Pendente", ticketId:ticket.id, answers }, member.id);
      const embed = new EmbedBuilder().setColor(0xc7a64b).setTitle("📨 SOLICITAÇÃO DE SETOR — " + selected.name.toUpperCase()).setDescription("Solicitante: " + member.toString() + "\nStatus: **Pendente de aprovação da liderança**").addFields(answers).setFooter({ text:"ID: " + record.id });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("nigeria:sector:decision:approve:" + record.id).setStyle(ButtonStyle.Success).setLabel("Aprovar solicitação"),
        new ButtonBuilder().setCustomId("nigeria:sector:decision:reject:" + record.id).setStyle(ButtonStyle.Danger).setLabel("Reprovar solicitação")
      );
      await ticket.send({ content: member.toString(), embeds:[embed], components:[row], allowedMentions:{ users:[member.id] } });
      await audit(guild, member.user.username + " solicitou entrada em " + selected.name);
      return interaction.editReply(withFlag("✅ Solicitação enviada! A liderança vai analisar suas respostas. Acompanhe pelo canal privado: " + ticket.toString()));
    } catch(e) { return interaction.editReply(withFlag("❌ Não foi possível enviar sua solicitação: " + e.message)); }
  }
  if (interaction.isButton() && interaction.customId.startsWith("nigeria:sector:decision:")) {
    const parts = interaction.customId.split(":");
    const action = parts[3], id = parts.slice(4).join(":");
    const ticketStaffRoleIds = [...(interaction.channel?.permissionOverwrites?.cache?.values?.() || [])]
      .filter(o => o.type === 0 && o.id !== interaction.guild.roles.everyone.id && o.id !== client.user.id && o.allow.has(PermissionFlagsBits.ViewChannel))
      .map(o => o.id);
    const canApprove = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ||
      interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
      interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels) ||
      ticketStaffRoleIds.some(roleId => interaction.member?.roles?.cache?.has(roleId));
    if (!canApprove) return interaction.reply(withFlag({content:"⛔ Somente a liderança autorizada pode analisar solicitações.",ephemeral:true}));
    await interaction.deferReply({ephemeral:true});
    try {
      const rows = await store.allRecords(interaction.guild,"departments");
      const rec = rows.find(x => x.id === id && x.type === "sector_request");
      const alreadyDecided = rows.some(x => x.type === "sector_decision" && x.requestId === id);
      if (!rec || rec.status !== "Pendente" || alreadyDecided) throw new Error("Solicitação não encontrada ou já analisada.");
      if (action === "approve") {
        const sector = SECTORS.find(s => s.key === rec.sectorKey);
        const role = sector && rec.sectorKey && (await getSectorConfig(interaction.guild)).roleIds?.[rec.sectorKey]
          ? await interaction.guild.roles.fetch((await getSectorConfig(interaction.guild)).roleIds[rec.sectorKey]).catch(()=>null) : null;
        if (!role?.editable) throw new Error("Cargo do setor indisponível ou acima do cargo do bot.");
        const member = await interaction.guild.members.fetch(rec.discord);
        const config = await getSectorConfig(interaction.guild);
        const otherRoles = SECTORS.filter(s=>s.key!==rec.sectorKey && config.roleIds?.[s.key]).map(s=>config.roleIds[s.key]).filter(rid=>member.roles.cache.has(rid));
        if (otherRoles.length) await member.roles.remove(otherRoles,"Aprovação de novo setor da Nigéria");
        if (!member.roles.cache.has(role.id)) await member.roles.add(role,"Solicitação de setor aprovada pela liderança");
      } else if (action !== "reject") throw new Error("Ação inválida.");
      await store.addRecord(interaction.guild,"departments",{type:"sector_decision",requestId:id,status:action==="approve"?"Aprovado":"Reprovado",reviewer:interaction.user.id,sectorKey:rec.sectorKey});
      await interaction.message.edit({components:[]});
      await interaction.channel.setTopic("nigeria:sector:" + rec.sectorKey + ":" + rec.discord + ":" + (action==="approve"?"aprovado":"reprovado")).catch(()=>{});
      const applicant = await interaction.guild.members.fetch(rec.discord).catch(()=>null);
      if (applicant) await applicant.send(action==="approve" ? "✅ Sua solicitação para **"+rec.sectorName+"** foi aprovada. Seu cargo foi atualizado." : "❌ Sua solicitação para **"+rec.sectorName+"** foi reprovada pela liderança.").catch(()=>{});
      await audit(interaction.guild, "Solicitação de " + rec.sectorName + " " + (action==="approve"?"aprovada":"reprovada") + " por " + interaction.user.username);
      return interaction.editReply(withFlag(action==="approve"?"✅ Solicitação aprovada e cargo atribuído.":"Solicitação reprovada."));
    } catch(e) { return interaction.editReply(withFlag("❌ " + e.message)); }
  }
  } catch (error) {
    console.error("[interactionCreate] Falha ao processar interação:", interaction.customId || interaction.commandName || interaction.type, error);
    const message = "❌ Ocorreu um erro ao processar esta ação. Tente novamente; a equipe técnica foi avisada.";
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ content: message, ephemeral: true }).catch(() => {});
    } else {
      await interaction.reply({ content: message, ephemeral: true }).catch(() => {});
    }
  }
});


const MAX_RECRUITMENT_QUESTIONS = 15;
async function publishTeamBalaPanel(guild, channelId, invokingChannel = null) {
  const channel = invokingChannel || await guild.channels.fetch(channelId);
  if (!channel?.isTextBased() || !channel.send) throw new Error("Canal inválido para publicar o painel.");
  const botMember = guild.members.me || await guild.members.fetch(client.user.id);
  const botPermissions = channel.permissionsFor(botMember);
  const missing = [
    [PermissionFlagsBits.ViewChannel, "Ver canal"],
    [PermissionFlagsBits.SendMessages, "Enviar mensagens"],
    [PermissionFlagsBits.EmbedLinks, "Inserir links"],
    [PermissionFlagsBits.AttachFiles, "Anexar arquivos"],
    [PermissionFlagsBits.ReadMessageHistory, "Ler histórico de mensagens"]
  ].filter(([permission]) => !botPermissions?.has(permission)).map(([, label]) => label);
  if (missing.length) {
    throw new Error("O canal é privado ou está sem permissões para o bot. Em Editar canal > Permissões, adicione o cargo do bot e permita: " + missing.join(", ") + ". O bot não consegue liberar acesso a um canal privado do qual foi excluído.");
  }
  const gifPath = path.join(__dirname, "..", "public", "equipe-bala.gif");
  if (!fs.existsSync(gifPath)) throw new Error("Envie public/equipe-bala.gif ao GitHub antes de publicar.");
  const embed = new EmbedBuilder()
    .setColor(0xc7a64b)
    .setTitle("🎯 RECRUTAMENTO — EQUIPE BNC")
    .setDescription("Está interessado em fazer parte de uma das equipes da **Nigéria**?\n\nEstamos recrutando jogadores para **PvP e P1** nas equipes Bala e Fuga.\n\nClique no botão abaixo, escolha sua equipe e responda às duas perguntas. A liderança analisará sua candidatura.")
    .setImage("attachment://equipe-bala.gif")
    .setFooter({ text: "NIGÉRIA • RECRUTAMENTO EQUIPE BNC" });
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("nigeria:equipe-bnc:start").setStyle(ButtonStyle.Success).setLabel("Selecionar equipe").setEmoji("🎯"));
  await channel.send({ embeds: [embed], components: [row], files: [{ attachment: gifPath, name: "equipe-bala.gif" }] });
  await audit(guild, "Painel de recrutamento da Equipe BNC publicado em #" + channel.name);
  return channel;
}
async function publishRecruitmentPanel(guild, channelId) {
  const c = await getRecruitmentConfig(guild);
  if (!c.questions?.length) throw new Error("Configure e salve as perguntas no painel antes de publicar.");
  const channel = await guild.channels.fetch(channelId);
  if (!channel || !channel.isTextBased() || !channel.send) throw new Error("Use o comando em um canal de texto válido.");
  const botMember = guild.members.me;
  if (!botMember.permissionsIn(channel).has(["ViewChannel", "SendMessages", "EmbedLinks", "AttachFiles"])) {
    throw new Error("O bot precisa de Ver canal, Enviar mensagens, Incorporar links e Anexar arquivos nesse canal.");
  }
  requirePanelGifs();
  const embed = new EmbedBuilder().setColor(0x168447).setTitle("🇳🇬 " + c.title).setDescription(c.description).setImage(`attachment://${NIGERIA_RECRUITMENT_GIF_NAME}`).setFooter({ text: "NIGÉRIA • CENTRAL DE RECRUTAMENTO" });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("nigeria:recruitment:apply").setStyle(ButtonStyle.Primary).setLabel("Iniciar inscrição")
  );
  const msg = await channel.send({ embeds: [embed], components: [row], files: [{ attachment: NIGERIA_RECRUITMENT_GIF_PATH, name: NIGERIA_RECRUITMENT_GIF_NAME }] });
  await audit(guild, `Central de recrutamento publicada em #${channel.name}`);
  return { channel: channel.name, messageId: msg.id };
}
async function getRecruitmentConfig(guild) {
  const rows = await store.allRecords(guild, "applications");
  const saved = rows.find(x => x.type === "recruitment_config");
  if (!saved?.config) return { title:"Recrutamento Nigéria", description:"Responda às perguntas para se candidatar.", image:"", reviewChannelId:"", approvedRoleId:"", reviewerRoleIds:[], questions:[], approvalCriteria:"" };
  const original = saved.config.questions || [];
  const questions = original.filter(q => String(q.label || "").trim().toLocaleLowerCase("pt-BR") !== "nome no discord");
  if (questions.length !== original.length) {
    const config = { ...saved.config, questions: questions.map((q,i)=>({ ...q, order:i })) };
    await store.addRecord(guild,"applications",{type:"recruitment_config",config});
    return config;
  }
  return saved.config;
}
app.get("/api/:guildId/recruitment/config", requireLogin, requireGuildAdmin, async (req,res) => {
  try { res.json(await getRecruitmentConfig(req.guild)); } catch(e) { res.status(500).json({error:e.message}); }
});
app.put("/api/:guildId/recruitment/config", requireLogin, requireGuildAdmin, async (req,res) => {
  try {
    const c=req.body||{};
    if (!checkText(c.title,100) || !checkText(c.description,1000)) return res.status(400).json({error:"Informe título e descrição."});
    if (!Array.isArray(c.questions) || c.questions.length<1 || c.questions.length>MAX_RECRUITMENT_QUESTIONS) return res.status(400).json({error:"Configure de 1 a 15 perguntas. O formulário será dividido automaticamente em etapas de até 5 perguntas."});
    if (c.questions.some(q=>!checkText(q.label,100) || !["short","paragraph"].includes(q.style))) return res.status(400).json({error:"Revise as perguntas e os tipos de resposta."});
    const channel=await req.guild.channels.fetch(c.reviewChannelId).catch(()=>null);
    if (!channel || !channel.isTextBased()) return res.status(400).json({error:"Selecione um canal de recebimento válido."});
    if (c.approvedRoleId && !await req.guild.roles.fetch(c.approvedRoleId).catch(()=>null)) return res.status(400).json({error:"Cargo de aprovado inválido."});
    const reviewerRoleIds=Array.isArray(c.reviewerRoleIds)?c.reviewerRoleIds.filter(id=>req.guild.roles.cache.has(id)).slice(0,10):[];
    const config={title:c.title.trim(),description:c.description.trim(),image:typeof c.image==="string" && /^https:\/\//i.test(c.image)?c.image:"",reviewChannelId:c.reviewChannelId,approvedRoleId:c.approvedRoleId||"",reviewerRoleIds,approvalCriteria:typeof c.approvalCriteria==="string"?c.approvalCriteria.slice(0,1000):"",questions:c.questions.map((q,i)=>({label:q.label.trim(),style:q.style,required:q.required!==false,order:i}))};
    await store.addRecord(req.guild,"applications",{type:"recruitment_config",config});
    res.json({ok:true,config});
  } catch(e) { res.status(400).json({error:e.message}); }
});
app.post("/api/:guildId/recruitment/publish", requireLogin, requireGuildAdmin, async (req,res) => {
  try {
    const result = await publishRecruitmentPanel(req.guild, req.body.channelId);
    res.json({ok:true,...result});
  } catch(e) { res.status(400).json({error:e.message}); }
});

app.get("/health", (_req, res) => res.json({ ok: true }));
client.once("ready", async () => {
  console.log(`Bot conectado como ${client.user.tag}`);
  const commands = [
    new SlashCommandBuilder()
      .setName("setorla")
      .setDescription("Publica o painel de seleção de setores da Nigéria")
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .setDMPermission(false),
    new SlashCommandBuilder()
      .setName("recrutamento")
      .setDescription("Publica o painel de recrutamento personalizado da Nigéria")
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .setDMPermission(false),
    new SlashCommandBuilder()
      .setName("equipebnc")
      .setDescription("Publica o painel de candidatura da Equipe BNC")
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .setDMPermission(false)
  ];
  for (const guild of client.guilds.cache.values()) {
    try {
      const existing = await client.application.commands.fetch({ guildId: guild.id });
      const keep = existing.filter(c => !["setorla", "recrutamento", "equipebala", "equipebnc"].includes(c.name)).map(c => c.toJSON());
      await client.application.commands.set([...keep, ...commands], guild.id);
      console.log(`Comandos /setorla, /recrutamento e /equipebnc registrados em ${guild.name}`);
    } catch (e) { console.error(`Falha ao registrar /setorla em ${guild.id}:`, e.message); }
  }
});
client.login(process.env.DISCORD_TOKEN);
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Painel disponível na porta ${port}`));
