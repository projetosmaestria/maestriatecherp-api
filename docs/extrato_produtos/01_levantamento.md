# Relatório extrato de produtos (TFRM_RelExtratoProdutos)

Desktop: `RELATORIO/u_relExtratoProdutos.pas` / `.dfm` e os relatórios
`RELATORIO/arquivos_de_relatorio/relatorioExtratoProdutos.fr3` (extrato) e `relatorioMapaMovimentoProdutos.fr3`
(mapa do movimento), abertos em Compras > Relatórios Gerenciais > Relatório Extrato de Produtos e pelo cadastro de
produtos. Permissão 059.01; o "Exibir Fornecedor" depende da 474.01 (que só existe nessa tela: na prática, só o
supervisor a tem).

SAX Web: Compra e Estoque > Estoque > Extrato de produtos (`purchase/product_statement`).

- API: `GET /extrato_produtos` e `GET /extrato_produtos/opcoes`;
- código: `controllers/compra/extrato_produtos.js` (filtros, permissões, paginação e montagem) e
  `services/estoque/extrato_produtos.js` (consultas e funções puras de montagem); reaproveita o cadastro/unidade e os
  documentos da Movimentação de estoque (`controllers/compra/movimentacao_estoque.js`) e a regra dos pedidos de venda a
  entregar (`services/estoque/pedidos_venda.js`);
- testes: `test/compra/extrato_produtos.test.js`.

## O que o desktop faz

Filtros: período, empresa, setor, produto, tipo do movimento (F, A, B, T, Q... ou todos), entrada/saída, situação da
nota, transação, série, CFOP, vendedor, cliente, fornecedor, grupo, subgrupo, marca, "movimentou estoque", unidade
(entrada, saída ou base), custo médio ou último custo, "Pedidos em Aberto", "Financeiro real" e o modo (extrato ou
mapa). Excel por OLE.

- **Extrato**: por empresa, setor e produto, o saldo anterior, cada movimento (data, setor, tipo, número série-NF,
  ENTRADA/SAÍDA, cliente/fornecedor só no TIPO F, observação = transação ou histórico do acerto), a quantidade de
  entrada com o custo médio, a de saída com o unitário e o saldo; rodapé com a contagem, entradas, saídas e saldo,
  estoque atual no setor e, opcionalmente, os pedidos em aberto (`cad_orca` situação EA).
- **Mapa**: por produto, estoque anterior, entradas, saídas, estoque atual, último custo, custo médio, preço médio
  (só com o financeiro real), última entrada e preço da tabela padrão, agrupado por grupo/subgrupo.

Ao imprimir, grava as tabelas temporárias `produto_saldoant` e `tmpNNN`.

## Diferenças e problemas do desktop (corrigidos no SAX Web)

1. **Saldo anterior**: o desktop parte do último balanço de qualquer setor mais o REDIGIT, aplica os filtros do
   relatório (um filtro de transação muda o saldo) e lê o REDIGIT/setor do registro seguinte depois do `Next`. No SAX
   Web: estoque atual do setor (`prod_setor`, unidade base) menos os movimentos de estoque (não cancelados, E/S) desde a
   data inicial — a mesma conta da Movimentação de estoque. Conferido nas bases revtex, dp e cloa: saldo no fim do
   período = estoque atual em todos os produtos (0 diferenças).
2. `if edtGrupo > 0 then P.SUBGRUPO`: o filtro de grupo filtrava o subgrupo. Corrigido.
3. `ATIVO = "S"` escondia o movimento dos produtos inativos. No SAX Web entram todos.
4. A nota (`cad_nf`) era ligada por `CHAVE_MVTO` em todos os tipos, trazendo notas erradas em transferências e
   acertos. No SAX Web só o TIPO F liga a nota; transferência mostra origem → destino e acerto o histórico.
5. Os filtros de cliente e fornecedor não conferiam `CLI_FOR`. Corrigido; filtro de nota (transação, série, CFOP,
   vendedor, cliente, fornecedor ou situação) restringe o relatório aos movimentos de faturamento, e a tela avisa.
6. Movimento X (sem entrada/saída) mexia no saldo acumulado. No SAX Web, cancelado ou sem estoque aparece, em cinza, e
   não muda o saldo. A direção efetiva usa a da transação quando o movimento é X.
7. Tipo padrão = índice 4 (FATURAMENTO, com o erro "FAURAMENTO" no dfm), embora o comentário diga "todos". Padrão
   web: todos.
8. Pedidos em aberto: eram os orçamentos EA filtrados pela data de cadastro, sem converter pelo fator. No SAX Web são
   os pedidos de venda a entregar (AI, AP e FP) pela regra compartilhada, na unidade exibida, que baixam o saldo
   projetado.
9. Financeiro real somava os unitários sem ponderar. No SAX Web: média ponderada do VALOR_UNITARIO das notas do mesmo
   pedido, produto e direção cuja transação gera financeiro e que não estão canceladas.
10. A consulta de saldo anterior do fr3 não filtrava usuário nem data (misturava execuções simultâneas). Sem tabelas
    temporárias no SAX Web.

## Decisões

- `QUANTIDADE`, `VALOR_UNITARIO`, `CUSTO_MEDIO` e `ULT_CUSTO` de `mvto_produtos` estão por unidade base (conferido
  TOTAL = VALOR_UNITARIO × QUANTIDADE); a tela converte para a unidade escolhida (entrada, padrão; saída; base).
- Custo da entrada (médio, padrão, ou último) só com a 009.11; o unitário de venda das saídas de faturamento sempre
  aparece. Fornecedor das entradas e o filtro por fornecedor só com a 474.01.
- Mapa: custo médio das compras = média ponderada do CUSTO_MEDIO das entradas F do período; último custo e última
  entrada = última entrada F até a data final nos setores; preço médio de venda pelas saídas F (com o financeiro real,
  quando marcado); preço da tabela padrão ativa.
- Paginação por blocos (setor + produto); exportação limitada a 20.000 movimentos no extrato e 20.000 linhas no mapa.
- Desempenho (MySQL 5.6, sem CTE/janela): a última entrada usa `MAX(CONCAT(data, LPAD(código)))` e lê pela chave
  (com `IGNORE INDEX (PRODUTO)` acima de 20 produtos: 13 s → 1 s); os pedidos usam `STRAIGHT_JOIN` cad_orca → pro_orca
  (dp: 67 s → 1,3 s).
