# Pagamentos: "Alterar tipos de pagamento" (alteração dinâmica) no SAX Web — levantamento

Data: 05/12/2026. Desktop `../newsax/Forms And Units/FINANCEIRO/AlteraTipoRecPag.pas` (latin1), o mesmo form da
alteração dinâmica dos recebimentos com `Tag = 1` (`u_menufinanceiro.pas`, `MenuPagar...`, permissão **152.01**).
O levantamento completo do form está em `docs/contas_receber_alteracao_dinamica/levantamento.md`; aqui só o que é do pagar.

## 1. O que o desktop faz com Tag = 1

- **Filtros** (`ExibirDados`): fornecedor, tipo de pagamento, centro de custo (`DEPART`), plano financeiro
  (`CENTRO_CUSTO`), período por lançamento ou vencimento e a empresa escolhida; fixos: `VALOR_PAGO = 0` e
  `AGRUP_DESTINO` nulo ou 0. Descontados, desconto de duplicata, "documentos enviados para cobrança" e vendedor ficam
  desabilitados/ocultos (`FormShow`, linhas ~814-840).
- **Campos gravados** (`btnEfetuarClick`): `TIPO_PAGAMENTO`, `DEPART`, `CENTRO_CUSTO`, `ID_PROJETO`/`ID_ATIVIDADE` e
  `VENCIMENTO = DATE_ADD(VENCIMENTO, INTERVAL n DAY|MONTH)`, num único `UPDATE ct_pagar ... WHERE CODIGO IN (...)`.
  Diferente do receber, o pagar **não** zera o acréscimo (o `ACRESCIMO = ...` só entra com Tag 2). Sem vendedor nem
  comprador.
- **Log:** `Cad.Log('2', 'TIPO DE PAGAMENTO DO DOCUMENTO ...')` (só do título em que o cursor parou) e
  `CAD.LOG('5', 'CONTAS A PAGAR ALTERAÇÃO DINÂMICA' + CODIGOS=...)`.

## 2. Defeitos do desktop (não copiados)

| # | Defeito |
|---|---|
| D1 | Não reconfere na gravação se o título continua em aberto (outro usuário pode ter pago entre filtrar e efetuar). |
| D2 | **Filtro de projeto/atividade ignorado no pagar**: o trecho que acrescenta `ID_PROJETO`/`ID_ATIVIDADE` ao `WHERE` fica dentro do bloco `Tag = 2` (receber); no pagar o quadro de projeto aparece, mas a grade não filtra por ele. Só registrado (decisão 4). |
| D3 | Ignora as permissões de título gerado por faturamento (143.03/.04/.05). |
| D4 | Muda plano/centro/projeto sem tratar o rateio (`ct_rateio`), nem o teto de gastos. |
| D5 | Muda tipo e vencimento de título já enviado ao banco pela remessa de pagamento (o gatilho só marca o cancelamento). |
| D6 | Combo de empresa com todas as empresas (sem a liberação de filial), sem a lista de fornecedores do colaborador e sem a regra da 115.23. |
| D7 | Título sem vencimento com adiamento: `DATE_ADD` resulta nulo numa coluna `NOT NULL`. |
| D8 | Sem prévia "de → para"; o log por título registra só o título do cursor. |

## 3. Permissões

- `152.01` "Acessar" — `PERMISSOES.xml` (`<Chave Item="152">`, "Alterar tipos de pagamento") e
  `FINANCEIRO-TREEVIEW.TRV` (Pagamentos > 152 - Alterar tipos de pagamento). Já existe; nenhum código novo.
- `143` "Pagamentos - Lançamentos - Provenientes de faturamento": `.03` Alterar Vencimento, `.04` Alterar Plano de contas,
  `.05` Alterar Tipo de Pagamento (Pagamentos > Lançamentos/baixas > 143).

## 4. Banco

Sem mudança de estrutura. `ct_pagar` (colunas `TIPO_PAGAMENTO`, `CENTRO_CUSTO`, `DEPART`, `ID_PROJETO`, `ID_ATIVIDADE`,
`VENCIMENTO`, `CHAVE_MVTO`, `AGRUP_DESTINO`, `LIBERADO_PAGAMENTO`, `COMPETENCIA`) com os gatilhos de
`script_ct_pagar_gatilhos.sql`: `alcada_ct_pagar_bu` reabre a aprovação quando mudam valor, fornecedor, plano, centro,
projeto ou empresa e marca o cancelamento da remessa quando muda o vencimento de título RE/AG; `pagamento_titulo`
(NE, RE, AG, PG, ER, CA) e `aprovacao_titulo` (A, P, R, AP, X) são lidos com tolerância (base sem as tabelas: título fora
da alçada e da remessa). Rateio em `ct_rateio` (`PAGAR_ID`, `RECEBER_ID = 0`).

## 5. Implementação

- API: `controllers/financeiro/contas_pagar_alteracao.js` (prévia e efetivação), rotas em `routes/financeiro/contas_pagar.js`
  antes de `/:id`; `montarFiltros` extraído do `index` de `contas_pagar.js` (mesmo comportamento da listagem) para
  "todos os filtrados"; testes em `test/financeiro/contas_pagar_alteracao.test.js`; demo em `demo/dados/pagar_alteracao.js`.
- Front: botão "Alterar (n)" na listagem de Pagamentos e item "Alteração dinâmica" no menu; painel comum
  `public/dist/js/helpers/alteracao_dinamica.js` (recebimentos e pagamentos).
