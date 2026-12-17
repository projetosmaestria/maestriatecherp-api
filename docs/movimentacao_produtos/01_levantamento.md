# Movimentação de produtos (TRel_Movimentacao) e Movimentação de produtos por intervalo (TForm_CurvaABC)

Desktop:

- `VENDAS/RELMOVIMENTACAO.pas` / `.dfm` (TRel_Movimentacao): menu Compras > Relatórios Gerenciais > Lista de
  Movimentação de Produtos e > Movimentação de Séries/Lotes (o mesmo form), e pelo ajuste de valores
  (`AjusteVal`, com o produto fixo). Permissão 059.01.
- `VENDAS/CurvaABC.pas` / `.dfm` (TForm_CurvaABC): menu Compras > Relatórios Gerenciais > Movimentação de Produtos
  por Intervalo. Permissão 030.01.

SAX Web: Compra e Estoque > Estoque > Movimentação de produtos e > Movimentação por intervalo.

- API: `GET /movimentacao_produtos`, `GET /movimentacao_produtos/opcoes`, `GET /movimentacao_intervalos` e
  `GET /movimentacao_intervalos/opcoes`;
- código: `controllers/compra/movimentacao_produtos.js` e `controllers/compra/movimentacao_intervalos.js` (filtros,
  permissões, paginação e montagem), `services/estoque/movimentacao_produtos.js` e
  `services/estoque/movimentacao_intervalos.js` (consultas e funções puras de montagem),
  `services/estoque/indice_data_mvto.js` (dica do índice de data) e `utils/filtros_relatorio.js` (leitura dos filtros,
  comum com o Extrato de produtos);
- reaproveita o cadastro/unidade, os documentos e os lotes da Movimentação de estoque
  (`controllers/compra/movimentacao_estoque.js`), os setores liberados e as casas decimais da Planilha de estoque e as
  transações/séries do Extrato de produtos;
- testes: `test/compra/movimentacao_produtos.test.js` e `test/compra/movimentacao_intervalos.test.js`.

## Movimentação de produtos

### O que o desktop faz

Filtros: período, empresa, setor, produto, lote/série, grupo, subgrupo, marca, categoria, fornecedor (`for_prod`),
movimento (todos, acerto, balanço, expedição, faturamento, produção acabado/utilizado/perdido/substituído/substituto,
requisição, correção, transferência, origem), entrada/saída, situação (todas, cancelada, normal), transação e série
(só com faturamento), "movimentou estoque" (sim, não, ambos), custo médio ou último, unidade (entrada ou saída),
agrupamento (não agrupar, analítico, sintético), ordem (descrição ou código), "somente produtos com série/lote",
"exibir séries/lotes" com a situação do lote e projeto/atividade (módulo de projetos).

- **Analítico** (HTML): por produto, o saldo anterior e cada movimento com data, custo, quantidade, total, E/S, setor,
  tipo, chave (série-NF ou a chave do movimento), responsável e saldo; no fim, o movimento acumulado e o estoque atual.
- **Não agrupar**: a mesma lista com a coluna do produto; o saldo só aparece com um produto filtrado.
- **Sintético**: por produto, entradas (quantidade, custo unitário, total) e saídas (idem).
- Responsável (`BuscaResponsavel`): vendedor da nota (F), usuário do acerto (`ace_hist`), do lote de montagem
  (`cad_lote`), requerente da requisição (`movinterno`), responsável pela expedição e pelo corretor de estoque.
- O filtro de vendedor só é usado pelos relatórios fr3.

### Diferenças e problemas do desktop (corrigidos no SAX Web)

1. **Saldo anterior**: o desktop somava os movimentos anteriores à data inicial com os filtros da tela (tipo,
   situação, transação...), o que não dá o saldo do estoque. Agora: estoque atual dos setores (`prod_setor`) menos os
   movimentos de estoque a partir da data inicial; o saldo no fim do período bate com o estoque atual quando o período
   vai até hoje (conferido em três bases: 0 diferenças em 465 produtos).
2. **Custos**: o desktop mostrava o custo a todos; agora exige a 009.11 (como o Extrato de produtos e a Planilha de
   estoque). Sem ela, as colunas e os totais de custo não vêm da API.
3. **Totais do sintético**: a linha de totais mostrava custo 0; agora traz o custo das entradas e das saídas do filtro
   inteiro.
4. **Produto de origem (ORIGEM)**: é ligado à nota como o faturamento, então transação e série também o filtram.
5. **Tipos que faltavam na lista**: inventário (I), ajuste de empenho (J) e perda na produção (PED, junto do produto
   perdido).
6. **Documento**: além da série-NF e dos movimentos internos, os movimentos sem documento próprio aparecem com o nome
   (Lote de montagem nº, Produção nº, Balanço nº, Inventário nº, Expedição nº, Corretor de estoque nº, Requerimento nº,
   Ajuste de empenho nº) no lugar da chave sozinha.
7. **Responsável da produção**: a produção do PPCP grava na chave a ordem de produção (que não existe em `cad_lote`);
   o desktop mostrava o usuário de um lote de montagem qualquer com o mesmo número. Agora o usuário do lote só entra
   quando o movimento tem `LOTE_MONTAGEM_ID`.
8. **Não agrupar** não tem coluna de saldo (o saldo por produto está no analítico), mesmo com um produto filtrado.
9. **Lotes/séries** vêm como sublinhas do movimento (lote, série e quantidade na unidade exibida), em vez de repetir o
   movimento a cada lote.
10. **Fornecedor**: a relação do cadastro (`for_prod`, como o desktop) ou o último fornecedor do produto.
11. **Projeto/atividade** não foi trazido: é do módulo de projetos, no desktop era ignorado no sintético e nenhuma
    base conferida o usa nesse relatório. Pode entrar quando houver demanda.
12. **Período** de até 2 anos; a tela pagina (até 200 produtos ou movimentos por página) e a exportação vai até 20 mil
    movimentos (20 mil produtos no sintético): acima disso pede mais filtros.
13. A data é a do movimento (`DATA_MVTO`, com índice).

## Movimentação de produtos por intervalo

### O que o desktop faz

Quatro intervalos de datas (padrão: o mês atual e os três anteriores, do mais antigo ao atual), grupo ou subgrupo,
produto, fornecedor (último fornecedor), categoria e uma lista de transações (filial/código). A identificação do
produto (código, descrição, código de barras/número do fabricante ou referência/número original) define a primeira
coluna e a ordem.

Soma o faturamento (TIPO F) que mexeu no estoque, sem cancelados, pela data de saída/entrada da nota, entre o início do
1º intervalo e o fim do 4º, na unidade base. Por produto: entradas e saídas de cada intervalo, total de entradas e de
saídas, saldo e estoque atual (de todos os setores). Um movimento cai só no primeiro intervalo que o contém. O Excel
usava outro formato decimal.

### Diferenças e problemas do desktop (corrigidos no SAX Web)

1. **Data do movimento** (`DATA_MVTO`, com índice) no lugar da data de saída/entrada da nota: é a mesma nas bases
   conferidas (0 diferenças em 6.472 e em 115.299 movimentos; 19 em 10.191 numa terceira, notas com data alterada
   depois).
2. **Até 6 intervalos**, em ordem e **sem sobreposição** (no desktop os intervalos podiam se sobrepor e o movimento
   caía só no primeiro).
3. **Unidade**: base (padrão, como o desktop), padrão de saída ou de entrada. Os totais gerais do rodapé ficam na
   unidade base, porque os produtos podem ter unidades diferentes.
4. **Estoque atual** dos setores da empresa que compõem o estoque atual (o desktop somava todos os setores, inclusive
   os que não compõem o estoque).
5. **Empresa**: só setores e transações das empresas liberadas para o usuário (transação de outra empresa: 403).
6. Fornecedor pela relação do cadastro (`for_prod`) ou pelo último fornecedor; também filtra por marca.
7. Exportação em PDF, Excel e CSV com o mesmo formato numérico da tela.

## Desempenho

O MySQL 5.6 escolhia cruzar os índices de TIPO e CANCELADA de `mvto_produtos` em vez do índice de data. As consultas
do filtro inteiro usam `FORCE INDEX (DATA_MVTO)` (sem a dica quando há um produto filtrado, e repetindo sem ela se a
base não tiver o índice): na maior base conferida, o relatório por intervalo de 4 meses caiu de 12,3 s para 1,2 s e o
analítico de 6 meses (116 mil movimentos) abre a página de 25 produtos em 2,8 s.
