# Nigéria — Painel de Administração Discord

Painel web + bot Discord. Inclui login OAuth2, seleção de servidores em que o usuário tem **Administrador** ou **Gerenciar servidor**, listagem, criação/renomeação/exclusão confirmada de canais e cargos e publicação de avisos.

## Importante
- Este projeto não dá acesso automático ao servidor: o dono precisa criar a aplicação/bot e autorizar o bot.
- Nunca envie `DISCORD_TOKEN`, `DISCORD_CLIENT_SECRET` ou `SESSION_SECRET` em chats, prints ou repositórios.
- Não dê a senha da sua conta Discord a ninguém.
- O bot não usa a permissão geral `Administrator`; use apenas as permissões listadas abaixo.
- A versão inicial não inclui banimento, expulsão, alteração de propriedade, nem edição irrestrita de permissões de cargos/canais. Isso evita ações perigosas por engano. Essas funções podem ser adicionadas com confirmações e limites.

## 1. Criar aplicação e bot
1. Abra https://discord.com/developers/applications e crie uma aplicação.
2. Em **Bot**, crie o bot e copie o token uma única vez para guardar em local privado.
3. Em **OAuth2 > General**, copie Client ID e Client Secret.
4. Em **OAuth2 > Redirects**, adicione exatamente a URL pública do painel terminada em `/callback`.
5. Em **OAuth2 > URL Generator**, selecione `bot` e `applications.commands`. Permissões recomendadas: View Channels, Send Messages, Read Message History, Manage Channels, Manage Roles, Manage Messages e View Audit Log.
6. Use o link gerado para adicionar o bot ao servidor da Nigéria. Coloque o cargo do bot acima dos cargos que ele precisará administrar. Não é necessário dar Administrator.

## 2. Publicar sem computador (celular)
1. Crie um repositório GitHub e envie os arquivos desta pasta.
2. No Render, crie um **Web Service** conectado ao repositório.
3. Build Command: `npm install`. Start Command: `npm start`.
4. Cadastre as variáveis do `.env.example` em Environment no Render. Não envie o arquivo `.env` ao GitHub.
5. Depois de obter a URL do Render, configure `DISCORD_REDIRECT_URI` como `https://SUA-URL.onrender.com/callback` e cadastre a mesma URL em OAuth2 > Redirects no Developer Portal.
6. Faça deploy/redeploy.

## 3. Observações
- Hospedagem gratuita pode dormir após inatividade; o bot/painel pode ficar indisponível até acordar.
- O painel exige que a conta conectada tenha Administrator ou Manage Server no servidor.
- Para registrar ações em um canal privado, preencha `LOG_CHANNEL_ID` com o ID desse canal e dê ao bot permissão para enviar mensagens nele.
- Para copiar IDs no Discord: Configurações > Avançado > Modo desenvolvedor; depois toque e segure o canal/cargo e escolha Copiar ID.
- Teste primeiro em um servidor de teste. Exclusões são permanentes.
