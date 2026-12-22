# Cartões e conciliações no SAX Web

Refatoração de 22/12/2026: Cartões recebidos (Movimento e Conciliação), XKEY Conciliação e Conciliação marketplace.

## Decisões aprovadas

1. Cartões recebidos: o clique na linha abre a prévia; na Conciliação a caixa de seleção continua marcando.
2. O histórico do cartão junta o lançamento (`cartao_mvtos`), os vínculos manuais e os lotes da XKEY Conciliação.
3. XKEY Conciliação: o detalhe do pagamento é um painel lateral, com a mesma comparação e as mesmas ações.
4. XKEY Conciliação: "Mais ações" na linha e no rodapé; a ação que não vale para o pagamento aparece com o motivo.
5. Histórico do pagamento (vínculo e lotes) na prévia e do lote em "Conciliações feitas".
6. Colunas e filtro avançado não se aplicam à XKEY Conciliação (exceção de 30/10/2026: a prévia é montada de uma vez).
7. Marketplace: "Mais ações" na linha e no rodapé; histórico da venda e do lote.
8. `REGRAS_COMISSAO_MARKETPLACE`: na web só avisa a diferença. Não cria comissão nem impede a baixa.
9. Parâmetros do sistema > "Financeiro: cartões e conciliações" tem só o parâmetro do item 8.
10. Log de usuário: "Cartões recebidos" e "Conciliação de cartões: lotes".

Sem script de banco e sem permissão nova. O histórico segue a permissão 065.01 (Log de usuário).

## Conferência da comissão (marketplace)

`services/marketplace/mercado_livre/comissoes.js`, chamado por `conciliacao.listar`. Compara cada tarifa cobrada no
relatório com a soma de `comissao_marketplace` do pedido:

| Tarifa do relatório | Tipo da comissão |
|---|---|
| comissão e afiliados | PRODUTO |
| frete | FRETE |
| parcelamento, impostos e demais taxas do pedido | TARIFA |
| custo de oferecer desconto | DESCONTO, CUPOM |

Diferenças em relação ao desktop (`uCadastroConciliacaoContaReceberMarketPlace.pas`):

- o desktop marca a linha e cria a comissão que falta ao gravar; a web só avisa;
- a tolerância da conta vale aqui; o desktop acusa até um centavo;
- somam-se todos os lançamentos do tipo, sem os cancelados e sem os gravados pela planilha do desktop.

Só entram vendas com pedido nas situações conciliável, diferença, verificar, já baixada e conciliada. Base sem a coluna
do parâmetro ou sem a tabela de comissões segue sem a conferência.

## Endpoints de histórico

| Rota | O que junta |
|---|---|
| `GET /cartoes_recebidos/:codigo/historico` | lançamento, vínculo manual e lotes |
| `GET /conciliacao_cartao/historico?empresa=&id=` | vínculo manual e lotes do pagamento |
| `GET /conciliacao_cartao/conciliacoes/:id/historico` | lote |
| `GET /conciliacao_marketplace/contas/:id/vendas/:venda/historico` | decisões da venda e lotes |
| `GET /conciliacao_marketplace/contas/:id/lotes/:lote/historico` | lote e estornos |

## Demo

`node demo/dados/conciliacao_marketplace.js --comissoes` liga o parâmetro e grava as comissões dos pedidos fictícios.
