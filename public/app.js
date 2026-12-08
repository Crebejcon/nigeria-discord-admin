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
  $("sectorChannel").innerHTML=channels.filter(c=>c.type===0||c.type===5).map(c=>`<option value="${c.id}">#${escapeHtml(c.name)}</option>`).join("");
  await loadSectorConfig();
}
$("guildSelect").addEventListener("change",async e=>{guildId=e.target.value;try{await load();status("Servidor atualizado.")}catch(x){status(x.message)}});
$("refresh").onclick=async()=>{try{await load();status("Dados atualizados.")}catch(e){status(e.message)}};
$("logout").onclick=async()=>{await api("/logout",{method:"POST"});location.href="/"};
function showSection(id){
 document.querySelectorAll(".tabpage").forEach(x=>x.classList.toggle("hidden",x.id!==id));
 document.querySelectorAll("[data-section]").forEach(x=>x.classList.toggle("active",x.dataset.section===id));
 window.scrollTo({top:0,behavior:"smooth"});
}
document.querySelectorAll("[data-section]").forEach(el=>el.addEventListener("click",()=>showSection(el.dataset.section)));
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

const dataAreas=["warnings","departments","applications","actions","logs"];
const areaLabels={warnings:"Moderação",departments:"Departamentos",applications:"Recrutamento",actions:"Escalações",logs:"Logs"};
async function loadArea(kind){
 const data=await api(`/api/${guildId}/data/${kind}`);
 const target=$(kind==="warnings"?"warningList":kind==="departments"?"departmentList":kind==="applications"?"applicationList":kind==="actions"?"actionList":"logList");
 target.innerHTML=data.map(r=>{
  const desc=Object.entries(r).filter(([k,v])=>!["id","kind","createdAt","createdBy","messageId"].includes(k)&&typeof v!=="object").map(([k,v])=>escapeHtml(k)+": "+escapeHtml(v)).join(" • ");
  return `<div class="item"><div><b>${escapeHtml(r.name||r.member||r.candidate||r.event||areaLabels[kind])}</b><br><small>${desc}<br>${new Date(r.createdAt).toLocaleString("pt-BR")}</small></div>${kind==="logs"?"":`<button class="danger" data-remove="${r.id}" data-kind="${kind}">Excluir</button>`}</div>`;
 }).join("")||"<p>Nenhum registro ainda.</p>";
}
async function addData(kind,data){await api(`/api/${guildId}/data/${kind}`,{method:"POST",body:JSON.stringify(data)});await loadArea(kind);status("Registro salvo no Discord.");}
$("addWarning").onclick=async()=>{try{await addData("warnings",{member:$("warningMember").value,reason:$("warningReason").value});$("warningMember").value="";$("warningReason").value="";}catch(e){status(e.message)}};
$("addDepartment").onclick=async()=>{try{await addData("departments",{name:$("deptName").value,leader:$("deptLeader").value});$("deptName").value="";$("deptLeader").value="";}catch(e){status(e.message)}};
$("addApplication").onclick=async()=>{try{await addData("applications",{candidate:$("appName").value,discord:$("appDiscord").value,status:$("appStatus").value});$("appName").value="";$("appDiscord").value="";}catch(e){status(e.message)}};
$("addAction").onclick=async()=>{try{await addData("actions",{name:$("actionName").value,date:$("actionDate").value,slots:$("actionSlots").value,equipment:$("actionEquip").value,roles:$("actionRoles").value,confirmed:$("actionConfirmed").value,reserves:$("actionReserves").value});$("actionName").value="";$("actionDate").value="";$("actionSlots").value="";$("actionEquip").value="";$("actionRoles").value="";$("actionConfirmed").value="";$("actionReserves").value="";}catch(e){status(e.message)}};
document.body.addEventListener("click",async e=>{const id=e.target.dataset.remove,kind=e.target.dataset.kind;if(!id||!kind)return;if(!confirm("Excluir este registro?"))return;try{await api(`/api/${guildId}/data/${kind}/${id}`,{method:"DELETE"});await loadArea(kind);status("Registro removido.");}catch(x){status(x.message)}});
$("memberSearch").addEventListener("input",e=>{const q=e.target.value.toLowerCase();document.querySelectorAll("#memberList .item").forEach(el=>el.classList.toggle("hidden",!el.textContent.toLowerCase().includes(q)))});
async function loadMembers(){const data=await api(`/api/${guildId}/members`);$("memberList").innerHTML=data.map(m=>`<div class="item"><div><b>${escapeHtml(m.displayName)}</b><br><small>@${escapeHtml(m.username)} • ${m.id}${m.bot?" • Bot":""}</small></div></div>`).join("");}
const oldLoad=load;
load=async function(){await oldLoad();for(const k of dataAreas)await loadArea(k);try{await loadMembers();await loadRecruitmentConfig();refreshDashboardCounts()}catch(e){status(e.message)}};

$("publishSectors").onclick=async()=>{try{const result=await api(`/api/${guildId}/sectors/publish`,{method:"POST",body:JSON.stringify({channelId:$("sectorChannel").value})});status(`Painel de setores publicado em #${result.channel}.`)}catch(e){status(e.message)}};

function questionRow(q={label:"",style:"short",required:true},i=0){
 const el=document.createElement("div");el.className="panel";
 el.innerHTML='<div class="formrow"><input class="rq-label" maxlength="100" placeholder="Pergunta '+(i+1)+'" value="'+escapeHtml(q.label||"")+'"><select class="rq-style"><option value="short">Resposta curta</option><option value="paragraph">Resposta longa</option></select><label><input class="rq-required" type="checkbox" style="width:auto" '+(q.required===false?"":"checked")+'> Obrigatória</label><button class="danger rq-remove" type="button">Remover</button></div>';
 el.querySelector(".rq-style").value=q.style||"short";
 el.querySelector(".rq-remove").onclick=()=>el.remove();
 return el;
}
function currentQuestions(){
 return [...document.querySelectorAll("#recruitQuestions .panel")].map(el=>({label:el.querySelector(".rq-label").value.trim(),style:el.querySelector(".rq-style").value,required:el.querySelector(".rq-required").checked})).filter(q=>q.label);
}
async function loadRecruitmentConfig(){
 if(!$("recruitChannel"))return;
 const textChannels=channels.filter(c=>c.type===0||c.type===5);
 const opts=textChannels.map(c=>'<option value="'+c.id+'">#'+escapeHtml(c.name)+'</option>').join("");
 $("recruitChannel").innerHTML=opts;$("recruitPublishChannel").innerHTML=opts;
 $("recruitApprovedRole").innerHTML='<option value="">Não entregar cargo automaticamente</option>'+roles.map(r=>'<option value="'+r.id+'">'+escapeHtml(r.name)+'</option>').join("");
 $("recruitReviewers").innerHTML=roles.map(r=>'<option value="'+r.id+'">'+escapeHtml(r.name)+'</option>').join("");
 try{
  const c=await api('/api/'+guildId+'/recruitment/config');
  $("recruitTitle").value=c.title||"Recrutamento Nigéria";$("recruitDescription").value=c.description||"";$("recruitImage").value=c.image||"";$("recruitCriteria").value=c.approvalCriteria||"";
  if(c.reviewChannelId)$("recruitChannel").value=c.reviewChannelId;
  if(c.approvedRoleId)$("recruitApprovedRole").value=c.approvedRoleId;
  [...$("recruitReviewers").options].forEach(o=>o.selected=(c.reviewerRoleIds||[]).includes(o.value));
  $("recruitQuestions").innerHTML="";
  (c.questions||[]).forEach((q,i)=>$("recruitQuestions").appendChild(questionRow(q,i)));
 }catch(e){status("Não foi possível carregar recrutamento: "+e.message)}
}
$("addRecruitQuestion").onclick=()=>{
 const count=$("recruitQuestions").children.length;
 if(count>=15){status("O limite é de 15 perguntas por inscrição.");return}
 $("recruitQuestions").appendChild(questionRow({},count));
};
$("saveRecruitment").onclick=async()=>{
 try{
  const payload={title:$("recruitTitle").value,description:$("recruitDescription").value,image:$("recruitImage").value,reviewChannelId:$("recruitChannel").value,approvedRoleId:$("recruitApprovedRole").value,reviewerRoleIds:[...$("recruitReviewers").selectedOptions].map(o=>o.value),approvalCriteria:$("recruitCriteria").value,questions:currentQuestions()};
  const result=await api('/api/'+guildId+'/recruitment/config',{method:"PUT",body:JSON.stringify(payload)});
  status("Configuração de recrutamento salva.");
 }catch(e){status(e.message)}
};
$("publishRecruitment").onclick=async()=>{
 try{
  await api('/api/'+guildId+'/recruitment/publish',{method:"POST",body:JSON.stringify({channelId:$("recruitPublishChannel").value})});
  status("Mensagem de recrutamento publicada no Discord.");
 }catch(e){status(e.message)}
};

const sectorRoleFields={inteligencia:"sectorRoleInteligencia",recursos:"sectorRoleRecursos",desenvolvimento:"sectorRoleDesenvolvimento",operacoes:"sectorRoleOperacoes"};
async function loadSectorConfig(){
 const eligible=roles.filter(r=>!r.managed);
 for(const [key,id] of Object.entries(sectorRoleFields)){
  const el=$(id);if(!el)continue;
  el.innerHTML='<option value="">Não atribuir cargo</option>'+eligible.map(r=>'<option value="'+r.id+'">'+escapeHtml(r.name)+'</option>').join('');
 }
 try{
  const c=await api('/api/'+guildId+'/sectors/config');
  for(const [key,id] of Object.entries(sectorRoleFields))$(id).value=c.roleIds?.[key]||"";
 }catch(e){status("Não foi possível carregar cargos dos setores: "+e.message)}
}
$("saveSectorRoles").onclick=async()=>{
 try{
  const roleIds={};for(const [key,id] of Object.entries(sectorRoleFields)){const value=$(id).value;if(value)roleIds[key]=value}
  await api('/api/'+guildId+'/sectors/config',{method:"PUT",body:JSON.stringify({roleIds})});
  status("Cargos dos setores salvos. O comando /setorla usará esta configuração.");
 }catch(e){status(e.message)}
};

function refreshDashboardCounts(){
 const put=(id,n)=>{const el=$(id);if(el)el.textContent=String(n)};
 put("statChannels",channels.length);
 put("statRoles",roles.length);
 put("statMembers",document.querySelectorAll("#memberList .item").length);
 const appItems=document.querySelectorAll("#applicationList .item").length;
 put("statApplications",appItems);
}
