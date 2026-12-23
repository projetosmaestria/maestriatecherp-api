# Integração Commerceplus — levantamento do desktop (23/12/2026)

Fontes do desktop (`../newsax`, ramo develop, só consulta): `Forms And Units/_Shared/integracoes/commerceplus/`
(`uIntegracaoCommerceplus.pas`, telas de parâmetros e de produto), `uFuncoesIntegracoes.pas` (pendências) e o serviço que
importa os pedidos (`ServiceIntegracao/uPrincipal.pas`). A loja não tem manual público da API: o que está aqui vem do
código do desktop. Antes de ligar uma loja real, conferir com ela (ver `decisoes.md`, decisão 14).

## 1. Visão geral
- Plataforma de loja virtual com canais de venda (loja própria e marketplaces). O SAX lê os pedidos e envia cadastro,
  fotos, estoque, preço, nota e rastreio.
- Configuração por empresa em `integracao_commerceplus`. Acesso pelos cabeçalhos `User` e `Password`; fotos por FTP.

## 2. API usada
| Chamada | Uso |
|---|---|
| `GET /v1/pedidos?status=&situacao=&pagina=` | pedidos, página a página até vir vazia; não filtra por data |
| `GET /v1/pedidos/:id` | um pedido |
| `PUT /v1/pedidos/:id` | situação, chave, número e série da nota; código de rastreio |
| `PUT /v1/pedidos/xmlnfe/:id` | XML da nota |
| `PUT /v1/estoques` `[{sku, quantity}]` | estoque |
| `PUT /v1/precos` `[{sku, preco, precopromo}]` | preço e promoção |
| `POST /v1/produtos` | cadastro do produto, com os endereços das fotos |

Resposta 407 = limite de chamadas: esperar 31 segundos e repetir.

## 3. Tabelas
| Tabela | Banco | Uso |
|---|---|---|
| `integracao_commerceplus` | principal | configuração por empresa |
| `integracao_commerceplus_setor_e` | principal | setores somados no estoque enviado |
| `integracao_commerceplus_pagamento` | principal | nova: instituição de pagamento da loja → tipo de recebimento |
| `pedido_commerceplus` | principal | nova: pedidos lidos da loja |
| `log_commerceplus` | xlog | nova: chamadas à loja, sem senha nem dados pessoais |
| `pendencias_integracao` (API `COMMERCEPLUS`) | principal | fila: `PRODUTO` 5, `PRECO_PRODUTO` 7, `ESTOQUE_PRODUTO` 8, `NOTA_FISCAL` 13, `XML_NOTA_FISCAL` 14, `RASTREIO_TRANSPORTADORA` 15 |
| `produto_commerceplus_filial`, `produto_commerceplus_ids` | publico | "integrar" por empresa e SKUs do produto |
| `grade_commerceplus_*` | publico | o mesmo para grades |
| `cad_forn.COMMERCEPLUS_ID` | publico | tipo de frete da loja → transportadora |
| `fornecedor_marketplaces_ids` (`COMMERCEPLUS`) | publico | canal de venda → intermediador |
| `cad_orca` `COMMERCEPLUS`, `ID_INTERNA` | principal | pedido importado e o número dele na loja |

## 4. Uso medido numa base de cliente (cópia de testes, só leitura, sem dados pessoais)
- 3.168 pedidos em 12 meses: todos com setor 1 e quase todos (menos 2) com empresa 0.
- 3.125 parcelas com tipo de recebimento 0; os 4 pedidos parcelados têm total diferente da soma das parcelas.
- 31 transportadoras ligadas; estoque por fórmula customizada.
- 3.106 SKUs em 2.960 produtos: 16 diferentes do código do produto e 1 usado por mais de um produto.
- 10 produtos parados na fila por foto não encontrada.

## 5. Defeitos do desktop (não copiados)
1. Valor da parcela sem valor inicial: a soma não fecha com o total.
2. "Estoque atual" caía na fórmula customizada.
3. "SKU já cadastrado" contava como sucesso, sem atualizar nada.
4. Vendedores, cancelados e "enviado ao faturar" são gravados e nunca usados.
5. O XML da nota nunca entrava na fila.
6. O endereço do cliente era trocado pelo de entrega a cada pedido.
7. Parcelas gravadas sem tipo de recebimento.
8. Foto com erro travava o produto; a limpeza do FTP apagava fotos de outros SKUs.
9. JSON montado por texto: aspas na descrição quebravam o envio.
10. Pedido gravado com empresa 0, setor fixo 1, total geral sem as taxas e previsão de faturamento zerada.
11. Vendedor = usuário que clicou em sincronizar; observação do pedido fixa.

## 6. Permissões do desktop
433.53 Integrar Objetos, 433.54 Sincronizar Pedidos e 433.55 Excluir Pendências. Configuração: 1014 (Integrações) ou
315 (Empresas). Nenhuma permissão nova.
