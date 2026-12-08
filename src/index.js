require("dotenv").config();
const express = require("express");
const session = require("express-session");
const {
  Client, GatewayIntentBits, PermissionFlagsBits, ChannelType,
  Routes, REST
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
  if (!r.ok) throw new Error(`Discord OAuth respondeu ${r.status}`);
  return r.json();
}
async function requireGuildAdmin(req, res, next) {
  try {
    const guildId = req.params.guildId || req.body.guildId;
    if (!guildId || !req.session.user) return res.status(400).json({ error: "Servidor inválido." });
    const guilds = await discordFetch("/users/@me/guilds", req.session.accessToken);
    const g = guilds.find(x => x.id === guildId);
    const admin = g && ((BigInt(g.permissions) & BigInt(PermissionFlagsBits.Administrator)) !== 0n ||
      (BigInt(g.permissions) & BigInt(PermissionFlagsBits.ManageGuild)) !== 0n);
    if (!admin) return res.status(403).json({ error: "Você precisa ter Administrador ou Gerenciar servidor." });
    const botGuild = await client.guilds.fetch(guildId).catch(() => null);
    if (!botGuild) return res.status(404).json({ error: "O bot ainda não está nesse servidor." });
    req.guild = botGuild;
    next();
  } catch (e) { res.status(500).json({ error: e.message }); }
}
async function audit(guild, text) {
  const id = process.env.LOG_CHANNEL_ID;
  if (!id) return;
  try {
    const ch = await guild.channels.fetch(id);
    if (ch && ch.isTextBased()) await ch.send({ content: `🛡️ **Painel Nigéria** — ${text}` });
  } catch {}
}
function cleanName(s) {
  return String(s || "").trim().replace(/\s+/g, "-").toLowerCase().slice(0, 90);
}
function checkText(s, max = 1800) {
  return typeof s === "string" && s.trim().length > 0 && s.length <= max;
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
    const userGuilds = await discordFetch("/users/@me/guilds", req.session.accessToken);
    const list = [];
    for (const g of userGuilds) {
      const perms = BigInt(g.permissions);
      const allowed = (perms & BigInt(PermissionFlagsBits.Administrator)) !== 0n ||
        (perms & BigInt(PermissionFlagsBits.ManageGuild)) !== 0n;
      if (!allowed) continue;
      const botGuild = await client.guilds.fetch(g.id).catch(() => null);
      if (botGuild) list.push({ id: g.id, name: g.name, icon: g.icon });
    }
    res.json(list);
  } catch (e) { res.status(500).json({ error: e.message }); }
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
    await ch.send({ content: message, allowedMentions: { parse: [] } });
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

app.get("/health", (_req, res) => res.json({ ok: true }));
client.once("ready", () => console.log(`Bot conectado como ${client.user.tag}`));
client.login(process.env.DISCORD_TOKEN);
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Painel disponível na porta ${port}`));
