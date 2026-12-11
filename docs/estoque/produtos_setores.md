# Relatório Produtos nos setores (Compras > Estoque > Relatórios)

Relatório do desktop `VENDAS/RelProdutoSetor.pas` (menu Compras > Relatórios Gerenciais > Relatório Produtos nos
setores, `u_menucompra.pas`, e o botão da tela de produtos no setor) levado ao SAX Web em 10/12/2026.

- API: `GET /produtos_setores` e `GET /produtos_setores/opcoes` (`controllers/compra/produtos_setores.js`, consulta em
  `services/estoque/produtos_setores.js`, teste em `test/compra/produtos_setores.test.js`).
- Tela: `purchase/products_by_sector` (`app/Controllers/Purchase/Products_by_sector.php`,
  `public/dist/js/purchase/products_by_sector/`).
- Permissão: 051.02 (Aba Venda e Faturamento > Estoque > 051 - Produtos nos setores > Relatórios), a mesma do desktop.
  Custos e preço de venda: 009.11 (Visualizar custos).
- Ajuda: post da wiki `saxweb-relatorio-produtos-nos-setores`.

## Como o desktop faz

- **Filtros:** setor, produto, marca ("Editora/Marca" em livraria), grupo, subgrupo, último fornecedor
  (`cad_prod.ULT_FORNECEDOR`), situação do estoque (todas, negativo, positivo, zerado), exibir lote/série e situação
  do cadastro ((Todos), Ativos — padrão —, Inativos).
- **Setor:** quem não é supervisor só vê os setores de `setores_vendedor`; digitar outro mostra "O usuário: X não tem
  permissão para acessar este setor!".
- **Consulta** (`relatorioProdutosSetor.fr3`): `prod_setor` com `setores`, `cad_prod` e a unidade do saldo
  (`unid_prod`, sem unidade "UND"), `ORDER BY PS.SETOR, CP.DESCRICAO`.
- **Saída:** FastReport agrupado por setor ("Setor: código - nome"), colunas Código, Identificação 1 e 2, Descrição,
  Unidade e Estoque, "Subtotal: N registros" por setor e "Total geral". Com lote/série, uma consulta por linha traz os
  lotes/séries do produto no setor (a série quando preenchida, senão o lote) com o saldo.
- **Variações por cliente** (`relatorio_formularios`): `relatorioProdutosSetorCustos.fr3` (custo médio, último custo
  e preço de venda da tabela padrão, unitários e totais, somados por setor e no geral) e
  `relatorioProdutosSetor_eletran.fr3` (soma do estoque por setor).

## Como ficou no SAX Web

- **Uma tela só** com as três variações: o estoque é sempre somado por setor e no geral; as colunas de custo e preço
  aparecem para quem tem 009.11, com a tabela de preço escolhida (as do usuário; padrão: a dele, como o
  `getTabPadrao` do desktop).
- **Valores pela unidade base:** custo e preço unitários na unidade do saldo (custo da unidade base × fator) e os
  totais por saldo × fator × custo, como a Planilha do estoque geral. O fr3 de custos multiplicava o saldo direto pelo
  custo da unidade base, o que errava quando o saldo está numa unidade com fator diferente de 1.
- **Setores:** os das empresas liberadas ao usuário e, para quem não é supervisor e tem vínculos, os de
  `setores_vendedor` (mesma regra da Movimentação de estoque). Pedir um setor fora disso dá 403.
- **Desempenho:** paginação no banco (50 por página, até 500; `limit=-1` para exportar) e subtotais numa consulta
  agrupada por setor; os lotes/séries da página vêm numa consulta só. No banco local com 171 mil linhas de
  `prod_setor`: cerca de 1 s por página e 0,5 s para os subtotais.
- **Extras:** busca por texto (descrição, identificações, código de barras, local e código), várias marcas, grupos,
  subgrupos e fornecedores de uma vez, filtro por empresa, local do produto e código de barras na grade, exportação em
  PDF (agrupado como o fr3), Excel e CSV.

## Resposta de `GET /produtos_setores`

```json
{
  "total": 1346,
  "data": [{ "id": 141, "setor": 1, "setor_nome": "Loja", "produto": 21, "descricao": "...", "identificacao_1": "",
             "identificacao_2": "", "num_fabricante": "", "local": "", "unidade": "UN", "estoque": 3,
             "lote_serie": false, "ativo": true, "lotes": [],
             "custo_medio": 0, "custo_medio_total": 0, "ult_custo": 0, "ult_custo_total": 0, "preco": 0, "preco_total": 0 }],
  "subtotais": [{ "setor": 1, "setor_nome": "Loja", "empresa": "Matriz", "registros": 120, "estoque": 830.5 }],
  "totais": { "registros": 1346, "estoque": 20529.466 },
  "contexto": { "ver_custos": true, "tabela": 1, "lotes": false, "estoque": "todas", "cadastro": "ativos", "setores": [] }
}
```

`lotes` só vem com `lotes=S`; os campos de custo e preço (e as somas deles) só com 009.11.
