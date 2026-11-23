# Contas a receber: "Efetuar alteração dinâmica" no SAX Web — levantamento e proposta

Data: 19/11/2026. **Este documento só levanta e propõe.** Nada foi alterado em código, banco ou desktop.

Pedido: "criar no SAX Web a opção 'Efetuar alteração dinâmica' dos recebimentos (Financeiro > Contas a receber), como existe no SAX desktop".

Fontes:
- Desktop: `../newsax/Forms And Units` (arquivos latin1; lidos no ramo em que a pasta estava, `tarefa/separacao-trava`, que não difere do `develop` nos arquivos citados — só `PERMISSOES.xml`/`PPCP-TREEVIEW.TRV` têm alteração local). Linhas do arquivo original.
- Banco: `engepad_*` no MySQL local (127.0.0.1:3307), só `SELECT`/`SHOW`. Só contagens; nenhum dado de cliente copiado.
- API e SAX Web: estado atual (`api/controllers/financeiro/contas_receber*.js`, `saxweb3.0/.../Financial/Receipts.php`, `public/dist/js/financial/receipts/`).

---

## 1. Resumo do desktop

- **Onde fica:** menu lateral do módulo Financeiro, grupo Recebimentos, item **"Efetuar alteração dinâmica"** (`u_menufinanceiro.dfm:432-436`). **Não** está no menu de contexto da consulta de recebimentos (`FINANCEIRO/u_consultaReceber.dfm:1509-1748` não tem o item; nem o form-pai `PEDAGOGICO/forms_padrao/u_consultapadrao`).
- **Permissão:** `MenuRecebAlteracaoDinamicaClick` confere **153.01** (`u_menufinanceiro.pas:1028-1033`) e abre `TForm_AlteraTipoRecPag` com `Tag = 2`. O mesmo form com `Tag = 1` é a alteração dinâmica de **pagamentos**, permissão **152.01** (`u_menufinanceiro.pas:845-851`).
- **Form:** `FINANCEIRO/AlteraTipoRecPag.pas` / `.dfm` (1.250 / 1.668 linhas). Tela única: filtros no alto, grade com caixa de seleção, quadro "Atualizar com as informações" e botão **Efetuar**. Não há menu de contexto (só "Localizar..." F8), nem relatório.
- **Tabelas:** lê `ct_receb`, `tip_rece`, `ct_mvto`, `plano_financeiro`, `centro_custo`, `cad_clie`, `cad_vend`, `empresas`, `sai_duplic`/`desc_duplic`, `projeto`/atividades; grava **só `ct_receb`** (um `UPDATE ... WHERE CODIGO IN (...)`) e a tabela `log` do desktop.
- **Parâmetros:** o form não lê nenhum `ZCAD_PARA*` nem `ZCAD_EMPR*`. Só confere a liberação do módulo Projeto (`VerificaEmpresas_liberacao('PROJETO')`, linhas 881-882) para mostrar os quadros de Projeto/Atividade.

### 1.1 Filtros (ExibirDados, linhas 445-604)

| Filtro | Coluna | Linha |
|---|---|---|
| Período por **lançamento** ou **vencimento** (rádio) | `DATA_LANCAMENTO` / `VENCIMENTO` | 544-558 |
| Plano financeiro (só operacional e ativo: `TIPO = 'O' AND ATIVO = 'S'`) | `CENTRO_CUSTO` | 541-542, 284-305 |
| Tipo de recebimento (ativo) | `TIPO_RECEBIMENTO` | 516-517 |
| Cliente | `CLIENTE` | 505-506 |
| Vendedor | `VENDEDOR` | 508-509 |
| Empresa (combo com **todas** as empresas, sem "todas") | `FILIAL` | 560-562, 862-876 |
| Descontados (Todas / Não / Sim) | `CONTA_DESCONTO` | 527-530 |
| Desconto de duplicata (código) | `sai_duplic.COD_DESC` | 498-499, 533-534 |
| Centro de custo | `DEPART` | 538-539 |
| Projeto / atividade | `ID_PROJETO` / `ID_ATIVIDADE` | 519-525 |
| "Exibir também documentos enviados para cobrança" (desmarcado = só sem bloqueto) | `NUM_BLOQUETO` | 512-513 |
| **Fixos:** só em aberto, empresa escolhida, fora de agrupamento | `VALOR_PAGO = 0`, `AGRUP_DESTINO = 0` | 560-562 |

Grade: documento, cliente, bloqueto (linha em laranja quando tem bloqueto), valor, vencimento, tipo, vendedor; "Marcar todos"; rodapé com valor total, valor selecionado e quantidade.

### 1.2 Campos alteráveis (btnEfetuarClick, linhas 628-806)

| Campo da tela | Coluna gravada | Regra | Linha |
|---|---|---|---|
| Tipo de receb./pgto | `TIPO_RECEBIMENTO` | só se informado (> 0) | 724-728 |
| Vendedor | `VENDEDOR` | só se > 0 | 729-730 |
| Centro de custo | `DEPART` | só se > 0 | 735-736 |
| Plano financeiro | `CENTRO_CUSTO` | só se > 0 (operacional e ativo) | 739-740 |
| Projeto / atividade | `ID_PROJETO`, `ID_ATIVIDADE` | atividade gravada sempre que há projeto | 742-746 |
| Adiar/adiantar vencimento | `VENCIMENTO` | `DATE_ADD(VENCIMENTO, INTERVAL n DAY|MONTH)`; negativo adianta | 748-754 |

Não há como **limpar** um campo (só trocar por outro código).

### 1.3 Validações e gravação

1. Pelo menos 1 título marcado (637-643) e pelo menos um campo informado (645-658).
2. Nosso número: para cada título com bloqueto, confere se o mesmo bloqueto já existe em outro título do banco/cedente do **novo** tipo (`Cad.VerificaNossoNum`, `_Shared/DADOS.pas:3048`) e aborta (660-688).
3. Confirmação "Tem certeza que deseja efetuar a alteração?" (690-692).
4. Um único `UPDATE ct_receb SET ... WHERE CODIGO IN (...)` (757-766); log `Cad.Log('5', 'CONTAS A RECEBER ALTERAÇÃO DINÂMICA ... CODIGOS=...')` (773) e, se mudou o tipo, uma linha `TIPO DE RECEBIMENTO DO DOCUMENTO` (727).
5. No banco, o gatilho `log_alteracao_ct_receb` grava uma linha na tabela `log` por título alterado (documento, valor, vencimento, bloqueto, remessa...).

### 1.4 Defeitos encontrados no desktop (não copiar)

| # | Defeito | Linha |
|---|---|---|
| D1 | **Zera o acréscimo** de todos os títulos alterados: o `UPDATE` sempre começa com `ACRESCIMO = (0/100)` (o campo `ACRESCIMO` da tela é invisível e vale 0). | 723, `.dfm:1459-1475` |
| D2 | Não reconfere na gravação se o título continua em aberto (outro usuário pode ter baixado entre filtrar e efetuar). | 757-766 |
| D3 | Ignora as permissões de título de faturamento (141.03/.04/.05) e o vendedor fixo do faturamento: troca vencimento, plano, tipo e vendedor de títulos vindos de nota sem conferir. | 717-754 |
| D4 | Troca o tipo e o vencimento de títulos **já enviados ao banco** (bloqueto/remessa), quando o usuário marca "Exibir também documentos enviados para cobrança"; o banco continua com o boleto antigo. | 512-513, 724-754 |
| D5 | A conferência de nosso número percorre **todos** os títulos da grade, não só os marcados, e roda mesmo sem novo tipo (banco/cedente vazios); ao abortar deixa a grade sem atualizar (`DisableControls`). | 668-688 |
| D6 | O log "TIPO DE RECEBIMENTO DO DOCUMENTO" registra só o título em que o cursor parou, não cada título. | 727 |
| D7 | Muda plano/centro/projeto do título sem tratar o rateio (`ct_rateio`), que fica diferente do título. | 735-746 |
| D8 | Combo de empresa mostra todas as empresas, sem respeitar a liberação de filial do usuário; não respeita a visibilidade 102.14/141.07/154.01. | 862-876 |
| D9 | Título sem vencimento (`0000-00-00`) com adiamento: `DATE_ADD` resulta nulo numa coluna `NOT NULL`. | 751-753 |
| D10 | Sem confirmação do que vai mudar (não há prévia "de → para"). | 690 |

### 1.5 Permissões no catálogo do desktop

- `FINANCEIRO-TREEVIEW.TRV`: `Recebimentos > 153 - Efetuar Alteração Dinâmica` e `Pagamentos > 152 - Alterar tipos de pagamento` (corretos).
- `PERMISSOES.xml:1333-1340` e `permissoes_funcoes` da engepad: **nomes trocados** — `152 = "Alterar tipos de recebimento"` e `153 = "Alterar tipos de pagamentos"`, cada um com uma função `01 - Acessar`. O código usa 153 para receber e 152 para pagar.
- `permissoes_item` (engepad): id 333 `153 - Efetuar Alteração Dinâmica` (Recebimentos) e id 350 `152 - Alterar tipos de pagamento`.
- Usuários com a função na engepad: **3 com 153.01**, 4 com 152.01.
- Conclusão: **existe código no desktop (153.01); não é preciso reservar a 1039.**

---

## 2. O que já existe no SAX Web

### 2.1 Contas a receber (refeita em 02/11/2026)

- API `controllers/financeiro/contas_receber.js`: listagem com filtros da barra (situação, período por vencimento/lançamento/recebimento, empresa, cliente, vendedor, agrupamento...), **filtro avançado** (`contas_receber_filtros.js`, `CAMPOS`/`COLUNAS`) e colunas escolhidas.
- Visibilidade única `acessoRecebimentos`/`condicaoAcesso`/`tituloLiberado` (102.01, 102.14, 102.39, 141.07, 154.01, 142.04) + filiais liberadas (`utils/filiais_usuario.js`).
- Edição: `travasDeEdicao` já tem as regras que a alteração em lote precisa — agrupado em outro (`AGRUP_DESTINO`), descontado e baixado, repasse de projeto: não altera; baixado: só histórico (142.01) e competência (142.03); de faturamento: vendedor e cliente fixos, vencimento 141.03, plano 141.04, tipo 141.05; descontado: tipo, plano e vendedor travados. `validar` confere tipo, plano, centro (com `CENTRO_CUSTO_OBRIGATORIO` da empresa), projeto/atividade e bloqueto por banco/cedente.
- Rateio: serviço único `services/financeiro/rateio.js` (não mexe no título).
- Auditoria por título (`LOG` com os rótulos da tela) e `auditoria.logDesktop`.
- Front (`Receipts.php`, `public/dist/js/financial/receipts/`): grid com **seleção múltipla** (coluna 0 com `checkboxes`), botões "Baixar (n)" (102.08) e "Remover (n)" (102.04) que agem nos marcados, prévia, Mais ações, exportação; buscas de plano, centro, projeto e atividade em `helpers/buscas/financeiro.js` e cliente em `helpers/buscas/cliente.js`; tipo de recebimento por `GET /tipo_recebimento`.
- **Não existe** nada de alteração em lote de títulos a receber (nem a pagar) na API ou no front; o menu Financeiro não tem o item; `Permission_helper::permissoes_grupos()` não tem o grupo 153.

### 2.2 Referência: Alterações dinâmicas de Clientes (1012)

`api/controllers/geral/cliente_alteracao.js` + `saxweb3.0/.../General/Clients_bulk.php` + `public/dist/js/general/clients_bulk/`:
- `GET /cliente/alteracao_dinamica` (listagem própria com filtros, filtro avançado e colunas), `POST .../previa` (de → para por registro, ignorados e bloqueados) e `POST /cliente/alteracao_dinamica` (efetiva).
- Seleção por **códigos marcados** ou **todos os filtrados**; limite **500** por vez (mensagem pedindo para refinar).
- Transação única (tudo ou nada), `FOR UPDATE` na releitura, análise refeita dentro da transação.
- Auditoria campo a campo por registro depois do commit + resumo no log do desktop por campo.
- Permissão da tela (1012.01) + permissões de cada campo.
- Outra referência, mais completa: Alteração dinâmica de produtos (`services/vendas/produto_alteracao/`: catálogo, análise, gravação; permissão do desktop 363).

---

## 3. Revisão do banco

### 3.1 `engepad_financeiro.ct_receb`

| Item | Situação | Proposta |
|---|---|---|
| Chave primária | `CODIGO` auto-incremento (mais um índice redundante `IDX_CODIGO`) | nada |
| Chaves estrangeiras | `FILIAL → empresas`, `TIPO_RECEBIMENTO → tip_rece` (sem `ON DELETE`: restringe); outras só em colunas fora desta tela (parcela de contrato, repasse, moeda, sucata, responsável financeiro) | nada; não criar FK em plano/centro/vendedor/projeto (desktop grava 0) |
| Índices dos filtros e campos | existem: `TIPO_RECEBIMENTO`, `CENTRO_CUSTO`, `DEPART`, `VENDEDOR`, `CLIENTE`, `ID_PROJETO`, `ID_ATIVIDADE`, `VENCIMENTO`, `DATA_LANCAMENTO`, `DATA_PGTO`, `FILIAL`, `NUM_BLOQUETO`, `AGRUP_DESTINO`, `CONTA_DESCONTO`, `CHAVE_MVTO` | nenhum índice novo |
| Gatilhos | `log_inclusao/alteracao/exclusao_ct_receb`: 1 linha na `log` do desktop por título alterado | contar com isso no volume (500 títulos = 500 linhas) |
| Colunas `NOT NULL` | `VENCIMENTO`, `CENTRO_CUSTO`, `DEPART`, `TIPO_RECEBIMENTO` `NOT NULL DEFAULT 0`; `VENDEDOR`, `ID_PROJETO`, `ID_ATIVIDADE` aceitam nulo | "limpar" centro de custo grava 0 (como o desktop); projeto/atividade gravam `NULL` (como a edição da web) |

**Títulos (7.255 no total):** 480 em aberto, 6.775 baixados (255 com pagamento parcial), 5.959 vindos de nota (`CHAVE_MVTO > 0`), 226 agrupados em outro (`AGRUP_DESTINO > 0`), 26 gerados por agrupamento, 331 com bloqueto, 335 em remessa (`EM_REMESSA = 'S'`), 227 com acréscimo, 17 de parcela de contrato, 0 descontados, 0 em cartório/caução/protesto, 0 de repasse, 0 com boleto por API.

**Dos 480 em aberto:** **474 vêm de nota** (99%), 37 estão agrupados em outro título, 0 com bloqueto/remessa, 0 descontados, 0 com acréscimo, 7 sem vencimento (`0000-00-00`), 179 com "data atualizada" preenchida.

**Vínculos dos campos alteráveis:**

| Coluna | Preenchidos | Zerados (0) | Nulos | Órfãos | Observação |
|---|---|---|---|---|---|
| `TIPO_RECEBIMENTO` → `tip_rece` | 7.255 | 0 | 0 | 0 | 51 tipos, todos ativos; FK existente |
| `CENTRO_CUSTO` (plano) → `plano_financeiro` | 7.255 | 0 | 0 | **1** | 203 planos, 200 ativos, 176 operacionais; nenhum título em plano não operacional/inativo |
| `DEPART` (centro) → `centro_custo` | 6.904 | 351 | 0 | **1** | 80 centros, todos ativos |
| `VENDEDOR` → `cad_vend` | 7.255 | 0 | 0 | 0 | |
| `ID_PROJETO` → `projeto` | 5.233 | 1.767 | 255 | **7** | |
| `ID_ATIVIDADE` → `projeto_atividades` | 0 | 7.000 | 255 | 0 | nenhuma atividade de outro projeto |
| `CLIENTE` → `cad_clie` | — | — | — | 0 | (filtro) |
| `FILIAL` → `empresas` | — | — | — | 0 | FK |

Órfãos (regra da equipe: o vínculo órfão vira `NULL`, sem excluir o título): 1 em `CENTRO_CUSTO`, 1 em `DEPART` (ambas `NOT NULL`: exigiria alterar a coluna de uma tabela central do desktop) e 7 em `ID_PROJETO` (já aceita nulo). Ver decisão 17.

### 3.2 `engepad_financeiro.ct_rateio`

`PRIMARY (ID)`, índices `IDX_CT_RATEIO_RECEBER_ID` e `IDX_CT_RATEIO_PAGAR_ID`; 1.451 linhas, **nenhuma de título a receber** na engepad. Sem mudança.

### 3.3 Tabelas de apoio

`tip_rece` (`CONTA → ct_mvto.BANCO` e `CEDENTE` usados na conferência do nosso número; `ATIVO`), `plano_financeiro` (`TIPO`, `ATIVO`, `RECEITA_DESPESA`), `centro_custo` (`ATIVO`), `cad_vend`, `projeto`/`projeto_atividades`: só leitura. Sem mudança de estrutura.

### 3.4 Front × API

Não há front nem API do recurso. Na proposta, o corpo segue o da alteração de clientes: `{ selecao: { codigos } | { filtros }, alteracoes: { tipo_recebimento, plano_financeiro, centro_custo, vendedor, projeto: { id_projeto, id_atividade }, vencimento: { modo: 'dias'|'meses'|'data', valor } } }`, com os mesmos nomes de campo da edição (`EDITAVEIS` de `contas_receber.js`).

**Nenhuma mudança de estrutura no banco é necessária.** Script só se aprovadas as decisões 2 (nomes das permissões) e 17 (órfãos).

---

## 4. Proposta de decisões (recomendada em negrito)

1. **Onde fica na web.**
   a) **Ação em lote na listagem de Contas a receber: botão "Alterar (n)" ao lado de "Baixar" e "Remover", agindo nos títulos marcados ou em "todos os filtrados", e item "Alteração dinâmica" no menu Financeiro que abre a listagem com o painel da alteração.** Reaproveita os filtros, o filtro avançado, as colunas e a visibilidade que já existem (todos os filtros do desktop estão lá ou no filtro avançado).
   b) Tela própria (`financial/receipts_bulk`) como Clientes, com listagem duplicada.
   Recomendada: **a**.
2. **Permissão.** Usar a **153.01 do desktop** (Aba Financeiro > Recebimentos > 153 - Efetuar Alteração Dinâmica); **não reservar a 1039**. Corrigir os nomes trocados de 152/153 no `PERMISSOES.xml` e em `permissoes_funcoes.ITEM_NOME` (153 = "Efetuar alteração dinâmica de recebimentos", 152 = "Alterar tipos de pagamento"); só o nome muda, o número de linhas do XML continua o mesmo (o desktop não regera o catálogo). Recomendada: **153.01 + corrigir os nomes (script pequeno + XML)**.
3. **Permissões de campo.** a) **Além da 153.01, aplicar as mesmas travas da edição: 141.03 (vencimento), 141.04 (plano) e 141.05 (tipo) em títulos de faturamento; sem exigir a 102.03.** b) Exigir também a 102.03. Recomendada: **a** (o desktop só pede a 153).
4. **Campos alteráveis.** **Os seis do desktop: tipo de recebimento, plano financeiro, centro de custo, vendedor, projeto/atividade e vencimento (adiar/adiantar em dias ou meses), mais vencimento em data fixa e a opção "limpar" para centro de custo e projeto** (barrada quando a empresa tem centro de custo obrigatório). Histórico, competência, provisão e empresa ficam fora (outra etapa, se pedirem).
5. **Acréscimo (defeito D1).** **Não tocar no acréscimo** (o desktop zera); avisar a equipe do defeito no desktop.
6. **Quais títulos entram.** **Só em aberto (sem valor recebido e sem data de recebimento; parcial também fica fora, como no desktop), das empresas liberadas e visíveis pela regra da tela (102.14/102.39/141.07/154.01). Ficam fora e aparecem como "ignorados" na prévia, com o motivo: agrupado em outro título, de repasse de projeto e baixado.** A situação é conferida de novo dentro da transação (defeito D2).
7. **Vendedor em título de faturamento (474 dos 480 em aberto).**
   a) **Fixo, como na edição da web (o vendedor vem da nota e da comissão).**
   b) Liberar com uma função nova da 153 (ex.: 153.02 "Alterar vendedor de títulos de faturamento"), como faz o desktop hoje.
   Recomendada: **a**, com a pergunta em aberto abaixo.
8. **Título enviado ao banco (bloqueto, em remessa ou boleto por API — defeito D4).** **Tipo de recebimento e vencimento não mudam (o boleto já está no banco; mudar exige instrução de alteração na cobrança); plano, centro de custo, vendedor e projeto mudam.** A conferência de nosso número no novo banco/cedente vale só para os marcados (D5).
9. **Título descontado.** **Mesmas travas da edição: tipo, plano e vendedor não mudam;** centro de custo, projeto e vencimento mudam.
10. **Cartório, caução, protesto, perdido, parcela de contrato.** **Sem trava extra; aparecem com selo na prévia.**
11. **Título com rateio (D7).** **Plano, centro de custo e projeto não mudam nos títulos com rateio (ignorados na prévia com "ajuste pelo Ratear"); os demais campos mudam.**
12. **Vencimento.** **Dias ou meses (meses: 31/01 + 1 = último dia de fevereiro) ou data fixa; título sem vencimento é ignorado (D9); aviso (sem bloquear) quando o novo vencimento fica antes de hoje; bloqueio quando fica antes da data de lançamento. "Data atualizada", juros e multa atualizados não são mexidos** (como a edição).
13. **Validação dos códigos (422 com a lista):** **tipo de recebimento ativo; plano financeiro operacional e ativo; centro de custo e vendedor existentes e ativos; atividade do mesmo projeto; projeto só quando o módulo Projeto está liberado (`utils/modulos_cliente.js`).**
14. **Fluxo.** **Prévia obrigatória ("de → para" por título, ignorados com motivo, totais por campo, valor total) e efetivação em transação única, tudo ou nada; limite de 500 títulos por vez (mensagem pedindo para refinar os filtros); seleção pelos marcados ou por todos os filtrados.** Mesmo molde de `cliente_alteracao.js`.
15. **Log.** **Auditoria campo a campo por título (`utils/auditoria.js`, rótulos da tela, aparece no Histórico do título e em Parâmetros > Log de usuário) e uma linha de resumo no log do desktop como ele grava ("CONTAS A RECEBER ALTERAÇÃO DINÂMICA (SAX WEB) CODIGOS=..."); o gatilho do banco continua gravando a sua linha por título.**
16. **Parâmetros.** O desktop não lê parâmetros nesta rotina. **Nada novo no catálogo**; a regra "centro de custo obrigatório" da empresa (já catalogada) vale para o "limpar".
17. **Órfãos (1 plano, 1 centro de custo, 7 projetos na engepad).**
   a) **Não alterar o banco nesta tarefa; na prévia, o valor atual órfão aparece como "código N (não encontrado)" e é substituído normalmente quando o campo for alterado.**
   b) Script que põe `NULL` em `ID_PROJETO` órfão (a coluna aceita nulo) e deixa `CENTRO_CUSTO`/`DEPART` como estão (exigiria alterar coluna `NOT NULL` usada pelo desktop).
   Recomendada: **a**.
18. **Contas a pagar (152).** **Fica para outra tarefa**; a API nasce com a estrutura pronta para o tipo "P" (mesmo form no desktop).
19. **Exportação, filtro avançado, colunas.** **Nada novo: são os da listagem de Contas a receber** (a alteração usa os filtros e a ordem atuais quando a escolha é "todos os filtrados").
20. **Celular.** **O painel da alteração abre em tela cheia no celular, com os campos em uma coluna e a prévia em cartões.**

### Perguntas em aberto

- P1. Na prática, a alteração dinâmica é usada para **trocar o vendedor da carteira** em títulos vindos de nota? Se sim, a decisão 7 passa a ser **b** (função nova 153.02) e é preciso definir se a comissão (`comis_pgto`/`LIBER_COMIS`) acompanha o vendedor novo.
- P2. Os 3 usuários com 153.01 na engepad usam a rotina hoje? A tabela `log` da engepad não tem nenhuma linha "CONTAS A RECEBER ALTERAÇÃO DINÂMICA" — vale conferir em um cliente que use (sem acessar o 241 nesta etapa).

---

## 5. Etapas propostas

1. **API** (`controllers/financeiro/contas_receber_alteracao.js` + rotas em `routes/financeiro/contas_receber.js`, antes de `/:id`): `POST /contas_receber/alteracao_dinamica/previa` e `POST /contas_receber/alteracao_dinamica`; seleção por códigos ou pelos filtros da listagem (mesma montagem de `index`, extraída para uma função comum); travas reaproveitando `travasDeEdicao`/`validar`; 403 com caminho da 153.01; 409/422 com a lista; testes em `test/financeiro/`.
2. **Permissão:** grupo 153 em `permissoes_grupos()` (`app/Helpers/Permission_helper.php`); se aprovada a decisão 2, script `script_permissao_153_nome.sql` (só `ITEM_NOME`) + `PERMISSOES.xml` no `../newsax`.
3. **Front:** botão "Alterar (n)" na listagem (`bloqueio_permissao('153.01')` sem a permissão), painel/modal com os campos (buscas de `helpers/buscas/financeiro.js`, colaborador e tipo de recebimento), prévia e resultado com `api_requisicao` + `avisarErroApi`; item "Alteração dinâmica" no menu Financeiro.
4. **Demo e testes:** títulos de exemplo no `api/demo/gerar_dados.js` (de nota, com bloqueto, descontado, agrupado, sem vencimento); `tests/telas`; `sh tools/conferir_sintaxe.sh`.
5. **Entrega:** post da wiki (revisão do post de Contas a receber, seção "Alteração dinâmica", com prints do demo), artefato "Refatoração SAX Web" e decisão em `saxweb-ia/decisoes/financeiro/contas_receber.md`.
