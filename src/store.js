const PREFIX = "NIGERIA_PANEL_DATA:";
const allowed = new Set(["warnings","departments","applications","actions","logs"]);
async function getDataChannel(guild) {
  let ch = guild.channels.cache.find(c => c.name === "painel-dados" && c.type === 0);
  if (!ch) {
    ch = await guild.channels.create({
      name: "painel-dados",
      type: 0,
      topic: "Armazenamento privado do painel Nigéria. Não apagar.",
      permissionOverwrites: [
        { id: guild.id, deny: ["ViewChannel"] },
        { id: guild.members.me.id, allow: ["ViewChannel","SendMessages","ReadMessageHistory","ManageMessages"] }
      ],
      reason: "Armazenamento privado do painel administrativo"
    });
  }
  return ch;
}
async function allRecords(guild, kind) {
  if (!allowed.has(kind)) throw new Error("Área inválida.");
  const ch = await getDataChannel(guild);
  let before, messages = [], page;
  do {
    page = await ch.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    messages.push(...page.values());
    before = page.size === 100 ? page.last().id : null;
  } while (before && messages.length < 5000);
  return messages.filter(m => m.content.startsWith(PREFIX)).map(m => {
    try { return { messageId:m.id, ...JSON.parse(Buffer.from(m.content.slice(PREFIX.length),"base64").toString("utf8")) }; }
    catch { return null; }
  }).filter(x => x && x.kind === kind).sort((a,b) => (b.createdAt||"").localeCompare(a.createdAt||""));
}
async function addRecord(guild, kind, data, actor) {
  if (!allowed.has(kind) || kind === "logs") throw new Error("Área inválida.");
  const ch = await getDataChannel(guild);
  const record = { id: require("crypto").randomUUID(), kind, ...data, createdAt:new Date().toISOString(), createdBy:actor };
  const payload = PREFIX + Buffer.from(JSON.stringify(record)).toString("base64");
  if (payload.length > 1900) throw new Error("Registro muito longo.");
  const msg = await ch.send({content:payload, allowedMentions:{parse:[]}});
  await ch.send({content:PREFIX+Buffer.from(JSON.stringify({id:require("crypto").randomUUID(),kind:"logs",event:"Registro criado",area:kind,recordId:record.id,createdAt:new Date().toISOString(),createdBy:actor})).toString("base64")});
  return { ...record, messageId:msg.id };
}
async function removeRecord(guild, kind, id, actor) {
  if (!allowed.has(kind) || kind === "logs") throw new Error("Área inválida.");
  const records = await allRecords(guild,kind);
  const rec = records.find(r=>r.id===id);
  if (!rec) throw new Error("Registro não encontrado.");
  const ch = await getDataChannel(guild);
  const msg = await ch.messages.fetch(rec.messageId);
  await msg.delete();
  await ch.send({content:PREFIX+Buffer.from(JSON.stringify({id:require("crypto").randomUUID(),kind:"logs",event:"Registro removido",area:kind,recordId:id,createdAt:new Date().toISOString(),createdBy:actor})).toString("base64")});
}
async function addLogRecord(guild, data, actor = "bot") {
  const ch = await getDataChannel(guild);
  const record = { id: require("crypto").randomUUID(), kind:"logs", ...data, createdAt:new Date().toISOString(), createdBy:actor };
  const payload = PREFIX + Buffer.from(JSON.stringify(record)).toString("base64");
  if (payload.length > 1900) throw new Error("Registro de log muito longo.");
  await ch.send({ content:payload, allowedMentions:{parse:[]} });
  return record;
}
module.exports = { allRecords, addRecord, removeRecord, addLogRecord };