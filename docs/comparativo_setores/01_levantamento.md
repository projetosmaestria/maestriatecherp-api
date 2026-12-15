# Estoque comparativo entre setores (TFrmRelEstoqueComparativoSetores)

Desktop: `_Shared/forms_relatorio/uRelEstoqueComparativoSetores.pas` / `.dfm` (caption "Comparativo Estoque entre
Setores") e `RELATORIO/arquivos_de_relatorio/relatorioEstoqueComparativoSetores.fr3`, aberto em Compras > Relatórios
Gerenciais > Estoque Comparativo Setores (`u_menucompra.pas`, `MenuRelatorioEstoqueComparativoSetoresClick`), **sem
conferir permissão**.

SAX Web: Compra e Estoque > Estoque > Comparativo entre setores (`purchase/sector_comparison`).

- API: `GET /comparativo_setores` e `GET /comparativo_setores/opcoes`;
- código: `controllers/compra/comparativo_setores.js`, `services/estoque/comparativo_setores.js`;
- testes: `test/compra/comparativo_setores.test.js` (e `test/estoque/movimentacao_consultas.test.js`, opção nova da
  rotina de estoque real).

## O que o desktop faz

A tela tem dois quadros:

| Quadro | Campos |
|---|---|
| Setor de ORIGEM | setor; situação do estoque: (TODAS), NEGATIVO, POSITIVO, ZERADO |
| Setor de DESTINO | setor; período de movimentação (de/até); "Exibir saldo a transferir = 0?"; "Exibir transferências do setor Destino para Origem?" |

Ao imprimir, pergunta se deve "fazer a apuração do estoque dos setores selecionados" e grava o resultado em
`principal.produto_saldoant` (FILIAL 99, por usuário, data do dia e um "lote" aleatório):

1. **Destino** — produtos com saída no setor de destino no período: `mvto_produtos` com `TIPO IN ('T','F')` e
   `ENT_SAI = 'S'`, soma de `QUANTIDADE / FATOR_QTDE` agrupada por produto **e fator** (a unidade do movimento). Sem a
   caixa "Exibir transferências...", tira os produtos que tiveram transferência (`movinterno` tipo T) da origem para o
   destino com `DATA_EFETUACAO` no período (o filtro de situação está comentado no fonte). Para cada produto grava o
   estoque atual (`funEstoqueAtual`), os pedidos (`funProdVenda`) e o estoque real (`funEstoqueReal`, fórmula de
   Parâmetros) do destino.
2. **Origem** — para os produtos gravados que têm linha em `prod_setor` no setor de origem (com o filtro de situação
   sobre `prod_setor.ESTOQUE`), grava estoque atual, pedidos e real da origem e o **saldo a transferir**: as saídas do
   destino se o estoque real da origem for maior ou igual a elas; senão, o estoque real da origem.

O fr3 lista o que foi gravado (`SALDO_VENDAS > 0`; sem "Exibir saldo a transferir = 0", só `SALDO_COMPRAS > 0`) em
ordem de descrição: Identif. 1, produto, unidade, bloco DESTINO (saídas, atual, pedidos, real), bloco ORIGEM (atual,
pedidos, real) e saldo a TRANSFERIR, com "Total de itens".

## Uso nas bases

`produto_saldoant` com `FILIAL = 99` (a gravação desta tela) tem 2.205 linhas na base dp e nenhuma na eletran2015 e na
gveletro: a tela é usada, mas não em todo cliente. Conferência do cálculo da web nessas bases (só leitura; o tempo maior
é o da primeira consulta, com o cache frio):

| Base | Origem → destino | Período | Produtos com saída no destino | No relatório (padrão) | Tempo |
|---|---|---|---|---|---|
| eletran2015 | 1 → 2 | 07 a 09/2026 | 97 | 28 (36 com já transferidos) | 0,3 s (4,6 s) |
| eletran2015 | 1 → 2 | 01/2025 a 10/2026 | 140 | 10 (40 com já transferidos) | 0,7 s (2,4 s) |
| eletran2015 | 19 → 22 | 08 a 10/2026 | 27 | 1 (25 com já transferidos) | 0,1 s (0,2 s) |
| dp | 1 → 10 | 09 a 11/2026 | 1.495 | 907 (1.227 com já transferidos) | 0,7 s (7,6 s) |
| gveletro | 2 → 1 | 01 a 07/2023 | 251 | 22 (31 com já transferidos) | 0,1 s (0,9 s) |

## Decisões e diferenças

| Desktop | SAX Web | Por quê |
|---|---|---|
| Sem permissão | 051.02 (Estoque > Produtos nos setores > Relatórios) | A web exige permissão em toda tela; é a dos relatórios de estoque por setor. Sem permissão nova nem mudança no desktop |
| Grava a apuração em `produto_saldoant` (com "lote" e limpeza por usuário) | Só leitura: o cálculo é feito a cada consulta | Sem tabela temporária, sem resto de apuração de outro usuário e sem a pergunta "Deseja fazer a apuração?" |
| Unidades misturadas: saídas na unidade do movimento (uma linha por fator), estoque atual no padrão de saída, pedidos na unidade base | Todas as quantidades na unidade base (padrão) ou no padrão de saída, à escolha | Colunas comparáveis entre si e uma linha por produto |
| Estoque atual zero quando o setor não compõe o estoque atual (`EST_ATUAL`) | Estoque do setor escolhido, componha ou não o estoque atual | O comparativo é entre os dois setores escolhidos |
| Movimentos cancelados entram nas saídas | Só `CANCELADA = 'N'` | Movimento cancelado não tirou nada do estoque |
| "Já transferido" pela data de efetuação, sem olhar a situação | Só transferências efetuadas (`SITUACAO = 'E'`); a quantidade transferida vira coluna quando os já transferidos são incluídos | Transferência cancelada não repôs nada |
| Caixa "Exibir transferências do setor Destino para Origem?" | "Produtos já transferidos da origem para o destino no período" | O texto do desktop não descreve o que a caixa faz (ela inclui os produtos já transferidos da origem para o destino) |
| Produto sem linha no setor de origem não aparece | Aparece com a origem zerada e o selo "Sem cadastro na origem" quando "saldo a transferir zero" está marcado | Mostra o que o destino vendeu e a origem nem tem |
| Saldo a transferir pode ficar negativo (origem com estoque real negativo) e aparece com "saldo = 0" marcado | Nunca negativo: o menor entre as saídas e o estoque real da origem, no mínimo 0 | Não há como transferir quantidade negativa |
| Setores: todos | Só os setores das empresas liberadas ao usuário (e `setores_vendedor`) | Regra de filiais do SAX Web |
| Período sem limite e sem padrão | Padrão: últimos 30 dias; no máximo 2 anos | Período longo numa base grande pesa no banco |
| Pedidos = `funProdVenda` | Pedidos de venda a entregar (parte "venda" da rotina de estoque real) | Mesma conta |
| Estoque real | Fórmula de Parâmetros (`FORMULA_ESTOQUE_REAL`) pela rotina da Movimentação de estoque, a mesma da Transferência entre setores | Uma rotina só para o estoque real |
| — | Busca por descrição, código ou identificação; botão para trocar origem e destino | Facilidades da tela |

## Desempenho

- Saídas do destino com `FORCE INDEX (DATA_MVTO)`: sem ele o MySQL varria o índice de `PRODUTO` de `mvto_produtos`
  inteiro para evitar a ordenação do `GROUP BY` (22 meses na eletran2015, 1,5 milhão de movimentos: mais de 2 min;
  com o índice, 2 s). Base sem o índice (erro 1176): repete sem a dica.
- Estoque dos dois setores pela rotina da Movimentação de estoque **para o setor inteiro**, sem a lista de produtos: com
  a lista, o MySQL partia do índice de `PRODUTO` dos itens de pedido (268 mil linhas na dp, mais de 40 s) em vez dos
  poucos pedidos aprovados do setor.
- Opção nova `somenteFormula` em `calcularPosicao` (`controllers/compra/movimentacao_estoque.js`): calcula só o estoque
  atual, as partes ativas da fórmula e as extras pedidas (aqui, os pedidos de venda). Sem a opção, nada muda para as
  outras telas.

## Exportação

PDF como o fr3 (blocos DESTINO e ORIGEM com o nome dos setores, saldo a TRANSFERIR em destaque, total de itens), XLSX e
CSV com todas as colunas e a marca "Cadastrado no setor de origem". Todos os produtos dos filtros, em ordem de
descrição.
