# Integração Tray — levantamento do desktop (23/12/2026)

Fontes do desktop (`../newsax`, ramo develop, só consulta): `Forms And Units/_Shared/integracoes/tray/` (integração, telas de
parâmetros e de produto), `uFuncoesIntegracoes.pas` (pendências) e o serviço que importa os pedidos
(`ServiceIntegracao/uPrincipal.pas`). API da loja: manual público em developers.tray.com.br, conferido em 23/12/2026.

## 1. Visão geral
- Plataforma de loja virtual com canais de venda (loja própria e marketplaces). O SAX lê os pedidos e envia produtos, grades,
  grupos, subgrupos, fotos, estoque, preço, nota e rastreio. O pedido pode gerar pedido de compra (dropship).
- Configuração por empresa em `integracao_tray`. O acesso nasce de um código de autorização gerado no painel da loja; dura
  cerca de 3 horas e é renovado por um segundo código, que dura cerca de 30 dias.
- A chave do aplicativo da Xkey está fixa no fonte do desktop. Na API ela fica no `.env`.

## 2. API usada
| Chamada | Uso |
|---|---|
| `POST /auth`, `GET /auth?refresh_token=` | autorizar e renovar o acesso |
| `GET /orders?status=&modified=&limit=&page=` | pedidos por situação, até 50 por página |
| `GET /orders/:id/complete` | um pedido com itens, cliente, endereços e pagamento |
| `GET /orders/statuses` | situações da loja |
| `PUT /orders/:id` | situação e rastreio |
| `POST /orders/:id/invoices` | nota fiscal |
| `POST` e `PUT /products[/:id]`, `/products/variants[/:id]` | produto e variação: cadastro, estoque e preço |
| `POST` e `PUT /categories[/:id]` | grupo e subgrupo |
| `POST /products/:id/images` | fotos (até 15) |

Limites: 180 chamadas por minuto e 10 mil por dia; resposta 429 pede para esperar.

## 3. Tabelas
| Tabela | Banco | Uso |
|---|---|---|
| `integracao_tray` | principal | configuração por empresa |
| `integracao_tray_setor_estoq` | principal | setores somados no estoque enviado |
| `integracao_tray_pagamento` | principal | nova: forma de pagamento da loja → tipo de recebimento |
| `pedido_tray` | principal | nova: pedidos lidos da loja, pedido de compra e retorno à loja |
| `tray_foto` | principal | nova: fotos já enviadas a cada anúncio |
| `log_tray` | xlog | nova: chamadas à loja, sem acesso nem dados pessoais |
| `pendencias_integracao` (API `TRAY`) | principal | fila de envio |
| `produto_tray_*`, `grade_tray_*`, `padronizado_tray_*` (`_filial` e `_ids`) | publico | vínculo por empresa e códigos na loja |
| `fornecedor_transportad_tray_ids` | publico | forma de entrega da loja → transportadora |
| `fornecedor_marketplaces_ids` (`TRAY`) | publico | canal de venda → intermediador |
| `cad_orca` `ID_INTERNA`, `COD_EXTERNO` | principal | número do pedido na loja |

## 4. Uso medido numa base de cliente (cópia de testes, só leitura, sem dados pessoais)
- 1.088 pedidos, todos com o número da loja em `ID_INTERNA` e `COD_EXTERNO`.
- O total da loja inclui o frete: 156 de 161 pedidos conferidos.
- 4.499 anúncios, a maioria variações com saldo fixo; 375 kits ligados.
- 144 formas de entrega ligadas a transportadoras e 9 canais de venda.
- Estoque por fórmula customizada, de 1 setor.

## 5. Defeitos do desktop (não copiados)
1. Promoção com validade nunca era enviada.
2. Largura e comprimento trocados.
3. Produto inativo ia como disponível.
4. O envio da grade zerava o estoque do produto pai.
5. Produto sem categoria apagava a categoria da loja.
6. A referência era usada como código do produto na loja.
7. Saldo fixo e margem de segurança eram ignorados no envio do cadastro.
8. Fotos por um endereço que a Tray descontinuou; a limpeza do FTP apagava por trecho do nome.
9. Erro na leitura do pedido completo era engolido.
10. O endereço de entrega era ignorado e o do cliente, sobrescrito.
11. Sempre uma parcela, mesmo no pedido parcelado.
12. Falha no pedido de compra não era tentada de novo.
13. Código ligado a mais de um produto: valia o primeiro.
14. A resposta 429 (limite de chamadas) era tratada como outro código.
15. `DIAS_PEDIDO` e os filtros são gravados e nunca usados.
16. `TOTAL_PRODUTOS` ficava com o frete dentro quando não havia desconto.

## 6. Permissões do desktop
433.77 Integrar Objetos, 433.78 Sincronizar Pedidos e 433.79 Excluir Pendências. Configuração: 1014 (Integrações) ou 315
(Empresas). Nenhuma permissão nova.
