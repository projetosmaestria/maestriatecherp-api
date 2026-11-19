# Rascunho do post: SAX Web: comissão marketplace

- Título: **SAX Web: comissão marketplace** · slug `saxweb-comissao-marketplace` · categorias SAXWEB e Venda / Faturamento
- Prints (ambiente demo, dados fictícios): `desktop_mais_acoes.png`, `desktop_demonstrativo_janela.png`, `celular_demonstrativo_cupom.png`, `desktop_sem_marketplace.png`, PDF `demonstrativo_117.pdf` (pasta do scratchpad `comissao_mktp/prints`). Falta o print do "Acesso Negado" (colaboradora Carla, sem a 696.01).
- Não publicado.

---

O demonstrativo da **comissão marketplace** mostra quanto sobrou de um pedido vendido num marketplace (Mercado Livre, Magalu, Shopee, integradores como AnyMarket...) depois das comissões, tarifas e fretes cobrados pelo canal e do custo dos produtos. É o mesmo demonstrativo do "Comissão Marketplace..." do SAX desktop, agora no SAX Web.

**Onde fica:** Vendas > Pedidos (ou Orçamentos) > botão ▾ ao lado de "Ver" na linha do pedido > grupo **Consultar** > **Comissão marketplace**. O mesmo item está no menu **Mais ações** da prévia do pedido.

## O que a janela mostra

| Quadro | O que é |
|---|---|
| Indicadores | Valor de venda, comissões e tarifas, frete do marketplace, custo médio, resultado e margem |
| Pedido (crédito) | Valor de venda (produtos − desconto + IPI) e o frete cobrado do cliente, quando houver |
| Comissões e detalhes | Cada valor cobrado ou creditado pelo canal (comissão/tarifa de venda, frete cobrado pelo canal, parcelamento, impostos, cupom, devoluções...), o frete a pagar e o custo médio dos produtos. Embaixo de cada linha aparece **de onde veio o valor** |
| Frete | Frete real informado pelo canal, a parte cobrada pelo canal e o que fica para a empresa pagar |
| Resultado do pedido | Pedido + detalhes; a margem é o resultado ÷ valor de venda |

O botão **Imprimir (PDF)** gera o demonstrativo no modelo de relatório do SAX Web (com o logotipo e os dados da empresa).

## De onde vêm os valores

| Origem (selo da linha) | Quando aparece |
|---|---|
| Regra de comissão (desktop) | Calculada pelas regras de comissão de marketplace do SAX desktop quando o pedido entra |
| Planilha conciliada no desktop | Lançada pela conciliação de marketplace por planilha do SAX desktop |
| Lançamento manual (desktop) | Lançada à mão no Gerenciador de comissões do SAX desktop |
| Planilha importada na web | Vinda do relatório do marketplace importado em Financeiro > Conciliação marketplace (pelo número do pedido no canal, mesmo antes de conciliar) |
| Calculado | Frete para pagamento (frete real menos o cobrado pelo canal) |

Quando a mesma cobrança existe na planilha e na regra, **vale a planilha** (é o valor realmente cobrado) e a linha mostra "Previsto pela regra" com a diferença. Se a planilha do desktop e a importada na web trouxerem a mesma cobrança, vale a da web e a outra aparece como "não somado".

## Pontos de atenção

- **Custo:** é a quantidade × custo médio de cada item do pedido. (O demonstrativo antigo do desktop somava só o custo unitário; por isso o custo do SAX Web pode ser maior.)
- **Cupom do vendedor:** quando o cupom já está no desconto do pedido, ele aparece riscado ("já descontado no valor de venda do pedido") e não é somado de novo.
- **Diferença entre o marketplace e o pedido:** se o valor bruto informado pelo canal for diferente do valor do pedido, aparece a linha de diferença.
- **Pedido sem marketplace:** aparece a mensagem de que o pedido não é de marketplace e não tem comissões. Pedido de marketplace ainda sem comissões mostra só a venda e o custo, com um aviso.
- **Só consulta:** o SAX Web não grava nem recalcula comissões; recálculo e lançamentos continuam no Gerenciador de comissões do SAX desktop.
- **Permissões:** sem permissão o item continua no menu e o clique mostra "Acesso Negado" com o caminho. Liberar em Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Faturamento > Comissões > **696 - Gerenciador de comissão marketplace**: **Acessar (696.01)** para abrir o demonstrativo e **Relatório (696.06)** para o PDF.

## No celular

A janela ocupa a tela toda, com os indicadores em duas colunas e cada linha com a descrição, a origem e o valor, sem rolagem lateral.

Veja também: **SAX Web: lucratividade de pedidos** (análise por canal).
