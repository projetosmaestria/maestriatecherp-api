# Necessidades de montagem: comparação com o desktop e decisões

Levantamento de 23/12/2026, antes de completar a tela (desktop `VENDAS/NecProducao.pas`, permissão 335). Decisões
aprovadas no mesmo dia, sem chamado (melhoria).

## O que o desktop faz

- Caixa "Considerar estoque" desmarcada e "Acabado" (tipo 7) marcada de início; datas do pedido no dia de hoje.
- Relatório por produto (com transportadora, referência e descrição reduzida) e por pedido (com cliente, cidade/UF e
  complemento). Nenhum relatório especial cadastrado.
- "Enviar" leva os itens ao lote e só aparece com a tela aberta pelo lote. Na web, gera um lote ou completa um aberto.
- "Criar Montagem" junta itens marcados como componentes de um produto novo (`pro_lote.CRIAR_MONTAGEM = 'S'`). Ao
  finalizar o lote (`CadLote.pas`), o desktop apaga esses itens do pedido e grava o produto montado no lugar.
- Parâmetros usados na conta: fórmula do estoque real, separação automática, montagem no faturamento e casas decimais da
  quantidade. Todos já estão no catálogo de parâmetros.

## Banco

Nenhuma alteração de estrutura. Os índices atendem: com 6,5 mil itens a conta leva cerca de 0,5 s, e 15 ms pelo cache de
60 s. `pro_lote` não tem chave estrangeira para o pedido (o desktop grava 0 para "sem pedido").

## Decisões

| # | Decisão |
|---|---|
| 1 | Botão "Colunas", com as colunas de antes como padrão e 20 opcionais |
| 2 | Filtro avançado com campos do pedido, do cliente, do produto e da conta, com filtros salvos e contagem antes de aplicar |
| 3 | O filtro avançado só esconde linhas: o pedido escondido continua consumindo o estoque |
| 4 | XLSX e CSV seguem as colunas da grid, sempre com "Montar"; o PDF por pedido mostra cidade/UF |
| 5 | A tela continua abrindo com todos os pedidos, com atalhos de 90 dias e 1 ano |
| 6 | Produto sem composição: selo na linha e aviso ao gerar o lote, sem impedir |
| 7 | Pronta entrega: selo na linha |
| 8 | "Criar Montagem" fica para uma entrega própria |
| 9 | Até lá, a web recusa finalizar o lote aberto no desktop com "Criar Montagem" e orienta a finalizar no desktop |
| 10 | Nenhuma permissão nova e nenhum script de banco |
| 11 | Necessidade de compra: nomes certos no filtro "Tipo do produto" (commit separado) |

## Onde está

- Campos, colunas, ordens e filtros prontos: `controllers/compra/necessidade_montagem_filtros.js`.
- Linhas e filtro em memória: `controllers/compra/necessidade_montagem.js` (`universo`, `composicoes`, `listaFinal`).
- Recusa do lote: `recusarCriarMontagem` em `controllers/compra/lote_montagem.js`. Só vale para item com quantidade a
  produzir; lote já produzido e reaberto fecha normalmente.
- Testes: `test/compra/necessidade_montagem.test.js` e `test/estoque/lote_montagem.test.js`.
- Demo: `demo/dados/necessidade_montagem.js` (NMO-04 sem composição, em pedido de pronta entrega, e o lote com "Criar Montagem").
