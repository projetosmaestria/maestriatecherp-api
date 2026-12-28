# Assistentes de IA no SAX Web (servidor MCP)

Permite que o usuário consulte o SAX Web pelo assistente de IA dele (Claude, ChatGPT) por linguagem natural. MCP é o
protocolo que esses assistentes usam para chamar ferramentas de outros sistemas. Aprovado em 24/12/2026.

## Decisões

1. O servidor fica dentro da API, na rota `/mcp`, e responde usando os endpoints que já existem.
2. A conexão é pessoal, por OAuth, autorizada na tela de login do SAX Web. Acesso restrito, "Acessar como", contador e
   usuário de integração não conectam.
3. Permissão nova 1073: `.01` Conectar assistente, `.02` Ações pelo assistente (reservada para a etapa 5: marcar hoje não muda nada), `.03` Ver e cancelar conexões de todos.
4. Parâmetro por empresa "Permitir assistentes de IA", desligado por padrão, com o aviso de que os dados consultados vão
   para o provedor do assistente.
5. Lista própria de rotas, cada uma com a permissão da tela.
6. Primeira versão só de consulta: 14 ferramentas, até 50 registros por vez e sempre o total.
7. CPF mascarado. Dados bancários, senhas, tokens e cadastro de colaboradores ficam fora.
8. Tabela de conexões por empresa e registro de cada consulta (quem, quando, ferramenta e filtros, sem o conteúdo).
9. Clientes com servidor próprio (`url_node`) conectam pela API central, que repassa para a API deles (28/12/2026; antes ficavam
   fora). Ver "Empresa com servidor próprio".
10. Ações só na etapa 5 e com confirmação: criar solicitação de compra, aprovar ou reprovar orçamento de compra e marcar
    aviso como lido. Sem exclusões e sem financeiro.

## Etapas

| Etapa | O que entra | Situação |
|---|---|---|
| 1 | Servidor e ferramentas de consulta, só no demo | feita |
| 2 | OAuth, autorização, permissão 1073, parâmetro, registro das consultas e tela "Assistentes conectados" | feita neste ramo |
| 3 | Piloto no Claude: Xkey e depois um cliente | a fazer |
| 4 | ChatGPT, wiki, novidade e liberação | a fazer |
| 5 | Ações com confirmação | a fazer |

## Decisões da conexão (etapa 2)

1. Vale o parâmetro da empresa do CNPJ do login (ou da primeira ativa). Ligado nela, o usuário consulta todas as filiais
   liberadas para ele.
2. Só o Claude e o ChatGPT conectam, por uma lista fixa de endereços de retorno (`mcp/clientes.js`).
3. A conexão vence com 30 dias sem uso ou 180 dias no total.
4. O registro das consultas fica 180 dias; só a 1073.03 vê o de todos.
5. Tela "Assistentes conectados" em Parâmetros e Configurações: a 1073.01 vê e cancela as próprias; a 1073.03, as de todos.
6. O assistente para na consulta seguinte se o colaborador for bloqueado ou inativado, perder a 1073.01, ou se a empresa
   desligar o parâmetro.
7. O endereço para colar no assistente aparece em Parâmetros da empresa, abaixo de "Permitir assistentes de IA" ligado
   (`assistente_endereco` de `GET /parametros_sistema/empresa/:filial`).
8. "Configurar IA" em Colaboradores > Mais ações e em Assistentes conectados: escolha do assistente, passo a passo para
   copiar e teste da conexão por etapas (servidor, empresa, colaborador, conexão, consulta de teste e última pergunta). Cada
   um abre a própria; a de outro colaborador exige a 1073.03. Quem autoriza é sempre o próprio colaborador. O teste não
   mostra o conteúdo da consulta nem entra no registro.

## Ligar no servidor

Depois do `scripts_banco/script_assistente_ia.sql` em todas as bases, no `.env` da API:

| Variável | O que é |
|---|---|
| `MCP_LIGADO=S` | publica `/mcp` e as rotas da conexão |
| `MCP_URL_PUBLICA` | endereço https da API visto da internet, sem caminho (ex.: `https://api.exemplo.com.br`) |
| `MCP_URL_SAXWEB` | endereço https do SAX Web, com a subpasta se houver |
| `TRUST_PROXY` | já existente: necessário atrás de proxy, para o IP e o limite por IP |

O proxy precisa repassar para a API `/mcp`, `/mcp/oauth/*` e `/.well-known/oauth-*`. Sem os dois endereços válidos, a API
avisa no log e deixa os assistentes desligados. Cada empresa ainda precisa ligar o parâmetro.

## Conexão

1. O assistente chama `/mcp`, recebe 401 e descobre os endereços em `/.well-known/`.
2. Abre `MCP_URL_SAXWEB/assistente/autorizar` no navegador. O usuário entra com o login de sempre e autoriza.
3. O SAX Web grava a autorização (`POST /assistentes/autorizacao`) e devolve um código, que vale 2 minutos e uma vez.
4. O assistente troca o código em `POST /mcp/oauth/token` (com PKCE) e renova a conexão a cada hora.

Nenhum código fica no banco. Usar de novo um código já trocado, ou uma renovação antiga, cancela a conexão ("Bloqueio de
segurança"): é sinal de cópia. A penúltima renovação ainda vale 5 minutos, para o assistente que perdeu a resposta.

## Empresa com servidor próprio

O assistente usa sempre o endereço da API central. O cliente não configura nada no `.env` nem abre porta nova: a central chama
a API dele pelo `url_node` da Xkey, como já faz no login pela conta Xkey.

1. O usuário entra no SAX Web e autoriza. A central confere o pedido (`POST /mcp/central/pedido`), a API do cliente confere o
   usuário e grava a conexão no banco dela (`/assistentes/pedido` e `/assistentes/autorizacao` com `central: true`), e a central
   monta a volta ao assistente (`POST /mcp/central/retorno`).
2. A central repassa a troca do código, a renovação e o cancelamento para `/mcp/remoto/token` e `/mcp/remoto/cancelar`.
3. Cada consulta em `/mcp` vai para `<url_node>/mcp/remoto`. Permissões, limite por usuário e registro são da API do cliente.

A API do cliente assina e confere os próprios acessos. A central os guarda dentro de um acesso assinado por ela, só para saber
para onde repassar, e nunca lê o banco do cliente. O endereço chamado vem sempre da Xkey. O IP registrado na consulta é o da
central. Se o servidor do cliente estiver desligado, o assistente recebe esse aviso como resposta.

O cliente precisa de: API na versão com `/mcp/remoto` (com `npm install`), banco atualizado (`script_assistente_ia.sql`) e o
parâmetro "Permitir assistentes de IA" ligado. `POST /mcp/central/situacao` diz se a API dele responde e está na versão certa; o
Configurar IA mostra o resultado.

## Como funciona

| Arquivo | Papel |
|---|---|
| `mcp/index.js` | rota `/mcp`, autenticação, limite de 60 consultas por minuto por usuário e erros |
| `mcp/ferramentas.js` | as 14 ferramentas e os campos que cada uma devolve |
| `mcp/rotas.js` | as rotas que o assistente alcança, com as permissões; o que não está nela é recusado |
| `mcp/oauth.js` | endereços da conexão (`/.well-known/`, `/mcp/oauth/*`) e a leitura do pedido de autorização |
| `mcp/enderecos.js` | os endereços públicos da API e do SAX Web, do `.env` |
| `mcp/central.js` | repasse para a API da empresa com servidor próprio e as rotas da tela de autorização |
| `mcp/remoto.js` | o lado da API do cliente: `/mcp/remoto`, sempre montado |
| `mcp/clientes.js` | os assistentes aceitos e os endereços de retorno deles |
| `mcp/conexoes.js` | conexões no banco, conferência a cada consulta, prazos e registro das consultas |
| `mcp/acesso.js` | tokens da conexão e token interno |
| `controllers/parametro/assistentes.js` | tela Assistentes conectados e a resposta da autorização |
| `services/parametro/assistente_configuracao.js` | Configurar IA: situação do colaborador e teste da conexão |
| `mcp/cliente_api.js` | chamada da ferramenta à própria API |
| `mcp/permissoes.js` | o caminho de cada permissão e o formato do aviso de restrição |
| `services/parametro/assistente_acesso.js` | o que o usuário deixa de ver em cada consulta e a ferramenta meu_acesso |
| `mcp/limpeza.js` | tira a formatação das telas, dados bancários e documentos pessoais e mascara CPF |

Nenhum token serve no lugar do outro:

- **Token da conexão** (1 hora): fica com o assistente e só vale em `/mcp`. É assinado com uma chave derivada, por isso não
  abre o resto da API se for usado no `x-access-token`. O código da autorização e a renovação usam a mesma chave.
- **Token interno** (`tipo: 'assistente'`, 60 segundos): criado pelo servidor a cada chamada. O `verificarjwt` só o aceita
  nas rotas de `mcp/rotas.js`, em `GET` e com a permissão da rota.

A permissão é conferida na lista porque `GET /cliente`, `/fornecedor` e `/produto` não a exigem na API (servem aos modais
de busca de outras telas). Filiais liberadas, carteira do vendedor e restrições de fornecedor (na lista e no detalhe pelo código) continuam valendo, porque a
consulta passa pelos mesmos endpoints da tela.

**Centro de custo** (28/12/2026): só aparece para quem tem a 146.01. Sem ela, o faturamento por centro de custo é recusado e o
detalhe dos títulos sai sem ele, com o aviso em `restricoes`. Vale só no assistente: nas telas, o Resumo de
faturamentos (342.01) e os títulos (102.01 e 115.01) continuam mostrando. A regra fica em `mcp/rotas.js` (`dados`) e é conferida
no `verificarjwt`.

**Restrições** (28/12/2026, do relatório de teste do suporte): nenhuma consulta devolve um resultado parcial como se fosse
completo. Quando a permissão, a empresa, o vendedor, a origem do título, o setor ou a lista de fornecedores deixa algo de fora, a
resposta leva `restricoes` [{ dado, motivo, permissao, como_liberar, nada_aparece }], o mesmo formato em todas as ferramentas. Com
`nada_aparece`, sai sem total nem somas, para o assistente não responder "R$ 0,00" a quem só não pode ver. O `verificarjwt`
acrescenta o campo, só para o assistente, pela `area` da rota. Para ver todos os títulos a receber, o usuário precisa da 102.01,
141.07, 154.01, 102.14 e 102.39, sem a 142.04 (que esconde os recebidos); a pagar, da 115.01, 143.07 e 162.01 (e da 115.23 onde há
aprovação).

## Ferramenta nova

1. Inclua a rota em `mcp/rotas.js`, com o código da permissão de consultar da tela. Se ela devolver centro de custo, use
   `CENTRO_NO_TITULO` ou uma regra igual. Se a tela esconder registros conforme o usuário, informe a `area` e escreva o aviso em
   `services/parametro/assistente_acesso.js`; inclua a consulta em `CONSULTAS` e o caminho da permissão em `mcp/permissoes.js`.
2. Inclua a ferramenta em `mcp/ferramentas.js`, listando os campos devolvidos. Nunca devolva a resposta inteira do endpoint.
3. Confira a resposta no demo: CPF, dados bancários e anotações internas não podem aparecer.
4. Acrescente o teste em `test/mcp/ferramentas.test.js`.

## Testar no demo

```
export MCP_TOKEN_API=$(node -e "require('./demo/token').tokenAplicacao().then(t=>console.log(t))" | tail -1)
MCP_LIGADO=S MCP_CLIENTE_TESTE=S MCP_URL_PUBLICA=http://127.0.0.1:3273 MCP_URL_SAXWEB=http://localhost:8273 \
  MULTI_EMPRESA=N DB_HOST=127.0.0.1 DB_PORT=3307 DB_PREFIX=demo PORT=3273 node -r ./demo/sem-cron.js app.js
node demo/token_mcp.js 1     # conecta o colaborador 1 sem passar pela tela; vale 8 horas
```

`MCP_TOKEN_API` é o token de aplicação do demo, só em banco único. `MCP_CLIENTE_TESTE=S` aceita um programa deste computador
(`http://127.0.0.1:<porta>/...`) como assistente; só funciona com `MULTI_EMPRESA=N`. A empresa precisa estar com "Permitir
assistentes de IA" ligado. Qualquer cliente MCP conecta em `http://127.0.0.1:3273/mcp`.
