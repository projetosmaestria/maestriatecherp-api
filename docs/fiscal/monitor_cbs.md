# Monitor interno da CBS (equipe da Xkey)

Visão da saúde da integração com a Apuração Assistida da CBS em todas as empresas atendidas pela API central, para a
equipe da Xkey, sem entrar em cada uma. Decisões aprovadas em 22/12/2026 (sem chamado, melhoria interna). Ferramenta
interna: sem post público na wiki e sem novidade.

## Decisões

| # | Decisão |
|---|---|
| 1 | Botão "Monitor da CBS" na tela do **Acesso restrito** (login), ao lado de Atualizar banco e Backup. |
| 2 | Vê quem entra no Acesso restrito (equipe da Xkey nos grupos admin, Suporte, Supervisor e Desenvolvedor, conferidos no Xkey Chamados). Sem permissão nova. Cada acesso fica no log da API (quem e quando). |
| 3 | Empresas habilitadas no Xkey Chamados e atendidas pela API central. As de servidor próprio (`url_node`) aparecem como "Servidor próprio: não monitorada". |
| 4 | Leitura na hora (abrir ou "Atualizar"): até 4 empresas por vez, 10 s por empresa, resultado guardado 10 min em memória. Sem tabela nova e sem script. Empresa que não responder: "Não foi possível ler". |
| 5 | Só dados técnicos, **sem valores nem notas**: script da CBS aplicado; busca liberada no servidor (`CBS_LIBERADO`); credencial (sem, aceita, recusada, sem resposta, testada em, validade); ambiente e produção confirmada em; busca diária; por API (créditos, débitos, pagamentos, recolhimentos): última busca concluída, dias sem busca, última falha, cota usada hoje; última validação da integração; formatos novos da Receita; semáforo do Painel da CBS (crítico, atenção ou em dia, sem valores). |
| 6 | Situação por empresa: **Ação da Xkey** (script faltando, busca desligada no servidor com credencial gravada, formato novo da Receita, erro ao ler o banco); **Ação do cliente** (sem credencial com uso, credencial recusada, validade vencendo em 15 dias, busca diária desligada, mais de 6 dias sem busca); **OK**; **Não usa** (sem credencial e sem nenhuma busca; escondida por padrão). |
| 7 | **Instabilidade da Receita**: a mesma API falhou no mesmo dia em 3 empresas ou mais, ou em 30% das monitoradas: faixa "Instabilidade da Receita na API de …". |
| 8 | Quadro dos **formatos novos da Receita** de todas as empresas: API, caminho, em quantas empresas, primeira e última vez. |
| 9 | **E-mail diário às 9h** para `MONITOR_CBS_EMAIL` (vazio = desligado), só quando houver "Ação da Xkey" ou instabilidade. Sem chamado automático. |
| 10 | Só leitura, mais "Entrar na empresa" pelo fluxo do Acesso restrito que já existe. Nenhuma ação na Receita pelo monitor. |
| 11 | Busca por nome ou CNPJ, filtro pela situação e exportação XLSX/CSV da lista. |
| 12 | Servidor próprio: consultar a API do cliente pelo mesmo endpoint fica para depois. |
| 13 | Endpoint protegido como o Atualizar banco (chave assinada de 12 h, sem JWT de empresa), tela no front, testes, Swagger, esta doc e resumo no `saxweb-ia`. Artefato: só observação no histórico. |

## Contrato da API

Tudo sob `/monitor_cbs`, no molde de `controllers/geral/atualizar_banco.js` (Acesso restrito conferido na Xkey por
`services/geral/acesso_restrito.js`; a chave assinada evita pedir a senha de novo).

| Rota | O que faz |
|---|---|
| `POST /monitor_cbs/entrar` | `{ email, senha }` do Acesso restrito → `{ chave }` (12 h). Registra o acesso no log. 401 sem acesso. |
| `GET /monitor_cbs` | Header `x-chave-monitor`. `?atualizar=1` ignora o cache. Devolve `{ gerado_em, em_cache, resumo: { acao_xkey, acao_cliente, ok, nao_usa, nao_monitorada, erro }, instabilidade: [{ api, rotulo, empresas, total }], formatos_novos: [{ api, caminho, empresas, primeira_vez, ultima_vez }], empresas: [...] }`. |
| `GET /monitor_cbs/exportar/:formato` | `xlsx` ou `csv` da lista (header `x-chave-monitor` ou `?chave=`), com os mesmos filtros (`texto`, `situacao`). |

Cada empresa: `{ cnpj, nome, prefixo, servidor_proprio, situacao (ACAO_XKEY, ACAO_CLIENTE, OK, NAO_USA, NAO_MONITORADA, ERRO), situacao_rotulo, motivos: [texto], script, liberado, raizes: [{ base, credencial (SEM, ACEITA, RECUSADA, SEM_RESPOSTA, NAO_TESTADA), testada_em, validade, ambiente, producao_confirmada_em, agendado, apis: [{ api, ultima_concluida, dias_sem_busca, ultima_falha, usadas_hoje }], validacao: { situacao, concluida_em } }], formatos_novos, semaforo: { criticos, atencao, em_dia } }`.

## Como ficou (22/12/2026)

Código em `services/fiscal/monitor_cbs/` (`regras.js` puras, `leitura.js`, `monitor.js`, `acesso.js`, `exportacao.js`,
`email.js`, `cron.js`), `controllers/fiscal/monitor_cbs.js` e `routes/fiscal/monitor_cbs.js` (registrada em
`endpoints.js` logo depois do Painel da CBS). Testes em `test/fiscal/monitor_cbs*.test.js`.

### Entrada e chave

- `POST /monitor_cbs/entrar` confere `{ email, senha }` em `acesso_restrito.listarEmpresas` e devolve só `{ chave }`:
  JWT de 12 h com `t: 'monitor_cbs'` (não vale no Atualizar banco nem o contrário). Log da API:
  `[Monitor CBS] Entrada de <e-mail>: <n> empresa(s) na lista do Acesso restrito`.
- A lista de empresas devolvida pela Xkey fica **na memória da API**, por e-mail, com a mesma validade da chave. Abrir,
  atualizar e exportar não pedem a senha de novo. Se a API reiniciar, a lista se perde e as rotas respondem 401
  `chave_invalida` (a tela pede para entrar de novo): a chave sozinha não basta.
- As rotas não usam o JWT de empresa: sem `x-access-token` nem `/cnpj/`, o `identificar_empresa` deixa a requisição
  seguir sem empresa (como o `/atualizar_banco`); cada empresa é lida dentro de `contexto.executar({ empresa })`.

### Leitura de cada empresa

- Empresa da lista com `servidor_proprio` ou com `url_node` na consulta do CNPJ: `NAO_MONITORADA`, sem ler.
- Prefixo e IP por `empresa_cnpj.localizar` (cache de 10 min dela). As consultas que vão à Xkey ficam numa fila, uma a
  cada 1,2 s (o limite por IP é dividido com o login de todas as empresas, como no Atualizar banco); 429 ou Xkey fora
  do ar dão `ERRO` só daquela empresa.
- Até 4 empresas lidas ao mesmo tempo, 10 s por empresa (o tempo conta só a leitura do banco, não a fila da Xkey).
  Erro ou tempo: `ERRO`, motivo "Não foi possível ler: …".
- Cache de 10 min **por CNPJ** (vale para qualquer lista); `?atualizar=1` lê de novo as empresas da lista.
- Reaproveita: `credito_ibscbs/configuracao.listar(null)` (todas as raízes, sem filtro de filial),
  `painel_cbs/consulta.estadoBuscas` (buscas por API), `credencial_cbs/validacao.resumos` (última validação) e
  `painel_cbs/consulta.montar({ req: null, pode: () => true })`, do qual só saem os totais do semáforo. Nada grava nem
  avisa. A consulta de `cbs_formato_novo` não lê o `EXEMPLO` (pode trazer valor).
- `liberado` = `credito_ibscbs/cliente.liberado()` (do servidor).

### Diferenças do contrato

- `GET /monitor_cbs` espera a leitura até **25 s**. O que não terminou segue em segundo plano e a resposta vem com
  `em_andamento: true` e `progresso: { lidas, total }`, só com as empresas já lidas (resumo, instabilidade e formatos
  calculados sobre elas); a tela consulta de novo (sem `atualizar`) até `em_andamento: false`. Motivo: na primeira
  leitura, a fila espaçada da Xkey (1,2 s por empresa ainda não consultada) passa do tempo de uma requisição.
- `GET /monitor_cbs` também aceita `texto` e `situacao` (os mesmos da exportação); resumo, instabilidade e formatos
  continuam sobre a lista inteira. A tela pode filtrar no navegador e só usar os filtros na exportação.
- `script` é um objeto: `{ creditos, debitos, darf, pagamentos, painel, credencial, faltando: [nomes dos scripts] }`.
- Cada raiz traz também `credencial_dias` (dias desde a gravação da credencial) e cada API `falhas_hoje`;
  `ultima_falha` é `{ em, mensagem }` (mensagem da Receita, até 200 caracteres) ou nulo, e só vem quando a falha é
  depois da última busca concluída (como no Painel da CBS).
- `situacao_rotulo` de `NAO_MONITORADA` é "Servidor próprio: não monitorada"; de `ERRO`, "Não foi possível ler".
  Ordem da lista: Ação da Xkey, Erro, Ação do cliente, OK, Não monitorada, Não usa; dentro de cada uma, pelo nome.
- Exportação gerada na própria API (biblioteca `xlsx`, já dependência; CSV com ";" e BOM): a tela do monitor fica antes
  de entrar numa empresa, sem a sessão do front que a `App\Libraries\Exportacao` usa. Colunas: CNPJ, Empresa, Prefixo,
  Situação, Motivos, Scripts faltando, Busca liberada no servidor, Credenciais, Últimas buscas e Semáforo do painel.
  A exportação espera a leitura de todas as empresas.

### Regras como implementadas (decisões 6 e 7)

- **Ação da Xkey**: script faltando (`script_creditos_ibscbs`, `script_debitos_cbs`, `script_pagamentos_cbs`,
  `script_darf_cbs`, `script_painel_cbs`, `script_credencial_cbs`); `CBS_LIBERADO` desligado com credencial gravada em
  alguma raiz; formato novo da Receita com última vez nos **últimos 30 dias** (os antigos continuam no quadro, sem
  deixar a empresa em Ação da Xkey para sempre).
- **Não usa**: nenhuma raiz com credencial e nenhuma busca registrada (vem antes da Ação do cliente).
- **Ação do cliente**, por raiz (com "Raiz <base>:" quando há mais de uma): sem credencial com busca registrada;
  credencial recusada; validade vencida ou vencendo em até 15 dias; busca diária desligada; mais de 6 dias sem busca
  (por API); credencial gravada há mais de 6 dias com a busca diária ligada e alguma API nunca concluída.
- **Instabilidade**: por API, empresas lidas (sem servidor próprio e sem erro) com busca que falhou hoje
  (`falhas_hoje > 0`, qualquer origem); faixa com 3 empresas ou mais, ou com 30% das monitoradas (com uma empresa só,
  como no demo, uma falha já mostra a faixa).
- O e-mail trata `ERRO` como Ação da Xkey (a decisão 6 põe "erro ao ler o banco" nela); no resumo ele tem contador
  próprio.

### E-mail diário (decisão 9)

- Rotina `services/fiscal/monitor_cbs/cron.js`, uma por processo da API (não por empresa), às 9h de Brasília; liga só
  com `MONITOR_CBS_EMAIL` e nunca com `SAX_SEM_CRON`. Com várias instâncias da API, preencha em uma só.
- Sem login não há a lista do Acesso restrito: as empresas são as das rotinas agendadas desta API
  (`ROTINAS_EMPRESAS`, a mesma do `paraCadaEmpresa`), lidas de novo (sem cache), com o nome da consulta do CNPJ. Com
  `MULTI_EMPRESA=N`, a empresa do banco.
- Envio por `nodemailer` com o servidor de e-mail da Xkey (as contas de e-mail do projeto são as de cada empresa
  cliente). Sai só quando há empresa em Ação da Xkey (ou que não pôde ser lida) ou instabilidade.

| Variável | Para que serve |
|---|---|
| `MONITOR_CBS_EMAIL` | Destinatários do e-mail diário (vírgula ou ponto e vírgula). Vazio = desligado. |
| `MONITOR_CBS_SMTP_HOST` | Servidor de envio. Sem ele o e-mail não sai (aviso no log). |
| `MONITOR_CBS_SMTP_PORTA` | Porta (padrão 587; 465 = TLS implícito). |
| `MONITOR_CBS_SMTP_USUARIO` / `MONITOR_CBS_SMTP_SENHA` | Autenticação (sem usuário, envia sem autenticar). |
| `MONITOR_CBS_SMTP_REMETENTE` | Remetente (padrão: o usuário). |
| `MONITOR_CBS_DEMO` | `S` só no ambiente demo (abaixo). |

### Ambiente demo e testes locais

O demo roda com uma empresa só (`MULTI_EMPRESA=N`) e não fala com a Xkey. Com `MONITOR_CBS_DEMO=S` (ligado no
`demo/subir.sh`), a entrada confere o apelido e a senha do **supervisor do banco demo** (`Demonstração` /
`Demo@2026`) no cadastro de colaboradores e o monitor mostra a empresa do banco. O modo só vale quando, ao mesmo tempo:
`MULTI_EMPRESA=N`, `DB_PREFIX` começa com `demo`, `DB_HOST` é local (`127.0.0.1`, `localhost`, `::1` ou
`host.docker.internal`) e a chamada vem de endereço local ou da rede interna (o front do demo roda num container). Em
qualquer outra configuração a variável é ignorada e a entrada é conferida na Xkey; em produção ela não tem efeito.

Com `MULTI_EMPRESA=N` fora do demo (servidor de um cliente só), o monitor também mostra só a empresa do banco, depois da
entrada conferida na Xkey.

### Fase 3: contratação e documentos por mês (22/12/2026)

Cada raiz traz também `contratada` (S, N ou nulo quando a Xkey não respondeu) e `documentos` (créditos e débitos da CBS
com a posição da Receita no mês de apuração atual e no anterior, só contagens), e a exportação ganhou as colunas
"Apuração CBS contratada", "Documentos mês anterior" e "Documentos mês atual". Credencial gravada numa raiz sem contrato
vira motivo informativo, sem mudar a situação. Detalhes em `fase3_cbs.md`.
