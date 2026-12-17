# Análise do projeto (painel de um projeto) — levantamento e proposta

Data: 22/11/2026. **Este documento só levanta e propõe.** Nada foi alterado em código, banco, desktop ou wiki.

Pedido: "uma tela similar à tela inicial de projetos anterior, que tem como objetivo buscar um projeto e mostrar todas as informações e indicadores do projeto selecionado, para análise do andamento e do resultado que o projeto está trazendo".

Fontes:
- Tela inicial antiga: `origin/master:app/Views/project/home_nova.php` (785 linhas) e `origin/master:public/dist/project/project_dashboard.js` (1.693 linhas), substituídas pela carteira de projetos (revisão e decisões em [tela_inicial_revisao.md](tela_inicial_revisao.md)).
- Relatório de projetos do desktop (`TFrm_RelProjetos` / `relatorioDeProjetos.fr3`, d017): [relatorio_levantamento.md](relatorio_levantamento.md) — fonte das seções de análise de **um** projeto.
- Cadastro de projetos: [levantamento.md](levantamento.md), [decisoes.md](decisoes.md).
- API atual: `controllers/geral/projeto_resumo.js` (contexto de permissões e filiais + `sqlPagar`, `sqlReceber`, `sqlVendas`, `sqlOps`, `sqlAtividades`), `projeto_carteira.js` (+ `_filtros`), `projeto.js` (`GET /projeto/:id`, `GET /projeto/:id/resumo`).
- Front atual: prévia e Mais ações do projeto (`public/dist/js/financial/projects/utils/detalhe.js`, `acoes.js` — `atalho(p, destino)` já abre Pagamentos/Recebimentos/Orçamentos/Pedidos/OPs filtrados pelo projeto), carteira (`project/home_nova.js`), Resumo dos projetos (`project/projects_summary`), `helpers/tela_inicial.js` (`cartao`, `cartaoBloqueado`, `comparar`, `grafico`, `avisar`), `helpers/buscas/financeiro.js` (`configBuscaProjeto`).
- Permissões: `../newsax/Resources/Permissoes/PERMISSOES.xml`.

---

## 1. O que a tela antiga tinha e o que deu errado

### 1.1 Conteúdo

| Parte | O que tinha |
|---|---|
| Filtros | Empresa, Projeto (select com os 100 primeiros ativos), Atividade, De / Até (datas livres; padrão mês atual) |
| Faixa do projeto | Título, subtítulo, selo "Ativo/Inativo", "Código: PRJ-n · Cliente ID: n", Início estimado, Fim estimado, Progresso (fixo em 0%). Sem projeto: "Consolidado — Todas as filiais" com início geral, prazo máximo e "Média progresso" |
| 7 cards | Total receitas, Total despesas, Valor em pedidos, Ordens de produção, OPs concluídas, Progresso médio, Margem (Receita − Desp.) |
| Aba Receitas / Despesas | Busca por texto, centro de custo, plano financeiro, situação, "filtrar data por"; colunas documento, cliente/fornecedor, centro de custo, vencimento, valor, valor pago, situação; total; paginação manual |
| Aba Orçamentos & Pedidos | Situação (EA Orçamento, AI/AP Aprovado, RE Reprovado, FI/FP Faturado, BM Baixa manual, CA Cancelado; padrão "todos menos finalizados/cancelados"); "Total aprovados"; blocos por pedido |
| Aba OPs | OP, produto, quantidade, período, progresso, custo previsto, situação, operações |
| Exportação | XLSX no navegador (SheetJS do CDN), só a lista carregada |

### 1.2 O que deu errado (não repetir) — detalhes em `tela_inicial_revisao.md` seção 2

1. **Números que não eram do projeto**: sem projeto, trazia todo o financeiro da empresa (D1); títulos agrupados contados duas vezes (D2); "Margem" e totais pelo período de vencimento, diferentes da prévia e do cadastro (D3); seletor limitado a 100 projetos e filtro de empresa ignorado (D4).
2. **Indicadores falsos ou vazios**: progresso sempre 0% (D5); selo Ativo/Inativo no lugar do status, "Cliente ID" em vez do nome (D6); OPs só por `ID_PROJETO` (D7); atividade filtrando cada bloco de um jeito (D8).
3. **Permissões e empresas**: contas a pagar sem 115.01 apareciam (P1), pedidos fora das empresas liberadas (P2) e sem 017.03/019.03 (P3); falta de permissão virava "lista vazia" em vez de "Acesso Negado" (P4). *(P1–P3 já corrigidos na API na etapa 1 da carteira.)*
4. **Comportamento**: 16 requisições por carga, sem controle de corrida (L2); "Ver todas" com caminho absoluto e sem filtrar o projeto (L1); somas feitas no navegador com `limit=-1` (Q3, Q4) e `GET /pedido` com N+1 (Q2).
5. **Visual**: ~420 linhas de `<style>` próprio, gradientes, overlay preto de carregando, abas com tabelas fora do `grid-padrao`, rótulos em maiúsculas fixas, celular com ~2.000 px de cards antes do conteúdo.

### 1.3 Defeitos conhecidos nas peças que serão reaproveitadas

| # | Defeito | Onde | Efeito na análise |
|---|---|---|---|
| R1 | **"Custo real" da prévia é só o campo digitado** (`projeto.CUSTO_REAL`); o realizado de verdade é o pago do contas a pagar | `detalhe.js` 53 ("Custo (est. / real)") | A análise mostra custo estimado × **pago**; o campo digitado aparece como "Custo informado". A prévia deve passar a mostrar o pago (decisão 14) |
| R2 | **"Pedidos faturados" mistura orçamentos e pedidos**: `quantidade` soma orçamentos (EA/RE) e pedidos; "não faturados" = quantidade − faturados, então orçamento em aberto conta como "pedido não faturado"; FP (faturado parcial) entra com o `TOTAL_GERAL` inteiro como faturado | `projeto_resumo.js` `sqlVendas`/`numerosVendas`; `detalhe.js` 76 | A análise separa **orçamentos em aberto**, **reprovados**, **pedidos aprovados a faturar**, **faturados** e o **valor faturado pela nota** (decisão 12) |
| R3 | **Carteira × Resumo dos projetos contam diferente** para o mesmo projeto em alguns casos (achado ao escrever os posts) | `projeto_carteira.js` (painel × `resumo_projetos`) | Conferir a causa na etapa 1 e cobrir com teste "mesmo projeto, mesmo número" em prévia, carteira, Resumo e análise (decisão 15) |
| R4 | **"Pago/recebido" = valor do título com `VALOR_PAGO > 0`** (título parcialmente pago conta inteiro; juros/descontos não aparecem) | `somasTitulo` em `projeto_resumo.js` | Para resultado, o realizado deve ser o **valor efetivamente pago/recebido** (decisão 11) |

---

## 2. Proposta de conteúdo

Página de **um projeto**, montada de cima para baixo (sem abas): busca → faixa → andamento → resultado → gráficos → seções detalhadas. Todo número vem pronto da API (nada somado no navegador).

### 2.1 Escolha do projeto

- **Campo de busca no cabeçalho** com a busca compartilhada (`abrirBusca({ ...configBuscaProjeto() })`), ampliando o componente (regra "Buscas reutilizadas"): cartão com descrição, cliente, status, responsável e prazo (atrasado em destaque); segmento **"Meus projetos / Todos"** (responsável **ou** interessado, a mesma regra da carteira — a API `GET /projeto` ganha `meus=1`); inativos com "Incluir inativos".
- **Recentes**: os últimos 8 projetos analisados pelo usuário (no `localStorage`, só conveniência) em chips abaixo do campo, e, sem projeto escolhido, uma lista curta "Meus projetos" (os 10 com mais movimento/atraso, da própria carteira: `GET /projeto/painel?meus=1`) para escolher com um clique.
- **Abrir direto** por `?projeto=ID` (com `&inicio=&fim=` opcionais): a URL muda ao trocar de projeto (`history.replaceState`), então dá para salvar/compartilhar o link.
- **Atalhos "Analisar projeto"** (ícone `fa-chart-line`) em: Mais ações do projeto (listagem de Projetos, prévia, carteira), rodapé da prévia, visualização do cadastro, linha do Resumo dos projetos e itens da carteira/"Para acompanhar" da tela inicial.

### 2.2 Faixa do projeto (`.tn-card`, sem gradiente)

- Código e descrição; **selo do status** (cor do cadastro de status) e selo "Inativo" quando for o caso; selo **"Atrasado n dias"** / "Concluído" / "Não iniciado".
- Cliente (nome fantasia com a razão social abaixo), responsável, centro de custo, fornecedor; **papel do usuário** ("Você é o responsável", "interessado", "ambos").
- Prazos: início e fim estimados e reais, **dias decorridos × dias previstos** e a barra de tempo (hoje marcado).
- Ações: "Abrir cadastro" (1023.01), "Editar" (1023.03, `linkPermitido`), "Mais ações" (o mesmo menu da prévia), "Exportar" (decisão 9) e "Ajuda".

### 2.3 Indicadores de andamento (`.ti-kpis`, `cartao` / `cartaoBloqueado`)

| Cartão | Conteúdo | Fonte |
|---|---|---|
| Prazo | % do prazo decorrido (dias desde o início real — ou estimado — até hoje ÷ dias previstos), dias de atraso ou dias restantes; sem fim estimado: "Sem prazo" | campos do projeto |
| Atividades | concluídas / total (**% concluído por atividades**), em andamento, não iniciadas, **vencidas** | `sqlAtividades` (1033.01) |
| Avanço físico × tempo | % concluído (atividades) ao lado do % do prazo: avanço abaixo do tempo vira alerta "abaixo do previsto" | cálculo dos dois acima |
| Esforço | esforço estimado × real (campos do cadastro), com a diferença | campos do projeto |
| Ordens de produção | abertas, **atrasadas** (previsão vencida), encerradas | `sqlOps` (424.01) |
| Vendas em andamento | orçamentos em aberto, pedidos aprovados a faturar (quantidade e valor) | `sqlVendas` revisado (017.03/019.03) |

### 2.4 Indicadores de resultado

| Cartão | Conteúdo | Fonte |
|---|---|---|
| Receita | **estimada** (planejamento) × **vendida** (pedidos aprovados + faturados) × **faturada** (notas) × **recebida**; % da estimada já recebida | projeto + vendas + `ct_receb` |
| Custo | **estimado** × **pago** (realizado; o campo "custo real" digitado aparece como "informado"); % consumido; **estouro** quando pago > estimado | projeto + `ct_pagar` |
| Margem | **prevista** (receita estimada − custo estimado, em R$ e %) × **realizada** (recebido − pago) × **projetada** ((recebido + a receber) − (pago + a pagar)) | cálculo |
| Saldo de caixa | recebido − pago (o mesmo "saldo" da prévia) | `financeiro()` |
| A receber | em aberto e **vencido** (valor e quantidade de títulos) | `sqlReceber` (102.01) |
| A pagar | em aberto e **vencido** | `sqlPagar` (115.01) |
| Vendas | faturadas × não faturadas (pedidos aprovados), orçamentos em aberto, reprovados, cancelados (só contagem); **custo × valor** dos faturados (margem bruta das vendas, como a "Relação de vendas" do desktop) | `cad_orca` + `pro_orca`/`mvto_produtos` |
| Comissões | total de comissões dos pedidos do projeto | `comis_orca` (decisão 7) |

Bloco sem permissão: `cartaoBloqueado` com o cadeado e "Acesso Negado" com o caminho no clique (nunca some). Margem/saldo que dependem de um bloco bloqueado mostram "—" com a explicação.

### 2.5 Gráficos (Chart.js já usado pelas telas iniciais, `grafico()` de `helpers/tela_inicial.js`)

1. **Evolução mensal**: barras de recebido × pago por mês (pela data do pagamento) e linha do **saldo acumulado**; meses futuros com o **a receber × a pagar por vencimento** em barras claras (previsão de caixa). Eixo do início do projeto (ou primeiro título) até o fim estimado, no máximo 36 meses (acima, agrupa por trimestre).
2. **Previsto × realizado**: barras horizontais para receita (estimada × vendida × faturada × recebida) e custo (estimado × pago × a pagar).
3. **Atividades** (opcional, decisão 6): barras por atividade com previsto receita/despesa × entrada/saída (a "lista de atividades" do relatório do desktop), só quando o projeto tem atividades com valores.

No celular os gráficos ocupam a largura toda, com no máximo 12 meses visíveis e rolagem dentro do gráfico desligada (agrupa em trimestres).

### 2.6 Seções detalhadas (`.secoes-recolhiveis`, cada uma com contagem no título e "Ver todos")

| Seção | Colunas (grid-padrao no desktop, cartões no celular) | "Ver todos" (já filtrado pelo projeto) | Permissão |
|---|---|---|---|
| Recebimentos | documento, cliente, atividade, vencimento, valor, recebido, data, situação (selo: aberto, vencido, recebido) | Recebimentos (`atalho(p,'receber')`) | 102.01 |
| Pagamentos | documento, fornecedor, atividade, vencimento, valor, pago, data, situação | Pagamentos (`atalho(p,'pagar')`) | 115.01 |
| Orçamentos e pedidos | número, tipo, cliente, vendedor, data, situação, valor, faturado (NF-série, data), custo, diferença | Orçamentos / Pedidos de venda | 017.03 / 019.03 |
| Ordens de produção | OP, produto, quantidade, início, previsão, situação, % das operações | Ordens de produção | 424.01 |
| Atividades | atividade, responsável, prazos (vencida em destaque), previsto receita/despesa, entrada, saída, saldo | Atividades do projeto | 1033.01 |
| Equipe e interessados | responsável, interessados (telefone, e-mail com ações), clientes vinculados, cidades | Cadastro do projeto | 1023.01 |
| Vendas por vendedor | vendedor, pedidos, valor vendido, faturado, comissão | Pedidos de venda filtrados | 017.03/019.03 (+ decisão 7) |
| Lançamentos sem atividade | recebimentos e pagamentos sem atividade (só quando o projeto usa atividades) | — | 102.01 / 115.01 |

- Cada seção mostra os **20 mais recentes** (ou os em aberto primeiro) e o total; o restante fica na tela de origem pelo "Ver todos".
- **Período opcional** (segmentos: "Projeto inteiro" — padrão —, "Este mês", "Mês anterior", "Este ano", "Personalizado"): filtra as seções e os indicadores "no período" (recebido/pago/faturado no período); a faixa, o andamento e os totais do projeto continuam do projeto inteiro (rótulos deixam claro qual é qual).
- **Empresa** (só as liberadas; padrão "Todas as liberadas").
- Filtros e projeto salvos no `sessionStorage` ao voltar para a tela; "Limpar" volta ao padrão.

### 2.7 Exportação

- **PDF "Análise do projeto"** (servidor, `Exportacao::pdf` com corpo próprio no `relatorio_pdf.php`): faixa, indicadores, previsto × realizado, resumo financeiro e as seções marcadas — é o conteúdo do "Relatório de projetos" do desktop (d017) com as contas corrigidas (decisão 9).
- **XLSX** com uma aba por seção (`Exportacao::planilha`), sem CSV (a análise tem várias seções).
- Acima de 1.000 linhas, segundo plano com o sino (mesmo mecanismo das listagens).

---

## 3. Menu, rota, permissões, filiais e celular

| Item | Proposta |
|---|---|
| Nome | **"Análise do projeto"** (alternativa: "Painel do projeto") |
| Menu | Módulo **Projetos (7)** > Consultas > **Análise do projeto**, ao lado de "Resumo dos projetos" (e atalhos citados em 2.1). Financeiro: só pelos atalhos do cadastro |
| Rota | `project/project_analysis` (+ `?projeto=ID&inicio=&fim=&empresa=`), `project/project_analysis/exportar/(:alpha)`; controller `App\Controllers\Project\ProjectAnalysis`; view `app/Views/project/project_analysis/index.php`; JS `public/dist/js/project/project_analysis/index.js` (+ `utils/`) |
| Abrir a tela | **1023.01** (Consultar projetos) — sem ela, a tela abre com o aviso "Acesso Negado" e o caminho (padrão das telas iniciais); a API responde 403 |
| Blocos | pagamentos **115.01**; recebimentos **102.01** (com a regra "só os seus" de `acessoRecebimentos`); orçamentos/pedidos **017.03 ou 019.03** (sem 017.13/019.09 só os próprios); OPs **424.01** (sem 400.12 só as próprias); atividades **1033.01** — iguais aos de `projeto_resumo.contexto()` |
| Comissões | vendedores e valor vendido com 017.03/019.03; **valor e percentual da comissão só com 017.35** ("Ver perc. e bases de cálc. das comissões"); de outros vendedores só com **017.23** ("Ver comissões de outros vendedores/técnicos"). Sem código novo (decisão 7) |
| Exportar | **1023.05** (Relatórios de projetos), a mesma do relatório d017; os blocos seguem as permissões acima também no arquivo |
| Código novo | **Nenhum** |
| Filiais | Projeto é cadastro compartilhado (sem `FILIAL`); títulos, pedidos, notas e OPs só das empresas liberadas (`filiais.condicao`), como na prévia; filtro "Empresa" só oferece as liberadas e empresa não liberada responde 404 |
| Celular (390 px) | faixa compacta (status + atraso + cliente), cartões em 2 colunas, gráficos em largura total, seções em cartões com "Ver todos", filtros em 2 colunas, sem rolagem lateral; testar 1366/768/390; incluir em `tests/telas/rotas.js` (com e sem `?projeto=`) |
| Visual | `telas_iniciais.css` + `telas_nova.css`, sem `<style>` próprio, sem overlay; carregando por bloco (esqueleto) |

---

## 4. API

### 4.1 Reaproveita

- `projeto_resumo.contexto(req, { empresa, blocos })` — permissões, filiais e visibilidade calculadas uma vez.
- `sqlPagar`, `sqlReceber`, `sqlVendas`, `sqlOps`, `sqlAtividades` com `codigo` (um projeto) e `periodos` — os **mesmos números** da prévia, da carteira e do Resumo.
- `projeto.read` / `montar()` para faixa, prazos, planejamento, interessados, clientes vinculados e cidades.
- `atalho()` / `abrirTelaFiltrada()` no front para os "Ver todos".

### 4.2 Novo

1. **`GET /projeto/:id/analise`** (1023.01; 404 projeto inexistente ou empresa não liberada) — `empresa`, `inicio`, `fim`:
   - `projeto` (o mesmo de `montar()`, com `papel`), `andamento` (prazo %, dias, atividades, avanço × tempo, esforço, OPs), `resultado` (receita estimada/vendida/faturada/recebida, custo estimado/pago/a pagar, margens, saldo, aberto/vencido, vendas por situação, custo × valor, comissões), `no_periodo` (quando houver período), `series` (mensal: recebido, pago, a receber, a pagar, saldo acumulado), `previsto_realizado`, `bloqueios`.
   - **Uma consulta agregada por bloco**, em paralelo (`Promise.all`), as séries com `GROUP BY DATE_FORMAT(data,'%Y-%m')`, **sem N+1** e sem `limit=-1`.
2. **`GET /projeto/:id/analise/:secao`** (`recebimentos`, `pagamentos`, `vendas`, `ops`, `atividades`, `vendedores`, `sem_atividade`) — lista leve paginada (`limit` padrão 20, `offset`, `ordem`), com JOINs para os nomes (cliente, fornecedor, vendedor, atividade, NF) numa consulta só, mesmas condições do contexto e período. Usada também pela exportação (`limit=-1`, só no servidor).
3. **`GET /projeto?meus=1`** e campos extras no cartão da busca (cliente, status, responsável, fim estimado, atrasado) — já vêm da listagem, conferir.
4. **Ajustes nas contas compartilhadas** (valem para prévia, carteira, Resumo e análise ao mesmo tempo, conforme decisões 11–13): realizado pelo valor pago; vendas separando orçamentos, pedidos a faturar e faturados, com o valor faturado pelas notas (`pedidos_nf` → `cad_nf`); custo dos itens (`pro_orca.CUSTO_MEDIO × QUANTIDADE` e `mvto_produtos` da nota).
5. Exportação no controller PHP (`ProjectAnalysis::exportar`) chamando os mesmos endpoints.

### 4.3 Banco

Nenhuma tabela nova. Índices já existentes cobrem `ct_pagar/ct_receb.ID_PROJETO`, `ID_ATIVIDADE`, `cad_orca.ID_PROJETO`, `pedidos_nf.PEDIDO`, `pro_orca.ORCAMENTO`, `comis_orca.COD_PED`. Faltam (só estrutura, avaliar na etapa 1 com `EXPLAIN` na engepad, onde um projeto chega a 1.342 recebimentos e 1.043 orçamentos): `cad_orca(PROJETO_SERVICO_ID)` e, se o rateio entrar (decisão 10), `ct_rateio(PROJETO_ID)`. Revisão completa do banco (chaves, órfãos) já feita no cadastro e no relatório: títulos e orçamentos com projeto inexistente não aparecem (a análise parte do projeto).

### 4.4 Testes

Jest com modelos simulados: 403 sem 1023.01, 404 projeto/empresa, cada bloco `bloqueado` sem a permissão, comissões sem 017.35, filiais, agrupados contados uma vez, séries mensais, e **o mesmo projeto com os mesmos números em prévia, carteira, Resumo e análise**. Demo: ampliar `demo/dados/projetos.js` (atividades com valores estimados e títulos ligados, títulos parcialmente pagos, pedido faturado parcial com nota, comissões de dois vendedores, OP atrasada, 18 meses de movimento para o gráfico).

---

## 5. Decisões (para aprovação)

1. **Tela nova "Análise do projeto"** em Projetos > Consultas, rota `project/project_analysis`, abrindo por busca ou por `?projeto=ID`. A carteira (tela inicial) e o Resumo continuam como estão. **Recomendado.** Alternativa: nome "Painel do projeto".
2. **Busca**: componente compartilhado `configBuscaProjeto` ampliado (cartão com cliente, status, responsável, prazo/atraso; "Meus projetos / Todos"; incluir inativos), recentes no navegador e lista "Meus projetos" sem projeto escolhido. **Recomendado.**
3. **Atalhos "Analisar projeto"** no Mais ações (listagem, prévia, carteira, Resumo), no rodapé da prévia e na visualização do cadastro. **Recomendado.**
4. **Página única sem abas**: faixa → andamento → resultado → gráficos → seções recolhíveis com "Ver todos" filtrado. **Recomendado** (as abas da antiga duplicavam as telas de origem).
5. **% de andamento = atividades concluídas ÷ total** (simples), comparado com o % do prazo. Alternativa: ponderado pelo custo estimado de cada atividade (quase nenhuma atividade tem valor estimado na engepad). **Recomendado: simples**, com a ponderação quando todas as atividades tiverem custo estimado.
6. **Gráficos**: evolução mensal (recebido × pago, saldo acumulado, previsão de caixa por vencimento) e previsto × realizado; o gráfico por atividade só quando houver atividades com valores. **Recomendado.**
7. **Comissões**: seção "Vendas por vendedor" com 017.03/019.03; valores e percentuais de comissão só com **017.35**; comissões de outros vendedores só com **017.23**. Sem código novo. **Recomendado.**
8. **Período opcional** (padrão "Projeto inteiro") que filtra as seções e os indicadores "no período"; faixa, andamento e totais sempre do projeto inteiro; empresa só liberadas. **Recomendado.**
9. **Exportação = o "Relatório do projeto" (d017)**: PDF da análise (seções marcáveis) e XLSX com uma aba por seção, com 1023.05, segundo plano acima de 1.000 linhas. Isso **resolve o d017 junto** (a página de relatório separada da proposta anterior deixa de ser necessária; o "Imprimir" do cadastro abre a exportação da análise). **Recomendado.** Alternativa: análise sem exportação e d017 como tarefa própria.
10. **Rateio** (`ct_rateio`): fora, como a prévia e o relatório do desktop (título pelo `ID_PROJETO`); citar na wiki. **Recomendado** (decisão 7a do relatório).
11. **Realizado = valor efetivamente pago/recebido** (`VALOR_PAGO`, com juros e descontos à parte) em vez do valor do título com algum pagamento. Muda também a prévia, a carteira e o Resumo, para todos baterem. **Recomendado** — conferir antes na engepad quantos títulos têm pagamento parcial e como o desktop gera o saldo (novo título ou mesmo título).
12. **Vendas separadas**: orçamentos em aberto (EA), reprovados (RE), pedidos aprovados a faturar (AI/AP), faturados (FI/FP) com o **valor faturado pelas notas**, baixa manual (BM) e cancelados (CA, só contagem); "não faturados" passa a ser só pedido aprovado. Corrige R2 também na prévia, na carteira e no Resumo. **Recomendado.**
13. **Receita estimada**: usar `receita_estimada` do planejamento; quando vazia, `faturamento_estimado`; quando as duas vazias e houver atividades, Σ `RECEBIMENTO_ESTIMADO`. O mesmo para o custo (`custo_estimado` ou Σ `CUSTO_ESTIMADO` das atividades). A origem do número aparece na dica do cartão. **Recomendado.**
14. **Prévia corrigida (R1)**: "Custo (est. / real)" passa a "Custo estimado × pago", com o campo digitado como "informado"; "Pedidos faturados" segue a decisão 12; botão "Analisar projeto" no rodapé. **Recomendado.**
15. **Uma só fonte de números**: tudo em `projeto_resumo.js`; achar a causa de carteira × Resumo (R3) na etapa 1 e cobrir com teste de igualdade nas quatro telas. **Recomendado.**
16. **API**: `GET /projeto/:id/analise` (agregados e séries) + `GET /projeto/:id/analise/:secao` (listas leves paginadas), sem N+1, sem `limit=-1` no navegador. **Recomendado.**
17. **Permissões**: abrir com 1023.01; blocos com as permissões das telas de origem; exportar com 1023.05; nada oculto (cadeado + "Acesso Negado"); **sem código novo**. **Recomendado.**
18. **Banco**: nenhum script obrigatório; índice `cad_orca(PROJETO_SERVICO_ID)` só se o `EXPLAIN` mostrar necessidade (script só de estrutura). **Recomendado.**
19. **Celular**: faixa compacta, cartões em 2 colunas, seções em cartões, gráficos agrupados; `tests/telas/rotas.js`. **Recomendado.**
20. **Wiki**: post novo "SAX Web: análise do projeto" (`saxweb-analise-do-projeto`, categorias SAXWEB + Financeiro), com prints do demo e Pontos de atenção (de onde vem cada número, período × projeto inteiro, rateio fora, permissões por bloco, empresas liberadas, diferença para o "custo real" digitado); revisar os posts do cadastro (5867), da tela inicial (4164) e do Resumo quando a prévia/contas mudarem. **Recomendado.**
21. **Artefato**: item novo **"Análise do projeto"** em `modulos/projetos`, situação "Somente no SAX Web" (sem form do desktop; citar o d017 como origem do conteúdo), `rota_web: project/project_analysis`; marcar d017 conforme a decisão 9. **Recomendado.**

## 6. Perguntas ao usuário

1. Nome: "Análise do projeto" ou "Painel do projeto"? Fica em Consultas ou logo abaixo da Tela inicial?
2. A exportação da análise substitui o "Relatório de projetos" do desktop (d017), ou o relatório continua como tarefa própria? (decisão 9)
3. Realizado pelo valor pago (decisão 11) e vendas separadas (decisão 12) também na prévia, na carteira e no Resumo — pode mudar esses números já publicados?
4. Comissão: liberar com 017.35/017.23 (decisão 7) ou com o 365.01 (Relatório de comissões)?
5. % de andamento pelas atividades (simples) está bom, ou há clientes que usam o custo estimado das atividades e preferem o ponderado?
6. Algum cliente de referência (base com atividades, comissões e notas por projeto) para medir antes de fechar as seções? A engepad quase não usa atividades nem valores estimados.

## 7. Etapas

1. **API**: ajustes das contas compartilhadas (decisões 11–13, 15), `GET /projeto/:id/analise` e `/analise/:secao`, `meus=1` na listagem, testes jest, demo ampliado, `EXPLAIN` na engepad.
2. **Tela**: controller, rota e menu; busca, faixa, cartões, gráficos, seções recolhíveis com "Ver todos"; atalhos "Analisar projeto" (Mais ações, prévia, carteira, Resumo, visualização); prévia corrigida (decisão 14); celular; `tests/telas/rotas.js`.
3. **Exportação**: PDF da análise (seções marcáveis) e XLSX por abas com 1023.05, segundo plano acima de 1.000 linhas.
4. **Entrega**: post da wiki (e revisão dos posts 5867, 4164 e do Resumo), artefato (item novo "Análise do projeto", "Somente no SAX Web"; d017 conforme a decisão 9) e backlog.

---

## 8. Decisões aprovadas e etapa 1

Data: 22/11/2026. As 21 decisões foram **aprovadas como recomendado**, com as respostas abaixo.

### Respostas do usuário (seção 6)

1. Nome **"Painel do projeto"**, no menu do módulo Projetos (7) em **Consultas**. Rota da tela (etapa 2): `project/project_panel` (controller `App\Controllers\Project\ProjectPanel`), no lugar de `project/project_analysis`; a API manteve `/projeto/:id/analise`.
2. A exportação do painel **substitui o "Relatório de projetos" do desktop (d017)** (decisão 9).
3. **Pode mudar** os números já publicados na prévia, na carteira e no Resumo (decisões 11 e 12).
4. Comissões com a permissão do **Relatório de comissões (365.01)**, não 017.35/017.23 (substitui a decisão 7).
5. % de andamento **simples** (atividades concluídas ÷ total).
6. Referência só a **engepad local** por enquanto.

### Medições na engepad local (só leitura)

- **Pagamento parcial**: o desktop (e a baixa da web, `services/financeiro/baixa/titulo.js` `dividirParcial`) **divide o título** na baixa parcial: o título pago fica com o valor pago e `PARCIAL = 'S'`, e o restante vira **um título novo em aberto** (mesmo documento, parcela e cliente/fornecedor). Na engepad, dos títulos pagos com projeto: a receber, 23 com `PARCIAL = 'S'` (todos com o valor = valor pago; 22 com o título do restante) e **22 pagos a menos sem divisão** (`PARCIAL = 'N'`, sem título do restante; diferença total R$ 11.962,78 — baixa com diferença/legado); a pagar, 50 com `PARCIAL = 'S'` (todos divididos) e nenhum pago a menos. Também há 278 recebimentos pagos **a mais** (juros/multa) no total da base.
- Efeito da decisão 11 nos títulos pagos com projeto: a receber, **valor dos títulos R$ 150.984.752,58 → pago R$ 150.420.866,35** (descontos R$ 694.056,48; juros R$ 15.015,34); a pagar, R$ 19.557.537,31 → R$ 19.550.597,23.
- **Vendas**: os 2.118 orçamentos/pedidos com projeto estão em AI (725, 687 com nota), FI (985), FP (405) e EA (3). Os pedidos aprovados da engepad já têm nota de venda (transação com "Gerar BI") e as notas de remessa (sem "Gerar BI") saem depois: por isso o **faturado pelas notas** conta só notas de venda (regra dos painéis de vendas) e é mostrado ao lado da situação do pedido. 6 notas ligam pedidos de dois projetos (contam inteiras em cada um).
- **Comissões**: `comis_orca` (lida pelo relatório do desktop) é tabela de trabalho do gerador (gravada e apagada por usuário). A fonte depende do parâmetro do sistema **`COMIS_ORC`** (`docs/comissoes/levantamento.md`): com **S** (sobre o pedido) a comissão definitiva é `comis_gerorca` (por `COD_PED`, base e valor por vendedor `VEND`, `GeradorComisOrca.pas`); com **N** (sobre o faturamento) é `comis_ger` (por item da nota × vendedor, `COD_NF`, `COD_PED` 0). Nos dois, `comis_pgto` é a comissão a pagar por nota/parcela (`COMISSAO`, `comis_paga`, `DATA_PGTO`, `LIBERADO`). Engepad: `COMIS_ORC = S`, tabelas zeradas nos pedidos de projeto. **Grupar** (dp, no 241, medido pelo coordenador, só leitura): `COMIS_ORC = N`, `TIPO_PGTO_COMIS = F`, `comis_gerorca` com 31 linhas (20 pedidos), `comis_ger` com 2,3 milhões (213 mil notas, `COD_PED` sempre 0, 95 vendedores) e `comis_pgto` com 414 mil (2019 a 16/11/2026, R$ 9,89 mi) — confirma a fonte por parâmetro (a Grupar não usa projetos).
- **Carteira × Resumo (R3)**: comparados 127 projetos (todos os com movimento, mais os 50 primeiros de cada lista da carteira) na prévia, na carteira (período de 5 anos), no Resumo e no painel: **nenhuma diferença de cálculo** — as cinco usam as mesmas consultas. As diferenças vistas ao escrever os posts vinham de **o que cada tela mostra**: a lista da carteira traz o "recebido/pago **no período**" e só os projetos com movimento no período ou título em aberto (o Resumo mostra o total de todos os filtrados); "não faturados" contava orçamentos em aberto; e o pago parcial contava o título inteiro (R2 e R4, corrigidos agora nas cinco telas). Teste "mesmo projeto, mesmos números" em `test/geral/projeto_analise.test.js` e conferência no demo (projetos 7, 12, 18 e 19: iguais nas cinco).
- **EXPLAIN**: a análise do maior projeto (1.330 recebimentos, 1.043 orçamentos) responde em ~0,3 s; seções em 10–40 ms; Resumo dos projetos (1.291 projetos) em ~0,3 s. As consultas de projeto leem a `cad_orca` inteira por causa de `PROJETO_SERVICO_ID` sem índice → `scripts_banco/script_projetos_painel.sql` (índice, decisão 18) e condição `(c.ID_PROJETO = n OR c.PROJETO_SERVICO_ID = n)` (usa `index_merge`, conferido no demo).

### Decisões tomadas na implementação

| # | Decisão |
|---|---|
| 1 | **Realizado = `VALOR_PAGO`** dos títulos com pagamento (prévia, realizado do cadastro, carteira, Resumo e painel); "no período" também pelo valor pago. Novos campos em cada bloco de títulos: `valor_pagos` (valor dos títulos pagos), `titulos_pagos`, `descontos` e `acrescimos` (juros + multa + acréscimo; o a pagar não tem acréscimo). A pagar/receber continuam = valor dos títulos sem pagamento; o restante de uma baixa parcial já é um título em aberto; título pago a menos sem divisão conta pelo pago (a diferença não vira "em aberto") |
| 2 | **Vendas separadas** (`numerosVendas`): `quantidade`/`valor_total` = lançados sem cancelados; `pedidos`/`valor_vendido` = AI, AP, FI, FP e BM; `nao_faturados`/`valor_nao_faturados` = **só AI/AP** (pedidos a faturar; antes era quantidade − faturados); `em_aberto` = **só EA** (antes EA + RE); `reprovados` (RE), `baixa_manual` (BM), `cancelados` (CA, só contagem), cada um com o valor; `notas` e `valor_faturado_nf` |
| 3 | **Faturado pelas notas** = notas não canceladas de transação com "Gerar BI" ligadas aos pedidos não cancelados do projeto (`pedidos_nf`, `COMP_VEND = 'V'`), cada nota uma vez por projeto, com a visibilidade de Vendas do pedido; no período pela data de emissão |
| 4 | Resumo dos projetos: "Total de vendas" passa a **"Total vendido"** (pedidos), "Pedidos não faturados" → **"Pedidos a faturar"** (AI/AP), "Vendas não faturadas" → "Vendas a faturar", "Total de pedidos" = pedidos (sem orçamentos); colunas/campos novos: pedidos com baixa manual, orçamentos em aberto (e valor), orçamentos reprovados, faturado pelas notas. Filtro pronto "Com pedidos a faturar". Exportação PHP com os rótulos novos |
| 5 | **Custo estimado** = `CUST_ESTIMADO` ou, vazio, Σ `CUSTO_ESTIMADO` das atividades (`CUSTO_ESTIMADO_SQL`), também no "custo acima do estimado" da carteira e do Resumo e na coluna/campo "Custo estimado (planejamento ou atividades)"; sem nenhum dos dois fica nulo. O custo das atividades vale como estimativa mesmo sem 1033.01 (é planejamento, não movimento) |
| 6 | **Receita estimada em R$** = `FATURAMENTO_ESTIMADO` ou, vazio, Σ `RECEBIMENTO_ESTIMADO` das atividades. A "Receita %" do planejamento (`RECE_ESTIMADO`) é **percentual** (rótulo "%" no desktop) e fica à parte (`percentual_planejado`) — a decisão 13 citava "receita_estimada" como valor. A origem do número vem em `origem` (`planejamento`, `faturamento_estimado`, `atividades`) para a dica do cartão; a prévia ganhou `estimado` |
| 7 | `DEB_CRE` das atividades (sem tela no desktop) não muda o sinal da soma |
| 8 | **Comissões conforme `COMIS_ORC`** (lido por `parametros_cliente.sistema()`; já está no catálogo, assunto Comissões): **S** → `comis_gerorca` dos pedidos vendidos (AI/AP/FI/FP/BM) do projeto; **N ou vazio** (padrão do desktop) → `comis_ger` das **notas de venda ligadas aos pedidos não cancelados do projeto** (o mesmo vínculo nota → pedido do "faturado pelas notas": `pedidos_nf` de venda, nota não cancelada de transação com "Gerar BI", visibilidade de Vendas do pedido). Nos dois modos, `comis_pgto` das mesmas notas dá `gerada`, `paga` (`comis_paga`), `liberada` (`LIBERADO = 'S'`) e `liberada_a_pagar`. Tudo só com **365.01** (sem ela: bloco `bloqueado` com o caminho "Aba Venda e Faturamento > Relatório Gerencial > 365 - Relatório de comissões", e nenhuma tabela de comissão é lida); vendedores e valor vendido seguem 017.03/019.03. Período: sobre o pedido, pelo cadastro do pedido; sobre o faturamento e `comis_pgto`, pela emissão da nota |
| 8a | **Nota de dois projetos**: nota ligada a pedidos de mais de um projeto entra **inteira** em cada um (faturado pelas notas, `comis_ger` e `comis_pgto` — não há como ratear sem o item do pedido). Para não somar sem avisar, a análise devolve `resultado.vendas.notas_compartilhadas`/`valor_notas_compartilhadas` e `resultado.comissoes.notas_compartilhadas` (quantas notas do projeto também estão em pedidos de outro projeto); a tela mostra o aviso. Sobre o pedido (`comis_gerorca`, por pedido) não há duplicação. Na engepad são 6 notas |
| 9 | % do prazo = dias do início (real ou estimado) até hoje (ou o fim real) ÷ dias previstos até o fim estimado; pode passar de 100%. Situação: concluído, atrasado, não iniciado (início no futuro), em andamento, sem prazo. "Abaixo do previsto" = % das atividades < % do prazo (fora os concluídos) |
| 10 | Margem prevista = receita estimada − custo estimado (% sobre a receita); realizada = recebido − pago (% sobre o recebido); projetada = (recebido + a receber) − (pago + a pagar). Sem pagar ou receber: `valor: null` com o `motivo` |
| 11 | Séries: realizado pela data do pagamento e previsto (em aberto) pelo vencimento — o vencido fica no mês do vencimento; eixo do início do projeto (ou 1º título) ao fim estimado (ou último título); acima de 36 meses por trimestre (`2026-T1`); sempre do projeto inteiro (o período só filtra `no_periodo` e as seções) |
| 12 | Período opcional `inicio`/`fim` (até 10 anos; incompleto, inválido ou invertido → 422). Seções: títulos pagos no período **ou** em aberto com vencimento no período; orçamentos/pedidos pela data de cadastro; OPs pela data de início; atividades não são filtradas |
| 13 | Projeto é cadastro compartilhado: 404 para projeto inexistente e para `empresa` não liberada; seção sem a permissão da tela de origem → **403** `{ bloqueado, permissao, mensagem, message }` (na análise o bloco vem `bloqueado` com 200) |
| 14 | Histórico dos títulos (BLOB) lido em latin1, como Contas a receber |
| 15 | `GET /projeto`: `meus=1` (responsável **ou** interessado, a regra da carteira), `codigos=1,2,3` (até 50, devolvidos nessa ordem — os recentes guardados no navegador) e, em todo registro, `papel`, `atrasado`, `dias_atraso` e `cor_status` (para o cartão da busca). Sem esses parâmetros a busca continua igual |

### Contrato das rotas novas (para a etapa 2)

`GET /projeto/:id/analise?inicio=&fim=&empresa=` (1023.01):

```
{ projeto: { codigo, descricao, ativo, status: { codigo, nome, cor }, cliente: { codigo, nome, fantasia, cidade, uf },
             responsavel: { codigo, nome, telefone, celular, email }, centro_custo, fornecedor, papel, data_cadastro, data_aprovacao,
             prazos: { inicio_estimado, fim_estimado, inicio_real, fim_real, atrasado, dias_atraso, andamento },
             planejamento: { esforco_estimado, esforco_real, custo_estimado, custo_real, receita_estimada (%), receita_real, faturamento_estimado, qtde_clientes_estimado } },
  periodo: { inicio, fim } | null, empresa,
  andamento: { prazo: { situacao, inicio, fim, dias_previstos, dias_decorridos, dias_restantes, dias_atraso, percentual },
               atividades: { total, concluidas, em_andamento, nao_iniciadas, vencidas, percentual_concluido } | bloqueado,
               avanco: { fisico, tempo, abaixo_do_previsto, diferenca }, esforco: { estimado, real, diferenca, percentual },
               ops: { total, abertas, encerradas, atrasadas } | bloqueado,
               a_faturar: { quantidade, valor, orcamentos_em_aberto, valor_orcamentos_em_aberto } | bloqueado },
  resultado: { receita: { estimada: { valor, origem }, percentual_planejado, vendida, faturada, recebida, a_receber, percentual_recebido },
               custo: { estimado: { valor, origem }, informado, pago, a_pagar, percentual_consumido, estouro },
               margem: { prevista|realizada|projetada: { valor, percentual, motivo? } }, saldo,
               receber: { titulos, total, pago, aberto, vencido, titulos_abertos, titulos_vencidos, titulos_pagos, valor_pagos, descontos, acrescimos, so_os_seus } | bloqueado,
               pagar: { ...os mesmos sem so_os_seus } | bloqueado,
               vendas: { ...numerosVendas, custo_pedidos, custo_faturado, margem_bruta_faturada, notas_compartilhadas, valor_notas_compartilhadas, so_os_seus, so_produtos_do_resumo } | bloqueado,
               comissoes: { modo: 'pedido'|'faturamento', vendedores, documentos, pedidos (modo pedido) | notas (modo faturamento), base, valor,
                            pagamento: { gerada, paga, liberada, liberada_a_pagar }, notas_compartilhadas } | bloqueado (365.01) },
  no_periodo: { inicio, fim, recebido, titulos_recebidos, a_receber_vencendo, pago, titulos_pagos, a_pagar_vencendo, saldo, faturado_nf,
                lancados, valor_lancado, atividades_concluidas, ops_iniciadas, ops_encerradas } | null,
  series: { agrupamento: 'mes'|'trimestre', meses: [{ periodo, recebido, pago, a_receber, a_pagar, saldo_acumulado, saldo_previsto }] } | null,
  previsto_realizado: { receita: { estimada, vendida, faturada, recebida }, custo: { estimado, pago, a_pagar } },
  atividades_com_valores, permissoes: { pagar, receber, vendas, ops, atividades, comissoes }, bloqueios: { <bloco>: { bloqueado, permissao, mensagem } } }
```

`GET /projeto/:id/analise/:secao?limit=20&offset=0&situacao=&atividade=&inicio=&fim=&empresa=` (`limit` até 1000; `-1` = todos, para a exportação no servidor):

| Seção | Permissão | Resposta (`{ secao, projeto, periodo, total, limit, offset, itens, ... }`) |
|---|---|---|
| `recebimentos` / `pagamentos` | 102.01 / 115.01 | itens `{ codigo, empresa, documento, parcela, historico, pessoa: { codigo, nome, fantasia }, atividade_codigo, atividade, vencimento, data_pagamento, data_lancamento, valor, valor_pago, desconto, acrescimos, situacao: aberto/vencido/pago }`; `totais { valor, pago, aberto, vencido }`; recebimentos com `so_os_seus`. Em aberto primeiro (vencimento), depois os pagos (mais recentes). `situacao`: aberto, vencido, pago |
| `orcamentos_pedidos` | 017.03 ou 019.03 | `{ numero, tipo, tipo_nome, situacao, situacao_nome, empresa, data, valor, vinculo (projeto/projeto_servico), cliente, vendedor, custo, notas ("NF-série, ..."), valor_faturado, data_faturamento, custo_faturado, diferenca }`; `totais { valor }`; `situacao`: em_aberto, reprovados, a_faturar, faturados, baixa_manual, cancelados, vendidos (padrão: todos menos cancelados) |
| `ops` | 424.01 | `{ op, cod_producao, produto_codigo, produto, quantidade, inicio, previsao, termino, situacao, situacao_nome, empresa, atrasada, operacoes, operacoes_finalizadas, percentual_operacoes, pedidos }`; `situacao`: abertas, encerradas, atrasadas |
| `atividades` | 1033.01 | `{ codigo, descricao, tipo, prazos, andamento, vencida, dias_atraso, previsto { custo, receita }, informado { custo, receita }, entrada, a_receber, saida, a_pagar, saldo }` (entrada/saída `null` sem 102.01/115.01, com `bloqueios`) |
| `equipe` | 1023.01 | `{ responsavel, cliente, papel, interessados, clientes_vinculados, cidades }` (sem paginação) |
| `vendas_vendedor` | 017.03 ou 019.03 (+365.01) | `{ vendedor, pedidos, valor_vendido, faturados, valor_faturados, valor_a_faturar, base_comissao?, comissao?, comissao_paga?, comissao_liberada? }` (os campos de comissão só com 365.01; vendedor que só tem comissão aparece com pedidos 0); `totais` (com `comissao`, `base_comissao`, `comissao_paga`, `comissao_liberada`); `comissoes: { liberado: true, modo } | bloqueado` |
| `sem_atividade` | 102.01 e/ou 115.01 | `{ usa_atividades, recebimentos: lista | bloqueado, pagamentos: lista | bloqueado }` |

### Retrabalhos no painel (17/12/2026)

Sem chamado: Refatoração. Código em `controllers/geral/projeto_retrabalhos.js`; sem mudança no banco; permissão 1048.01 (sem ela, bloco e seção bloqueados com o caminho).

- Vínculo: retrabalho → pedido → projeto (`ID_PROJETO` ou `PROJETO_SERVICO_ID`, inclusive pedido cancelado); retrabalho só com a OP entra pelo pedido de origem dela. Só as empresas liberadas.
- Custo: a mesma conta de PPCP > Retrabalhos (material da OP de retrabalho + horas × custo da hora da empresa + despesas pendentes e aprovadas).
- Decisão: o custo **não** muda o pago nem as margens; a margem realizada já com ele vai à parte. Despesa com título pago no próprio projeto não é descontada de novo (`despesas_no_pago`).
- `resultado.retrabalhos`: `{ quantidade, pedidos, abertos, em_producao, enviados, resolvidos, custo: { material, horas, mao_obra, despesas, total, horas_sem_custo }, despesas_pendentes, despesas_no_pago, percentual_vendido, margem_com_retrabalho } | bloqueado | null` (null: base sem as tabelas).
- Seção `retrabalhos` (`situacao`: abertos, resolvidos; período pela data da ocorrência ou, sem ela, a de abertura): `itens` com `custos`, `custos` (lançamentos de material, mão de obra e despesas dos itens da página) e `totais` de todos os filtrados.

### Etapa 1 (API) — o que foi feito

- `controllers/geral/projeto_resumo.js`: realizado pelo valor pago, vendas separadas com as notas (`sqlNotas`), custo estimado das atividades (`CUSTO_ESTIMADO_SQL`, `estimados()`), valores estimados nas atividades; prévia com `estimado`.
- `controllers/geral/projeto_analise.js` (novo) e as duas rotas em `routes/geral/projeto.js`; `controllers/geral/projeto.js` exporta `carregar`/`regrasCadastro` e a listagem ganhou `meus`, `codigos` e os campos do cartão.
- `projeto_carteira.js` e `projeto_carteira_filtros.js` com as contas novas (colunas, campos, totais, estouro).
- Front (mínimo, rótulos): prévia (`financial/projects/utils/detalhe.js`: orçamentos em aberto / pedidos a faturar, reprovados, faturado pelas notas), tela inicial (`project/home_nova.js`: "a faturar") e exportação do Resumo (`Project/ProjectsSummary.php`: "Pedidos a faturar", "Total vendido").
- `scripts_banco/script_projetos_painel.sql` (índice `cad_orca(PROJETO_SERVICO_ID)`), aplicado no demo; README.
- Demo: `demo/dados/projetos.js` ganhou "Reforma da loja de Paranavaí" (custo e receita estimados só nas atividades, títulos ligados às atividades e sem atividade, baixa parcial dividida, juros e desconto, 4 meses atrás a 2 à frente, orçamento em aberto, reprovado, dois a faturar e um faturado), comissões sobre o pedido de dois vendedores (`comis_gerorca`) nele e em Sarandi e comissão sobre o faturamento (`comis_ger`, 2% do vendedor) nas notas de Sarandi. O demo está com `COMIS_ORC = S`; o modo sobre o faturamento foi conferido trocando o parâmetro só na chamada (sem gravar).
- Testes: `test/geral/projeto_analise.test.js` (34, com os dois modos de comissão) e `test/geral/projeto_carteira.test.js` ajustado; `npx jest` inteiro e as travas passando.

### Pendências

- Etapa 2 (tela `project/project_panel`, atalhos "Painel do projeto", prévia com "Custo estimado × pago" — decisão 14 —, `tests/telas/rotas.js`), etapa 3 (exportação PDF/XLSX com 1023.05, d017) e etapa 4 (wiki: post novo e revisão de 5867, 4164 e do Resumo — os números mudaram; artefato; backlog).
- `script_projetos_painel.sql`: aplicar na engepad (autorização) e versão do desktop/`versao_script_sax` (número reservado).
- Comissões: conferir os dois modos num cliente que use projetos com comissão (engepad e Grupar não servem: uma está zerada, a outra não usa projetos).
