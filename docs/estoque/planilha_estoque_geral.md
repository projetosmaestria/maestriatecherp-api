# Planilha do estoque geral (061)

Migração de `RelEstoqueGeral.pas` (desktop, permissão 061 - Planilha do estoque geral) para o SAX Web, em
Compras e Estoque > Estoque > Planilha do estoque geral (`purchase/stock_sheet`). API: `/planilha_estoque`
(`controllers/compra/planilha_estoque.js`, contas em `services/estoque/planilha_estoque.js`, catálogos de colunas e do
filtro avançado em `controllers/compra/planilha_estoque_filtros.js`). Sem chamado: refatoração.

## Decisões aprovadas (05/12/2026)

1. Tela própria "Planilha do estoque geral" (061.01), com o mesmo serviço de posição da Movimentação de estoque
   (`calcularPosicao` / fórmula do estoque real).
2. Menu em Compras e Estoque > Estoque.
3. Consultas agregadas (uma por assunto, para todos os produtos), sem uma consulta por produto como no desktop.
4. Custos, total pelos custos, custo das vendas, lucro, LBC e LBV só com 009.11 (sem ela, vêm nulos da API e somem
   das colunas, do filtro avançado e da exportação).
5. "Contenha foto" olha a foto do produto (`fotos_prod`); o desktop olhava a foto do fornecedor.
6. Produto sem unidade padrão de entrada (ou de saída) entra no relatório com fator 1 (o desktop o deixava de fora).
7. A unidade escolhida (saída, entrada ou base) vale para todas as quantidades; preço e custos unitários são os da
   unidade exibida; os totais em R$ = valor da unidade base × quantidade na base (não mudam com a unidade).
8. Empresa vale para todas as colunas; só empresas liberadas ao usuário (`filiais.condicao`) e os setores que o
   vendedor pode ver. Estoque inventariado com "todas as empresas" soma o de cada empresa.
9. Vendas como no desktop: notas `TIPO F` não canceladas das transações escolhidas (padrão: as marcadas para o BI;
   sem nenhuma, as de venda) e das séries escolhidas; nota de saída soma e de entrada subtrai. Correções:
   LBC% = (venda líquida ÷ custo − 1) × 100 e LBV% = lucro ÷ venda líquida × 100 (o desktop mostrava a venda
   líquida no lugar da LBV); período só com devoluções (venda ou custo ≤ 0) fica sem margem.
10. "Agrupar por": setor, grupo, subgrupo, marca, categoria, fornecedor (último) e NCM. A grid mostra o resumo por
    grupo (somas e lucro recalculado); o clique abre os produtos do grupo (`abrir`). No resumo por setor cada setor
    é calculado à parte e só conta os produtos com algum número no setor; o inventariado não se aplica.
11. Situação do estoque (todas, positivo, negativo, zerado) como seletor segmentado, pelo estoque escolhido (atual,
    real ou inventariado).
12. Linha de totais na grid (rodapé, de tudo o que está filtrado) e no PDF.
13. Exportação padrão (XLSX e CSV com as colunas do usuário, PDF em paisagem; acima de 1.000 registros em segundo
    plano pelo sino).
14. Prévia do produto reaproveitada (resumo de Produtos + bloco com os números da planilha); "Mais ações" não se
    aplica.
15. Sem permissão nova: 061.01 (já no catálogo do desktop) e 009.11; grupo 061 em `permissoes_grupos()`.

## Regras de cálculo

- Estoque atual: setores ativos com "compõe o estoque atual"; geral: todos os setores escolhidos; real: fórmula
  `FORMULA_ESTOQUE_REAL` de Parâmetros do sistema.
- Inventariado: último inventário encerrado da empresa (situação diferente de aberto e data final antes de hoje) mais
  as notas desde então (série que gera estoque, `TIPO F`, não cancelada, CFOP com "considera no inventário" e o
  mesmo sentido); sem inventário, as notas do último ano.
- Movimentos do período (saldo anterior, entradas e saídas) de `mvto_produtos`, já na unidade base, com o filtro
  "movimentos gerados por".
- O cálculo do universo fica 60 s em cache por usuário e filtros de cálculo (empresa, setores, tabela, unidade,
  período, transações e séries); texto, situação, listas, filtro avançado e ordem são aplicados em memória.

## Banco

Revisão feita: índices adequados em `mvto_produtos`, `prod_setor`, `prod_tabprecos`, `itens_inventario` e
`inventarios`; 22 linhas de `prod_setor` com produto inexistente (ficam fora pela junção) e 2 produtos sem unidade
padrão de entrada ou de saída. Nenhum script de banco.

## Parâmetros

Catálogo `planilha_estoque` em `utils/parametros_catalogo.js`: sistema — `FORMULA_ESTOQUE_REAL`,
`DESCRICAO_IDENTIFICACAO_1/2`; empresa — `DECIMAL_PROD_QTDE`, `DECIMAL_PROD_UNIT`, `SISTEMA`.
