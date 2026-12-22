# Mala direta de pedidos — levantamento do desktop e decisões do SAX Web

Tela do desktop: `TForm_EtiqPedidos` (Utilitários > Etiquetas > Pedidos), permissão **322.01** (Acessar), na aba Venda e
Faturamento.

No SAX Web:

- API: `GET /mala_direta/pedidos?pedido=&setor=` (cabeçalho e itens de um pedido) e `/opcoes` (services/mala_direta/pedidos/);
- etiquetas: `POST /etiquetas/gerar` com a origem **PEDIDO**, a mesma da listagem de pedidos, com os itens marcados;
- tela: Parâmetros > Mala direta de pedidos (`param/mailing_orders`), no saxweb3.0.

As partes comuns às malas diretas ficam em services/mala_direta/comum.js (filtros, limites), services/mala_direta/banco.js (consulta) e
controllers/mala_direta/base.js (permissão e erros). No saxweb3.0: app/Controllers/Param/Mailing_base.php (página e exportação) e
public/dist/js/helpers/mala_direta/ (filtros, grid e página).

## 1. O que o desktop faz

| Parte | Desktop |
|---|---|
| Entrada | um pedido e o setor do local dos produtos |
| Lista | os itens do pedido, marcados, com cópias e volumes editáveis |
| Impressão | uma etiqueta por item × cópias × volumes, com os dados do pedido, do cliente e do item |

Variáveis acrescentadas à origem PEDIDO (as demais já existiam):

| Desktop | SAX Web | O que é |
|---|---|---|
| A18 | `item.caracteristica_pedido1` | Característica 1 informada no pedido (valor e unidade) |
| A19 | `item.caracteristica_pedido2` | Característica 2 informada no pedido |
| A20 | `item.caracteristica_pedido3` | Característica 3 informada no pedido |
| A22 | `item.quantidade_caracteristica` | Quantidade ÷ características do pedido (peças) |

## 2. Diferenças intencionais

1. **Só pedidos das empresas liberadas** (404 para os demais).
2. **Volumes sugeridos** já pela regra da geração (o desktop mostrava o do cadastro e recalculava ao imprimir).
3. **Custos** não aparecem na tela; na etiqueta, só com a 009.11.
4. O pedido pode ser procurado por cliente, e não só digitado.
5. Consultas parametrizadas.

## 3. Decisões

- O tipo do modelo define as etiquetas: por item (cópias × volumes de cada item marcado), por unidade (a quantidade do item), por volume (a
  soma dos volumes marcados) ou uma do pedido.
- A tela sempre manda o pedido com os itens marcados e a soma dos volumes; o motor usa o que o modelo pede.

## 4. Fora do escopo

- Impressão direta em impressora térmica ou matricial (portas, colunas e comandos da impressora): no SAX Web sai em PDF.
