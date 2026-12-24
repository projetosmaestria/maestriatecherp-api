# Criar Montagem: itens do pedido viram um produto montado

Levantamento e aprovação de 24/12/2026, sem chamado (melhoria). Desktop: `VENDAS/NecProducao.pas` (criar) e `CadLote.pas`
(troca na finalização).

## Para que serve

O pedido é vendido por componentes e faturado como um produto montado. Os itens marcados abrem um lote de montagem em que
eles são os componentes. Ao finalizar o lote, os itens saem do pedido e o produto montado entra no lugar, com o mesmo valor.

## Decisões

| # | Decisão |
|---|---|
| 1 | Item do menu "Gerar lote" em Necessidades de montagem, no computador e no celular; nada no aplicativo |
| 2 | Itens do mesmo pedido, com a quantidade inteira da linha e fora de outro lote aberto; senão recusa e lista o motivo |
| 3 | Produto montado: busca de produto, com o último usado sugerido; quantidade inicial 1; unidade de venda do cadastro |
| 4 | A troca é feita ao finalizar o lote, junto com o estoque (tudo ou nada), também nos lotes abertos no desktop |
| 5 | Saem as linhas que batem em produto e quantidade com o lote; pedido mudado ou dúvida entre preços: recusa e explica |
| 6 | Só pedido aprovado e sem nenhum desses itens faturado; adiantamento não impede |
| 7 | O produto montado recebe o total líquido e o custo dos itens, sem linha de desconto; as parcelas não mudam |
| 8 | Impostos calculados pela API; se o total muda ou há aviso fiscal, a tela mostra a diferença e pede confirmação |
| 9 | Reabrir o lote não desfaz a troca nem o estoque, e a tela avisa; o histórico do pedido guarda o que saiu e o que entrou |
| 10 | Permissões existentes: 335.01 (tela), 063.02 (criar) e 063.07 (finalizar); não exige a de alterar pedido |

## Diferenças do desktop

- O desktop tira do pedido pelo produto, sem conferir a linha, não calcula os impostos do produto montado e grava fora da
  transação do estoque. A web confere produto e quantidade, calcula os impostos e grava tudo junto ou nada.
- Item já faturado, não aprovado ou com lote/série separado impede a troca.
- Lote de "Criar Montagem" sem pedido: só monta, como no desktop.
- `pro_lote.SEQUENCIA` aponta para o item de maior quantidade, como o desktop grava. A troca usa todos os componentes.

## Banco

Nenhum script. O item do lote é marcado por `pro_lote.CRIAR_MONTAGEM = 'S'`, que já existe. Ao trocar, saem das sequências do
pedido os registros de `pro_orca`, `comp_orca`, `carac_orca`, `grad_orca`, `ref_orca`, `pro_orca_cod_barras` e
`pro_orca_naolocalizado`. O produto montado usa a menor sequência retirada.

## API

- `GET /necessidade_montagem/criar_montagem?itens=pedido:sequencia,...`: confere os itens e sugere o produto.
- `POST /necessidade_montagem/criar_montagem`: abre o lote.
- `POST /lote_montagem/:id/efetivar`: faz a troca. Quando precisa de confirmação, responde 422 com
  `codigo: 'confirmar_montagem'` e `confirmacoes[].chave`; a tela repete a chamada com as chaves aceitas em `confirmacoes`.
  A chave leva o total novo: se ele mudar entre uma chamada e outra, a confirmação é pedida de novo.

## Onde está

- `controllers/compra/criar_montagem.js` (criar), `services/vendas/criar_montagem.js` (troca no pedido),
  `controllers/compra/lote_montagem.js` (`efetivar`).
- Front: `public/dist/js/purchase/assembly_needs/utils/criar_montagem.js` e `assembly_batch/utils/acoes.js`.
- Testes: `test/estoque/criar_montagem.test.js`, `test/estoque/lote_montagem.test.js`, `test/compra/necessidade_montagem.test.js`.
- Demo: `demo/dados/necessidade_montagem.js` (NMO-05; pedido G para marcar os itens e pedido H com o lote já aberto).
