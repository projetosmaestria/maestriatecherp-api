# Integração Wapstore — levantamento do SAX desktop (23/12/2026)

Fontes: `uIntegracaoWapstore.pas`, telas de integração e de cadastro do `newsax`; banco de testes só para leitura.

## Como o desktop funciona
- Acesso: chave da API e chave secreta trocadas por um acesso de 30 minutos (`POST /auth`).
- Pedidos: pela fila da loja ou pela lista por situação, gravados em `cad_orca` (`WAPSTORE = 'S'`, número da loja em `ID_INTERNA`).
- Envio: pendências em `pendencias_integracao` com `API = 'WAPSTORE'` (cadastro, fotos, estoque, preço, nota, rastreio e reversa).
- Ligações: canal em `fornecedor_marketplaces_ids`; frete e vendedor em `WAPSTORE_ID` de `cad_forn` e `cad_vend`; cupom em
  `vendedores_sax_wapstore`; pagamento em `tipo_recebimento_sax_wapstore`.

## Problemas encontrados
- Recusa do acesso não aparecia para o usuário.
- Pedido sem ligação de pagamento era recusado; sempre 1 parcela.
- Foto antiga apagada antes de a nova ser enviada.
- Segundo envio de estoque do mesmo produto em 5 minutos ficava para trás.
- Endereço fixo do PDF e do XML da nota.
- `VALIDADE_AUTHORIZATION_TOKEN` renovada por qualquer gravação na tabela: um acesso vencido passava por válido.
- O código do produto usado no estoque pode ser diferente do SKU com que o produto foi cadastrado na loja.

## Rotas da loja usadas
`auth`, `statuses`, `orders`, `orders/queue`, `orders/<n>/status`, `products`, `products-list`, `products/stock-batch`,
`products/price-batch`, `media/products`, `categories`, `brands`, `attributes` e `attributes/<id>/values`.
