# Conciliação marketplace — levantamento do SAX desktop e do banco

Levantamento de 11/11/2026 para a tela nova **Conciliação marketplace** no SAX Web (começando pelo Mercado Livre).
Somente leitura: nada foi alterado no código, no banco ou no desktop. A pesquisa da API do Mercado Pago/Mercado Livre
está em outro documento (outro agente).

Fontes (ramo `develop` do `newsax`, ISO-8859-1; os números de linha são do arquivo convertido para UTF-8, que mantém a
mesma numeração):

- `Forms And Units/FINANCEIRO/uConsultaConciliacaoContaReceberMarketPlace.pas/.dfm` — consulta (lista de lotes + estorno)
- `Forms And Units/FINANCEIRO/uCadastroConciliacaoContaReceberMarketPlace.pas/.dfm` — tela de processamento
- `Forms And Units/FINANCEIRO/uLeituraArquivoMarketPlace.pas` — leitores por layout + gravação (`processarArquivo`)
- `Forms And Units/FINANCEIRO/data_module/u_dm_conciliacaoContaReceberMarketPlace.pas/.dfm` — consultas da lista
- `Forms And Units/FINANCEIRO/entidade/uConciliacaoFinanceiroMarketPlace.pas` (lote), `uConciliacaoContaReceberMarketPlace.pas` e
  `uConciliacaoSaxConciliacaoMarketPlace.pas` (vínculos)
- `Forms And Units/FINANCEIRO/objetos/uEnumConciliacaoMarketPlace.pas` (layouts) e `uEnumTipoConciliacaoMarketPlace.pas` (tipos de lançamento)
- Comissões: `VENDAS/uFrmGestaoComissaoMarketplace.pas`, `uFrmDetalheComissaoMarketplace.pas`, `uFrmCadastroTipoLancaComissaoMarketplace.pas`,
  `VENDAS/entidades/uComissaoMarketplace.pas`, `_Shared/entidade/uTipoLancamentoComissaoMarketplace.pas`,
  `_Shared/objetos/uComissaoMarketplaceUtils.pas`, enumerados em `_Shared/enumerados/uEnumTipoComissaoMarketplace.pas` e
  `uEnumFormaLancamentoComissaoMarketplace.pas`
- Mercado Pago pela API: `_Shared/integracoes/mercadopago/uMercadoPagoPaymentData.pas` e `uParametroIntegracaoMercadoPago.pas`
- Primitivas: `_Shared/DADOS.pas` (`Lanca_Conta` 6283, `Saldo_Conta` 6434, `Gravar_Contas_Mvtos` 6214), `FINANCEIRO/entidade/uContaReceber.pas`

Último ajuste relevante no desktop: commit `8de04ed8d` (16/10/2026, chamado 49959 "conciliação mercado livre não puxa os
valores corretos"): o leitor do Mercado Livre passou a localizar as colunas pelo cabeçalho do relatório do Mercado Pago, e
foi criado o parâmetro "Usa Regras de Comissão Para Conciliação Marketplace" (`REGRAS_COMISSAO_MARKETPLACE`).

---

## 1. Onde fica no desktop

| O quê | Caminho / código |
|---|---|
| Menu | Financeiro > **Conciliação de Contas a Receber - Arquivos MarketPlace** (`u_menufinanceiro.pas:543-547`, abre `TFrmConsultaConciliacaoContaReceberMarketPlace`) |
| Árvore de permissões | `Resources/Permissoes/FINANCEIRO-TREEVIEW.TRV:42` — `465 - Conciliação de Arquivos MarketPlace` |
| Telas ligadas (Vendas) | Vendas > Marketplace: Regras Comissão Marketplace (695), Gerenciador de Comissões Marketplace (696), Tipo Lançamento Comissões Marketplace (697) (`u_menuvendas.pas:1171`, `1457`, `2114`) |
| Credenciais Mercado Pago | Supervisor > Cadastro/parâmetros de empresas > botão direito na empresa > Integrações > Mercado Pago (tabela `integracao_mercadopago`) |
| Parâmetro | Parâmetros do sistema > aba Financeiro > "Usa Regras de Comissão Para Conciliação Marketplace" (`Parametros.dfm`, `principal.parametros.REGRAS_COMISSAO_MARKETPLACE`) |

Layouts aceitos (`uEnumConciliacaoMarketPlace.pas`): B2W, Carrefour, Cnova Boletos, Cnova Cartões, Zoom, Magazine Luiza,
Leroy Merlin (planilha e texto), Madeira Madeira, Olist, Mundo Novo, **Mercado Livre** (arquivo), Precode (API do hub),
Pagar.me (API), WebContinental, Shopee e **Mercado Pago** (API de pagamentos, sem arquivo).

## 2. Fluxo (o que o usuário faz)

### 2.1 Consulta (lista de lotes)
1. Abre a tela (exige 465.01). A grade lista `conciliacao_financeiro_marketplace` (mais recente primeiro: `u_dm_...dfm:9-11`);
   ao mudar de linha mostra os títulos baixados (`conciliacao_mktp_conta_receber` + `ct_receb`) e os lançamentos de conta
   (`conciliacao_mktp_conciliacao_sax` + `mv_conta`) do lote (`u_dm_...pas` `QueryConsultaAfterScroll`; SQL em `u_dm_...dfm:97-106` e `195-203`).
2. "Novo" abre a tela de processamento (`uConsulta...pas:100-112`; a checagem de 465.02 está **comentada**, linhas 102-103).
3. "Estornar" desfaz um lote (ver 5.3; a checagem de 465.03 está **comentada**, linhas 121-122).

### 2.2 Processamento (tela de cadastro)
1. Escolhe o **layout** (`comboLayout`). Para Mercado Livre e os demais layouts de arquivo aparece "Arquivo Retorno"; para
   Precode, Pagar.me e Mercado Pago aparece "Loja"/data e o botão de consulta (`comboLayoutChange`, `uCadastro...pas:1221-1265`).
2. Informa a **data de conciliação** (`dtDataConciliacao`, padrão hoje — `FormShow` 1910).
3. **Mercado Livre (arquivo)**: seleciona o arquivo `.xlsx/.xls/.csv/.txt`; o arquivo é carregado numa grade
   (`editArquivoAfterDialog`, 1445-1516), lido pelo leitor do layout (`lerArquivo`), conferido contra as comissões já
   lançadas no pedido (`validarLancamentosComissaoMarketplace`, 2320-2561) e as abas de dados são exibidas conforme o que o
   arquivo trouxe (Baixa, Comissão, Tarifa, Desconto, Ressarcimento, Comissão do ressarcimento, Devolução, Cancelamento do
   lojista, Frete). As abas são pré-preenchidas com o fornecedor, plano, centro de custo e tipo de pagamento do "Tipo de
   lançamento de comissão" configurado para aquele layout (`getDadosTipoLancamento`, 1926-2054).
   **Mercado Pago (API)**: escolhe a empresa (só as com `integracao_mercadopago.ATIVO = 'S'` e liberadas ao usuário em
   `usuario_filial`, `MercadoPago` 1358-1394), o campo de data do filtro (criação, última atualização, aprovação ou
   liberação do dinheiro) e a data inicial; "Consultar" busca os pagamentos (`btnConsultaClick`, 1052-1134).
4. Confere a grade (pedido do marketplace, título do SAX, valores por tipo; linha vermelha = diferença com a comissão
   lançada — `gdConsDBTvCustomDrawCell` 1916-1924). Clicando numa linha, o painel de detalhe mostra o resultado do pedido:
   valor de venda + frete do pedido, comissões/tarifas lançadas, frete real × frete do canal × frete da empresa e custo
   médio dos produtos (`ExibirDados`, 652-929; `Totalizar`, 992-1029).
5. Preenche a aba **Dados da Baixa** (conta corrente, plano financeiro e centro de custo da baixa) e as abas visíveis dos
   outros tipos (empresa, fornecedor, plano, centro de custo, tipo de pagamento e conta).
6. "Gravar" (`btnGravarClick`, 1141-1163): valida as abas (`validarConciliacao`, `uLeitura...pas:1075-1204`), grava o lote,
   baixa os títulos e lança na conta (`processarArquivo`, 680-1041), lança/marca as comissões de marketplace
   (`lancarComisssaoMarketplace`, `uCadastro...pas:2061-2318`) e mostra o relatório do processamento
   (`imprimirProcessamento`, `uLeitura...pas:452-673`: por grupo "conciliado / não encontrado / baixado antes / erro", com
   totais de venda, comissão, desconto, tarifa/devolução e frete).

## 3. Arquivo importado (layout Mercado Livre)

O leitor (`TLeituraArquivoMarketPlaceMercadoLivre`, `uLeitura...pas:2737-2917`) espera o **relatório de liberações do
Mercado Pago** (comentário da linha 2739-2740; colunas em inglês, maiúsculas, na linha 1 do arquivo). Sem cabeçalho
reconhecido, usa as posições fixas da planilha antiga (colunas 0 a 5).

| Coluna do relatório | Posição antiga | Campo da grade | Uso |
|---|---|---|---|
| `EXTERNAL_REFERENCE` | 0 | `PEDIDO_PARCEIRO` | **Chave do casamento** com `cad_orca.PEDIDO_PARCEIRO_PRECODE`; linha sem valor é ignorada (2849-2851) |
| `GROSS_AMOUNT` | 5 | `VALOR_VENDA` | Valor da baixa do título (bruto). Somado por pedido (2885). A mensagem de erro e o comentário ainda falam em `NET_CREDIT_AMOUNT` (2746, 2799), mas o mapeamento é `GROSS_AMOUNT` (2780) |
| `MP_FEE_AMOUNT` | 4 | `VALOR_COMISSAO` | Comissão (débito); `Abs()` (2860) |
| `FINANCING_FEE_AMOUNT` | 1 | `VALOR_TARIFAS` | Tarifa de parcelamento (débito); `Abs()` (2859) |
| `SHIPPING_FEE_AMOUNT` | 3 | `VALOR_FRETE` | Frete cobrado do vendedor (débito); `Abs()` (2861) |
| `DESCRIPTION` | 2 | (lido, **não usado**) | Tipo da linha (payment, refund…). É lido em 2853-2856 mas nenhuma regra usa |
| — | 6 (antes) | `VALOR_DEVOLUCAO` | Hoje sempre 0 (coluna −1): "no relatório a devolução vem em linhas DESCRIPTION = refund" (2747, 2808) |

Várias linhas do mesmo `EXTERNAL_REFERENCE` são **somadas** numa linha só (`Locate` por `PEDIDO_PARCEIRO`, 2865-2902).
Desconto, ressarcimento, comissão do ressarcimento e cancelamento do lojista não existem neste layout.

Layout **Mercado Pago (API)** (`TLeituraArquivoMarketPlaceMercadoPago`, 3588-3766; `uMercadoPagoPaymentData.pas:402-456`):
`GET {URL}/v1/payments/search?sort=date_created&criteria=desc&range=<campo>&begin_date=NOW-<n>DAYS&end_date=NOW&offset=&limit=1000`
com `Authorization: Bearer <ACCESS_TOKEN>` de `integracao_mercadopago` da empresa. Usa só os pagamentos com
`money_release_status = 'released'` (3689); `external_reference` → pedido; `transaction_details.total_paid_amount` →
`VALOR_VENDA`; soma de `fee_details[].amount` → `VALOR_TARIFAS` (lançada como **tarifa**, não comissão);
`transaction_details.net_received_amount` → `VALOR_LIQUIDO_RECEBER` (só exibição). Frete e comissão não são separados.

## 4. Casamento com o SAX

Consultas montadas no construtor (`uLeitura...pas:358-371`):

```sql
-- título a receber (FQueryDadosSAX)
select r.CODIGO CONTA_RECEBER_ID, co.CODIGO PEDIDO_SAX, co.COD_EXTERNO PEDIDO_EXTERNO, nf.CODIGO FATURAMENTO_ID, r.DOCUMENTO
  from <financeiro>.ct_receb r
  join cad_nf nf on nf.CODIGO = r.CHAVE_MVTO
  join cad_orca co on co.CODIGO = nf.PEDIDO
 where co.PEDIDO_PARCEIRO_PRECODE = :PEDIDO and r.PARCELA = 1
-- pedido sem título (FQueryPedidoSax, só no layout Mercado Pago)
select co.CODIGO PEDIDO_SAX, co.COD_EXTERNO, nf.CODIGO FATURAMENTO_ID, nf.SITUACAO_NFE
  from cad_orca co left join cad_nf nf on nf.PEDIDO = co.CODIGO
 where co.PEDIDO_PARCEIRO_PRECODE = :PEDIDO
```

- **Chave única**: número do pedido do marketplace = `cad_orca.PEDIDO_PARCEIRO_PRECODE` (varchar(50), índice
  `IDX_PEDIDO_PARCEIRO_PRECODE`). O nome é da Precode, mas é o campo onde os hubs (Precode, Plug4Market, AnyMarket) gravam o
  número do pedido no marketplace. Não há campo próprio para *pack id*, *order id* e *payment id* do Mercado Livre.
- O título é achado **pela nota** (`ct_receb.CHAVE_MVTO = cad_nf.CODIGO` e `cad_nf.PEDIDO = cad_orca.CODIGO`): pedido não
  faturado (sem nota) fica "DOCUMENTO NÃO ENCONTRADO" (`processarArquivo` 737-741).
- **Só a parcela 1** é procurada e baixada (`PARCELA = 1`, linha 371). Pedido com mais de um título: os demais ficam em aberto.
- Mais de uma nota para o mesmo pedido: a consulta devolve várias linhas e o leitor usa a primeira (sem ordem definida).
- **Valor e data não entram no casamento**: não há comparação entre o valor do título e o valor do arquivo, nem tolerância.
- Filial: não é conferida (o arquivo do Mercado Livre não tem empresa; no layout Mercado Pago a empresa escolhida só define
  o token).

## 5. O que grava

### 5.1 Lote — `principal.conciliacao_financeiro_marketplace`
Uma linha por processamento (`uConciliacaoFinanceiroMarketPlace.pas:286-397`): layout (`MARKETPLACE`), data/hora do
processamento, usuário, **data de conciliação** e, para cada tipo (baixa, comissão, tarifas, desconto, ressarcimento,
comissão do ressarcimento, devolução, cancelamento do lojista, frete), empresa, fornecedor, plano financeiro, centro de
custo, tipo de pagamento e conta corrente escolhidos nas abas. `DATA_ESTORNO` é preenchida no estorno (399).

### 5.2 Por linha conciliada (`processarArquivo`, `uLeitura...pas:715-1040`)
Pulos: `VALOR_REPASSE <> 0 e = VALOR_VENDA` → "AJUSTE/REPASSE" (732-736); sem título → "DOCUMENTO NÃO ENCONTRADO"; título
já baixado (`ValorPago > 0 e DataPagamento > 0`, `uContaReceber.pas:875-878`) → "DOCUMENTO BAIXADO ANTERIORMENTE".

Para os demais, **sem transação** (cada passo grava na hora):

| Passo | Tabela | Detalhe |
|---|---|---|
| Baixa do título | `financeiro.ct_receb` | `DATA_PGTO` = data de conciliação, `VALOR_PAGO` = `VALOR_VENDA` (bruto do arquivo), sem desconto/juros (o desconto pela comissão está comentado, 756-757) (754-758) |
| Integração | pendência Onvio + mensagem de baixa no WhatsApp (760-761) | |
| Vínculo título | `principal.conciliacao_mktp_conta_receber` (`TIPO = 'BAIXA'`) | 763-765 |
| Crédito na conta | `financeiro.mv_conta` (`C`, valor pago, conta/plano/centro da baixa, **já conciliado** com `DATA_CONCILIACAO` = data de conciliação; `DATA_MVTO` = **hoje**, `DADOS.pas:6311`) | `Lanca_Conta` 767-775 |
| Vínculo lançamento | `principal.conciliacao_mktp_conciliacao_sax` (`TIPO = 'BAIXA'`) | 777-779 |
| Saldo | `financeiro.ct_mvto.SALDO_SISTEMA` (+) | `Saldo_Conta` 781-788 (o `SALDO_CONCILIADO` não é atualizado, embora o lançamento entre conciliado) |
| Ligação baixa | `financeiro.contas_mvtos` (`CT_PAGAR_RECEB` = título, `MVTO_CONTA`, `PAGAR_RECEB = 'R'`, `COD_BAIXA` novo) | `getProximoCodigoBaixa` + `Gravar_Contas_Mvtos` 790-791 |
| Comissão (> 0) | `mv_conta` **débito** na conta da baixa (a conta da comissão é forçada igual à da baixa, `uCadastro...pas:1283`), plano/centro da comissão; vínculo `COMISSAO`; saldo; `contas_mvtos` com o mesmo `COD_BAIXA` | 793-819 |
| Frete, tarifa, desconto, comissão do ressarcimento, devolução, cancelamento do lojista (> 0) | idem, **débito** na conta de cada aba | 821-875, 877-903, 933-1015 |
| Ressarcimento (> 0) | idem, **crédito** | 905-931 |
| Log | `log` ("BAIXA E CONCILIAÇÃO DO DOCUMENTO …") | 1018-1019 |

Não gera **contas a pagar** para comissão/tarifa/frete: só lançamentos diretos na conta. Empresa, fornecedor e tipo de
pagamento de cada aba são exigidos na validação e gravados no lote, mas **não são usados** na gravação.

### 5.3 Comissões de marketplace (`lancarComisssaoMarketplace`, `uCadastro...pas:2061-2318`)
Para cada tipo (produto, frete, tarifa, desconto, ressarcimento, comissão do ressarcimento, devolução, cancelamento):
- sem comissão lançada e com diferença → cria `principal.comissao_marketplace` (pedido, vendedor do pedido, tipo, tipo de
  lançamento "automático conciliação" do layout, parcela 1, base = venda, valor do arquivo — negativo se o tipo é `DEBITO`,
  `CONCILIACAO_FINANCEIRO_MKTP_ID` do lote, API do hub do pedido) — só se o pedido está como pedido/faturado (2077-2116);
- com comissão lançada → marca `IDENTIFICADO_CONCILIACAO = 'S'` (2146-2155 e seguintes).

### 5.4 Estorno (`uConsulta...pas:114-223`)
Para cada título do lote: zera data e valor pago (`estornarRecebimento`, `uContaReceber.pas:694-698`), grava, log e apaga os
`contas_mvtos` do título (`excluirContasMovimentos`). Para cada lançamento do lote: devolve o saldo (`Saldo_Conta` com o
sinal invertido), apaga o `mv_conta` e o rateio. Por fim grava `DATA_ESTORNO` no lote. Os vínculos ficam (o tipo
`ESTORNO` do enum nunca é gravado) e as comissões criadas/marcadas pelo lote **não são desfeitas**.

## 6. Regras e casos especiais

- **Diferença de valor**: não existe. O título é baixado pelo valor bruto do arquivo, seja ele maior ou menor que o título
  (sem baixa parcial, sem juros/desconto, sem crédito do cliente).
- **Tarifas/comissão/frete**: viram débitos diretos na conta (líquido na conta = bruto − débitos). Com o parâmetro
  `REGRAS_COMISSAO_MARKETPLACE = 'S'`, a comissão do arquivo é comparada com a calculada pelas regras de comissão do pedido
  (`comissao_marketplace`); diferença marca a linha em vermelho e o "Gravar" cria a comissão que falta (2340-2353).
- **Estornos/devoluções (refund)**: no Mercado Livre a linha `refund` tem `GROSS_AMOUNT` negativo e é somada ao valor de
  venda (reduz a baixa); as taxas da linha de refund são somadas com `Abs()` como se fossem novos débitos. Devolução total
  (bruto = 0) ainda lança os débitos das taxas. Nenhuma regra olha o `DESCRIPTION`.
- **Pedido sem nota / não faturado**: não baixa. **Título já baixado**: não baixa nem lança taxas.
- **Parcelas/antecipação**: só parcela 1; antecipação (liberação antecipada) não é tratada. No layout Mercado Pago só entra
  pagamento com dinheiro **liberado** (`released`).
- **Frete**: no detalhe do pedido, compara o frete real (`cad_orca.VALOR_FRETE_API`) com o frete do canal (comissão de frete)
  e mostra o frete da empresa (diferença) — só exibição.
- Validação das abas (`uLeitura...pas:1075-1204`): plano e conta da baixa obrigatórios; para cada aba visível, fornecedor,
  plano e tipo de pagamento obrigatórios; centro de custo e as contas das outras abas **não** são exigidos.

## 7. Permissões

| Código | Função (`PERMISSOES.xml:2827-2832`, `permissoes_funcoes`) | Uso no desktop |
|---|---|---|
| 465.01 | Acessar | Abre a tela (`u_menufinanceiro.pas:546`) |
| 465.02 | Processar | **Não conferida** (comentada em `uConsulta...pas:102`) |
| 465.03 | Estornar | **Não conferida** (comentada em `uConsulta...pas:121`) |
| 695.01–04 | Regra comissão marketplace: Acessar, Novo, Alterar, Excluir | Vendas > Regras Comissão Marketplace |
| 696.01–06 | Comissão marketplace: Acessar, Recálculo, Novo, Alterar, Excluir, Relatório | Gerenciador de comissões (`uFrmGestaoComissaoMarketplace.pas:142-429`) |
| 697.01–04 | Tipo Lançamento comissão marketplace: Acessar, Novo, Alterar, Excluir | `u_menuvendas.pas:2117` (697 tem funções em `permissoes_funcoes`, mas **não tem item** em `permissoes_item` na engepad nem linha nos `.TRV`) |

Na engepad os três códigos 465.01–03 existem em `permissoes_funcoes` e o item 465 em `permissoes_item` (módulo 3, Financeiro).
O 465 serve para a tela nova (não é preciso código na faixa 1000+). Faltam no desktop as conferências de 465.02/465.03.

## 8. Parâmetros

| Parâmetro | Nível / tabela | Onde age |
|---|---|---|
| `REGRAS_COMISSAO_MARKETPLACE` (S/N) — "Usa Regras de Comissão Para Conciliação Marketplace" | sistema, `principal.parametros` (`ZCAD_PARAREGRAS_COMISSAO_MARKETPLACE`, `DADOS.pas:1865`) | `validarLancamentosComissaoMarketplace` (2342…) e `ExibirDados` (834). **A coluna não existe na engepad local** (criada pelo script do desktop de 16/10/2026) |
| `ZCAD_EMPRRAZAO_SOCIAL` | empresa | só no cabeçalho do relatório do processamento |
| `integracao_mercadopago` (`ATIVO`, `URL`, `PUBLIC_KEY`, `ACCESS_TOKEN`) | por empresa | layout Mercado Pago (token da consulta) |
| `empresas.IMPORTAR_CONCILIACAO_PRECODE` | empresa | layout Precode (não usado pelo Mercado Livre) |

Não há parâmetro de tolerância, de conta padrão ou de plano padrão: tudo vem das abas (pré-preenchidas pelo "Tipo de
lançamento de comissão" do layout, tabela `tipo_lancamento_comis_marketplace`).

## 9. Tabelas (estrutura, índices, medições na engepad)

Todas em `engepad_principal`, salvo indicação. Medições de 11/11/2026 (contagens; nenhum dado pessoal copiado).

| Tabela | Registros | Chave / índices | Observações |
|---|---|---|---|
| `conciliacao_financeiro_marketplace` | 0 | PK `ID` só | 54 colunas de vínculo (empresa/fornecedor/plano/centro/tipo pgto/conta × 9 tipos), todas `int NULL`, sem FK nem índice. `MARKETPLACE` enum vai até `SHOPEE`: **falta `MERCADO_PAGO`** (o desktop grava esse valor) |
| `conciliacao_mktp_conta_receber` | 0 | PK `ID` só | `CONTA_RECEBER_ID int NOT NULL DEFAULT 0`, `CONCILIACAO_FINANCEIRO_MKTP_ID NULL`, `TIPO enum('BAIXA','ESTORNO')`. **Sem índice** em nenhum dos dois vínculos, sem FK, sem unicidade (o mesmo título pode entrar em dois lotes) |
| `conciliacao_mktp_conciliacao_sax` | 0 | PK `ID` só | `CONCILIACAO_ID` (= `financeiro.mv_conta.CODIGO`), `CONCILIACAO_FINANCEIRO_MKTP_ID`, `TIPO` enum de 9 tipos. Sem índice/FK |
| `comissao_marketplace` | 0 | PK; idx `PEDIDO_ID`, `VENDEDOR_MARKETPLACE_ID`; FK `cad_orca` e `publico.cad_vend` com **ON DELETE CASCADE** | `TIPO_LANCAMENTO_ID` e `CONCILIACAO_FINANCEIRO_MKTP_ID` sem índice; `API_INTEGRACAO` só PRECODE/PLUG4MARKET/ANYMARKET |
| `tipo_lancamento_comis_marketplace` | 0 | PK só | `LAYOUT_MARKETPLACE_CONCILIACAO` enum vai até `PRECODE` (faltam PAGAR.ME, WEBCONTINENTAL, SHOPEE, MERCADO_PAGO); `TIPO_COMISSAO_MARKETPLACE` sem `CUPOM`; unicidade layout+tipo só na tela (`uFrmCadastroTipoLanca...pas:126-150`) |
| `integracao_mercadopago` | 0 | PK só | **Sem unicidade por `EMPRESA_ID`**; `ACCESS_TOKEN` em texto puro |
| `integracao_mercadolivre` | 0 | PK só | `TOKEN`, `URL`; sem unicidade por empresa; o desktop só usa para saber se está ativa (`uIntegracaoMercadoLivre.pas`) |
| `publico.fornecedor_marketplaces_ids` | 0 | PK; único (`FORNECEDOR_ID`,`MARKETPLACE`,`MARKETPLACE_ID`); FK `cad_forn` CASCADE | id do fornecedor/marketplace (ex.: seller id); modelo `models/compra/fornecedor_marketplaces_ids.js` |
| `regra_comis_marketplace*` (10 tabelas), `item_comissao_*_marketplace` | 0 | — | regras de comissão por produto/grupo/marca/empresa… |
| `cad_orca` | 2.859 | PK `CODIGO`; idx `COD_EXTERNO`, `IDX_PEDIDO_PARCEIRO_PRECODE` | `PEDIDO_PARCEIRO_PRECODE`: 11 preenchidos, 2.718 vazios, 130 nulos, 0 repetidos. `MARKETPLACE='S'`: 0; `PRECODE='S'`: 0; `MERCADOLIVRE_FULFILLMENT='S'`: 0; `MARKETPLACE_INTERMEDIADOR_ID`: 0 preenchidos (2.856 zero, 3 nulos); `INTERMEDIADOR_PAGAMENTO_ID`: 0; órfãos: 0 |
| `cad_nf` | 30.413 | PK `CODIGO`; idx `PEDIDO` | `MARKETPLACE_INTERMEDIADOR_ID > 0`: 6 (5 fornecedores distintos), órfãos 0 |
| `financeiro.ct_receb` | 6.889 | PK; idx `DOCUMENTO`, `CHAVE_MVTO`, `PARCELA` | casamento por `CHAVE_MVTO` + `PARCELA` (índices separados) |
| `financeiro.mv_conta` | 43.923 | PK; idx `CONTA`, `DATA_MVTO` | |
| `financeiro.contas_mvtos` | 52.992 | PK; único (`CT_PAGAR_RECEB`,`MVTO_CONTA`,`PAGAR_RECEB`,`COD_BAIXA`) | |
| `financeiro.ct_mvto` | 23 | — | saldos das contas |

Resumo da revisão: as tabelas próprias da rotina estão vazias (engepad e demo), sem índices nos vínculos e com enums
defasados em relação ao desktop. Como o desktop grava `0` para "sem vínculo", a regra do projeto vale: validar na API, sem
chave estrangeira nesses campos; índices em `CONCILIACAO_FINANCEIRO_MKTP_ID` e `CONTA_RECEBER_ID`/`CONCILIACAO_ID` e
ampliação dos enums iriam num script em `api/scripts_banco/` (a apresentar antes de aplicar).

## 10. Dados na engepad

- **Não há venda do Mercado Livre na engepad**: nenhum pedido com `MARKETPLACE='S'`, `PRECODE='S'`, fulfillment ML ou
  intermediador; nenhuma comissão, regra, lote ou vínculo de marketplace; `integracao_mercadopago` e
  `integracao_mercadolivre` vazias (o mesmo nos bancos `demo_*`).
- Os 11 pedidos com `PEDIDO_PARCEIRO_PRECODE` (07/2026, filiais 1 e 2) têm 10 dígitos começando por "45" (um com 6
  dígitos): não têm o formato do número de pedido do Mercado Livre (16 dígitos, começando por "2000"); 7 deles têm título
  parcela 1 ligado por nota. Servem para testar o casamento, não para validar o Mercado Livre.
- `publico.conf_ftp_mercadolivre` tem 2 linhas (configuração de FTP antiga, não usada pela conciliação).
- Campo do id do pedido ML hoje: **só** `cad_orca.PEDIDO_PARCEIRO_PRECODE`. Não há campo para *pack id* (carrinho com
  vários pedidos), *shipment id* nem *payment id*. `COD_EXTERNO` (bigint) é do pedido no hub/loja, não do marketplace.
- Para testar de verdade será preciso a base de um cliente que vende no Mercado Livre (ou um relatório real) — ver perguntas.

## 11. O que reaproveitar no SAX Web

| Peça | Onde | Como serve |
|---|---|---|
| **Serviço único de baixa** | `api/services/financeiro/baixa/` (`index.js`, `receber.js`, `conta.js`, `titulo.js`) | Regra do `api/CLAUDE.md`: ninguém grava `VALOR_PAGO`/`DATA_PGTO`/`contas_mvtos` fora dele. A conciliação marketplace deve compor `conta` + `titulo` na transação dela, como a conciliadora. Tem baixa parcial, juros/desconto, crédito do cliente e `gerarPagamentoBaixado` (título a pagar já baixado e conciliado, usado para taxas) |
| **Conciliadora de cartões** | `api/services/financeiro/conciliadora/` (`baixa.js`, `localizacao.js`, `vinculo_manual.js`, `cliente_http.js`, `aviso_cron.js`), `controllers/financeiro/conciliacao_cartao.js`; front `app/Controllers/Financial/Card_reconciliation.php` (433.87) + `public/dist/js/financial/card_reconciliation/` | Modelo mais próximo: lote + itens, busca na API externa com token por empresa, localização do título, vínculo manual, baixa e estorno em transação reproduzindo as gravações do desktop (para um estornar o que o outro conciliou), taxa como `ct_pagar` baixado, aviso por cron |
| **Conciliação bancária** | `api/services/financeiro/conciliacao/` (`extrato.js`, `sugestao.js`, `regras.js`), `controllers/financeiro/conciliacao_bancaria*.js`; front `Conciliations.php` (120) + `public/dist/js/financial/conciliations/` | Telas de sugestão/casamento, ações por linha (baixa de título, título novo, lançamento direto por regra), filtro avançado. O crédito líquido do repasse do Mercado Pago no banco pode depois casar com o extrato |
| **Loja de integrações** | `api/utils/integracoes_catalogo.js:68` (`mercadolivre`, flag `integracao_mercadolivre`) e `:93` (`mercadopago`, flag `integracao_mercadopago`), ambas `desktop(...)` = "a refatorar"; front `app/Views/param/integracoes/loja.php` | Já listam Mercado Livre e Mercado Pago. A Loja só registra a ativação (`integracao_empresa`); as credenciais continuam nas tabelas `integracao_*` por empresa. Falta a tela web de credenciais (e, com OAuth do Mercado Livre, refresh token) |
| **Fornecedor × marketplace** | `models/compra/fornecedor_marketplaces_ids.js` (`publico.fornecedor_marketplaces_ids`) | Fornecedor "Mercado Livre"/"Mercado Pago" para títulos a pagar de taxas e id do vendedor no marketplace |
| Pedido | `models/vendas/pedido.js` (`COD_EXTERNO` linha 17, `MARKETPLACE_INTERMEDIADOR_ID` 594, `INTERMEDIADOR_PAGAMENTO_ID` 596) | **Não mapeia** `PEDIDO_PARCEIRO_PRECODE`, `MARKETPLACE`, `MERCADOLIVRE_FULFILLMENT` nem `VALOR_FRETE_API`: precisam entrar no modelo ou em SQL próprio |
| Regras de comissão | `app/Controllers/General/Commission_rules.php` (360 — regras de comissão de **vendedores**) | Não é a comissão de marketplace (695/696/697 não têm tela web). Serve só como molde de tela |
| Nenhum uso de Mercado Pago/Livre na API | — | Fora o catálogo, não há código da API que leia `integracao_mercadopago`, `integracao_mercadolivre`, `PEDIDO_PARCEIRO_PRECODE` ou `comissao_marketplace` |

## 12. Defeitos encontrados no desktop

1. **Comissão do Mercado Livre lançada sem plano financeiro**: o leitor ML nunca liga `FValidarComissao`
   (`uLeitura...pas:2836-2902`), então a aba Comissão fica escondida e não é validada nem pré-preenchida, mas
   `processarArquivo` lança a comissão (`MP_FEE_AMOUNT`) com plano/centro 0 (793-819).
2. **Contas das abas não validadas**: tarifa, frete, desconto, devolução etc. lançam em `edtConta*`, que a validação não exige
   (1075-1204) → lançamento na conta 0 se ficar em branco.
3. **Sem transação**: lote gravado antes; cada título é baixado e lançado passo a passo; erro no meio deixa baixa sem
   lançamento (ou lançamento sem vínculo). `lancarComisssaoMarketplace` roda depois e um erro nele aparece como "não foi
   possível processar" com as baixas já feitas (`uCadastro...pas:1149-1161`).
4. **Comissão ID 1 corrompida / FK**: com o parâmetro diferente de 'S', `validarLancamentosComissaoMarketplace` grava
   `LANCAMENTO_*_ID := 1` (2358, 2383, …) e `lancarComisssaoMarketplace` então abre `comissao_marketplace` ID 1 e a marca
   como identificada (2146-2155 …); se o ID 1 não existe, tenta inserir comissão vazia (pedido 0) e falha na FK.
5. **Ressarcimento grava no campo do desconto**: `cdsLANCAMENTO_COMISSAO_DESCONTO_ID` em vez de `..._RESSARCI_ID` (2450, 2458).
6. **Diferença com comissão já lançada não é corrigida**: com erro e ID > 0 não faz nada (2136-2155): só cria quando não há.
7. **Débito/crédito do tipo de lançamento**: a tabela guarda `CREDITO`/`DEBITO`, mas o detalhe compara com `'C'`
   (`ExibirDados` 959 + `Totalizar` 1017): todo tipo aparece como débito no resultado do pedido.
8. **Refund do Mercado Livre**: taxas da linha de devolução somadas com `Abs()` como novos débitos; `DESCRIPTION` lido e não
   usado; devolução total ainda lança taxas (2853-2902).
9. Mensagem de erro do cabeçalho cita `NET_CREDIT_AMOUNT`, mas a coluna exigida é `GROSS_AMOUNT` (2780 × 2799).
10. **Enum do banco sem `MERCADO_PAGO`** em `conciliacao_financeiro_marketplace.MARKETPLACE` (e sem os 4 últimos layouts em
    `tipo_lancamento_comis_marketplace`): gravar o lote do Mercado Pago falha (modo estrito) ou grava vazio.
11. `TEnumConciliacaoMarketPlace.indexOf` não tem `cmpPrecode` na lista (deslocamento de índice a partir de Pagar.me).
12. `Lanca_Conta` ignora a data passada: `DATA_MVTO` = data do dia (`DADOS.pas:6311`), não a data de conciliação; e recupera o
    código do lançamento por `SELECT … ORDER BY CODIGO DESC LIMIT 1` (corrida entre usuários). O saldo conciliado não é
    atualizado embora o lançamento entre conciliado.
13. Estorno: não confere 465.03, não verifica se o lançamento já foi conciliado no extrato, não desfaz as comissões
    criadas/marcadas pelo lote e não marca os vínculos (enum `ESTORNO` sem uso). "Novo" também não confere 465.02.
14. Layout Mercado Pago: `TResult.Create` na primeira página antes de ler o total (vazamento e progresso 0,
    `uLeitura...pas:3676-3682`); `FreeAndNil(json)` libera um objeto que pertence ao array (3762); erro HTTP vira
    `Result = -99` e o laço segue sem avisar (`uMercadoPagoPaymentData.pas:445-451`).
15. Só a parcela 1 é baixada; mais de uma nota por pedido escolhe uma sem critério.
16. (Fora da rotina, visto de passagem) `TContaReceber.excluir` apaga de `ct_pagar`, não de `ct_receb` (`uContaReceber.pas:700-711`).

## 13. Perguntas para o usuário

1. **Origem dos pedidos do Mercado Livre**: chegam por hub (Precode, Plug4Market, AnyMarket) ou por integração direta? O
   número gravado em `PEDIDO_PARCEIRO_PRECODE` é o *order id* ou o *pack id* do Mercado Livre? Qual cliente usa hoje, para
   termos dados reais de teste?
2. **Baixa pelo bruto ou pelo líquido?** Manter o desktop (baixa do título pelo bruto + débitos diretos de comissão, tarifa
   e frete) ou fazer como a conciliadora (taxas como títulos a pagar já baixados ao fornecedor Mercado Livre/Mercado Pago)?
3. **Diferença de valor** entre o título e o bruto do Mercado Livre: baixa parcial (saldo fica em aberto), desconto, ou
   bloquear a linha para conferência manual? Qual tolerância?
4. **Devolução/estorno (refund, chargeback, mediação)**: se o título já foi baixado, gerar débito na conta, título a pagar
   ou estornar a baixa? Devolução parcial?
5. **Data da baixa**: data de liberação do dinheiro (`money_release_date`), data do pagamento ou a data escolhida na tela?
6. **Conta da baixa**: uma conta "Mercado Pago" (saldo no Mercado Pago, transferido depois ao banco e conciliado pelo
   extrato) ou direto no banco?
7. **Parcelas**: pedido com mais de um título — baixar todas as parcelas do pedido (o Mercado Livre paga de uma vez) ou só a 1?
8. **Comissões de marketplace** (`comissao_marketplace`, regras 695/696/697): manter a conferência com as regras e a
   criação automática da comissão (parâmetro `REGRAS_COMISSAO_MARKETPLACE`) nesta etapa, ou deixar para depois?
9. **Pedido sem nota ou sem título**: só listar como pendente, ou permitir vincular manualmente a um título (como o vínculo
   manual da conciliadora)?
10. **Configuração por empresa**: guardar conta, plano e centro de custo padrão de cada tipo (baixa, comissão, tarifa, frete,
    devolução) por empresa, em vez de digitar a cada lote?
11. **Credenciais**: usar o `integracao_mercadopago` atual (token por empresa) ou criar a tela web de integração na Loja
    (com OAuth do Mercado Livre)? Uma empresa pode ter mais de uma conta Mercado Livre?
12. **Estorno do lote**: estornar o lote inteiro (como o desktop) ou por pedido? Bloquear quando o lançamento já foi
    conciliado no extrato?
13. **Compatibilidade com o desktop**: a web deve gravar nas mesmas tabelas (`conciliacao_financeiro_marketplace` e vínculos)
    para o desktop listar e estornar o que a web conciliou (exige incluir `MERCADO_PAGO` no enum), ou tabelas novas?
14. **Permissões**: usar 465.01 (consultar), 465.02 (processar) e 465.03 (estornar) e acrescentar funções novas no 465
    (ex.: relatórios, vínculo manual), com o ajuste no `PERMISSOES.xml`?
15. Os defeitos 1, 4, 5 e 10 afetam quem usa o desktop hoje: corrigir no desktop também?
