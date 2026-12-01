# Gerenciador de comissões no SAX Web — levantamento e proposta

Data: 20/11/2026. **Este documento só levanta e propõe.** Nada foi alterado em código, banco ou desktop.

Pedido: levantar a tela "Gerenciador de comissões" do desktop (`TForm_GerencComis`) e tudo o que ela chama, para criá-la no SAX Web.

Fontes:
- Desktop: `../newsax/Forms And Units` (arquivos latin1). Na hora da consulta, o ramo era `tarefa/separacao-trava`. Para os fontes lidos, a única diferença em relação ao `develop` está nos arquivos de permissão, que ganharam os códigos 1000+; os códigos 072, 344 e 365 são iguais. As linhas citadas são as do arquivo original.
- Banco: `engepad_*` e `demo_*` no MySQL local (`mysql56`), consultados só com leitura e contagens. Base de cliente: a pedido do usuário, foi medida a **mega** no servidor 241, só com leitura. Lá a `mega_principal` e a `mega_financeiro` estão vazias (seção 11).
- API, SAX Web e aplicativo: estado atual dos repositórios.

---

## 0. Resumo

- **Onde fica no desktop:** Vendas > Faturamento > Comissões, com quatro itens: "Gerenciador de comissão..." (`mmGerenComissaoClick`), "Relatórios..." (`RelComiss`), "Gerador de comissões s/Faturamento..." e "Gerador de comissões s/Pedido..." (`uMenuSax.dfm` 164426-164447).
  - Na árvore de permissões (`VENDAS-TREEVIEW.TRV` 139-142), o grupo "Comissões" fica dentro de Faturamento: 072 Gerenciador de comissão, 344 Gerador de comissões e 696 Gerenciador de comissão marketplace. O 365 Relatório de comissões fica em "Relatório Gerencial".
- **O que o gerenciador faz:**
  - Lista as **comissões a pagar** (`principal.comis_pgto`), uma linha por faturamento × vendedor. Com o parâmetro `TIPO_PGTO_COMIS = P`, é uma linha por parcela do contas a receber.
  - Permite **liberar ou bloquear** a comissão à mão e **alterar o % ou o valor**.
  - O botão "Gerar..." **gera o pagamento**: cria títulos no contas a pagar (`financeiro.ct_pagar`) para o fornecedor ligado ao vendedor, liga cada comissão aos títulos (`financeiro.contas_comis`) e marca a comissão como paga (`COMIS_PAGA`, `DATA_PGTO`).
  - Excluir esse título no contas a pagar do desktop **estorna** as comissões.
- **Como a comissão nasce:**
  - No faturamento do desktop: `GeraComissaoNF` (`FuncoesVendas.pas` 15901), chamada por `NF.pas`, `VendaRapida(V2)` e `uFaturamentoUtils`.
  - No **Gerador de comissões** (344): `TComissaoUtils.gerarComissao` (`_Shared/uComissaoUtils.pas` 266), que apaga e recria as comissões não pagas dos faturamentos filtrados.
  - O cálculo usa as **regras de comissão** (`regras_comis`, motor em `_Shared/uComisVende.pas`, `RegraComissaoNew` 565) e parâmetros de sistema.
  - A **liberação** acontece no faturamento, na baixa, na compensação do cheque ou na conciliação do cartão, conforme o parâmetro `LIBER_COMIS`. A API já faz liberação e bloqueio na baixa e no estorno (`services/financeiro/baixa/comissao.js`).
- **O que a web já tem:**
  - Regras de comissão (360), comissão marketplace do pedido (696, só consulta), liberação e bloqueio na baixa, na conciliação e na Conciliadora, troca de vendedor do título.
  - **Não tem:** gerenciador, gerador, motor de cálculo e geração de pagamento de comissão.
- **Defeito na web:**
  - O `DELETE /contas_pagar` da API exclui um título de comissão **sem estornar** as comissões.
  - Resultado: elas continuam "pagas" sem título, o que o desktop não deixa acontecer (`FINANCEIRO/PAGAR.pas` 2106-2153).
  - Precisa ser corrigido junto com a tela.

---

## 1. A tela no desktop (`VENDAS/GerencComiss.pas` / `.dfm`)

### 1.1 Filtros (`.dfm` 588-1160; SQL em `Exibir`, `.pas` 388-666)

| Filtro | Campo | Observação |
|---|---|---|
| Vendedor/indicação | `CP.VEND` (`edtCodVend`) | Começa com o usuário logado (`Cad.Tag`). Sem 072.02, não pode ser trocado (`.pas` 711-717 e `uMenuSax.pas` 1750-1758). Com 0, mostra todos (`CP.VEND <> 0`). |
| Empresa | `E.FILIAL` (pela `cad_nf.FILIAL`) | Oferece "TODAS" e todas as empresas, **sem restringir pelas filiais do usuário** (`.pas` 723-742). |
| Liberados? | `CP.LIBERADO` | (TODOS) / NÃO / SIM. |
| Pagos? | `CP.DATA_PGTO` | (TODOS) / NÃO / SIM. Com "NÃO", desabilita o período de pagamento (`.pas` 2959-2983). |
| Data de cadastro | `CP.DATA_CADASTRO` | Padrão: do dia 1º até hoje. Sem 072.04, fica desabilitado. |
| Data de vencimento | `CP.VENCIMENTO` | Sem 072.04, fica travado no mês corrente (`.pas` 678-700). |
| Data de pagamento do vendedor | `CP.DATA_PGTO` | Só com "Pagos? = SIM". |
| Data de liberação | `CP.DATA_LIB` | |
| Data de pagamento do título | `R.DATA_PGTO` (`ct_receb`) | Devolução sem nota referenciada usa a emissão da nota. |
| Faturamento | `N.NUMERO_NF LIKE` | Só números. |
| Nr. parcela | `R.PARCELA` | |
| Exibir base de cálculo como | — | "Base efetiva" (`CP.BASE`) ou "Venda/Parcela": total da nota (F) ou valor da parcela proporcional (P). Sem 072.05, fica forçado em "Venda/Parcela" (`.pas` 705-709 e 413-424). |

- Linhas com base entre -0,01 e 0,01 que não são "filhas" (`COMIS_PGTO_PAI_ID`) não aparecem (`.pas` 455-456).
- Com `COMISSAO_POR_FAIXA_DE_VALOR = S`, o Filtrar avisa que os valores podem estar desatualizados e pede para rodar o gerador antes (`.pas` 1271-1284).
- A ordem é `DATA_CADASTRO, SERIE, NUMERO_NF, COD_REC`.

### 1.2 Grid (`.dfm` 106-340; constantes em `.pas` 155-200)

- **Colunas visíveis:**
  - Seleção
  - Data de cadastro
  - Série
  - Faturamento
  - Parcela, no formato "n/total", contando os `ct_receb` da nota (`.pas` 525-545)
  - Transação, com o tipo por extenso (VENDA, DEVOLUÇÃO...)
  - Cliente, como "código/nome" ou "código/fantasia" conforme o rádio "Exibir na coluna Cliente" (`.pas` 3012-3029)
  - Cidade-UF
  - Vencimento
  - Total de prod. (c/ desc.)
  - Total de serv. (c/ desc.)
  - Base cálculo
  - Comis. (%), calculado: comissão / base
  - Comissão
  - Comissão paga
  - Data pgto.
  - Liberado
  - Tipo de lib. (AUTO./MANUAL)
  - Data liber.
  - Pedido
  - Placa (veículo da nota)
  - Data pgto. do título
- **Colunas ocultas:** código da nota, código do título a receber, prazo médio, marca de alteração, casas decimais, dados do cliente, comissão da transação, id do cartão, comissão pai, tipo de recebimento, conta a receber, centro de custo, projeto e atividade do título a receber.
- **Cores** (`GridGetCellColor`, `.pas` 1286-1306): vermelho para comissão ≤ 0 (devolução), laranja para não liberada, azul para as demais.
- **Seleção:** só linha **liberada e não paga** pode ser marcada (`.pas` 652-660). "Marcar todos" fica no cabeçalho.
- **Sem 072.04** ("Visualizar dados restritos"), ficam ocultas as colunas Série, Faturamento, Transação, %, Comissão e Comissão paga (`.pas` 690-695).

### 1.3 Totais (`Totaliza` 283-329, `TotalizaSelec` 331-363)

- **Dos filtrados:**
  - Base de cálculo total: só das linhas com comissão diferente de 0. No modo "Venda/Parcela", conta cada nota/parcela uma vez.
  - % de comissão.
  - Total de comissão.
  - Total de comissão paga.
- **Dos selecionados:**
  - Base de cálculo.
  - %.
  - Total de comissão.
  - "Total dos faturamentos selecionados" (produtos + serviços com desconto).

### 1.4 Ações e o que gravam

| Ação | Onde | Permissão | O que grava |
|---|---|---|---|
| Editar % ou valor na grid | `GridCellsChanged` 1221-1238; só linha não paga (1090-1099) | 072.03 (o menu desabilita Gravar, Gerar e Liberar sem ela: `uMenuSax.pas` 1759-1764) | Só na tela. Marca a linha como alterada ('X'). |
| "Alterar %" + Aplicar | `btnAplicarClick` 1161-1186 | idem | Aplica o % nas linhas marcadas (na tela). |
| **Gravar** | `btnGravarClick` 852-1057; exige vendedor escolhido | 072.03 | `UPDATE comis_pgto SET BASE, COMISSAO, COMIS_PAGA [, DATA_PGTO]` (1012-1037), pela chave `COD_NF + VEND + COD_REC [+ cartao_mvtos_id] [+ comis_pgto_pai_id]`. Se a edição veio do detalhe por produto ou serviço, também `UPDATE comis_ger` (909) ou `comis_gerorca` + `comis_ger` (971/984), a partir da tabela de trabalho `comis_nf`/`comis_orca` do usuário. Grava no log do desktop (1055). |
| **Liberar/bloquear comissão...** (menu de contexto) | `Liberarcomisso1Click` 3046-3113 | 072.03 e 072.04 | `UPDATE comis_pgto SET LIBERADO='S', DATA_LIB=hoje, TIPO_LIB='M'` (ou `LIBERADO='N', DATA_LIB=0, TIPO_LIB='M'`), pela chave `COD_NF + VEND + COD_REC`. Comissão paga é recusada. Grava no log do desktop. |
| Comissões dos produtos... / dos serviços... (sobre faturamento, quando `COMIS_ORC = N`) | 1327-1666 / 1697-2047 → `ComisProdServ` | 072.07 (mostra a coluna Total) | Abre os itens da nota (`mvto_produtos`/`mvto_servicos` + `comis_ger`) e **recalcula pela regra atual ao abrir** (`ComisProdServ.FormShow` → `btnRecalcularClick` 419-443). Com `LIMIT_COMIS = S`, limita o valor máximo à base menos a comissão dos outros vendedores (1641-1660). O OK grava em `comis_nf` (trabalho) e devolve a base e o valor da linha. |
| Comissões dos produtos/serviços s/Pedido (quando `COMIS_ORC = S`) | 2049-2569 | idem | O mesmo, em `comis_orca`/`comis_gerorca`. |
| **Gerar...** (gerar pagamentos) | `btnGERARClick` 2571-2900 → `ParcComis` | 072.03 | Ver 1.5. |
| **Imprimir** | `btnImprimirClick` 1122-1159 → `RelComiss` | 365.01 | Relatório (1.6). |
| Localizar (F2 no vendedor) | `PopupMenu1` | — | — |

**Menu de contexto da grid** (`PopupMenu2`, `.dfm` 1355-1384; `PopupMenu2Popup` 2993-3010):
- Liberar/bloquear comissão... (o texto muda conforme a linha).
- Comissões dos produtos... e Comissões dos serviços... (comissão sobre faturamento, só se a nota tem produtos/serviços).
- Comissões dos produtos s/Pedido... e Comissões dos serviços s/Pedido... (comissão sobre pedido).

### 1.5 Gerar pagamentos (`VENDAS/ParcComis.pas`)

1. **Valida** que há linhas marcadas, liberadas e não pagas, com total maior que 0 (`GerencComiss.pas` 2804-2826). Soma também por projeto/atividade/centro de custo do título a receber (módulo Projeto) e por projeto do produto (módulo Editora).
2. **Abre a tela "Geração de pagamentos"**, preenchida a partir do cadastro do vendedor (`cad_vend`): `COMISSAO_FORNECEDOR_ID`, `COMISSAO_CENTRO_CUSTO_ID`, `COMISSAO_PLANO_CONTAS_ID`, `COMISSAO_PROJETO_ID` e `COMISSAO_ATIVIDADE_ID` (`ParcComis.pas` 893-910).
   - Campos: empresa, fornecedor (obrigatório), competência MM/AAAA (obrigatória), plano de contas (obrigatório), centro de custo, série, histórico, projeto/atividade.
   - Parcelas: dias da primeira, quantidade, intervalo, prazo médio, documento, valor, vencimento e tipo de pagamento. O tipo de pagamento começa com `REC_PADRAO` da empresa.
   - Opções "Dividir as parcelas por projeto / centro de custo / projeto-atividade".
3. **Para cada parcela**, `INSERT INTO ct_pagar` com `CHAVE_MVTO = 0`, `CENTRO_CUSTO` = plano, `DEPART` = centro de custo, `ID_PROJETO`/`ID_ATIVIDADE`. Depois relê o código do título e grava no log (`ParcComis.pas` 752-812).
4. **Para cada comissão marcada:**
   - `UPDATE comis_pgto SET COMISSAO = valor da tela, COMIS_PAGA = valor, DATA_PGTO = hoje` (`GerencComiss.pas` 2851-2867).
   - Para **cada título** gerado, `INSERT INTO contas_comis (CONTA, COD_NF, VEND, ITEM = COD_REC)` (2869-2886). Ou seja, todas as comissões × todas as parcelas.
5. **Não há transação**: uma falha no meio deixa títulos sem vínculo ou comissões marcadas sem título.

> "Paga" no desktop quer dizer **"pagamento gerado"** (título criado no contas a pagar), não "título baixado".

**Estorno** (`FINANCEIRO/PAGAR.pas` 2106-2153):
- Ao excluir um título que está em `contas_comis`, o desktop avisa e faz `UPDATE comis_pgto SET COMIS_PAGA = 0, DATA_PGTO = 0` para cada vínculo.
- Depois apaga os `contas_comis` do título.
- "Detalhes da comissão" (`_Shared/ConsDetalhesComissao.pas`, aberto pelo contas a pagar em `PAGAR.pas` 6321-6341) mostra as notas que compõem o título.

### 1.6 Relatório (`VENDAS/RelComiss.pas`, permissão 365.01)

- **Filtros:** os mesmos da tela, mais:
  - Ordem de impressão.
  - Comissão sobre Faturamento ou sobre Pedido.
  - Exibir vendedor padrão, regra, data de pagamento, produtos e serviços (072.06, `RelComiss.pas` 1065), nº da parcela.
  - Vendedor por nome ou código.
  - Separar vendedor por página.
  - Atacado/Varejo.
  - Formato Excel.
- **Saídas:**
  - Relatório texto "Relatório de Comissões s/Faturamento" (`Exibir` 390) e "s/Orçamento" (`ExibirRelOrca` 699).
  - Excel (`ExcelComisFatur` 235).
  - FastReport pelos relatórios especiais (`relatorio_formularios`, `getRelatoriosFastReport` 1717). Modelos em `RELATORIO/arquivos_de_relatorio/relatorioComissao*.fr3`: Vendedor, VendedorID, VendedorCusto, VendedorServico, Pedidos, Indicacao, Montagem, DireitosAutorais; e `relatorioRegrasComissao`.
  - A aba "Contas a receber do vendedor" está oculta desde 2020 (1062).
- Na engepad, não há relatório especial ligado ao `Form_RelComis`.

### 1.7 Defeitos do desktop (não copiar)

1. **Liberar/bloquear** filtra só por `COD_NF + VEND + COD_REC` (3108-3110). Com parcelas de cartão ou comissões "filhas", altera todas as linhas da parcela, não só a clicada. **Gravar** e **Gerar** usam também `cartao_mvtos_id` e `comis_pgto_pai_id`.
2. **Gravar** procura a sequência do vendedor da nota usando `Grid.Row` (a linha com o foco) em vez da linha do laço (876-884). Com várias linhas alteradas, usa a sequência errada.
3. Na geração, o total por **centro de custo** soma `cdsProjetoCentroVALOR` em vez do próprio valor (2705).
4. As colunas ocultas de **centro de custo e projeto** estão trocadas: o `ID_PROJETO` vai para a coluna de centro de custo, e vice-versa (631-639). O rateio do pagamento por projeto/centro sai invertido.
5. **Gerar** não usa transação (1.5).
6. No gerador, o `DELETE FROM comis_ger WHERE COD_NF IN (lista)` roda antes de pular as notas com comissão já paga (`uComissaoUtils.pas` 1119 × 1203). Os itens dessas notas são apagados e não voltam.
7. A empresa da tela não respeita a liberação de filial do usuário.

---

## 2. Como a comissão nasce (o suficiente para a web não quebrar a regra)

- **Quem gera:**
  - No faturamento: `GeraComissaoNF(CHAVE)`, chamado por `NF.pas` 35090, `FuncoesVendas.pas` 8629, `uFaturamentoUtils.pas` 5852 e `VendaRapidaV2.pas` 4400.
  - No gerador s/Faturamento (344): `GeradorComissao.pas` → `TComissaoUtils.gerarComissao`.
  - No gerador s/Pedido (344): `GeradorComisOrca.pas`, só com `COMIS_ORC = S` (`uMenuSax.pas` 5531-5544).
  - O gerador de faturamentos aceita um vendedor só como filtro: recalcula **todos** os vendedores das notas em que ele é o vendedor principal (aviso no `.dfm` 181-186).
- **Quais notas entram:** transação com `COMISSAO = 'S'`, ou que referencia uma nota cuja transação gera comissão (devolução) (`GeradorComissao.pas` ExibirDados).
  - Nota **cancelada ou denegada**: a comissão não paga é apagada e não é recriada.
  - Nota com comissão **já paga** não é recalculada; se estiver cancelada, aparece num aviso ao final (`uComissaoUtils.pas` 1192-1243).
- **Tabelas, em ordem:**
  1. `comis_nf`: tabela de trabalho por `USUARIO`, item a item. Guarda a regra (`COD_REGRA`) e o crédito ao cliente (`CREDITO`).
  2. `comis_ger`: definitiva, por item da nota × vendedor (`TIPO` P/S, `CONTA_RECEBER_ID` quando é por parcela) (1386).
  3. `comis_pgto`: a pagar.
     - Com `TIPO_PGTO_COMIS = F`, uma linha por nota × vendedor, com `COD_REC = 0` e vencimento = data de saída (1464-1551).
     - Com `P`, uma linha por parcela do `ct_receb`, proporcional ao valor da parcela, tirando frete e despesas conforme `COBRANCA_FRETE` da empresa (1554-2040). Baixa parcial cria linhas filhas (`comis_pgto_pai_id`). O cartão tem `cartao_mvtos_id`, o cheque `cheque_id`.
     - Devolução gera valores negativos (`ENT_SAI = 'E'`).
  4. Vendedores da nota: `vend_nf` (totais de base e comissão de produtos e serviços atualizados em 2184).
  5. Regra que dá **crédito ao cliente** (`GERAR_CREDITO`): grava em `financeiro.cred_clie` em vez de comissão (uComissaoUtils 2048-2178).
- **Regra aplicada** (`uComisVende.pas`):
  - `RegraComissaoNew` (565) escolhe a regra pela aplicação: região, vendedor, produto, serviço, transação, centro de custo, forma de pagamento, tabela, série, empresa e tipo de recebimento.
  - Também pelas condições: pessoa, consumidor final, ICMS, prazo médio, rentabilidade, desconto e tipo de produto.
  - Venda compartilhada (vários vendedores, `BASE_COMPART`) e indicação (`cad_vend.TIPO = 'I'`) também entram.
  - `ValorBaseCalculo` (973) usa `BASE_COMIS`: C custo médio, U último custo, V venda, VJ venda sem juros, RC/RCJ/RU/RUJ rentabilidade.
  - Com `COMISSAO_POR_FAIXA_DE_VALOR = S`, há uma segunda passada pela faixa do período (`PERIODO_COMISSAO_FAIXA_VALORES`).
- **Liberação** (`LIBER_COMIS`):
  - AF: ao faturar.
  - AP: ao receber.
  - AC: ao receber e compensar o cheque; com `LIBERAR_COMIS_REPASSE = S`, o repasse conta.
  - ACC: no desktop, a baixa **regera** a comissão (`BAIXAR_RECEBER.pas` 4996, `RECEBER.pas` 6687-6770).
  - M: manual.
  - A API já libera e bloqueia na baixa e no estorno. Com ACC + P, devolve 409 para baixa com cheque ou cartão, como já decidido em contas a receber.
- **Faturamento de venda** só existe no desktop. A API só fatura nota de entrada (`faturamento_entrada.js`, que grava `vend_nf` com seq 1 e sem comissão). Logo, **toda comissão de venda nasce hoje no desktop**.

---

## 3. Parâmetros

> A seção 10 ("Parâmetros de comissão") tem a lista completa, com valores possíveis, efeito, padrão, nível, onde o desktop grava e a proposta para o catálogo. A tabela abaixo é o resumo do primeiro levantamento.

| Parâmetro | Nível | Onde age | Catálogo da web |
|---|---|---|---|
| `TIPO_PGTO_COMIS` (F/P) | sistema | Uma linha por nota ou por parcela; rótulo da base | **já existe** (`parametros_catalogo.js` 273) |
| `LIBER_COMIS` (AF/AP/AC/ACC/M) | sistema | Liberação automática | **já existe** (274) |
| `LIBERAR_COMIS_REPASSE` | sistema | Cheque repassado conta como compensado | **já existe** (302) |
| `BASE_COMIS` | sistema | Base de cálculo (custo, venda, rentabilidade, com ou sem juros) | falta |
| `BASE_COMPART` | sistema | Venda compartilhada: base dividida ou repetida | falta |
| `COMIS_ORC` | sistema | Comissão sobre pedido (S) ou faturamento (N): menus de detalhe e gerador s/Pedido | falta |
| `COMISSAO_VALOR_BRUTO_ITEM` | sistema | Base pelo valor bruto ou líquido do item | falta |
| `LIMIT_COMIS` | sistema | Limita a comissão ao que sobra dos outros vendedores (detalhe por item) | falta |
| `COMISSAO_POR_FAIXA_DE_VALOR` | sistema | Recalcula por faixa; aviso ao filtrar | falta |
| `PERIODO_COMISSAO_FAIXA_VALORES` | sistema | Data que define o período da faixa | falta |
| `COMISSAO_PEDIDO_FATURAMENTO` | sistema | Gerador s/Pedido | falta |
| `DIAS_VISTA`, `COBRANCA_FRETE` | empresa | Gerador: à vista e frete fora da base por parcela | falta |
| `REC_PADRAO` | empresa | Tipo de pagamento inicial das parcelas geradas | já existe (106) |
| `CORES`, `VERSAO_VENDAS` | sistema | Só visual ou relatório do desktop | não entram |

Valores na engepad: `TIPO_PGTO_COMIS = P`, `LIBER_COMIS = AP`, `LIBERAR_COMIS_REPASSE = N`, `BASE_COMIS = V`, `BASE_COMPART = R`, `COMIS_ORC = S`, `COMISSAO_VALOR_BRUTO_ITEM = N`, `LIMIT_COMIS = S`, `COMISSAO_POR_FAIXA_DE_VALOR = N`.

---

## 4. Permissões (`Resources/Permissoes/PERMISSOES.xml`, latin1)

| Código | Função | Uso no desktop |
|---|---|---|
| **072 — Gerenciador de comissão** | .01 Acessar | abrir a tela |
| | .02 Alterar vendedor | ver as comissões de outros vendedores (`GerencComiss.pas` 712) |
| | .03 Alterar valores | Gravar, Gerar pagamentos, Liberar/bloquear (`uMenuSax.pas` 1759) |
| | .04 Visualizar dados restritos | colunas de valor/NF, datas livres, liberar/bloquear (678) |
| | .05 Visualizar Base de Cálculo efetiva | modo "Base efetiva" (705) |
| | .06 Exibir Produtos e Serviços (Relatório) | `RelComiss.pas` 1065 |
| | .07 Visualizar Base total c/ desconto | coluna Total no detalhe (`ComisProdServ.pas` 392) |
| | .08 Relatórios | sem uso no desktop |
| **344 — Gerador de comissões** | .01 Acessar | os dois geradores (`uMenuSax.pas` 5527-5531) |
| **365 — Relatório de comissões** | .01 Acessar | Imprimir (`GerencComiss.pas` 1124) |
| 003.06 Hierarquia de comissão | — | declarada na web (`Permission_helper.php` 201), sem uso |
| 360 Regras de comissão | 01–05 | já na web |
| 696 Gerenciador de comissão marketplace | 01–06 | só .01/.06 na web |

Nenhum dos três (072, 344, 365) está em `permissoes_grupos()` do `Permission_helper.php`. A próxima faixa livre é **1042** (`saxweb-ia/registro/permissoes.md`), mas a proposta é **não criar código novo** (decisão 3).

---

## 5. O que já existe na API, na web e no aplicativo

| Recurso | Onde | Reaproveitar |
|---|---|---|
| Liberar/bloquear na baixa, no estorno, na conciliação do cheque e na Conciliadora | `api/services/financeiro/baixa/comissao.js` (`parametros`, `liberarNaBaixa`, `bloquearNoEstorno`, `comissoesDosTitulos`, `transferirVendedor`) | sim: a liberação manual entra no mesmo serviço |
| Travas: baixa parcial com comissão (409), ACC+P (409), exclusão de faturamento com comissão, exclusão de título a receber com comissão paga | `baixa/titulo.js` 233, `baixa/receber.js` 466, `faturamento_exclusao.js` 40-95, `contas_receber.js` 768 | manter |
| Troca de vendedor do título / pedido | `contas_receber_alteracao.js` 327-523; `PUT /pedidos_venda/:id/vendedor` (019.37) | — |
| Regras de comissão (cadastro) | `/regra_comissao` (360), `services/vendas/regra_comissao/`, tela `general/commission_rules` | prévia mostra a regra; motor futuro lê dali |
| Cadastro do colaborador com fornecedor, plano e centro da comissão | `services/vendas/colaborador_cadastro.js` 74-80; `general/collaborators/form.php` 239-259 | valores iniciais de "Gerar pagamento" |
| Contas a pagar (gravação, alçada por gatilho, auditoria) | `controllers/financeiro/contas_pagar.js`, gatilhos `alcada_ct_pagar_*` | gerar títulos pela mesma gravação |
| Busca de colaborador | `public/dist/js/helpers/buscas/colaborador.js` | filtro de vendedor |
| Comissão marketplace | `services/vendas/comissao_marketplace.js`, 696 | fora desta tela |
| Saldo da conta corrente do vendedor | `GET /lancamento_conta_corrente/saldo` | fora (não é usada pelo gerenciador) |
| Aplicativo | só o switch "Comissionado" no colaborador | nada |

**Não existe:** models para `comis_pgto`/`comis_ger`/`contas_comis` (tudo por SQL); `INSERT` de comissão; motor de regras; geração de pagamento. O `DELETE /contas_pagar` não trata `contas_comis` (`contas_pagar.js` 619-664).

---

## 6. Revisão do banco

### 6.1 Estrutura (engepad)

| Tabela | Chave e índices | Observações |
|---|---|---|
| `principal.comis_pgto` | PK `CODIGO`. Único `(COD_NF, VEND, COD_REC, cartao_mvtos_id)`. Índices DATA_CADASTRO, VENCIMENTO, DATA_PGTO, (LIBERADO, DATA_LIB), COD_REC, COD_NF, VEND | `BASE`/`COMISSAO`/`comis_paga` em `decimal(16,7)`. Datas `NOT NULL DEFAULT '0000-00-00'`. Sem FK. A unicidade **não vale** quando `cartao_mvtos_id` é NULL (o caso comum). `CONTA_RECEBER_ID` nunca é preenchido (0 de 266): o desktop usa `COD_REC`. |
| `principal.comis_ger` | PK `CODIGO`. Único com 9 colunas, incluindo `BASE` e `CODIGO` (na prática não impede repetidos). Índices COD_PED, COD_NF, VEND, CHAVE, ITEM, CONTA_RECEBER_ID | Itens por vendedor. |
| `principal.comis_nf` / `comis_orca` | tabelas de trabalho por `USUARIO` | `comis_orca` tem 960 sobras na engepad. |
| `principal.comis_gerorca` | comissão sobre pedido | 9.595 linhas na engepad. |
| `principal.vend_nf` / `vend_orca` | único (nota/pedido, vendedor). **FKs** para `cad_vend` e `cad_nf`/`cad_orca` | vendedores e totais. |
| `financeiro.contas_comis` | PK `CODIGO`. Único `(CONTA, COD_NF, VEND, ITEM, PROJETO_ID, ATIVIDADE_ID, CENTRO_CUSTO_ID)`. **FKs** `COD_NF → cad_nf`, `VEND → cad_vend`. **Sem FK** para `ct_pagar` | `PROJETO_ID`/`CENTRO_CUSTO_ID`/`ATIVIDADE_ID` não são gravados pelo desktop (insert comentado). |
| `financeiro.ct_pagar` | gatilhos de alçada e remessa | o título de comissão passa pela alçada como qualquer outro. |

- Sem gatilhos em `comis_pgto`, `comis_ger`, `vend_nf` e `contas_comis`.
- Não há `itens_comis_vend` na engepad: é a tabela de trabalho do relatório, criada pelo desktop.

### 6.2 Medição (engepad, 20/11/2026)

- **`comis_pgto`:** 266 linhas, 222 faturamentos e 7 vendedores, de 17/12/2021 a 30/12/2024.
  - 255 liberadas, 11 bloqueadas, 0 manuais, 0 pagas.
  - **Todas com base e comissão = 0**: na engepad, nenhuma linha apareceria no gerenciador. A base não serve para medir valores.
  - Vínculos: `VEND` 0 zerado e 0 órfão; `COD_NF` 0 zerado e **1 órfão**; `COD_REC` 95 zerados, 171 preenchidos e **3 órfãos**; cartão, cheque e pai sem uso.
  - Repetidos `(COD_NF, VEND, COD_REC)` sem cartão: 0.
  - 2 notas canceladas com comissão (não pagas).
- **`comis_ger`:** 759 linhas, 1 nota órfã, 18 com `CONTA_RECEBER_ID = 0`. Toda `comis_pgto` tem `comis_ger`.
- **`contas_comis`:** 0 linhas. **`comis_nf`:** 0 sobras.
- **Vendedores:** `cad_vend` com 122 cadastros, 72 comissionados, 0 indicações e **0 com fornecedor ou plano da comissão** (a geração de pagamento exigiria cadastrar).
- **Filiais:** comissões nas filiais 1 (112) e 2 (153).
- **Demo:** 3 comissões com valor e 2.865 `vend_nf`. Para os prints, `gerar_dados.js` precisará criar comissões liberadas, bloqueadas, pagas (com título) e de devolução.
- **Cliente (mega, 241):** só a `mega_publico` existe; as bases `principal` e `financeiro` estão vazias (seção 11).

### 6.3 Front × API

Não há tela nem rota. Ao criar, a chave de cada linha deve ser o `comis_pgto.CODIGO` (não a combinação do desktop), corrigindo o defeito 1.7-1.

---

## 7. Menu e artefato

- **Desktop:** Vendas > Faturamento > Comissões > Gerenciador de comissão (072). Os geradores (344) ficam ali; o relatório (365) fica em Relatório Gerencial.
- **Proposta para a web:** módulo Vendas, em Operações, num grupo "Comissões" ao lado de Faturamentos, como no desktop. No Financeiro, entra só o atalho do título (decisão 14).
- **Artefato "Refatoração SAX Web":** item do form `TForm_GerencComis` (módulo Vendas). Os geradores são `TForm_GeradorComissao` e `TForm_GeradorComisOrca`; o relatório é `TForm_RelComis`.

---

## 8. Decisões para aprovação

1. **Menu:** Vendas > Operações > "Comissões" > "Gerenciador de comissões" (rota `sales/commissions`, controller `App\Controllers\Sales\Commissions`). *Recomendo.* Alternativa: Financeiro > Contas a pagar.
2. **Escopo da 1ª entrega:** gerenciar o que o desktop gerou (consultar, liberar/bloquear, ajustar valor, gerar pagamento, estornar, exportar). O **motor de cálculo** (gerador 344, detalhe por item com "Recalcular" e comissão no faturamento) fica para outra etapa, porque `uComissaoUtils` + `uComisVende` têm cerca de 3.200 linhas de regra. *Recomendo.*
3. **Permissões:** usar os códigos do desktop, sem código novo:
   - 072.01 consultar.
   - 072.02 ver outros vendedores.
   - 072.03 liberar/bloquear, ajustar e gerar pagamento (como o desktop).
   - 072.04 dados restritos.
   - 072.05 base efetiva.
   - 072.07 total com desconto nos itens.
   - 072.08 exportação.
   - 365.01 relatório em PDF.
   - 344.01 geradores (etapa futura).
   - Cadastrar os grupos 072, 344 e 365 em `permissoes_grupos()`.
   - (a) *recomendo:* manter 072.03 para tudo.
   - (b) criar 072.09 "Liberar/bloquear" e 072.10 "Gerar pagamento" no XML e no TRV. O desktop continuaria liberando tudo com a .03.
4. **Vendedor:** sem 072.02, a API devolve só as comissões do usuário logado. O filtro aparece travado e mostra o aviso ao tentar trocar. *Recomendo.*
5. **Dados restritos (072.04):** a regra é aplicada na API.
   - A API não devolve série/número da nota, transação, %, comissão e comissão paga; as colunas aparecem com cadeado.
   - O vencimento fica limitado ao mês corrente.
   - Liberar/bloquear é negado.
   - *Recomendo manter a regra do desktop.* Pergunta 2.
6. **Base exibida:** seletor segmentado "Base efetiva | Venda/parcela". Sem 072.05, fica só "Venda/parcela" (aplicado na API).
7. **Filtros na tela:**
   - Vendedor (busca de colaborador compartilhada).
   - Empresa (só as liberadas ao usuário).
   - Liberadas e Pagas, como segmentados Todas/Sim/Não.
   - Período com seletor do tipo de data: cadastro (padrão: mês corrente), vencimento, liberação, pagamento ao vendedor e pagamento do título.
   - Busca por número do faturamento ou cliente.
   - Nº da parcela.
   - "Limpar" e filtros salvos na sessão.
   - Mais: filtro avançado (catálogo `CAMPOS`: transação, cliente, cidade/UF, pedido, placa, tipo de liberação, tipo de recebimento, devolução, centro de custo/projeto do título...) e colunas escolhidas (catálogo `COLUNAS`).
8. **Grid:**
   - Caixa de seleção: só linha liberada e não paga é selecionável, com "marcar todos".
   - Faturamento (série-número) com o cliente abaixo (fantasia ou razão: substitui o rádio "Exibir na coluna Cliente" por duas colunas escolhíveis).
   - Parcela, transação, vencimento, base, %, comissão, paga, data do pagamento, liberação (selo Liberada/Bloqueada + Manual/Automática + data).
   - Selos de devolução (valor negativo, vermelho) e "Paga".
   - Colunas opcionais: totais de produtos e serviços, pedido, placa, cidade, data de pagamento do título, prazo médio, centro de custo e projeto do título.
9. **Totais:** cartões acima da grid com base, %, comissão e paga dos filtrados (calculados na API sobre todos os registros, como o desktop) e uma barra dos selecionados (base, %, comissão, total dos faturamentos). O aviso de faixa de valores aparece quando `COMISSAO_POR_FAIXA_DE_VALOR = S`.
10. **Liberar/bloquear manual:** em lote, nos selecionados e na prévia, só para comissões não pagas.
    - Grava `LIBERADO`, `DATA_LIB` e `TIPO_LIB = 'M'` **pelo `CODIGO` da linha** (corrige 1.7-1).
    - Ação tudo ou nada: se alguma estiver paga, a API responde 409.
    - Fica no serviço `baixa/comissao.js` (função nova `liberarManual`/`bloquearManual`).
    - Auditoria em cada linha.
11. **Ajustar valor:** pela prévia ou nos selecionados ("Aplicar %"), só em linha não paga.
    - Grava `comis_pgto.COMISSAO` (e `BASE` só se for informada), com auditoria antes e depois.
    - O detalhe por item (`comis_ger`) fica **só para consulta** nesta etapa.
    - *Recomendo.* Alternativa: permitir editar o item já agora, o que exige o motor (decisão 2).
12. **Gerar pagamento:** um vendedor por vez.
    - Modal com os mesmos campos do desktop, pré-preenchidos pelo colaborador: empresa, fornecedor (busca compartilhada), competência MM/AAAA, plano financeiro, centro de custo, projeto/atividade, série, histórico.
    - Parcelas: quantidade, dias da primeira, intervalo, documento, valor, vencimento, tipo de pagamento.
    - Opção de dividir por projeto/centro de custo do título a receber, com o rateio corrigido (1.7-3/4).
    - **Em transação:**
      - `ct_pagar` gravado pela mesma rotina do contas a pagar, passando pela alçada.
      - `UPDATE comis_pgto SET COMIS_PAGA = COMISSAO, DATA_PGTO = hoje`.
      - `contas_comis` comissão × título, como o desktop, para o estorno do desktop continuar funcionando.
    - Valida: só liberadas e não pagas, total maior que 0, fornecedor e plano obrigatórios (422 com a lista).
    - *Recomendo.*
13. **Estorno:** corrigir o `DELETE /contas_pagar`. Título com `contas_comis`:
    - zera `COMIS_PAGA`/`DATA_PGTO` das comissões e apaga os vínculos, na mesma transação, com auditoria e aviso na confirmação (como o desktop);
    - se o título estiver baixado, a regra atual (409) continua.
    - **Aprovado (20/11/2026):** também haverá **"Estornar pagamento"** no gerenciador, nas comissões pagas (seleção ou prévia).
      - A ação acha os títulos a pagar ligados (`contas_comis`) e **mostra todas as comissões de cada título**: o título pode cobrir várias notas, e o estorno vale para todas.
      - Em seguida exclui os títulos e zera `COMIS_PAGA`/`DATA_PGTO`, numa transação só e pela mesma rotina do `DELETE /contas_pagar` corrigido.
      - É tudo ou nada: título baixado, em remessa ou com lançamento em conta responde 409, com o caminho "estorne a baixa em Pagamentos".
      - Usa a permissão 072.03 (decisão 3) e exige também a exclusão de contas a pagar (115.04), porque apaga título.
14. **Prévia e "Mais ações":**
    - A prévia mostra: faturamento, cliente, parcela e título a receber (situação/baixa), liberação, itens da comissão (`comis_ger`: produto/serviço, base, %, valor, regra), título(s) a pagar gerado(s).
    - "Mais ações": Abrir faturamento, Abrir título a receber, Abrir título a pagar, Liberar/bloquear, Ver itens da comissão.
    - Em Pagamentos (contas a pagar), "Mais ações > Comissões deste título" (equivalente ao `ConsDetalhesComissao`).
15. **Exportação e relatório:**
    - XLSX/CSV com as colunas da grid (072.08).
    - PDF "Relatório de comissões" (365.01) agrupado por vendedor, com subtotais, opção de uma página por vendedor e de listar os itens (072.06).
    - Os modelos FastReport (.fr3) não migram.
16. **Comissão sobre pedido (`COMIS_ORC = S`):** a lista é a mesma (`comis_pgto`). Os itens na prévia vêm de `comis_gerorca` quando a nota veio de pedido. Edição por item e gerador s/Pedido ficam para a etapa do motor.
17. **Filiais:** `filiais.condicao(req, 'N.FILIAL')` em listagem, totais, exportação, prévia e geração de pagamento. Comissão de filial não liberada responde 404.
18. **Parâmetros (revisto em 20/11/2026, ver seção 10):** criar o assunto **"Comissões"** no catálogo.
    - **Sistema:** `TIPO_PGTO_COMIS`, `LIBER_COMIS`, `LIBERAR_COMIS_REPASSE` (reaproveitados do contas a receber), `BASE_COMIS`, `COMISSAO_VALOR_BRUTO_ITEM`, `COMIS_ORC`, `BASE_COMPART`, `BASE_PEDIDO_COMPART` (novo no levantamento), `COMISSAO_PEDIDO_FATURAMENTO`, `LIMIT_COMIS`, `COMISSAO_POR_FAIXA_DE_VALOR`, `PERIODO_COMISSAO_FAIXA_VALORES`.
    - **Empresa:** `COBRANCA_FRETE` (opções 0–5) e `REC_PADRAO` (só a explicação ampliada).
    - **Saem:** `DIAS_VISTA` (o desktop não usa no cálculo) e `COMPART_COMIS_PED` (sempre "N").
    - **Corrigir no catálogo atual:** as opções de `LIBER_COMIS` dependem de `TIPO_PGTO_COMIS`, e com "por faturamento" o "Manual" é gravado como `ACC`, como no desktop. A API recusa (422) combinações que o desktop não grava.
    - Os de cálculo explicam que valem no cálculo feito pelo SAX desktop até existir o motor na web.
19. **Banco:** script `api/scripts_banco/script_comissoes.sql` só com índices:
    - `comis_pgto (VEND, DATA_CADASTRO)` e `(VEND, VENCIMENTO)` para a listagem;
    - `contas_comis (COD_NF, VEND, ITEM)` para o estorno e para a prévia.
    - Órfãos de `COD_NF`/`COD_REC`: **não** virar NULL (pergunta 4).
    - Unicidade de `comis_pgto` com `cartao_mvtos_id` NULL: não mexer (0 repetidos).
    - Medir na base do cliente antes: a `mega` do 241 está sem as bases `principal` e `financeiro` (seção 11). Os índices continuam propostos com base na estrutura da engepad e nas consultas da tela; conferir na base que o usuário indicar antes de aprovar o script.
20. **Auditoria e log:**
    - `auditoria.registrar` (tabela `comis_pgto`, entidade "Comissão") em liberar/bloquear, ajustar, gerar pagamento e estornar.
    - Incluir `comis_pgto` em `UserLog::CADASTROS` e a seção "Histórico" na prévia.
21. **Fica fora desta etapa:**
    - Motor de cálculo, geradores 344 e comissão no faturamento.
    - Edição por item.
    - Crédito ao cliente por regra.
    - Conta corrente do vendedor.
    - Comissão marketplace (696, tela própria).
    - Direitos autorais e montagem.
    - Aplicativo (sugestão futura: "Minhas comissões", só consulta).
22. **Etapas:**
    1. API: listagem, totais, catálogos, prévia, liberar/bloquear, ajuste, exportação, correção do estorno no contas a pagar, script de índices.
    2. Front: listagem padrão, prévia, Mais ações, modais de ajuste e geração de pagamento.
    3. Relatório PDF, demo, testes de tela, post da wiki "SAX Web: gerenciador de comissões", artefato.
    4. (Depois) Motor na API, gerador e detalhe por item.

## 9. Perguntas ao usuário

1. ~~Por parcela ou por faturamento?~~ **Respondida (20/11/2026):** há clientes nos dois formatos, definido pelo parâmetro. A 1ª etapa trata os dois: por faturamento, `COD_REC = 0`; por parcela, linhas de cartão e "filhas". Os parâmetros entram no catálogo (seção 10).
2. Manter a regra de "dados restritos" (072.04) como no desktop, com vencimento travado no mês e valores ocultos?
3. ~~Estornar pagamento no gerenciador?~~ **Respondida: sim** (decisão 13).
4. Órfãos (`COD_NF`/`COD_REC` que não existem mais): mostrar como "faturamento/título excluído", sem alterar o banco? Virar NULL quebraria as comparações do desktop (`COD_REC = n`).
5. ~~"Paga" ao gerar o título?~~ **Respondida: sim**, como no desktop, mostrando "Pagamento gerado em" (decisões 8 e 12).
6. ~~Medir no 241.~~ O usuário pediu a base **mega**. Foi medida, mas no 241 a `mega_principal` e a `mega_financeiro` estão **vazias (0 tabelas)**: só a `mega_publico` existe (seção 11). **Nova pergunta:** a cópia da mega no 241 está incompleta (restauração em andamento?) ou há outra base com comissões para medir?
7. Ao estornar o pagamento de um título que cobre comissões de várias notas, confirmar o estorno de todas (o título é um só): pode ser assim?

---

## 10. Parâmetros de comissão (levantamento completo, 20/11/2026)

Pedido do usuário: "a forma de cálculo é definida nos parâmetros do sistema; há clientes nos dois formatos (por parcela e por faturamento)". Os parâmetros abaixo devem ser **criados no catálogo do SAX Web** (`api/utils/parametros_catalogo.js`, assunto novo **"Comissões"**). Aqui está só a proposta; nada foi implementado.

### 10.1 Onde o desktop grava

- **Nível sistema** (`principal.parametros`): tela **Parâmetros do sistema**, aba **"Comissão"** (`_Shared/Parametros.pas`/`.dfm`, `tshComissao`, `.dfm` 4107-4470).
  - Leitura: `.pas` 2857-2866 e 3335-3371.
  - Gravação: `.pas` 5218, 5227 e 5275-5296; no primeiro cadastro, 4765-4776 e 5036-5052.
- **Os enum numéricos são gravados pela posição** no combo: `ItemIndex + 1` (`TIPO_PGTO_COMIS`, `LIBER_COMIS`, `BASE_COMIS`, `BASE_COMPART`, `BASE_PEDIDO_COMPART`). Isso explica o caso do `LIBER_COMIS` com comissão por faturamento (10.3).
- **Nível empresa** (`principal.empresas`): tela **Empresa > Parâmetros** (`_Shared/CadEmpresa.pas` 5162-5165, gravação 11486-11489).
- **Quem lê:**
  - `GerencComiss`: TIPO_PGTO_COMIS, COMIS_ORC, BASE_COMIS, COMISSAO_VALOR_BRUTO_ITEM, LIMIT_COMIS, COMISSAO_POR_FAIXA_DE_VALOR, `ZCAD_EMPRFILIAL`.
  - `ParcComis`: CORES e `REC_PADRAO` (empresa).
  - `GeradorComissao`: COMISSAO_POR_FAIXA_DE_VALOR.
  - `GeradorComisOrca`: TIPO_PGTO_COMIS, LIBER_COMIS, LIBERAR_COMIS_REPASSE, BASE_COMIS, BASE_COMPART, COMISSAO_VALOR_BRUTO_ITEM, COMISSAO_PEDIDO_FATURAMENTO, COBRANCA_FRETE, DIAS_VISTA.
  - `uComissaoUtils`: TIPO_PGTO_COMIS, LIBER_COMIS, LIBERAR_COMIS_REPASSE, BASE_COMIS, BASE_COMPART, COMISSAO_VALOR_BRUTO_ITEM, COMISSAO_POR_FAIXA_DE_VALOR, PERIODO_COMISSAO_FAIXA_VALORES, COBRANCA_FRETE, DIAS_VISTA.
  - `uComisVende`: COMISSAO_VALOR_BRUTO_ITEM, TIPO_PGTO_COMIS, COMISSAO_POR_FAIXA_DE_VALOR.
  - `GeraComissaoNF` (faturamento): TIPO_PGTO_COMIS, LIBER_COMIS, LIBERAR_COMIS_REPASSE, BASE_COMIS, BASE_COMPART, COMISSAO_VALOR_BRUTO_ITEM, COBRANCA_FRETE.
  - O faturamento só chama o cálculo quando a transação gera comissão (`NF.pas` 35089-35090) e, logo depois, lança a conta corrente do vendedor (`TContaCorrenteVendedorUtils.LancarFaturamento`, 35093). Essa conta corrente não depende de parâmetro de comissão.

### 10.2 Lista (padrão = valor padrão da coluna no banco)

| Parâmetro (coluna) | Nível | Valores possíveis (tela do desktop) | O que cada valor faz | Padrão |
|---|---|---|---|---|
| `TIPO_PGTO_COMIS` enum(F,P) | sistema | F "Faturamento", P "Parcela do faturamento" (rótulo: "Para cada vendedor/indicação, gerar um registro de comissão para cada:") | **F**: uma comissão a pagar por nota × vendedor (`COD_REC = 0`), com vencimento na data de saída. **P**: uma por parcela do contas a receber, proporcional ao valor da parcela, com vencimento da parcela; baixa parcial cria comissões "filhas" e o cartão divide por transação. Muda as opções de liberação e de período da faixa. | F |
| `LIBER_COMIS` enum(AF,AP,AC,ACC,M) | sistema | **Com F:** AF "Automática (com a efetuação do faturamento)"; AP "... com a baixa de todas as parcelas do faturamento"; AC "... com a conciliação de todos os cheques que pagaram o faturamento"; "Manual (através do gerenciador)", que **é gravado como ACC** (posição 4). **Com P:** AF; AP "... com a baixa da parcela"; AC "... com a conciliação de todos os cheques que pagaram a parcela"; ACC "... cheques/cartões que pagaram a parcela"; M "Manual". | **AF** nasce liberada. **AP** libera quando a parcela (ou a nota inteira, em F) é baixada e bloqueia no estorno. **AC** espera também os cheques serem compensados (conciliados). **ACC** (só em P) espera cheques e cartões (Conciliadora). **M** só pelo gerenciador. Em F, ACC e M funcionam como manual: o gerador grava `LIBERADO = 'N'` e a API não age (`baixa/comissao.js` 114). | AF |
| `LIBERAR_COMIS_REPASSE` enum(N,S) | sistema | caixa "Liberar comissão no repasse de cheque receb." | Com AC/ACC, cheque repassado a terceiros conta como compensado. | N |
| `BASE_COMIS` enum(C,U,V,VJ,RC,RCJ,RU,RUJ) | sistema | "Base de cálculo da comissão de cada item (x quantidade)": Custo médio, Último custo, Valor unitário, Valor unitário - juros/acréscimos, Rentabilidade (custo médio), Rentabilidade (custo médio) - juros/acréscimos, Rentabilidade (último custo), Rentabilidade (último custo) - juros/acréscimos | Base de cada item × quantidade (`uComisVende.ValorBaseCalculo`, 973): **C** custo médio; **U** último custo; **V** valor vendido; **VJ** valor vendido sem os juros (acréscimo do cliente + da forma de pagamento); **RC/RU** valor vendido menos o custo médio/último custo; **RCJ/RUJ** idem, sem os juros. A regra de comissão ainda pode trocar a incidência. | V |
| `COMIS_ORC` enum(N,S) | sistema | "Comissão no orçamento" Não/Sim; caixas "Base de cálculo sobre o faturamento" (N) e "sobre o pedido" (S) | **N**: a comissão é calculada sobre a nota (`comis_ger`). **S**: é calculada no orçamento/pedido (`comis_gerorca`) e levada à nota. Muda o menu de contexto do gerenciador e libera o gerador s/Pedido (`uMenuSax.pas` 5534). | N |
| `BASE_COMPART` enum(D,R) | sistema | "Em caso de base de cálculo compartilhada" (sobre o faturamento): "Dividir a base igualmente", "Replicar a base integral" | Venda com mais de um vendedor comissionado: **D** divide a base entre eles; **R** cada um recebe sobre a base inteira. A regra de comissão pode decidir por conta própria (`BASE_COMPART` da regra). | D |
| `BASE_PEDIDO_COMPART` enum(D,R) | sistema | o mesmo, "sobre o pedido" (só com `COMIS_ORC = S`) | Igual ao anterior, para a comissão calculada no pedido. | D |
| `COMISSAO_PEDIDO_FATURAMENTO` enum(S,N) | sistema | "Buscar faturamento de devolução" Não/Sim | Com comissão sobre pedido, o gerador s/Pedido também processa os faturamentos (aba "Lista de faturamento", `GeradorComisOrca.pas` 1915 e 1955), para descontar as devoluções. | N |
| `COMISSAO_VALOR_BRUTO_ITEM` enum(S,N) | sistema | caixa "Calcular sob o valor bruto do item" | **S**: base pelo valor bruto do item (sem tirar o desconto); **N**: valor líquido. | N |
| `LIMIT_COMIS` enum(N,S) | sistema | caixa "Limitar o valor total de comissão do faturamento à sua base total de comissão" | No ajuste manual por item, a comissão de um vendedor não passa da base menos a comissão dos outros vendedores da nota (`GerencComiss.pas` 1641-1660, `ComisProdServ` 204/229). | S |
| `COMISSAO_POR_FAIXA_DE_VALOR` enum(S,N) | sistema | caixa "Calcular comissão por faixa de valores" | **S**: o gerador faz uma segunda passada que troca o % pela faixa do total do vendedor no período (`faixa_valores_regra_comissao`); o gerenciador avisa ao filtrar que os valores podem estar desatualizados. | N |
| `PERIODO_COMISSAO_FAIXA_VALORES` enum(DATA_LANCAMENTO, DATA_LIBERACAO, DATA_PAGAMENTO, DATA_VENCIMENTO) | sistema | "Período para cálculo da comissão por faixa de valores": com F só lançamento/liberação; com P também pagamento/vencimento | Qual data da comissão define o mês que soma a faixa: cadastro, liberação, pagamento ou vencimento (`uComissaoUtils.pas` 1020-1025). | DATA_LANCAMENTO |
| `COMPART_COMIS_PED` enum(N,S) | sistema | sem tela: o desktop grava sempre "N" (`Parametros.pas` 4771/5284) | Sem uso. | N |
| `COBRANCA_FRETE` int | **empresa** | "Maneira como é cobrado o frete, outras despesas acessórias, seguro e ICMS ST em orçamentos/pedidos de venda e faturamentos": 0 Todos na primeira parcela; 1 Todos divididos entre as parcelas; 2 Apenas frete na primeira; 3 Apenas outras despesas na primeira; 4 Apenas seguro na primeira; 5 Apenas tributos na primeira | É um parâmetro do financeiro da venda. Na comissão por parcela, o gerador tira da base de cada parcela as despesas que a empresa cobra (frete, outras despesas, seguro, IPI, ICMS ST e retido) do mesmo jeito que as cobrou (`uComissaoUtils.pas` 1587-1640). | nulo (age como 0) |
| `REC_PADRAO` int | **empresa** | código do tipo de recebimento padrão | Tipo de pagamento inicial das parcelas do pagamento de comissão (`ParcComis.pas` 945-952). | 0 |
| `DIAS_VISTA` int | empresa | "Dias à vista" | **Não age na comissão**: a função `AVista` existe no gerador, mas não é chamada (`uComissaoUtils.pas` 954, `GeradorComisOrca.pas` 792/2550). | — |
| `VENDEDOR_PRINC` / `VENDEDOR_SEC` | sistema | já no catálogo (Vendas) | Definem quem entra como vendedor do orçamento novo, e daí em `vend_orca`/`vend_nf` (quem recebe comissão). | — |
| `REGRAS_COMISSAO_MARKETPLACE` | sistema | "Usa regras de comissão para conciliação marketplace" | Comissão marketplace: fora desta tela. | — |

Além dos parâmetros, o cálculo depende de cadastros:
- **transação**: `COMISSAO`, `COMIS_CORTESIA/GARANTIA/REPASSE_PROD/SERV`, `CONSIDERAR_ORIGEM`, `REFERENCIAR`, `TOTAL_NF`;
- **colaborador**: `COMISSIONADO`, `TIPO = 'I'` indicação, fornecedor, plano e centro da comissão;
- **regras de comissão** (360).

### 10.3 Pontos de atenção encontrados

1. **`LIBER_COMIS` com F e "Manual" fica gravado como ACC** (o combo de F tem 4 itens e grava a posição). O catálogo da web deve seguir o mesmo valor para não desarrumar o desktop:
   - com F, oferecer AF/AP/AC/Manual e gravar Manual = ACC;
   - com P, oferecer as 5 opções.
   - O catálogo atual (`parametros_catalogo.js` 274) mostra as 5 opções sempre e chama ACC de "pela conciliação do cartão": precisa ser corrigido.
2. Opções que dependem de outro parâmetro:
   - `LIBER_COMIS` e `PERIODO_COMISSAO_FAIXA_VALORES` dependem de `TIPO_PGTO_COMIS`;
   - `BASE_COMPART` vale com `COMIS_ORC = N`; `BASE_PEDIDO_COMPART` e `COMISSAO_PEDIDO_FATURAMENTO`, com `COMIS_ORC = S`.
   - O catálogo hoje não tem dependência entre parâmetros: a explicação de cada um deve dizer quando vale, e a API recusa (422) combinação que o desktop não grava (ex.: F + M, F + DATA_PAGAMENTO).
3. **Trocar `TIPO_PGTO_COMIS` ou `COMIS_ORC` com comissões já geradas** não refaz as existentes: só as próximas (faturamento ou gerador) seguem o novo valor. A explicação deve avisar.
4. `DIAS_VISTA` e `COMPART_COMIS_PED` **não entram** no assunto Comissões (sem efeito).

### 10.4 Proposta para o catálogo (assunto "Comissões", `ASSUNTOS.comissoes`)

Reaproveitar as entradas que já existem em `RECEBER_SISTEMA`, com a explicação ampliada, como já é feito na conciliação. Rótulo, explicação e tipo propostos:

**Sistema** (Parâmetros > Parâmetros do sistema; gravação 076.01):

| Chave | Tipo e opções | Rótulo | Explicação para o usuário |
|---|---|---|---|
| `TIPO_PGTO_COMIS` | lista: F "Por faturamento (uma comissão por nota)", P "Por parcela (uma comissão por parcela a receber)" | Comissão gerada por | Define se cada vendedor tem uma comissão por nota faturada ou uma por parcela do contas a receber. Por parcela, a comissão acompanha o vencimento e o recebimento de cada parcela. Mudar este parâmetro só vale para as comissões geradas depois (faturamento ou Gerador de comissões). |
| `LIBER_COMIS` | lista dependente: AF "Ao faturar", AP "Ao receber" (F: todas as parcelas; P: a parcela), AC "Ao compensar os cheques", ACC (P) "Ao compensar cheques e cartões" / (F) "Manual", M (só P) "Manual" | Liberação da comissão para pagamento | Quando a comissão fica liberada para gerar o pagamento ao vendedor no Gerenciador de comissões. "Ao receber" libera na baixa e bloqueia de novo no estorno; "ao compensar" espera também o depósito dos cheques ser conciliado (e, por parcela, a conciliação do cartão); "manual" só libera pelo gerenciador. Na comissão por faturamento, a opção manual fica gravada com o código ACC, como no desktop. |
| `LIBERAR_COMIS_REPASSE` | S/N | Cheque repassado conta como compensado | (o texto atual, citando também o Gerenciador de comissões) |
| `BASE_COMIS` | lista: C "Custo médio", U "Último custo", V "Valor vendido", VJ "Valor vendido sem juros/acréscimos", RC "Rentabilidade (venda − custo médio)", RCJ "Rentabilidade sem juros (custo médio)", RU "Rentabilidade (venda − último custo)", RUJ "Rentabilidade sem juros (último custo)" | Base de cálculo da comissão de cada item | Sobre qual valor o % da regra de comissão é aplicado em cada item (já multiplicado pela quantidade). "Sem juros" tira o acréscimo do cliente e da forma de pagamento. A regra de comissão pode usar outra base. |
| `COMISSAO_VALOR_BRUTO_ITEM` | S/N | Calcular sobre o valor bruto do item | Com "Sim", a base usa o valor do item antes do desconto; com "Não", o valor com desconto. |
| `COMIS_ORC` | lista: N "Sobre o faturamento", S "Sobre o pedido" | Comissão calculada sobre | Se a comissão é calculada na nota faturada ou já no orçamento/pedido (e levada à nota ao faturar). Sobre o pedido, libera o "Gerador de comissões sobre pedido". |
| `BASE_COMPART` | lista: D "Dividir a base entre os vendedores", R "Cada vendedor sobre a base inteira" | Venda com mais de um vendedor (sobre o faturamento) | Quando a nota tem mais de um vendedor comissionado, divide a base igualmente entre eles ou repete a base inteira para cada um. Vale com a comissão sobre o faturamento; a regra de comissão pode definir o próprio critério. |
| `BASE_PEDIDO_COMPART` | idem | Venda com mais de um vendedor (sobre o pedido) | O mesmo, para a comissão calculada no pedido. |
| `COMISSAO_PEDIDO_FATURAMENTO` | S/N | Buscar faturamentos de devolução no gerador sobre pedido | Com comissão sobre o pedido, o Gerador de comissões sobre pedido também processa os faturamentos, para descontar as devoluções. |
| `LIMIT_COMIS` | S/N | Limitar a comissão à base da nota | No ajuste manual da comissão de um item, impede que a soma das comissões dos vendedores passe da base de cálculo da nota. |
| `COMISSAO_POR_FAIXA_DE_VALOR` | S/N | Calcular a comissão por faixa de valores | Troca o % pela faixa de valores da regra, conforme o total vendido pelo vendedor no período. Depois de faturar, é preciso rodar o Gerador de comissões para atualizar os valores (o gerenciador avisa). |
| `PERIODO_COMISSAO_FAIXA_VALORES` | lista: DATA_LANCAMENTO "Data de lançamento", DATA_LIBERACAO "Data de liberação", DATA_PAGAMENTO "Data de pagamento" (só por parcela), DATA_VENCIMENTO "Data de vencimento" (só por parcela) | Mês que soma a faixa de valores | Qual data da comissão define o mês usado para somar o total do vendedor na faixa de valores. |

**Empresa** (Empresas > Parâmetros da empresa > Regras das telas; gravação 315.03):

| Chave | Tipo e opções | Rótulo | Explicação |
|---|---|---|---|
| `COBRANCA_FRETE` | lista: 0 "Todas as despesas na primeira parcela", 1 "Despesas divididas entre as parcelas", 2 "Só o frete na primeira parcela", 3 "Só outras despesas na primeira parcela", 4 "Só o seguro na primeira parcela", 5 "Só os tributos (IPI e ICMS ST) na primeira parcela" | Cobrança do frete e das despesas nas parcelas | Como o frete, as outras despesas, o seguro e os tributos da venda entram nas parcelas a receber. Na comissão por parcela, essas despesas são tiradas da base da parcela do mesmo jeito. (Verificar se já está em outro assunto; se estiver, reaproveitar.) |
| `REC_PADRAO` | já existe | Tipo de recebimento padrão | Acrescentar à explicação: é o tipo de pagamento inicial das parcelas ao gerar o pagamento das comissões. |

Enquanto o motor de cálculo não existir na web, a explicação dos parâmetros de cálculo (base, compartilhada, faixa, sobre pedido) deve dizer que **valem no cálculo feito pelo SAX desktop** (faturamento e Gerador de comissões). Os de liberação (`TIPO_PGTO_COMIS`, `LIBER_COMIS`, `LIBERAR_COMIS_REPASSE`) já valem também na baixa e na conciliação do SAX Web.

---

## 11. Medição da mega (servidor 192.168.100.241, 20/11/2026)

Medição feita a pedido do usuário. Foram usadas só consultas `SELECT`/`SHOW`, com as credenciais do `.env` da API sem exibi-las e com `TABLE_SCHEMA` exato no `information_schema`. A API não foi ligada contra o 241. O contêiner `mysql56` não alcança a VPN; a consulta foi feita da máquina, com o cliente `mysql2` da API, por um script de leitura que recusa qualquer comando que não seja `SELECT`/`SHOW`. A VPN caiu e voltou durante a medição.

| Base | Tabelas | Situação |
|---|---|---|
| `mega_principal` | **0** | vazia: sem `parametros`, `empresas`, `cad_nf`, `comis_pgto`, `comis_ger`, `comis_gerorca`, `vend_nf`, `regras_comis` |
| `mega_financeiro` | **0** | vazia: sem `ct_receb`, `ct_pagar`, `contas_comis` |
| `mega_publico` | 355 (cerca de 2,4 milhões de linhas estimadas) | completa |
| `mega_producao`, `mega_xlog`, `mega_pedagogico`, `mega_sped_efd` | — | existem (não usadas aqui) |

O usuário `xkey` tem `ALL PRIVILEGES` (`SHOW GRANTS`), então as tabelas não estão ocultas por falta de permissão: as duas bases estão de fato vazias. Parece uma restauração incompleta.

**O que deu para medir (`mega_publico.cad_vend`):**
- 89 colaboradores, 80 comissionados (56 ativos), nenhuma indicação (`TIPO = 'I'`).
- **Nenhum comissionado com fornecedor, plano financeiro ou centro de custo da comissão.** Como na engepad, gerar o pagamento vai exigir que o usuário informe o fornecedor e o plano no modal, ou cadastre antes no colaborador. Isso reforça a decisão 12 (422 com a lista do que faltar; valores iniciais vindos do colaborador quando houver).
- `prod_comis_montagem` existe vazia (comissão de montagem, fora desta tela).

**O que não deu para medir (fica pendente):**
- valores dos parâmetros de comissão;
- volumes de `comis_pgto`/`comis_ger`/`comis_gerorca`/`contas_comis`;
- comissões por parcela × por faturamento, liberadas, bloqueadas, pagas, devoluções e órfãos;
- índices existentes.

As consultas estão prontas para repetir quando a base estiver completa.

## 12. O que mudou nas decisões (20/11/2026)

| Decisão | Antes | Agora |
|---|---|---|
| 13 Estorno | só a correção do `DELETE /contas_pagar`; "Estornar pagamento" era pergunta | **aprovado** "Estornar pagamento" no gerenciador (tudo ou nada, mostra as comissões de cada título, 072.03 + 115.04), além da correção do `DELETE` |
| 8/12 "Paga" | recomendação | **aprovado**: marcar como paga ao gerar o título, mostrando "Pagamento gerado em" |
| 18 Parâmetros | 8 de sistema + `DIAS_VISTA`/`COBRANCA_FRETE` | assunto "Comissões" com 12 de sistema (inclui `BASE_PEDIDO_COMPART` e reaproveita os 3 já catalogados) + `COBRANCA_FRETE`/`REC_PADRAO` de empresa; `DIAS_VISTA` e `COMPART_COMIS_PED` saem; corrigir `LIBER_COMIS` (opções por tipo, Manual = `ACC` em F) |
| 19 Banco | medir no cliente | a mega do 241 está sem `principal`/`financeiro`; índices continuam propostos, a conferir na base que o usuário indicar |
| Etapa 1 | — | cobre os dois formatos (F e P) desde o início |
