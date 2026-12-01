# Conciliação bancária: aba "Saldos" (levantamento e proposta)

Data: 13/11/2026. Situação: **aprovada e implementada (etapas 1 a 4) em 13/11/2026**; ver "Implementação" no fim.

Pedido: "É possível criar uma aba na tela de conciliação bancária verificando pelo OpenFinance e comparando o saldo do sistema e saldo do banco dia a dia e mostrar as diferenças localizadas?"

Resposta curta: **sim**, com uma ressalva. A TecnoSpeed devolve **só o saldo atual** da conta, sem saldo por dia nem por transação. O saldo do banco de cada dia é **reconstruído**: parte-se de um saldo conhecido (do Open Finance, do OFX ou digitado) e somam-se ou subtraem-se as transações do extrato, dia a dia.

---

## 1. Saldo do banco

### 1.1 O que a TecnoSpeed devolve

**Fonte:** a especificação OpenAPI oficial da API Pagamento Bancário (`https://docs.pagamentobancario.com.br/api.json`, Swagger 2.0, baixada em 13/11/2026). O portal `docs.tecnospeed.com.br` não respondeu (tempo esgotado).

| Rota | Traz saldo? | Observação |
|---|---|---|
| `GET /api/v1/balance/openfinance/realtime?accountHash=` ("Consultar Saldo OpenFinance") | **Sim, só o atual** | Resposta: `balance` (número, "saldo disponível atual"), `currencyCode`, `updateDateTime` (quando a TecnoSpeed consultou o banco) e `nextUpdate`. O saldo é atualizado **no máximo a cada 6 horas**: antes de `nextUpdate`, a rota devolve o último saldo lido. Não pede protocolo. |
| `GET /api/v1/statement/transactions/openfinance` (usada hoje na sincronização) | **Não** | Cada transação traz: `transactionId`, `transactionType` (credit/debit), `amount` (texto, sempre positivo), `date`, `description`, `name`, `category`, `code`, `operationType`, **`status` (POSTED ou PENDING)**, `payment*`, `participantPayer`, `participantReceiver`, `referenceNumber`, `statementUniqueId`, `accountHash`, `statementType`, além de campos de cartão. Não há campo de saldo, nem por transação nem por dia. A paginação vem em `meta.credit` e `meta.debit` (`totalPages`, `hasNext`) e também por `cursor`. |
| `GET /api/v1/statement/openfinance/{uniqueId}[/paginated]` (protocolo) | **Não** | Mesmos campos de transação. |
| `GET /api/v1/statement` e `/statement/parser/{uniqueId}` | `balanceFinal` | Só no extrato **por arquivo/CNAB** (outro produto), não no Open Finance. |

A página comercial da TecnoSpeed mostra um JSON com `saldo` em cada transação. Isso é material de venda, não a API real.

**Chamada real:** não foi feita. O `.env` da API local não tem `OPEN_FINANCE_URL`, `OPEN_FINANCE_CNPJSH` nem `OPEN_FINANCE_TOKENSH`, nem com o prefixo `EMPRESA_<PREFIXO>_`. Na engepad local nenhuma conta tem `OPEN_FINANCE = 1` nem `OPENFINANCE_HASH`. Por isso a conclusão vem só da especificação. O token antigo que ficou no histórico do git **não** foi usado.

Conclusão: com o Open Finance, o saldo por dia vem de duas coisas:

- **um ponto de partida:** o `balance` da rota de saldo, lido logo depois de cada sincronização, com a data e hora;
- **a soma das transações:** contando para trás a partir desse ponto.

### 1.2 O que o OFX guarda hoje

- **SAX Web:** `services/financeiro/conciliacao/ofx.js` lê `<LEDGERBAL><BALAMT>` e `<DTASOF>`. `extrato.gravar()` grava esse valor em `cad_extratobanco_tabela.SALDO_BANCO` e `DATA_SALDO` (colunas do `script_conciliacao_bancaria.sql`).
  - `AVAILBAL` (saldo disponível) **não** é lido e se perde.
  - O saldo do arquivo também se perde quando o OFX não traz linha nova: o cabeçalho só é criado se houver linha nova. Reimportar o mesmo período com o saldo mais recente não guarda nada.
- **Open Finance (SAX Web):** `sincronizarConta()` chama `extrato.gravar()` sem `saldo`. Hoje `SALDO_BANCO` fica nulo em toda sincronização.
- **Desktop:** `ofxreader.pas` lê `<LEDGER>`/`<BALAMT>` em `FinalBalance`, mas ninguém usa esse valor (só aparece no próprio `ofxreader.pas`). Os extratos importados pelo desktop ficam sem saldo (`ORIGEM` nulo).
- **Bancos:**
  - engepad local: **nenhum** extrato importado (`cad_extratobanco_tabela` e `_linhas` vazias);
  - demo: 3 extratos, e só o do OFX do SAX Web tem `SALDO_BANCO`.
- **Uso atual:** a barra de saldos da aba Extrato (`listagem.saldos()`) já compara "saldo do banco no último extrato com saldo até o fim do período" com "conciliado no SAX até essa data". É o embrião da aba nova.

### 1.3 Alternativas para o saldo do banco por dia

| | Alternativa | Prós | Contras |
|---|---|---|---|
| A | Só o `balance` da TecnoSpeed | Oficial | É só o saldo de hoje e não dá o histórico |
| B | Ponto de partida + transações do extrato (OFX e Open Finance) | Dá o saldo de todos os dias que têm extrato e usa o que já é importado | Depende de o extrato não ter buracos. Transação `PENDING` pode mudar. O ponto de partida pode ter hora no meio do dia |
| C | Saldo digitado pelo usuário (inicial ou de conferência) | Resolve conta sem Open Finance e sem OFX com saldo | Depende de digitação |
| D | Guardar o saldo do banco por dia num histórico (cada OFX, cada leitura do Open Finance, cada valor digitado) | Vários pontos de partida conferem uns aos outros: o saldo calculado pelas transações bate com o informado? Se não bate, é um buraco no extrato | Precisa de tabela nova |

**Recomendação: B + C + D.**

- Guardar todo saldo informado num histórico (tabela nova, seção 5):
  - OFX: `LEDGERBAL` e também `AVAILBAL`;
  - Open Finance: `balance` lido logo depois de cada sincronização;
  - valor digitado.
- Calcular o saldo de cada dia a partir do ponto de partida mais próximo, somando ou subtraindo as transações.
- Quando há dois pontos de partida e a soma das transações entre eles não fecha, o dia fica marcado como **"extrato incompleto"**: falta transação ou há duplicidade entre eles.

Regras do cálculo:

- `saldo_fim(d) = saldo_ref − Σ transações com data em (d, data_ref]`, para trás. Para frente vale o mesmo com o sinal invertido.
- **Ponto de partida do Open Finance:** `balance` é o saldo **disponível** num momento do dia (`updateDateTime`).
  - O dia de referência é o anterior: `saldo_fim(D−1) = balance − Σ transações POSTED do dia D já lidas na mesma sincronização`.
  - O saldo do próprio dia D só fecha na sincronização seguinte.
- **OFX:** `LEDGERBAL` com `DTASOF` vale como saldo no fim de `DTASOF`. Alguns bancos mandam com data e hora; nesse caso vale a mesma regra do Open Finance.
- **Transações `PENDING`** ficam fora do saldo do banco. Hoje são importadas como qualquer outra; ver a decisão 4.
- **Linhas ignoradas** (`IGNORADA = 'S'`) **continuam** no saldo do banco, porque o dinheiro passou. Aparecem como causa da diferença.

---

## 2. Saldo do sistema

### 2.1 Tabelas e campos

- `${P}_financeiro.mv_conta`: um lançamento por linha. Campos:
  - `CONTA` → `ct_mvto.CODIGO`;
  - `DATA_MVTO`;
  - `CREDITO_DEBITO` C/D;
  - `VALOR` (sempre positivo);
  - `CONCILIADO` S/N;
  - `DATA_CONCILIACAO` (`NOT NULL`, `'0000-00-00'` quando não conciliado).
- **Sem coluna de cancelado nem de estornado.** O estorno **apaga** o lançamento:
  - desktop: `estornarPagamento`/`estornarRecebimento`;
  - SAX Web: `baixa.estornar()` → `conta.excluir()`, que acerta os saldos e devolve a linha do extrato para pendente.
  - Consequência: o saldo de um dia passado **muda** quando um lançamento antigo é excluído. Não existe fotografia do dia.
- **Transferência entre contas:** são dois lançamentos (D numa conta, C na outra). Não precisa de tratamento especial, porque cada conta é calculada sozinha.
- `ct_mvto.SALDO_SISTEMA` / `SALDO_CONCILIADO` são **totais acumulados, sem data**. Não servem para o saldo por dia.
- `saldos_fech` (saldo por fechamento contábil) existe, mas está **vazia** na engepad e não é usada pela conciliação.

### 2.2 Fórmulas propostas (as mesmas do Fluxo de caixa: `services/financeiro/fluxo_caixa.js`)

- **Saldo conciliado no fim do dia d:**
  `Σ (C − D) de mv_conta WHERE CONTA = :c AND CONCILIADO = 'S' AND DATA_CONCILIACAO > '1900-01-01' AND DATA_CONCILIACAO <= d`
- **Saldo lançado no fim do dia d:**
  `Σ (C − D) de mv_conta WHERE CONTA = :c AND DATA_MVTO <= d` (todos os lançamentos, conciliados ou não).
- **A conciliar:** lançado − conciliado.
- **Cálculo eficiente:**
  - um `SUM` até a véspera do período;
  - um `GROUP BY` por dia dentro do período (índices `CONTA`, `DATA_MVTO` e `DATA_CONCILIACAO` já existem);
  - o acumulado é feito no Node.

**Por que comparar o banco com o *conciliado*:** a `DATA_CONCILIACAO` funciona, na prática, como a data no banco.

- **Na conciliação pelo extrato do SAX Web:** a data gravada é a da linha do banco (`conciliar(t, mv.id, l.data)`).
- **Na engepad** (contas 2, 3, 4, 9, 11, 16 e 17, cerca de 49.500 lançamentos conciliados):
  - 0,2% das datas de conciliação caem em fim de semana, contra 1,6% das `DATA_MVTO`;
  - em cerca de 28 mil casos a conciliação é **anterior** ao lançamento, ou seja, o lançamento foi digitado depois de o dinheiro passar no banco.
- **Consequência para a comparação:**
  - comparar o banco com o **lançado** mistura "ainda não conciliado" com "diferença de verdade";
  - comparar com o **conciliado** mostra o que de fato diverge.
  - O lançado entra como coluna informativa.

### 2.3 Como o desktop faz

- `FuncoesFinanceiro.pas` `Recalcular_Saldos`: grava em `SALDO_SISTEMA` a soma de C − D de todos os lançamentos e em `SALDO_CONCILIADO` a mesma soma só com `CONCILIADO = 'S'`. Não usa data.
- `DADOS.pas` `TCAD.Saldo_Conta`: acerta os saldos **por incremento** (`SALDO_X = SALDO_X ± valor`) a cada baixa, exclusão, conciliação e desconciliação. É daí que vem a divergência: qualquer caminho que mexe em `mv_conta` sem chamar `Saldo_Conta` deixa o total errado.
- `MOVCONTAS.pas` (Movimento de contas, "Calcular saldo"):
  - **saldo anterior:** `Σ (C − D)` com `DATA_CONCILIACAO < início da conciliação` **e** `DATA_MVTO < início do lançamento`, filtrado pelo rádio Conciliado / Não conciliado / Todos;
  - **depois:** saldo acumulado linha a linha, em ordem de data (`SALDO_MOVIMENTO`). Como os não conciliados têm `DATA_CONCILIACAO = '0000-00-00'`, também entram no "anterior".
- `SaldoContas.pas` e `RELCONTAS.pas` mostram `SALDO_SISTEMA`, `SALDO_CONCILIADO` e a pendência (`sistema − conciliado`), sem data.
- **Suspeita de erro no desktop** (`uConsultaConciliacaoExtrato.pas`, linha 919, lançamento de tarifas pela conciliação de extrato): chama `CAD.Saldo_Conta(Movimento.FieldByName('cad_extratobanco_id').AsInteger, ...)`, passando o **código do extrato** como se fosse a conta.
  - O `SALDO_SISTEMA` acertado é o da conta cujo código é igual ao do extrato.
  - O lançamento nasce conciliado (`DATA_CONCILIACAO` preenchida) sem acertar o `SALDO_CONCILIADO`.
  - Não foi testado, só lido. Fica registrado para o desktop.

### 2.4 SALDO e SALDO_CONCILIADO gravados × recalculados (engepad local, 13/11/2026)

- **`SALDO_SISTEMA`:** bate com a soma em **todas** as 23 contas.
- **`SALDO_CONCILIADO`:** diverge em 4 contas. Em todas, o gravado é **maior** que a soma.

| Conta | Gravado | Soma dos conciliados | Diferença | Causa provável |
|---|---|---|---|---|
| 2 | 706.131,97 | 684.912,69 | +21.219,28 | **Exata:** 3 débitos de 06/10/2026 (mv_conta 64412, 64413 e 64414 = 249,89 + 310,19 + 20.659,20), baixas de contas a pagar já marcadas como conciliadas sem reduzir o `SALDO_CONCILIADO` |
| 9 | -34.965,67 | -35.004,67 | +39,00 | **Exata:** débito de 39,00 de 06/10/2026 (mv_conta 64419, pagamento 59242), mesma situação |
| 11 | 326.209,29 | 321.009,45 | +5.199,84 | **Exata:** débitos de 06/10/2026 (mv_conta 64415 + 64421 = 4.179,84 + 1.020,00), mesma situação |
| 16 | 643.006,93 | 422.876,06 | +220.130,87 | **A maior parte:** o mesmo lote de 06/10/2026 (28 débitos conciliados, R$ 266.793,13, e créditos no mesmo dia). O valor não fecha exatamente e precisa ser conferido lançamento a lançamento |

Contexto:

- O lote de 06/10/2026 é o último dia de movimento da cópia da base.
- Os lançamentos são de baixas de contas a pagar (`contas_mvtos` → `ct_pagar` 51252, 59229, 59231, 59242...) gravadas já conciliadas. A rotina que gravou não passou por `Saldo_Conta(..., 'C', ...)`.
- `BaixarPagamento` do desktop com `Concilia = True` acerta o saldo; a rotina foi outra: baixa em lote, retorno de pagamento ou SAX Web antigo, **a identificar**.
- O recálculo dessas contas continua dependendo de aprovação à parte. Ferramentas que já existem:
  - `scripts/recalcular_saldo_conciliado.js`, que só lista sem `--aplicar`;
  - a rota de Recálculos (permissão 131.01, "Recalcular saldos das contas movimento"), que recalcula os dois saldos como o `Recalcular_Saldos` do desktop.

**Achado lateral:** `controllers/financeiro/contas_movimento.js` `getSaldosAgrupados()` (listagem de Contas movimento) monta o "saldo conciliado" misturando critérios:

- **saldo anterior:** conciliados com `data_conciliacao < véspera do início`, o que deixa de fora a própria véspera;
- **movimento do período:** **todos** os lançamentos por `DATA_MVTO`.

O resultado não é nem o conciliado nem o lançado. A aba nova deve usar as fórmulas de 2.2. A correção da listagem fica como pendência separada.

---

## 3. Diferenças localizadas

### 3.1 Como casar extrato × sistema

- **O que já existe:**
  - a ligação da conciliação: `cad_extratobanco_linhas.MV_CONTA_ID`, com um ou mais `mv_conta` separados por vírgula ou ponto e vírgula;
  - a sugestão (`sugestao.js`): mesma entrada/saída, **valor exato** e **até 3 dias** = "Sugerida"; até 10% ou valor exato com até 30 dias = "Revisar".
- **O que a aba nova faz:** reaproveita essa ligação e a sugestão, sem regra nova de casamento.
- **Por dia, a diferença é:** `Δ(d) = saldo_banco(d) − saldo_conciliado(d)`.
- **Mudança do dia:** `Δ(d) − Δ(d−1)` é explicada pelas causas daquele dia. O "clique no dia" lista as causas cuja soma fecha essa mudança. O que sobra aparece como "não explicado".

### 3.2 Categorias de diferença

| # | Categoria | Como identificar | Efeito | Atalho |
|---|---|---|---|---|
| 1 | **No banco e não no sistema** | Linha do extrato do dia não conciliada e sem sugestão | Banco − sistema | Aba Extrato filtrada no dia, situação "Sem par" (lançar, baixar título, regra) |
| 2 | **Sugerida, ainda não confirmada** | Linha do dia com sugestão (S ou V) não confirmada | Some ao confirmar | Aba Extrato, situação "Sugeridas"/"Revisar" |
| 3 | **No sistema e não no banco** | `mv_conta` não conciliado do dia (por `DATA_MVTO`) sem linha de extrato em ±3 dias | Só aparece na coluna "lançado"; não mexe na diferença com o conciliado | Aba Lançamentos ("Não conciliados", no dia): cheque não compensado, lançamento em duplicidade ou na conta errada |
| 4 | **Conciliado sem extrato** | `mv_conta` conciliado no dia (`DATA_CONCILIACAO = d`) sem linha de extrato ligada | Sistema − banco, quando o extrato do dia existe | Aba Lançamentos ("Conciliados", no dia): conciliado à mão no desktop ou em data errada |
| 5 | **Valor diferente** | Linha conciliada cuja soma dos `mv_conta` ligados ≠ valor da linha, ou sugestão "Revisar" por valor | A diferença de valor | Detalhe da linha |
| 6 | **Data trocada** | Linha conciliada com `DATA_CONCILIACAO ≠ data da linha`, ou par exato em outro dia (±3) | Diferença temporária: some nos dias seguintes | Detalhe da linha / desconciliar e conciliar de novo na data do banco (120.07 / 120.06 / 120.10) |
| 7 | **Linha ignorada** | `IGNORADA = 'S'` no dia | Banco − sistema, de propósito | Aba Extrato, situação "Ignoradas" |
| 8 | **Pendente no banco** | Transação Open Finance `PENDING` (se a decisão 4 guardar a situação) | Informativo | — |
| 9 | **Extrato incompleto** | Dia sem extrato importado, ou dois saldos informados que não fecham com as transações entre eles | O saldo do banco do dia fica "estimado" ou "sem dado" | Sincronizar / importar OFX |
| 10 | **Diferença anterior ao período** | Δ já existe no primeiro dia e não muda | Constante | Aumentar o período ou conferir o saldo informado |

---

## 4. Tela: aba "Saldos" em Financeiro > Conciliação bancária

Terceira aba ao lado de "Extrato do banco" e "Lançamentos da conta" (`app/Views/financial/conciliations/index.php`, `public/dist/js/financial/conciliations/index.js` + `utils/saldos.js` novo).

- **Filtros** (os mesmos da tela; `.tela-filtros`, guardados em `sessionStorage`):
  - Conta (obrigatória, uma por vez);
  - De / Até (padrão: últimos 30 dias);
  - "Só dias com diferença" (seletor segmentado: Todos / Com diferença);
  - Comparar com: Conciliado (padrão) / Lançado.
- **Cartões de resumo no topo:**
  - saldo do banco informado mais recente (origem e data/hora);
  - saldo conciliado na mesma data;
  - diferença;
  - dias com diferença no período;
  - o aviso "SALDO_CONCILIADO gravado diverge da soma", que já existe em `saldos()`, com botão "Recalcular saldos" (131.01, rota de Recálculos que já existe).
- **Grid** (`grid-padrao`, uma linha por dia, os mais recentes primeiro):
  - colunas: Data, Entradas do banco, Saídas do banco, Saldo do banco (com selo "informado" / "calculado" / "estimado" / "sem extrato"), Entradas e Saídas conciliadas, Saldo conciliado, Diferença (destacada se ≠ 0), Mudança da diferença no dia, Lançado no sistema, A conciliar, Pendências (quantidade por categoria em selos);
  - mesmo padrão das demais: caixa de seleção na 1ª coluna, "Colunas" com catálogo `COLUNAS` na API (tela `conciliacao_saldos` em `grid_preferencia.js`) e textos com `IDIOMA_DATATABLE`;
  - **filtro avançado: dispensado.** A grid é calculada por dia, não é uma listagem de registros. Os filtros da barra bastam. Ver a decisão 11.
- **Prévia do dia** (`criarPainelDetalhe`, clique na linha):
  - a conta do dia (saldo inicial do banco, + entradas, − saídas, = saldo final) ao lado da conta do sistema;
  - as causas agrupadas por categoria (seção 3.2), cada uma com a soma e as linhas ou lançamentos;
  - atalhos que trocam para a aba Extrato ou Lançamentos já filtrada no dia e na situação: "Conciliar na aba Extrato" e "Ver lançamentos do dia";
  - ↑/↓ percorre os dias e Esc fecha (`ligarPreviaGrid`).
- **Exportação** (menu "Exportar" do cabeçalho, que já existe; `Conciliations::exportar/saldos`):
  - XLSX/CSV com as colunas escolhidas;
  - PDF (`relatorio_pdf.php`) com a conta, o período, os totais e os dias com diferença;
  - acima de 1.000 linhas vai para segundo plano pelo `abrirExportacao` (raro: 1 linha por dia).
- **Saldo informado à mão:** botão "Informar saldo do banco" (data, valor e tipo contábil/disponível).
  - Grava no histórico da seção 5 com auditoria (`auditoria.registrar`) e entra no "Histórico de alterações" (065.01).
- **No celular:** filtros em duas colunas, cada dia vira cartão (data, saldo do banco, conciliado, diferença em destaque) e a prévia abre em tela cheia.
- **Ajuda:** atualizar o post `saxweb-conciliacao-bancaria` (seção "Saldos", prints no demo com dias com e sem diferença).

### 4.1 Permissões (sem código novo)

| Ação | Permissão | Observação |
|---|---|---|
| Ver a aba | **120.01** Consultar | Já protege a tela |
| Exportar | **120.05** Relatórios | Já usado no menu Exportar |
| Informar saldo do banco à mão | **120.02** Novo | Mesma natureza de "importar extrato" |
| Excluir saldo informado à mão | **120.04** Excluir | Só o informado à mão; o do OFX ou do Open Finance não é excluído |
| Buscar o saldo atual no Open Finance agora | **120.02** Novo | O mesmo botão "Sincronizar" já usa 120.02 |
| Atalhos para conciliar / desconciliar / mudar a data | 120.06 / 120.07 / 120.10 | Já conferidos nas abas de destino |
| Recalcular `SALDO_CONCILIADO` | **131.01** | Item do desktop "Recalcular saldos das contas movimento" |

- **122.03** (Contas movimento > Alterar) continua sendo o das regras de texto. Não entra na aba.
- **Não precisa de função nova** no item 120. O `PERMISSOES.xml` do desktop tem 13 funções no 120 e todas já são usadas pela web.

### 4.2 Visibilidade por empresa (filial)

- **Contas:** só as que o usuário já pode conciliar (`conciliacao/acesso.js`, `contasAcesso.condicaoCompleta`): empresas liberadas em `usuario_filial` e contas liberadas ao colaborador. Conta de outra empresa responde 404.
- **Consultas internas:** os saldos e as causas trabalham só sobre a conta escolhida, então não precisam de filtro de filial adicional.
- **Atalhos para títulos:** seguem a regra que já existe nas abas.

---

## 5. Banco de dados

### 5.1 Tabela nova proposta: histórico de saldos informados pelo banco

`${DB_PREFIX}_publico.cad_extratobanco_saldo`, ao lado das tabelas do extrato. É só do SAX Web; o desktop não lê.

| Coluna | Tipo | Uso |
|---|---|---|
| `CODIGO` | int AI PK | |
| `CT_MOVTO_ID` | int NOT NULL | Conta (ct_mvto.CODIGO). Sem FK (bancos diferentes; o desktop grava 0). Validado na API |
| `DATA` | date NOT NULL | Dia a que o saldo se refere |
| `MOMENTO` | datetime NULL | Hora informada pelo banco (`updateDateTime` / `DTASOF` com hora) |
| `TIPO` | char(1) | `C` contábil (LEDGERBAL) · `D` disponível (AVAILBAL / `balance` do Open Finance) |
| `ORIGEM` | char(1) | `O` OFX · `F` Open Finance · `M` informado à mão |
| `SALDO` | decimal(18,2) | |
| `EXTRATO_ID` | int NULL | `cad_extratobanco_tabela.CODIGO` quando veio de arquivo |
| `USUARIO_ID` | int NULL | Quem importou ou digitou |
| `CRIADO_EM` | datetime | |

- **Índices:** `UNIQUE (CT_MOVTO_ID, DATA, TIPO, ORIGEM, MOMENTO)` (evita gravar a mesma leitura de novo) e `KEY (CT_MOVTO_ID, DATA)`.
- **Carga inicial:** copiar `cad_extratobanco_tabela.SALDO_BANCO / DATA_SALDO` (ORIGEM `O`, TIPO `C`). Na engepad não há nada a copiar; no demo, 1 registro.
- **Alteração em `ofx.js` / `extrato.js`:**
  - ler também `AVAILBAL`;
  - gravar o saldo mesmo quando o arquivo não tem linha nova.
- **Alteração em `sincronizarConta()`:** depois de gravar as transações, chamar `GET /balance/openfinance/realtime` e gravar (ORIGEM `F`, TIPO `D`). Se falhar, apenas avisar, sem tratar como erro da sincronização.
- **Simulado do demo:** acrescentar `saldo` em `demo/open_finance_simulado.json`, que hoje não tem.
- **Alternativa sem tabela nova:** usar só `cad_extratobanco_tabela.SALDO_BANCO` e criar um cabeçalho "sem linhas" para cada leitura do Open Finance.
  - Mistura cabeçalho de importação com leitura de saldo.
  - Não distingue saldo contábil de disponível.
  - Não serve para o saldo digitado.
  - Não recomendada.

### 5.2 Revisão das tabelas que a aba lê

| Tabela | Situação |
|---|---|
| `_financeiro.mv_conta` | PK `CODIGO`. Índices em `CONTA`, `DATA_MVTO`, `DATA_CONCILIACAO`, `CONCILIADO` e `VALOR` (separados). Para a aba, um índice composto `(CONTA, DATA_CONCILIACAO)` e `(CONTA, DATA_MVTO)` ajudaria nas contas grandes (conta 2: 27.865 lançamentos). É opcional: medir antes. Nenhum lançamento com `CONCILIADO = 'S'` sem data. Há 3 + 2 + 14 + 1 lançamentos "N" com data de conciliação preenchida (contas 2, 9, 11, 17): resto de desconciliação antiga. A soma usa `CONCILIADO`, então não afetam |
| `_financeiro.ct_mvto` | `SALDO_SISTEMA` ok. `SALDO_CONCILIADO` divergente em 4 contas (2.4). Nenhuma conta com Open Finance na engepad local |
| `_publico.cad_extratobanco_tabela` / `_linhas` | Estrutura do `script_conciliacao_bancaria.sql` aplicada (`uq_extrato_conta_chave`, `idx_extrato_conta_data`). Na engepad local estão vazias, então não há órfãos a medir. `MV_CONTA_ID` é texto (lista de códigos) e o casamento é feito na API, como já é hoje |
| `_financeiro.saldos_fech` | Vazia. Não entra |

### 5.3 Impacto no desktop

- **Tabela nova:** nenhum (o desktop não lê nem grava).
- **Colunas existentes:** nenhuma alteração.
- O desktop continua importando OFX **sem** guardar o saldo (`FinalBalance` é descartado). Para essas contas, o saldo vem do Open Finance, de um OFX importado pela web ou do valor digitado.
- Opcional, à parte: o desktop gravar `SALDO_BANCO`, e o erro do `Saldo_Conta` com o código do extrato (2.3).

---

## 6. Parâmetros do desktop

- Nenhum parâmetro do desktop (`ZCAD_PARA*` / `ZCAD_EMPR*`) trata de saldo nem de comparação com o extrato:
  - `SaldoContas.pas`, `RELCONTAS.pas`, `MOVCONTAS.pas` (cálculo de saldo), `ofxreader.pas` e `uProcessaArquivoExtratoBanco.pas` não leem nenhum;
  - `uConsultaConciliacaoExtrato.pas` lê só `ZCAD_EMPRFILIAL`.
- Os parâmetros da conciliação já catalogados (`parametros_catalogo.js`, assunto `conciliacao`: `LIBER_COMIS`, `TIPO_PGTO_COMIS`, `LIBERAR_COMIS_REPASSE`, `PAG_ACEITE`) agem na hora de conciliar e baixar, não no saldo. Não muda nada.
- As tolerâncias continuam fixas (±3 dias e valor exato; 10%), como decidido em 03/11/2026. **Não** se propõe parâmetro novo.

---

## 7. Decisões (com a recomendação)

1. **Saldo do banco por dia:** reconstruído a partir de saldos informados + transações (B + C + D)?
   - **Recomendo sim.** A TecnoSpeed não dá histórico.
2. **Histórico dos saldos informados em tabela nova** (`cad_extratobanco_saldo`, 5.1), com a cópia do que já está em `SALDO_BANCO`?
   - **Recomendo sim.**
3. **Ler o saldo do Open Finance** (`/balance/openfinance/realtime`) ao fim de cada sincronização, e também no botão "Buscar saldo agora" respeitando o `nextUpdate`?
   - **Recomendo sim**, depois de confirmar com a TecnoSpeed se a rota é cobrada (decisão 14).
4. **Transações `PENDING` do Open Finance:** hoje entram como normais.
   - **Recomendo:** gravar a situação na linha (coluna nova `SITUACAO_BANCO` em `_linhas`, só do SAX Web), deixar fora do saldo do banco e da sugestão até virarem `POSTED`, e retirar a linha se sumir do banco.
   - Alternativa mínima: não importar as `PENDING`.
5. **OFX: guardar também `AVAILBAL`** e o saldo mesmo sem linha nova?
   - **Recomendo sim.**
6. **Comparar o banco com o saldo conciliado** (por `DATA_CONCILIACAO`), com o lançado (por `DATA_MVTO`) como coluna e opção?
   - **Recomendo conciliado como padrão.**
7. **Saldo contábil × disponível:**
   - comparar com o **contábil** quando existir (OFX `LEDGERBAL`) e com o disponível (Open Finance) quando não houver outro;
   - mostrar a origem e o tipo em selo, porque bloqueios judiciais e cheques em compensação fazem os dois diferirem.
   - **Recomendo assim.**
8. **Categorias de diferença da seção 3.2**, reaproveitando a ligação e a sugestão que já existem, sem regra nova?
   - **Recomendo sim.**
9. **Permissões:** sem código novo (4.1).
   - Informar saldo à mão = 120.02 e excluir = 120.04.
   - Recalcular = 131.01.
   - **Recomendo sim.**
10. **Saldo informado à mão:**
    - permitir, com auditoria e histórico;
    - só o digitado pode ser excluído; os do banco ficam.
    - **Recomendo sim.**
11. **Filtro avançado e catálogo `CAMPOS`:** dispensar nesta aba, por ser uma grid calculada por dia e não uma listagem de registros. Manter "Colunas" e exportação.
    - **Recomendo dispensar.** Exceção ao CLAUDE.md, a aprovar.
12. **`SALDO_CONCILIADO` divergente das 4 contas:**
    - a aba mostra o aviso e o botão "Recalcular saldos" (131.01);
    - o recálculo na engepad continua sendo aprovação à parte, depois de identificar a rotina do lote de 06/10/2026.
    - **Recomendo assim.**
13. **Corrigir `getSaldosAgrupados()` de Contas movimento** (critérios misturados, 2.4) numa entrega separada?
    - **Recomendo sim, separado.**
14. **Custo e limite da rota de saldo:** confirmar com a TecnoSpeed se a consulta de saldo é cobrada (relatório de bilhetagem) e se tem limite além das 6 horas, antes de chamar a cada sincronização.
    - **Recomendo confirmar antes da etapa 2.**
15. **Desktop:**
    - registrar à parte o erro do `Saldo_Conta` com o código do extrato (`uConsultaConciliacaoExtrato.pas`, linha 919);
    - opcionalmente, o desktop gravar `SALDO_BANCO` ao importar OFX.
    - **Recomendo registrar e não mexer agora.**

### Estimativa por etapa

| Etapa | Conteúdo | Estimativa |
|---|---|---|
| 1 | API: `GET /conciliacao_bancaria/saldos` (saldo do banco reconstruído, conciliado e lançado por dia, causas por dia, catálogo `COLUNAS`), testes unitários do cálculo (buracos, dois pontos de partida, linha ignorada, data trocada) | 2,5 a 3 dias |
| 2 | Banco e captura: script `script_conciliacao_saldos.sql` (tabela + cópia, demo e engepad com backup), OFX com `AVAILBAL` e saldo sem linha nova, saldo do Open Finance na sincronização e no "Buscar saldo agora", `PENDING`, saldo à mão com auditoria, simulado do demo | 2 a 2,5 dias |
| 3 | Front: aba Saldos, resumo, grid, prévia do dia com atalhos, informar saldo, exportação XLSX/CSV/PDF, celular | 2,5 a 3 dias |
| 4 | Demo (`gerar_dados.js` com dias com e sem diferença), testes nas três larguras, post da wiki | 1 a 1,5 dia |
| **Total** | | **8 a 10 dias** |

---

## Riscos

- **Buracos no extrato:** sem extrato completo, o saldo do banco por dia fica estimado. A aba precisa deixar isso visível (categoria 9).
- **Datas de conciliação antigas:** conciliações feitas no desktop com a data do dia em que o usuário conciliou, e não a do banco, geram diferenças "data trocada" no histórico antigo.
- **Disponível × contábil:** o `balance` do Open Finance é o saldo disponível e pode diferir do contábil.
- **Saldo de dia passado muda:** o estorno apaga lançamentos, então o saldo de um dia antigo pode mudar depois. Não há fotografia.
- **`PENDING` já importadas:** transações pendentes já gravadas podem sumir ou mudar no banco.
- **Limite da TecnoSpeed:** 1 protocolo a cada 6 horas por conta, e o saldo também é atualizado só a cada 6 horas.
- **`SALDO_CONCILIADO` divergente:** enquanto não houver recálculo, o total gravado das 4 contas não bate com a aba, que calcula pela soma.

---

## Resposta da TecnoSpeed (13/11/2026)

O usuário informou que a consulta de saldo do Open Finance não tem cobrança adicional (decisão 14 resolvida). Falta o token novo no `.env` do servidor da API para a etapa 2.

## Aprovação (13/11/2026)

O usuário aprovou **todas as 15 decisões** como recomendado, inclusive a 11 (aba sem filtro avançado, exceção ao CLAUDE.md). O recálculo do SALDO_CONCILIADO das 4 contas da engepad continua dependendo de aprovação à parte.

## Implementação (13/11/2026, etapas 1 a 4)

- **API:** `services/financeiro/conciliacao/saldos.js` (cálculo puro + carregadores), rotas `GET /conciliacao_bancaria/saldos`, `GET /saldos/dia`, `GET /saldos/informados/:id`, `POST /saldos` (120.02), `DELETE /saldos/:id` (120.04, só o informado à mão), `POST /saldos/buscar` (120.02). Conta não liberada responde 404. Colunas na tela `conciliacao_saldos` de `grid_preferencia.js`; sem filtro avançado (decisão 11). O recálculo usa a rota que já existia, `POST /recalculo/contas` (131.01).
- **Banco:** `scripts_banco/script_conciliacao_saldos.sql` (tabela `cad_extratobanco_saldo` com duas colunas a mais que a proposta: `MOVIMENTO_DIA` e `PROXIMA_ATUALIZACAO`, mais `OBSERVACAO`; cópia do `SALDO_BANCO`; coluna `SITUACAO_BANCO`), aplicado na engepad e no demo; arquivo do desktop em `scripts_banco/versao_sax/script_conciliacao_saldos.sql`, ainda não gravado na `versao_script_sax`.
- **Captura:** OFX guarda `LEDGERBAL` e `AVAILBAL`, inclusive sem linha nova; Open Finance lê `/balance/openfinance/realtime` ao fim de cada sincronização e no botão, respeitando o `nextUpdate`; `PENDING` gravada como pendente, fora do saldo, da sugestão e da confirmação, promovida quando volta `POSTED` com o mesmo id e retirada quando some do banco.
- **Regras do cálculo escolhidas na implementação:** ponto de partida = o saldo informado mais próximo com caminho todo coberto por extrato (empate: contábil antes do disponível; no mesmo dia e tipo: OFX, depois Open Finance, depois à mão); OFX vale como fim do dia `DTASOF` mesmo com hora; quando dois saldos do mesmo tipo não fecham e há dias sem extrato entre eles, só esses dias ficam "extrato incompleto"; as causas são sempre apontadas em relação ao conciliado (com "Comparar com: lançado", a diferença inclui o "a conciliar").
- **Wiki:** seção "4. Saldos" e pontos de atenção no post `saxweb-conciliacao-bancaria` (id 3013), prints do demo (mídia 6131 a 6140).

## Pendências registradas para depois (decisões 13 e 15)

- **Decisão 13 — `controllers/financeiro/contas_movimento.js` `getSaldosAgrupados()`** (listagem de Contas movimento): o "saldo conciliado" mistura o saldo anterior por `data_conciliacao < véspera do início` (deixa de fora a própria véspera) com o movimento do período por `DATA_MVTO` de todos os lançamentos. Correção a fazer numa entrega separada: saldo anterior = Σ(C − D) com `CONCILIADO = 'S' AND DATA_CONCILIACAO > '1900-01-01' AND DATA_CONCILIACAO < início`; movimento do período = conciliados por `DATA_CONCILIACAO` no período (as mesmas fórmulas de `saldos.js`, seção 2.2). Não alterado nesta entrega.
- **Decisão 15 — desktop, `uConsultaConciliacaoExtrato.pas`, linha 919** (lançamento de tarifas pela conciliação de extrato): `CAD.Saldo_Conta(Movimento.FieldByName('cad_extratobanco_id').AsInteger, ...)` passa o código do extrato como se fosse a conta, acerta o `SALDO_SISTEMA` da conta errada e cria o lançamento já conciliado sem acertar o `SALDO_CONCILIADO`. Corrigir no desktop para usar o `CT_MOVTO_ID` da conta e acertar também o conciliado. Opcional, também no desktop: gravar `SALDO_BANCO`/`cad_extratobanco_saldo` ao importar OFX (`FinalBalance` do `ofxreader.pas`). Não alterado nesta entrega (o desktop não foi tocado).
- O recálculo do `SALDO_CONCILIADO` das 4 contas da engepad continua dependendo de aprovação; nada foi recalculado na engepad.
