# Produtos sem movimentação (Vendas > Relatórios gerenciais)

Relatório do desktop `_Shared/forms_relatorio/u_relProdutosSemMovimentacao.pas` (menu Vendas > Relatórios Gerenciais,
`u_menuvendas.pas`) levado ao SAX Web. Levantamento e decisões aprovadas em 02/12/2026 ("todas conforme proposto,
2a, 3b, 7a, 9b").

- API: `GET /produtos_sem_movimento` (`controllers/vendas/produtos_sem_movimento.js`, filtros e colunas em
  `produtos_sem_movimento_filtros.js`, contas em `services/vendas/produtos_sem_movimento.js`, teste em
  `test/vendas/produtos_sem_movimento.test.js`).
- Tela: `sales/products_without_movement` (`app/Controllers/Sales/Products_without_movement.php`,
  `public/dist/js/sales/products_without_movement/`).
- Permissão: 1044 - Relatório de produtos sem movimentação (01 Consultar, 02 Relatórios), script
  `scripts_banco/script_produtos_sem_movimento.sql`; no desktop, `PERMISSOES.xml` e os TRV de Vendas.
- Ajuda: post da wiki `saxweb-produtos-sem-movimentacao`.

## Como o desktop faz

- **Filtros:** empresa ("TODAS" ou uma), marca, grupo, subgrupo, setor, situação do estoque (todas, negativo,
  positivo, zerado), dias (padrão 30) e data final (hoje; a inicial é a final menos os dias), % mínimo de giro
  (0 a 100, obrigatório só no Imprimir) e agrupamento (nenhum, marca, grupo, subgrupo).
- **Cálculo** (`ApurarSaldoProduto` e `qrySaldos` do `.dfm`), produto a produto, só ativos:
  - saldo anterior: todos os movimentos antes da data inicial;
  - vendas: saídas de faturamento (TIPO F) com transação do tipo V, pela data de saída/entrada da nota;
  - compras: entradas de faturamento com transação do tipo C, pela mesma data.
- **Giro:** vendas × 100 ÷ (saldo anterior + compras); o produto entra com giro igual ou abaixo do mínimo e o estoque
  atual (`funEstoqueGeral`) na situação escolhida.
- **Saída:** grava `produto_saldoant` (por usuário e data) e imprime o FastReport `relatorioProdutosSemMovimentacao.fr3`
  (subtotal de contagem por agrupamento e total geral) ou o Excel (`GerarExcel`).
- **Colunas:** produto, identificação 1 e 2, descrição, estoque atual, anterior, compras, vendas, % giro, última compra
  (`cad_prod.ULT_COMPRA`), última venda, custo médio, último custo, marca e grupo.
- **Permissão:** nenhuma. **Parâmetros:** só a razão social da empresa no cabeçalho do Excel.

### Defeitos do desktop (não copiados)

1. Soma `QUANTIDADE / FATOR_QTDE` (unidade de cada nota, e não a base; fator 0 vira nulo) e compara com o estoque na
   unidade de saída.
2. Com uma empresa escolhida, o saldo anterior só conta movimentos com nota (perde acertos, transferências, produção).
3. O setor é pedido na tela e não filtra nada.
4. Depois da primeira apuração (`pFlag`), trocar filtros e imprimir de novo não recalcula.
5. O estoque atual usa todos os setores liberados, qualquer que seja a empresa escolhida.
6. "TODAS" usa todas as empresas, mesmo para quem só tem algumas liberadas.
7. A última compra vem do cadastro (todas as empresas) e a última venda filtra pela empresa.
8. O subgrupo escreve no rótulo do grupo; cálculo lento, produto a produto.

## Decisões aprovadas (02/12/2026)

1. **Onde fica:** só em Vendas > Relatórios gerenciais (1a), rota `sales/products_without_movement`, API
   `GET /produtos_sem_movimento`.
2. **Permissão nova 1044** (2a): 01 Consultar, 02 Relatórios (exportar). Entra no `PERMISSOES.xml` e nos TRV de
   Vendas do desktop, ao lado da 1042.
3. **Giro** (3b): vendas e compras faturadas, como o desktop, mais a coluna informativa **outras saídas** (saídas do
   período que não são venda faturada nem transferência: requisições, consumo de produção, acertos, devoluções de
   compra...), que não entra no giro.
4. **Unidade base** em todas as somas e no estoque, com a sigla; casas decimais da quantidade da empresa do login.
5. **Saldo anterior:** soma de todos os movimentos não cancelados antes da data inicial, nos setores filtrados (a
   empresa vem do setor do movimento).
6. **Estoque atual:** setores liberados ao usuário, da empresa e do setor filtrados.
7. **Setor** (7a): filtra o estoque e os movimentos.
8. **Empresas:** só as liberadas (`usuario_filial`); supervisor e acesso restrito veem todas.
9. **Giro mínimo** (9b): obrigatório, de 0 a 100, valor inicial 10%; 0 = nenhuma venda no período. Fora disso, a API
   responde 422.
10. **Período:** dias (30) e data final (hoje), data inicial editável; recalcula a cada mudança, sem `produto_saldoant`
    (que o desktop continua usando).
11. **Produtos:** ativos por padrão (filtro "Cadastro do produto": ativos, inativos, todos), com marca, grupo e
    subgrupo.
12. **Colunas:** as do desktop, mais **dias sem venda**, **valor parado** (estoque positivo × custo médio), subgrupo,
    último fornecedor e outras saídas. Custos e valor parado só com 009.11.
13. **Última compra e última venda:** pelas notas (transação C e V) dos setores filtrados, até a data final.
14. **Agrupamento:** nenhum, marca, grupo ou subgrupo, com subtotais (quantidade de produtos, estoque e valor parado)
    na grid e no PDF.
15. **Padrão de listagem:** filtros na tela, colunas escolhidas pelo usuário, filtro avançado, exportação XLSX/CSV/PDF
    (em segundo plano acima de 1.000 registros) e seleção múltipla.
16. **Prévia e Mais ações:** prévia de Produtos com o bloco "No período"; Mais ações: abrir o cadastro, Movimentação de
    estoque (posição do produto no período e nos setores do relatório) e Extrato do produto no período (as
    movimentações, uma a uma), as duas em Compras > Movimentação de estoque já filtrada.
17. **Parâmetros:** nenhum novo; o catálogo ganhou o assunto "Vendas: relatório de produtos sem movimentação" só com a
    referência às casas decimais da quantidade, aos nomes de Identificação 1 e 2 e à marca (livraria).
18. **Banco:** sem mudança de estrutura.
19. **Desktop:** o form não muda; só o XML e os TRV da permissão.

### Escolhas de implementação

- **Sem base** (saldo anterior + compras ≤ 0): giro 0 sem venda e 100 com venda. O desktop dava 0 e listava como
  parado um produto que vendeu o que entrou por outro caminho (ex.: produção).
- Estoque negativo não soma no valor parado.
- Lista calculada na API em três consultas agregadas (movimentos, notas e estoque) e guardada 60 s por usuário,
  empresa, setor e período; os demais filtros, o filtro avançado, a ordem e a paginação são aplicados em memória.

## Revisão do banco (02/12/2026)

- Só leitura: `principal.mvto_produtos`, `cad_nf`, `transacoes`, `prod_setor`, `setores`; `publico.cad_prod`,
  `cad_pgru`, `subgrupos`, `cad_pmar`, `cad_forn`, `unid_prod`. Nenhuma tabela nova nem gravação.
- Índices conferidos (estrutura do demo, igual à das bases de teste): `mvto_produtos` tem `DATA_MVTO`, `PRODUTO`,
  `IDX_MVTO_PRODUTOS_SETOR` e `CHAVE_MVTO`; `cad_nf` tem a chave `CODIGO` e `DATA_SAIDA_ENTRADA`; `prod_setor` tem
  `INDEX_PRODSETOR (SETOR, PRODUTO, LIG_COD_REFERENCIA)`. Nada a criar.
- Tempo medido na base de testes engepad (372 mil movimentos, 12 mil produtos, todos os setores): 2,8 s para os
  movimentos e 0,4 s para as notas; as consultas seguintes no mesmo minuto saem do cache.
- Dados de demonstração: o estoque dos setores nem sempre fecha com a soma dos movimentos (estoque gravado sem
  movimento), então o "estoque anterior" pode aparecer negativo; é o que a soma dos movimentos dá (decisão 5).
