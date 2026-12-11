# Balanço de inventário (088–095)

Migração do balanço do desktop (`BALANCOS.pas`, `u_cadastroBalanco`, `Digit.pas`, relatórios 091–095 e produtos
faltantes) para o SAX Web, em Compra e Estoque > Estoque > Balanços (`purchase/inventory_counts`). Sem chamado:
refatoração. Decisões aprovadas em 09/12/2026, todas como recomendado.

- API: `/balanco` (`controllers/compra/balanco.js`, rotas em `routes/compra/balanco.js`, catálogos de colunas e do
  filtro avançado em `controllers/compra/balanco_filtros.js`).
- Regras: `services/estoque/balanco_inventario.js` (abertura, contagem, divergências, importação, encerramento,
  estorno, exclusão). Gravações de lote/série do balanço em `services/estoque/lotes.js` (`lotes.balanco.*`), como
  exige a trava `scripts/verificar_lotes.js`.
- Trava do estoque com balanço aberto: `services/estoque/balanco.js` (`bloqueio`).
- Testes: `test/estoque/balanco_inventario.test.js`. Dados do demo: `demo/dados/balancos.js`.

## O desktop (levantamento)

- Situações: A aberto, E encerrado, R falha no encerramento. Não há "cancelado": o balanço é excluído.
- Abertura pelo corretor de estoque (setor, grupo, subgrupo, marca, lista de produtos); foto do estoque em
  `itens_balanco` (estoque, custo, separado) e dos lotes em `lotes_series_balanco`.
- Contagem grava `DIGIT`, recontagem `REDIGIT`; somar ou substituir; leitor de código de barras; lote/série.
  `DIGIT = 0` significa "não contado".
- Encerramento: movimento tipo B para todo item (99,7 mil dos 116 mil movimentos B da engepad têm quantidade zero) e
  depois `UPDATE prod_setor` direto; produto não contado fica com estoque zero.

Defeitos do desktop que não foram copiados:

- "Não" em "Iniciar novo balanço?" criava o balanço mesmo assim.
- O movimento usava contado + separado − estoque, mas o saldo gravado era só o contado.
- Estorno sem transação apagava todo o movimento feito depois do encerramento.
- Encerramento com partes fora da transação; lotes apagados antes de conferir a soma.
- Importação: "1,5" virava 15 e o código era procurado com `LIKE %código%`.
- 092, 093 e Produtos faltantes não conferiam permissão; 091 saía vazio sem corretor.
- A trava do estoque ignorava subgrupo e lista de produtos.

## Decisões aprovadas

1. Tela no padrão completo: filtros, colunas, filtro avançado, exportação XLSX/CSV/PDF, seleção múltipla, prévia
   (contados, faltantes, valores), Mais ações, auditoria, histórico; empresas liberadas ao usuário pelo setor.
2. (a) Setor obrigatório; grupo, subgrupo, marca e lista de produtos opcionais na tela. A API cria o
   `corretor_estoque` ligado (`LIG_BALANCO` / `LIG_ID_CORRETOR`) para o desktop continuar mostrando o balanço.
3. Itens: ativos + inativos com saldo; fora os que já estão em outro balanço aberto do setor.
4. Tela de contagem própria: leitor ou digitação, somar/substituir, unidade do setor com fator e bloqueio de fração,
   lote/série, aviso de produto fora do balanço (com opção de incluí-lo), lançamentos recentes com desfazer.
5. (a) Vale a recontagem quando feita, senão a contagem; divergências listadas antes de encerrar (resolver por
   "vale a contagem" ou "vale a recontagem", todos ou os marcados).
6. Estoque final = contado + separado em pedidos não faturados do setor/empresa, apurado no encerramento.
7. (a) Não contado fica com estoque zero, como no desktop, com aviso e valor na prévia do encerramento.
8. Encerramento numa transação, pela rotina única (`movimento.js`), movimento B só nos itens com diferença, com os
   lotes; prévia antes de confirmar; erro desfaz tudo (sem situação R).
9. Estorno (088.04) pelos movimentos B, com motivo; só do último balanço do setor e sem balanço aberto no setor.
10. Excluir só balanço aberto, em transação e com auditoria.
11. Importação (089.01 ou 090.01) de XLSX/XLS/CSV/TXT: código, código de barras, referência ou outro código +
    quantidade com decimais; linhas do mesmo produto somadas; somar ou substituir; prévia com as linhas recusadas.
12. Relatórios em PDF e XLSX: 091 Formulário de contagem, 092 em branco, 093 Acompanhamento, 094 Final, 095 Diferença,
    Pedidos em aberto, Lotes e séries e Produtos faltantes. 092, 093, pedidos, lotes e faltantes com 088.05.
13. Trava do estoque pelos itens do balanço (lista de produtos e subgrupo); balanço antigo sem itens segue o
    cabeçalho.
14. Sem permissão nova: 088.01–088.05, 089.01, 090.01, 091.01, 094.01, 095.01.
15. Parâmetros no catálogo, assunto "Estoque: balanços": `CONTR_LOTE_SERIE`, `INDICE`, `COD_PROD_OUTROS` (só no
    desktop) no sistema e `DECIMAL_PROD_QTDE` na empresa.
16. Sem mudança de estrutura no banco.
17. Para depois: inventário a partir do balanço (096), layout de coletor (307), coletor Bema e TXT por posição.
18. Contagem pela câmera no SAX App: etapa 3.

## Permissões

| Código | Uso |
|---|---|
| 088.01 | Consultar balanços, prévia, itens |
| 088.02 | Abrir balanço, alterar previsão e colaboradores |
| 088.03 | Encerrar |
| 088.04 | Estornar e excluir |
| 088.05 | Exportar, 092, 093, pedidos, lotes e faltantes |
| 089.01 | Lançar e importar a contagem |
| 090.01 | Lançar e importar a recontagem, resolver divergências |
| 091.01 / 094.01 / 095.01 | Formulário de contagem / Relatório final / Diferença |

## Endpoints

| Método e caminho | O que faz |
|---|---|
| `GET /balanco` | Listagem (filtros, `avancado`, `colunas`, `somente_total`) |
| `GET /balanco/filtros`, `/opcoes` | Catálogo do filtro avançado; setores, grupos, subgrupos, marcas, colaboradores |
| `POST /balanco/previa`, `POST /balanco` | Quantos produtos entram; abrir |
| `GET /balanco/:id/resumo`, `/itens`, `/produto` | Andamento; itens com filtros e ordem; busca de produto para a contagem |
| `PUT /balanco/:id` | Previsão e colaboradores |
| `POST /balanco/:id/contagem`, `DELETE /balanco/:id/contagem/:produto` | Lançar (com lotes) e zerar |
| `POST /balanco/:id/divergencias`, `/importar` | Resolver divergências; importar (prévia ou gravar) |
| `GET /balanco/:id/encerramento`, `POST /balanco/:id/encerrar`, `/estornar` | Prévia, encerrar, estornar |
| `DELETE /balanco/:id` | Excluir aberto |
| `GET /balanco/:id/relatorio`, `GET /balanco/relatorio/faltantes` | Dados dos relatórios |
