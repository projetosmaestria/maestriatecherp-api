# Assistentes de IA no SAX Web (servidor MCP)

Permite que o usuário consulte o SAX Web pelo assistente de IA dele (Claude, ChatGPT) por linguagem natural. MCP é o
protocolo que esses assistentes usam para chamar ferramentas de outros sistemas. Aprovado em 24/12/2026.

## Decisões

1. O servidor fica dentro da API, na rota `/mcp`, e responde usando os endpoints que já existem.
2. A conexão é pessoal, por OAuth, autorizada na tela de login do SAX Web. Acesso restrito, "Acessar como", contador e
   usuário de integração não conectam.
3. Permissão nova 1073: `.01` Conectar assistente, `.02` Ações pelo assistente, `.03` Ver e cancelar conexões de todos.
4. Parâmetro por empresa "Permitir assistentes de IA", desligado por padrão, com o aviso de que os dados consultados vão
   para o provedor do assistente.
5. Lista própria de rotas, cada uma com a permissão da tela.
6. Primeira versão só de consulta: 13 ferramentas, até 50 registros por vez e sempre o total.
7. CPF mascarado. Dados bancários, senhas, tokens e cadastro de colaboradores ficam fora.
8. Tabela de conexões por empresa e registro de cada consulta (quem, quando, ferramenta e filtros, sem o conteúdo).
9. Clientes com servidor próprio (`url_node`) ficam fora da primeira versão.
10. Ações só na etapa 5 e com confirmação: criar solicitação de compra, aprovar ou reprovar orçamento de compra e marcar
    aviso como lido. Sem exclusões e sem financeiro.

## Etapas

| Etapa | O que entra | Situação |
|---|---|---|
| 1 | Servidor e ferramentas de consulta, só no demo | feita neste ramo |
| 2 | OAuth, autorização, permissão 1073, parâmetro, registro das consultas e tela "Assistentes conectados" | a fazer |
| 3 | Piloto no Claude: Xkey e depois um cliente | a fazer |
| 4 | ChatGPT, wiki, novidade e liberação | a fazer |
| 5 | Ações com confirmação | a fazer |

**Não ligue `MCP_LIGADO` em produção antes da etapa 2.** Ainda não existem a autorização do usuário, o parâmetro da
empresa, a permissão 1073 nem o registro das consultas.

## Como funciona (etapa 1)

| Arquivo | Papel |
|---|---|
| `mcp/index.js` | rota `/mcp`, autenticação, limite de 60 consultas por minuto por usuário e erros |
| `mcp/ferramentas.js` | as 13 ferramentas e os campos que cada uma devolve |
| `mcp/rotas.js` | as rotas que o assistente alcança, com as permissões; o que não está nela é recusado |
| `mcp/acesso.js` | token da conexão e token interno |
| `mcp/cliente_api.js` | chamada da ferramenta à própria API |
| `mcp/limpeza.js` | tira dados bancários e documentos pessoais e mascara CPF |

São dois tokens, e um não serve no lugar do outro:

- **Token da conexão**: fica com o assistente e só vale em `/mcp`. É assinado com uma chave derivada, por isso não abre o
  resto da API se for usado no `x-access-token`.
- **Token interno** (`tipo: 'assistente'`, 60 segundos): criado pelo servidor a cada chamada. O `verificarjwt` só o aceita
  nas rotas de `mcp/rotas.js`, em `GET` e com a permissão da rota.

A permissão é conferida na lista porque `GET /cliente`, `/fornecedor` e `/produto` não a exigem na API (servem aos modais
de busca de outras telas). Filiais liberadas, carteira do vendedor e restrições de fornecedor continuam valendo, porque a
consulta passa pelos mesmos endpoints da tela.

## Ferramenta nova

1. Inclua a rota em `mcp/rotas.js`, com o código da permissão de consultar da tela.
2. Inclua a ferramenta em `mcp/ferramentas.js`, listando os campos devolvidos. Nunca devolva a resposta inteira do endpoint.
3. Confira a resposta no demo: CPF, dados bancários e anotações internas não podem aparecer.
4. Acrescente o teste em `test/mcp/ferramentas.test.js`.

## Testar no demo

A API demo precisa de `MCP_LIGADO=S` e de `MCP_TOKEN_API` (o token de aplicação do demo, só em banco único):

```
export MCP_TOKEN_API=$(node -e "require('./demo/token').tokenAplicacao().then(t=>console.log(t))" | tail -1)
MCP_LIGADO=S MULTI_EMPRESA=N DB_HOST=127.0.0.1 DB_PORT=3307 DB_PREFIX=demo PORT=3273 node -r ./demo/sem-cron.js app.js
node demo/token_mcp.js 1     # token de conexão do colaborador 1, vale 8 horas
```

Qualquer cliente MCP conecta em `http://127.0.0.1:3273/mcp` com `Authorization: Bearer <token>`.
