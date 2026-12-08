const $ = id => document.getElementById(id);
let guildId = null, channels = [], roles = [];
async function api(url, opts={}) {
  const r = await fetch(url,{...opts,headers:{"Content-Type":"application/json",...(opts.headers||{})}});
  const data = await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(data.error || `Erro ${r.status}`);
  return data;
}
function status(s){$("status").textContent=s}
async function init(){
  const me=await api("/api/me");
  if(!me.user){$("login").classList.remove("hidden");return}
  $("app").classList.remove("hidden");$("user").textContent=me.user.username;
  const guilds=await api("/api/guilds");
  $("guildSelect").innerHTML=guilds.map(g=>`<option value="${g.id}">${escapeHtml(g.name)}</option>`).join("");
  if(!guilds.length){status("Nenhum servidor encontrado. Adicione o bot e confirme suas permissões.");return}
  guildId=guilds[0].id; await load();
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
async function load(){
  const d=await api(`/api/${guildId}/overview`);channels=d.channels;roles=d.roles;
  $("guildTitle").textContent=d.name;
  $("channelList").innerHTML=channels.map(c=>`<div class="item"><div><b>${c.type===4?"📁":c.type===2?"🔊":"#"} ${escapeHtml(c.name)}</b><br><small>${c.id}</small></div><div class="actions"><button data-rename-channel="${c.id}">Renomear</button><button class="danger" data-delete-channel="${c.id}">Excluir</button></div></div>`).join("");
  $("roleList").innerHTML=roles.map(r=>`<div class="item"><div><b>${escapeHtml(r.name)}</b><br><small>${r.managed?"Cargo gerenciado pelo Discord":`Posição ${r.position}`}</small></div><div class="actions"><button data-rename-role="${r.id}" ${r.managed?"disabled":""}>Renomear</button><button class="danger" data-delete-role="${r.id}" ${r.managed?"disabled":""}>Excluir</button></div></div>`).join("");
  $("announceChannel").innerHTML=channels.filter(c=>c.type===0||c.type===5).map(c=>`<option value="${c.id}">#${escapeHtml(c.name)}</option>`).join("");
}
$("guildSelect").addEventListener("change",async e=>{guildId=e.target.value;try{await load();status("Servidor atualizado.")}catch(x){status(x.message)}});
$("refresh").onclick=async()=>{try{await load();status("Dados atualizados.")}catch(e){status(e.message)}};
$("logout").onclick=async()=>{await api("/logout",{method:"POST"});location.href="/"};
document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>{document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x===b));document.querySelectorAll(".tabpage").forEach(x=>x.classList.toggle("hidden",x.id!==b.dataset.tab))});
$("createChannel").onclick=async()=>{try{await api(`/api/${guildId}/channels`,{method:"POST",body:JSON.stringify({name:$("channelName").value,kind:$("channelKind").value})});$("channelName").value="";await load();status("Canal criado.")}catch(e){status(e.message)}};
$("createRole").onclick=async()=>{try{await api(`/api/${guildId}/roles`,{method:"POST",body:JSON.stringify({name:$("roleName").value})});$("roleName").value="";await load();status("Cargo criado.")}catch(e){status(e.message)}};
$("sendAnnouncement").onclick=async()=>{try{await api(`/api/${guildId}/announce`,{method:"POST",body:JSON.stringify({channelId:$("announceChannel").value,message:$("announceMessage").value})});$("announceMessage").value="";status("Aviso publicado.")}catch(e){status(e.message)}};
$("channelList").addEventListener("click",async e=>{
 const rename=e.target.dataset.renameChannel, del=e.target.dataset.deleteChannel;
 try{
  if(rename){const c=channels.find(x=>x.id===rename);const name=prompt("Novo nome do canal:",c.name);if(name===null)return;await api(`/api/${guildId}/channels/${rename}`,{method:"PATCH",body:JSON.stringify({name})});}
  if(del){const c=channels.find(x=>x.id===del);if(prompt(`Para excluir #${c.name}, digite EXCLUIR`)!=="EXCLUIR")return;await api(`/api/${guildId}/channels/${del}`,{method:"DELETE",body:JSON.stringify({confirm:"EXCLUIR"})});}
  await load();status("Alteração concluída.");
 }catch(x){status(x.message)}
});
$("roleList").addEventListener("click",async e=>{
 const rename=e.target.dataset.renameRole, del=e.target.dataset.deleteRole;
 try{
  if(rename){const r=roles.find(x=>x.id===rename);const name=prompt("Novo nome do cargo:",r.name);if(name===null)return;await api(`/api/${guildId}/roles/${rename}`,{method:"PATCH",body:JSON.stringify({name})});}
  if(del){const r=roles.find(x=>x.id===del);if(prompt(`Para excluir o cargo ${r.name}, digite EXCLUIR`)!=="EXCLUIR")return;await api(`/api/${guildId}/roles/${del}`,{method:"DELETE",body:JSON.stringify({confirm:"EXCLUIR"})});}
  await load();status("Alteração concluída.");
 }catch(x){status(x.message)}
});
init().catch(e=>status(e.message));
