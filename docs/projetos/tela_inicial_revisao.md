# Tela inicial de Gerenciamento de Projetos — revisão

Data: 21/11/2026. **Só levantamento**: nada foi alterado em código, banco, desktop ou wiki.

Escopo: `project/home` e `project/project_dashboard` (módulo 7).

| Peça | Arquivo |
|---|---|
| Rotas | `saxweb3.0/app/Config/Routes.php` 912-914 (as duas apontam para o mesmo método) |
| Controller | `saxweb3.0/app/Controllers/Project/ProjectDashboard.php` (só monta o contexto; nenhuma permissão, nenhum atalho) |
| View | `saxweb3.0/app/Views/project/home_nova.php` (785 linhas, das quais ~420 de `<style>` próprio, 363-780) |
| JS | `saxweb3.0/public/dist/project/project_dashboard.js` (1.693 linhas; fora da pasta padrão `dist/js/<módulo>/`) |
| API usada | `GET /empresa`, `/centro_custo`, `/plano_financeiro`, `/projeto`, `/projeto_atividade`, `/contas_pagar`, `/contas_receber`, `/ordens_producao`, `/pedido` |
| Post da wiki | 4164, `saxweb-tela-inicial-de-projetos` (público, 6 prints) |

Teste no demo (front 8095, API 3030), Playwright de `tests/telas` (script descartável no scratchpad), a 1366 e 390 px, com o supervisor (1) e os colaboradores 3 (tem 102.01, não tem 115.01, 1023.01, 017.x/019.x, 400.12) e 4 (tem 102.01, não tem 115.01; só a empresa 1 liberada).

---

## 1. Desktop: o equivalente

O módulo Projetos do desktop não tem "tela inicial"; o mais próximo é **Resumo dos projetos** (`TFRM_ConsultaResumoProjeto`, `newsax/Forms And Units/PROJETO/forms_consulta/u_consultaResumoProjeto.pas`):

- "Gerar resumo" (pas 132-150, 210-344) apaga e regrava a tabela global `projeto_resumo` com **uma linha por projeto cadastrado no período** (`P.DATA_CADASTRO BETWEEN`, pas 260-277), calculando por projeto (`uProjetosUtils.pas`): orçamentos/pedidos faturados, não faturados e total; quantidade de produtos faturados/não faturados/total; total de vendas e vendas faturadas; **a pagar, pago, a receber, recebido**.
- Grid com projeto, descrição, cidade do cliente, data de cadastro e as 12 colunas acima; painel de totais (12 campos, dfm); busca por projeto, cliente, apelido, cidade e responsável; ordem por código, descrição, cidade ou cadastro (pas 111-130); Imprimir `relatorioResumoProjetos.fr3` (pas 152-169).
- Sem filtro de empresa e sem permissão (só o acesso ao módulo). O cálculo é o mesmo que a API já reproduz por projeto em `api/controllers/geral/projeto_resumo.js` (`financeiro`, `vendas`, com empresas liberadas, permissões, agrupados uma vez e `PRODUTOS_PARA_RESUMO_PROJETOS`).

Conclusão: a tela inicial web deveria refletir **o resumo por projeto** (a carteira de projetos com os números de cada um), não a soma de todo o financeiro da empresa.

---

## 2. Defeitos (com evidência)

### 2.1 Dados errados

| # | Defeito | Evidência | Teste no demo |
|---|---|---|---|
| D1 | **"Consolidado" não é de projetos**: sem projeto escolhido, contas a pagar, a receber, pedidos e OPs vão sem `projeto` e trazem **todo o movimento da empresa** (títulos e pedidos sem projeto inclusive). A faixa diz "informações unificadas de 14 projetos" e o post diz que "só entram títulos lançados com o projeto" — não é verdade no consolidado | JS 598 (`if (id) params.projeto = id`), 1193; API `contas_pagar.js` 296-298, `contas_receber.js` 354, `ordens_producao.js` 43-75 | Novembro: 126 recebimentos (R$ 162.211,79) e 34 pagamentos na tela; no banco há **1** título a receber com projeto em novembro e 21 no total (1.238 títulos) |
| D2 | **Títulos agrupados contados duas vezes**: a tela não manda `agrupamento=gerado` (receber) nem exclui `AGRUP_DESTINO` (pagar); a origem e o título gerado entram na soma. A prévia/cadastro do projeto contam uma vez (`IFNULL(AGRUP_DESTINO,0)=0`) — os números não batem com o cadastro | JS 605, 686; `contas_receber.js` 328-330 (sem filtro por padrão); `projeto_resumo.js` 53/63 | demo sem agrupados em projeto (não reproduzível aqui; pela leitura do código) |
| D3 | **Números diferentes do cadastro/prévia**: a tela soma o **valor** dos títulos do período (vencimento do mês atual por padrão); a prévia e o "realizado" do cadastro mostram a pagar/pago e a receber/recebido de todo o projeto, e "saldo = recebido − pago". A "Margem (Receita − Desp.)" da tela é outro número | JS 691-692, 790; `projeto_resumo.js` 39-69 | Projeto 1 "Fachada Auto Prime Centro": tela abre com R$ 0,00 (mês atual) |
| D4 | **Lista de projetos limitada a 100**: `GET /projeto/?ativo=S` sem `limit` (padrão 100, ordem código desc). Na engepad há 1.249 projetos ativos — o seletor e o "N projetos" do consolidado ficam errados; o filtro "Empresa" manda `empresa=`, que a API ignora (projeto é cadastro compartilhado) | JS 147-153 (`params.empresa`, linha 299 do arquivo), `controllers/geral/projeto.js` 573 | demo: 14 projetos (abaixo do limite) |
| D5 | **Progresso sempre 0%** (faixa e card "Progresso Médio" fixos no HTML) e card "OPs Concluídas"/"Progresso" sem relação com o projeto (o progresso real do projeto está nas datas reais e nas atividades) | JS 805, 835, 922-923 | 0% em todos |
| D6 | **Selo "Ativo/Inativo" no lugar do status** do projeto (status agora é obrigatório) e "Cliente ID: 41" em vez do nome (a API já devolve `nome_cliente`, `nome_status`); "Código: PRJ-1" é um prefixo inventado | JS 794, 797 | "Ativo · Código: PRJ-1 · Cliente ID: 41" |
| D7 | **OPs do projeto incompletas**: a API acha OPs só por `cad_orca.ID_PROJETO` (não por `PROJETO_SERVICO_ID`, que a prévia usa) e ignora a atividade; o período é filtrado pelo início na API e de novo no JS por início **e** fim | `ordens_producao.js` 49-53; JS 528-555 | — |
| D8 | **Atividade não filtra OPs nem o card de pedidos de forma coerente**: receitas/despesas são filtradas no JS (e na API), pedidos na API, OPs nunca | JS 451, 632-635; `ordens_producao.js` (sem `id_atividade`) | — |

### 2.2 Permissões e empresas

| # | Defeito | Evidência | Teste |
|---|---|---|---|
| P1 | **Contas a pagar sem a 115.01 aparecem**: `GET /contas_pagar` (lista) não confere a permissão de consulta (só o `GET /:id` confere). O post afirma que exige 115.01 | `api/controllers/financeiro/contas_pagar.js` 198-330 (sem `verificarPermissao(PERMISSAO.consultar)`; compare 452) | Colaborador 3 e 4 (sem 115.01): 26 / 310 títulos a pagar devolvidos (200) |
| P2 | **Pedidos fora das empresas liberadas**: `GET /pedido` não aplica `filiais_usuario` | `api/services/vendas/pedidos.js` 232-581 (só `filial` informado, 388-390) | Colaborador 4 (só empresa 1): 19 pedidos, 1 da empresa 2 |
| P3 | **Pedidos sem 017.03/019.03 aparecem** (os do próprio vendedor), enquanto a prévia do projeto bloqueia o bloco "vendas" sem essas permissões | `pedidos.js` 576-581; `projeto_resumo.js` 73-75 | Colaborador 4 (sem 017.03/019.03): 19 pedidos |
| P4 | **Falta de permissão vira "vazio"**: `api_get` devolve a string "HTTP error: 403" e a tela testa `response.data` → aba vazia e card zerado ("Nenhuma receita lançada neste projeto"), sem o aviso "Acesso Negado" com o caminho. O post documenta esse comportamento ("a aba fica vazia e os quadros zerados"), contrário à regra | JS 606, 687, 717, 1201; `helpers/api/get.js` 20-22 | (com 403 de receber) |
| P5 | **Tela inicial sem atalhos/ações com `bloqueio_permissao`**: não há atalho para Projetos (1023), Atividades (1033), Pagamentos (115), Recebimentos (102), Vendas, OPs — o padrão das outras telas iniciais (Compras: `Purchase/Dashboard.php` 43-58 + `purchase/home_nova.php` 19-33, com cadeado) | `ProjectDashboard.php` 23-38 | — |
| P6 | Filtro "Empresa" usa `/empresa` (já só as liberadas — ok) | `api/routes/parametro/empresa.js` 9-12 | Colaborador 4 vê só a empresa 1 — ok |

### 2.3 Links e comportamento

| # | Defeito | Evidência |
|---|---|---|
| L1 | "Ver todas" com caminho absoluto `/financial/receipts` e `/financial/payments` (quebra em instalação em subpasta; regra: `window.base_url`) e abre a tela **sem o filtro do projeto** (o Mais ações do cadastro já sabe abrir filtrado: `abrirTelaFiltrada`) | view 157, 237 |
| L2 | **Cada carga dispara 4 vezes** as 4 consultas (16 requisições): `trigger('change')` do select de projeto chama o `onchange` inline (`onProjectChange` → `loadProject`), o de atividade chama outra carga, e `loadProject("")` é chamado de novo; cargas concorrentes podem gravar o resultado de uma consulta antiga por cima da nova (sem controle de corrida) | JS 331-337, 364, 1504-1530; teste: 4× `/contas_pagar`, 4× `/contas_receber`, 4× `/ordens_producao`, 4× `/pedido` ao abrir e de novo ao escolher o projeto |
| L3 | Rota duplicada `project/project_dashboard` (mesma tela) | Routes.php 914 |
| L4 | Sem erros no console nos testes (1366 e 390, supervisor e colaborador 3) | — |

---

## 3. Padrão visual

| Item | Situação | Evidência |
|---|---|---|
| Cabeçalho `.ti-cabecalho` + Ajuda | ok | view 15-24 |
| Filtros `.ti-filtros-card` | parcial: período em datas livres (as outras telas iniciais usam segmentos "Este mês / Mês anterior / Este ano" com `ligarSegmentos`); sem resumo dos filtros; sem `sessionStorage`; no celular uma coluna (padrão: duas) | view 26-55; `purchase/home_nova.php` 35-51 |
| Faixa azul com gradiente + selo "Consolidado" | fora do padrão (estilo inline, cor fixa) | view 57-75 |
| Cards de indicadores | não usam `.ti-kpis`/`cartao()`/`cartaoBloqueado()` de `helpers/tela_inicial.js`; 7 cards com gradientes em `<style>` local (o `telas_nova.css` os deixa brancos); sem comparação com o período anterior | view 597-672; JS 698-798 |
| `<style>` próprio (~420 linhas) | viola "não crie `<style>` próprio" | view 363-780 |
| Abas + tabelas em `table table-hover` / `table-contas` | fora do padrão (`grid-padrao`, sem seleção, sem ordenação); paginação manual | view 85-345 |
| Rótulos em maiúsculas fixas ("BUSCA POR TEXTO", "CENTRO DE CUSTO", "TOTAL:", "REGISTROS POR PÁGINA") | fora do padrão | view 116-179, 198-259, 303 |
| Exportação | XLSX no navegador com SheetJS do CDN, só da lista carregada, sem CSV/PDF (padrão: servidor, `Exportacao`) — numa tela inicial a exportação pode ir para as telas de destino | view 783; JS 1589-1693 |
| Overlay preto "Carregando dados..." em tela cheia a cada carga | fora do padrão das telas iniciais | view 4-9, JS 135-150 |
| Textos | pt-BR ok; "Overhead", "Orçamentos & Pedidos", "Status" misturados; "Faturado parcial"/"Faturado Integral" com caixa irregular | JS 47-64, view 98 |
| Celular 390 px | **sem rolagem lateral da página** (scrollWidth 390); mas 7 cards empilhados ocupam ~2.000 px antes das abas, abas quebram em duas linhas, a tabela de receitas só mostra 4 colunas e rola dentro do card (Valor/Pago/Situação fora da vista) | print `u3_390`/`sup_390` |
| JS fora da pasta padrão | `public/dist/project/` em vez de `public/dist/js/project/home_nova.js` | view 784 |

---

## 4. Dados novos do cadastro ainda não aproveitados

- **Status do projeto** (obrigatório): distribuição dos projetos por status; selo do status na faixa.
- **Prazos**: projetos atrasados (fim estimado < hoje sem fim real; a API já calcula `atrasado`/`dias_atraso` na prévia), a vencer em 30 dias, sem prazo, não iniciados × em andamento × concluídos (datas reais).
- **Planejamento estimado × realizado**: custo estimado × pago, receita estimada × recebido, esforço; projetos estourando o custo estimado.
- **Atividades**: total, em andamento, não iniciadas, **vencidas** (`projeto_resumo.atividades`).
- **Interessados / responsável**: "Meus projetos" (responsável ou interessado = usuário), projetos sem responsável, sem interessados (filtro pronto da listagem "Sem interessados").
- **Clientes vinculados e cidades**: pouco úteis num painel; deixar para a prévia.
- **Atalhos** para as telas novas: Novo projeto (1023.02), Projetos (1023.01), Atividades (1033.01), Nova atividade (1033.02), e as telas de destino já filtradas pelo projeto (Pagamentos 115.01, Recebimentos 102.01, Orçamentos/pedidos 017.03/019.03, OPs 424.01).
- **Prévia do projeto** (`criarPainelDetalhe` + `GET /projeto/:id/resumo`) pode ser reaproveitada: clicar num projeto da tela inicial abre a mesma prévia da listagem.

---

## 5. Desempenho

| # | Ponto | Evidência |
|---|---|---|
| Q1 | 16 requisições por carga (L2) — 4× o necessário | teste |
| Q2 | `GET /pedido` com **N+1**: por pedido busca empresa, cliente, vendedor, status, tipo, itens, `ped_prod` e marcas (~8 consultas); no consolidado 100 pedidos × 4 cargas ≈ 3.200 consultas; com projeto `limit=-1` | `services/vendas/pedidos.js` 584-640; teste: 4 cargas de 72 pedidos em sequência levaram ~1,7 s no demo |
| Q3 | `limit=-1` em contas a pagar/receber: no consolidado (todo o financeiro do período, ver D1) e em "Este ano"/período amplo traz milhares de títulos para somar no navegador | JS 593-600 |
| Q4 | `GET /ordens_producao` com `limit=-1` e todas as operações de cada OP, para a tela contar OPs | `ordens_producao.js` 86-131 |
| Q5 | `GET /projeto` calcula `qtd_lancamentos` (subconsultas em pagar/receber) para cada projeto só para preencher um select | `controllers/geral/projeto.js` 536-575 |
| Q6 | Somas feitas no navegador; o certo é um endpoint de painel com `COUNT/SUM ... GROUP BY ID_PROJETO` (uma consulta por bloco), como o Resumo do desktop, sem N+1 | — |

---

## 6. Propostas (para aprovação)

1. **Refazer a tela inicial no molde das outras** (Compras/Vendas/Financeiro): view enxuta com `telas_iniciais.css` e `helpers/tela_inicial.js` (`cartao`, `cartaoBloqueado`, `avisar`, `carregarEmpresas`, segmentos), JS em `public/dist/js/project/home_nova.js`, sem `<style>` próprio, sem overlay, sem SheetJS. **Recomendado.**
2. **Ações e atalhos no topo** (`ATALHOS` no controller, `bloqueio_permissao` + cadeado, nunca ocultar): Novo projeto (1023.02), Nova atividade (1033.02); atalhos Projetos (1023.01), Atividades (1033.01), Pagamentos (115.01), Recebimentos (102.01), Orçamentos/pedidos (017.03), Ordens de produção (424.01), Colaboradores (003.01). **Recomendado.**
3. **Endpoint novo `GET /projeto/painel`** (API, 1023.01; sem ela 403 e a tela mostra o aviso no lugar dos números, mantendo ações e atalhos): uma consulta agregada por bloco, só empresas liberadas (`filiais.condicao`), mesmas regras de `projeto_resumo.js` (agrupados uma vez, visibilidade de receber, lista de fornecedores, visibilidade de vendas, `PRODUTOS_PARA_RESUMO_PROJETOS`), blocos financeiros/vendas com `bloqueado` sem 115.01/102.01/017.03-019.03. **Recomendado** (resolve D1-D4, P1-P4 nesta tela, Q1-Q6).
4. **Indicadores "Posição de hoje"** (carteira de projetos ativos, qualquer data): projetos ativos; **atrasados** (com dias); a vencer em 30 dias; por andamento (não iniciado / em andamento / concluído); atividades vencidas; a receber em aberto e vencido; a pagar em aberto e vencido; saldo (recebido − pago). **Recomendado.**
5. **Indicadores "No período"** (segmentos Este mês / Mês anterior / Este ano, com a comparação justa das outras telas): recebido e pago no período (pela data da baixa), orçamentos/pedidos do projeto lançados e faturados, projetos iniciados/concluídos no período. **Recomendado.**
6. **"Para acompanhar"** (lista curta clicável, cada item abre a prévia): projetos atrasados, custo pago acima do custo estimado, atividades vencidas, projetos sem status/responsável/interessados, projetos com fim estimado vazio. **Recomendado.**
7. **Tabela "Resumo dos projetos"** (equivale ao `TFRM_ConsultaResumoProjeto`, calculado na hora, sem a tabela `projeto_resumo`): por projeto — status, cliente, responsável, prazo (atraso), pedidos faturados/não faturados, vendas, a pagar/pago, a receber/recebido, saldo, estimado × realizado; busca, ordem, "Meus projetos"; clique abre a prévia (`criarPainelDetalhe` + `GET /projeto/:id/resumo`, reaproveitando `general`/`financial/projects/utils/detalhe.js`). Opções: (a) **na tela inicial, limitada aos 10-20 com mais movimento/atraso e "Ver todos" levando à listagem de Projetos com colunas financeiras** (recomendado); (b) tela própria "Resumo dos projetos" no menu (como o desktop), com exportação XLSX/CSV/PDF.
8. **Detalhe de um projeto**: tirar da tela inicial as abas Receitas/Despesas/Orçamentos/OPs (duplicam as telas de origem). O "projeto escolhido" vira a **prévia** + Mais ações (já existentes: pagar, receber, orçamentos, atividades filtrados). Opção alternativa: manter um seletor de projeto que filtra os cards. **Recomendado: tirar**; pergunta abaixo.
9. **Filtros**: Empresa (só liberadas, `carregarEmpresas`), período em segmentos, "Responsável: eu / todos" e Status; salvos no `sessionStorage`; resumo do que está filtrado. Atividade sai do filtro (vai para a prévia). **Recomendado.**
10. **Corrigir a API além da tela** (vale para qualquer tela que use as listas):
    - P1: `GET /contas_pagar` passa a exigir 115.01 (403 com o caminho), sem bloquear o uso por modal de busca de outras telas (conferir quem usa a lista antes);
    - P2/P3: `GET /pedido` com `filiais.condicao` e, sem 017.03 e 019.03, 403;
    - `GET /ordens_producao` por projeto também por `PROJETO_SERVICO_ID`;
    - (Q2) o N+1 de `services/vendas/pedidos.js` fica para a revisão de Vendas, mas a tela de projetos deixa de depender dele.
    **Recomendado P1 e P2 já nesta tarefa** (são falhas de visibilidade); P3 e OPs conforme a resposta.
11. **Permissão da tela inicial**: sem código novo. Os números exigem 1023.01 (consulta de projetos) e cada bloco a permissão da tela de origem; sem elas, `cartaoBloqueado` com "Acesso Negado" e o caminho (regra: nunca ocultar). **Recomendado.**
12. **Celular 390 px**: cards em 2 colunas (`.ti-kpis`), filtros em 2 colunas, lista "Para acompanhar" e resumo em cartões (não tabela), sem rolagem lateral; testar 1366/768/390. Incluir `project/home` em `tests/telas/rotas.js` (ou `rotas_modulos.js`). **Recomendado.**
13. **Remover a rota duplicada `project/project_dashboard`** (ou redirecionar para `project/home`), conferindo antes se há link salvo/menu que a use. **Recomendado redirecionar.**
14. **Post 4164**: reescrever no modelo do post de Compras (Introdução/Onde fica, Ações e atalhos, Filtros, Posição de hoje, No período, Para acompanhar, Resumo dos projetos, Pontos de atenção — de onde vem cada número, empresas liberadas, permissões com caminho e "Acesso Negado", diferença para o "realizado" do cadastro — e No celular), prints novos do demo com dados fictícios (incluir no `demo/dados/projetos.js` projetos atrasados, com custo estourado, atividades vencidas e títulos agrupados), post público e conferido deslogado. Até a refação, **corrigir já os trechos falsos** ("só entram títulos com projeto", "exige 115.01", "aba vazia sem permissão"). **Recomendado.**
15. **Artefato e backlog**: registrar a revisão da tela inicial do módulo 7 (form desktop de referência `TFRM_ConsultaResumoProjeto`, rota `project/home`) quando a refação for enviada. **Recomendado.**

## 7. Perguntas ao usuário

1. A tela inicial deve ser a **carteira de projetos** (proposta 4-7) ou continuar como painel financeiro de um projeto escolhido? Pode tirar as abas Receitas/Despesas/Orçamentos/OPs (proposta 8)?
2. O "Resumo dos projetos" do desktop entra **dentro da tela inicial** (top 10-20 + "Ver todos" na listagem de Projetos) ou como **tela própria** no menu, com exportação? (proposta 7)
3. Corrigir já na API a falta da 115.01 em `GET /contas_pagar` e as empresas liberadas em `GET /pedido` (proposta 10)? Pedido sem 017.03/019.03: bloquear (403) ou deixar ver os próprios?
4. Ordens de produção ficam na tela inicial de Projetos (quantas OPs do projeto, atrasadas) ou só no PPCP/Mais ações?
5. "Meus projetos" deve considerar o **responsável**, os **interessados** ou os dois?
6. Qual período padrão: "Este mês" (como as outras telas) ou "Este ano"?
7. Corrigir o post 4164 agora (só os trechos falsos) ou só junto com a refação?

---

## 8. Decisões aprovadas e etapa 1

Data: 21/11/2026. As 15 propostas foram **aprovadas como recomendado**, com as respostas abaixo.

### Respostas do usuário

1. A tela inicial vira a **carteira de projetos**, mas com **todas as informações que hoje estão nas abas** (receitas/recebimentos, despesas/pagamentos, orçamentos/pedidos e OPs) — em blocos/indicadores e listas da carteira, respeitando as permissões.
2. O **Resumo dos projetos** (`TFRM_ConsultaResumoProjeto`) vira **tela própria no menu**, com exportação.
3. Corrigir já na API: 115.01 em `GET /contas_pagar` (sem bloquear modais de busca), empresas liberadas em `GET /pedido` e a visibilidade de Vendas (sem 017.03/019.03 bloqueado; sem 017.13/019.09 só os próprios).
4. As OPs continuam (por `ID_PROJETO` e `PROJETO_SERVICO_ID`, com a 424.01).
5. "Meus projetos" = responsável **ou** interessado; a API devolve o **papel** do usuário em cada projeto.
6. Período padrão: **mês atual**.

### Decisões tomadas na implementação

| # | Decisão |
|---|---|
| 1 | Uma só fonte de números: as consultas agregadas por projeto ficam em `controllers/geral/projeto_resumo.js` (`sqlPagar`, `sqlReceber`, `sqlVendas`, `sqlOps`, `sqlAtividades` + `contexto(req)` com as permissões e a visibilidade); prévia, realizado do cadastro, painel e Resumo dos projetos usam as mesmas (o número de um projeto é igual nas quatro) |
| 2 | **Cancelados fora**: orçamentos/pedidos `CA` saem da quantidade, dos não faturados e dos valores (também na prévia; antes entravam), e continuam contados em `cancelados` |
| 3 | Pedido do projeto por `ID_PROJETO` **ou** `PROJETO_SERVICO_ID` (o mesmo pedido conta uma vez em cada projeto); OP do projeto pelos pedidos de origem (`ped_prod`), com as empresas liberadas e, sem a 400.12, só as OPs do próprio usuário (regra da consulta de OPs) |
| 4 | "Pago/recebido no período" = títulos com valor pago e **data do pagamento** no período (valor do título, como o "pago" do resumo do desktop); "a vencer no período" = em aberto com vencimento no período |
| 5 | "Orçamentos/pedidos no período" = lançados (data de cadastro) no período, e quantos deles já faturados — `cad_orca` não tem data de faturamento |
| 6 | Período: `mes` (dia 1º até hoje, padrão), `mes_anterior`, `ano` (1º/jan até hoje), `30d` e `personalizado` (até 5 anos); o anterior segue a mesma regra das telas iniciais (`periodoAnterior` de `helpers/tela_inicial.js`) e o de `30d` são os 30 dias antes |
| 7 | Carteira padrão: projetos **ativos** (`ativo=S`); `ativo=todos` ou `N` mudam. Filtros: empresa (só liberada: senão **404**), status (códigos ou `sem`), responsável (`eu`, `sem` ou código), `meus=1`; no Resumo também texto, cliente e data de cadastro (como o desktop) |
| 8 | Papel: `responsavel`, `interessado`, `ambos` ou `null` |
| 9 | Sem código de permissão novo: as duas rotas exigem **1023.01**; cada bloco, a permissão da tela de origem (115.01, 102.01, 017.03 ou 019.03, 424.01, 1033.01) e volta `{ bloqueado, permissao, mensagem }` |
| 10 | Datas e números entram na consulta como texto conferido, sem parâmetros nomeados (o filtro avançado acrescenta texto do usuário já escapado, e um `:nome` nele seria tomado por parâmetro) |
| 11 | Datas vazias (`NULL`) tratadas como "não preenchida" nas contagens de andamento/atraso (o `NOT (NULL > ...)` deixava de contar — também nas atividades da prévia) |
| 12 | `GET /contas_pagar` exige 115.01 sem modo de busca: nenhuma tela usa a lista como modal (usam: Pagamentos, os painéis financeiros antigos e a tela inicial antiga de Projetos) |
| 13 | `GET /pedido`: sem 017.03 e 019.03 → 403, exceto `tela=separacao` (aplicativo, com as permissões próprias) e `tela=ppcp` com a 424.02 (gerador de OPs e importador de estrutura, que passaram a mandar `tela: 'ppcp'`); empresas liberadas pela regra de Vendas (`pedido_venda_parametros.visibilidade`, com `PERMISSAO_FILIAL_SETOR`); sem 017.13 **nem** 019.09 só os pedidos em que o usuário é vendedor ou técnico; filtro `projeto` pelas duas colunas. A restrição por situação (só orçamentos com 017.03, só pedidos com 019.03) **não** foi aplicada nesta lista antiga |
| 14 | `GET /ordens_producao?projeto=` também pelo `PROJETO_SERVICO_ID` |

### Etapa 1 (API) — o que foi feito

- `GET /projeto/painel` (`controllers/geral/projeto_carteira.js`): `periodo`, `filtros`, `permissoes`, `hoje` (projetos: total, atrasados, a vencer em 30 dias, sem prazo, andamento, sem status/responsável/interessados, meus por papel; por status; receber/pagar: em aberto, vencido, pago; saldo; vendas; OPs; atividades), `no_periodo` (`{ valor, anterior, variacao }`), `acompanhar` (atrasados, custo pago acima do estimado, atividades vencidas, sem status/responsável/interessados/prazo) e `carteira` (recebimentos, pagamentos, orçamentos/pedidos e OPs por projeto, os `limite` primeiros, com o total de projetos com movimento). Consultas agregadas (uma por bloco, em paralelo), sem N+1.
- `GET /projeto/resumo_projetos` e `/resumo_projetos/filtros` (catálogo em `controllers/geral/projeto_carteira_filtros.js`): uma linha por projeto com pedidos faturados/não faturados, vendas, a pagar/pago, a receber/recebido, saldo, custo estimado/estouro, OPs, atividades, status, responsável e papel; `totais` de todos os filtrados; `bloqueios`; ordenação, paginação (`limit=-1` para exportar), `somente_total`, `colunas`/filtro avançado; tela `resumo_projetos` em `TELAS` de `grid_preferencia.js` e `filtro_salvo.js`.
- Correções: `GET /contas_pagar` (115.01), `GET /pedido` (empresas, 017.03/019.03, 017.13/019.09, projeto), `GET /ordens_producao` (projeto de serviço); front: `ppcp/op_generator.js` e `ppcp/structure_importer.js` mandam `tela: 'ppcp'`.
- Demo (`demo/dados/projetos.js`, reexecutável): "Ampliação do centro de distribuição de Sarandi" com títulos pagos/recebidos no mês atual e no anterior, em aberto e vencidos, pago acima do custo estimado, títulos agrupados (contados uma vez), orçamentos/pedidos (faturado no mês anterior e no atual, em aberto, cancelado, OS pelo projeto de serviço, pedido com OPs), atividades concluídas e vencida; supervisor responsável e interessado (papel "ambos") e interessado no projeto do Norte; Rafael (3) com 1023.01 e 1033.01, responsável da "Reforma da sede" (atrasada) e interessado em dois — sem 115.01 e 017.03/019.03 (cadeados).
- Testes: `test/geral/projeto_carteira.test.js` (25), `test/financeiro/contas_pagar_consulta.test.js` (4), `test/vendas/pedido_lista_visibilidade.test.js` (6); `npx jest` inteiro e as travas (`verificar_baixas`, `verificar_precos`, `verificar_lotes`) passando. Conferido no demo (API 3030): números do Resumo iguais aos da prévia para os mesmos projetos.

### Pendências (etapa 2 em diante)

- Front: tela inicial nova (`project/home`), tela "Resumo dos projetos" no menu do módulo 7 com exportação (XLSX/CSV/PDF pelo controller PHP com `limit=-1`), atalhos com `bloqueio_permissao`, redirecionar `project/project_dashboard`, `tests/telas/rotas.js`, celular.
- Telas antigas que usam `GET /contas_pagar` sem 115.01 passam a receber 403 (painéis financeiros antigos `financial/dashboard*.js`): mostrar o aviso no lugar da lista vazia quando forem revistas.
- Post 4164 (reescrever) e post novo do Resumo dos projetos; artefato e backlog.

### Etapa 2 (front) — o que foi feito

- Tela inicial `project/home` (`Project\ProjectDashboard`, view `project/home_nova.php`, `public/dist/js/project/home_nova.js`): ações (Novo projeto 1023.02, Nova atividade 1033.02) e atalhos com cadeado; filtros (período em segmentos — mês, mês anterior, 30 dias, ano —, empresa liberada, status, responsável eu/todos, meus projetos) no `sessionStorage`; Posição de hoje, Projetos por status (o clique filtra), No período (comparação justa), Para acompanhar (a lista abre no clique; "Ver todos no resumo" com a condição no filtro avançado) e a carteira (recebimentos, pagamentos, orçamentos/pedidos e OPs por projeto, com o papel do usuário em selo e "Ver todos" abrindo a tela de origem filtrada pelo projeto). Clique no projeto abre a prévia da listagem de Projetos. `project/project_dashboard` redireciona; o JS antigo (`public/dist/project/project_dashboard.js`) foi removido.
- Projetos > Consultas > Resumo dos projetos (`project/projects_summary`, `Project\ProjectsSummary`): listagem no padrão (filtros na tela, cadastro do projeto em segmentos com padrão "Todos", filtro avançado e salvos, colunas escolhidas, seleção, linha de totais, prévia, Mais ações) e exportação XLSX/CSV/PDF no servidor (1023.05; acima de 1.000 em segundo plano).
- Mais ações do projeto ganhou "Ordens de produção" (424.01): `GET /ordens_producao` passou a ter o campo `projeto` no filtro avançado (pedido de origem com `ID_PROJETO` ou `PROJETO_SERVICO_ID`, o mesmo vínculo de `sqlOps`) e a coluna `projetos`.
- Painéis antigos (`financial/dashboards/dashboard_financial.js`, `m_dashboard.js`) mostram o aviso com o caminho da 115.01 no lugar da lista vazia; `sales/dashboard.js` e `financial/dashboard.js` (sem uso) também.
