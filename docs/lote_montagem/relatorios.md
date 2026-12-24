# Relatórios e finalização em conjunto dos Lotes de montagem

Aprovado em 24/12/2026 (13 decisões). Código: `services/estoque/relatorios_lote_montagem.js`,
`controllers/compra/lote_montagem.js`; no front, `Purchase\Assembly_batch` e
`public/dist/js/purchase/assembly_batch/utils/{relatorios,finalizar_selecionados}.js`.
Testes: `test/estoque/relatorios_lote_montagem.test.js`.

## Ficha do lote

`GET /lote_montagem/relatorio?codigos=` (até 10 lotes, 063.05; `custos=1` exige 063.09; `estoque=1` traz o estoque atual).

- Um modelo só, com opções: componentes por produto, somados no lote ou sem componentes; estoque atual; custos.
- Traz o cliente do pedido, os totais de produtos e de componentes e os lotes/séries separados (só quando houver).
- **Estoque atual:** soma dos setores marcados como estoque atual (`EST_ATUAL = 'X'`) das empresas liberadas.
- O total de componentes soma quantidades de unidades diferentes, como no desktop.
- As últimas opções ficam no navegador, por empresa e usuário.

## Relação de lotes

`GET /lote_montagem/relacao` (063.05): os filtros da listagem, um produto por linha.

- `agrupar=lote|produto|cliente|pedido`, com subtotal por grupo e total geral.
- `composicao=1`: soma dos componentes dos lotes da relação, com o estoque atual.
- Filtro de produto: só as linhas dele, não o lote inteiro.
- Até 20.000 linhas; acima disso, 422 pedindo um filtro menor.
- No front, PDF, XLSX (os componentes em outra aba) e CSV, em Exportar > Relação de lotes. Com lotes marcados, só eles.

## Finalizar selecionados

Até 50 lotes, 063.07. O front chama `POST /lote_montagem/:id/efetivar` com `em_lote: true`, um lote por vez: cada um tem
a própria transação e movimenta o estoque como na finalização normal.

- Continuam abertos, com o motivo no fim: os que pedem lote/série, os de "Criar Montagem" por fazer (422 com
  `em_lote`), os automáticos, os sem produtos e os sem estoque. Um não impede os outros.
- "Parar" encerra depois do lote em andamento.
- Empresa que permite estoque negativo: o saldo pode ficar negativo, como na finalização de um lote só.

## Fora do escopo

- Fechar os lotes sem produzir, como o desktop permitia.
- Faturamentos de saída e de entrada a partir do lote.
