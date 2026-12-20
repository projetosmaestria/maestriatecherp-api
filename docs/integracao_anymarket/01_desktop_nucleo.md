# AnyMarket — núcleo do desktop (resumo do levantamento de 20/12/2026)

IAM = newsax/Forms And Units/_Shared/integracoes/anymarket/uIntegracaoAnyMarket.pas; FI = _Shared/integracoes/uFuncoesIntegracoes.pas (linhas do original).

## Autenticação
gumgaToken = integracao_anymarket.TOKEN (IAM:2165); URL da coluna URL (IAM:320-326); Indy TLS1.2 (162-170); 'OK' tira da fila (72, 2177); Sleep(100) (3414); sem retry/429.

## Fluxos
1 Marca POST/PUT /v2/brands {name,partnerId} -> cad_marcas.ANYMARKET_ID (3258-3322) MARCA_PRODUTO
2 Categoria /v2/categories partnerId cat-{id}, priceFactor 1 (2238-2308)
3 Grupo como subcategoria (3182-3256); 4 Subgrupo (4280-4350)
5 Setor /v2/stocks/locals -> setores.ANYMARKET_ID (4214-4278)
6 Produto POST/PUT /v2/products (title, description, nbm, brand, category, peso/dim, priceFactor, definitionPriceScope, skus[1]); de grade PUT /products/{gradeId}/skus/{id} (3791-4101); PRECO_PRODUTO também cai aqui (3466)
7 Grade /v2/products com skus[] e variations (itens_grade/carac_grade) -> grade_anymarket_ids/produto_anymarket_ids (2788-3180)
8 integrarPrecoProduto (3647-3789) código morto
9 Estoque PUT /v2/stocks [{partnerId,quantity,cost,additionalTime}], soma dos setores de integracao_anymarket_setor_est (328-386); stockLocalId comentado (2392) (2366-2500)
10 Fotos via FTP do cliente + DELETE/POST /products/{id}/images (2507-2786, 210-318); FOTO_GRADE função vazia (2502)
11 Pedidos GET /v2/orders/feeds -> GET /v2/orders/{id}; PUT /orders/feeds/{id} {token} se REMOVER_PEDIDO_FILA (388-1772, 4486-4532, 4534-4990); botão u_IntegracaoSAXWeb:3614; serviço ServiceIntegracao/uPrincipal.pas:2008-2024
12 Cancelamento PUT /v2/orders/{id} {status:CANCELED} (2182-2236) STATUS_PEDIDO (ORCAMENTOS.pas:9164)
13 NF PUT /orders/{id} INVOICED + invoice{series,number,accessKey,date} (3324-3392)
14 XML PUT /orders/{id}/nfe (4352-4423); 422/400 tratados como OK
15 Rastreio PUT PAID_WAITING_DELIVERY + tracking; com entrega CONCLUDED (4103-4212, 2310-2364)
16 Consulta de produtos GET /v2/products (1813-1885)
Transportadora: transportadora_anymarket (shippingCarrierNormalized...) (1358-1405) ou por UF fornecedor_anymarket_estados (1312-1324). listingType gold_pro -> ML Premium (1681-1689).

## Importação de pedidos
Status no feed (604-669): PENDING (orçamento), PAID_WAITING_SHIP (pedido), CANCELED (SINCRONIZAR_CANCELADOS), Full INVOICED/PAID_WAITING_DELIVERY/CONCLUDED com fulfillment; demais removidos (648-652).
Existente: cad_orca.ANYMARKET='S' and ID_INTERNA=id (uPedido.pas:1325); com NF: EA->AI, AI->CA, Full atualiza (826-870).
cad_orca: ANYMARKET='S', MARKETPLACE='S', INDICADOR_PRESENCA=2, ID_INTERNA, COD_EXTERNO, PEDIDO_PARCEIRO_PRECODE=marketPlaceNumber, FRETE='C', VALOR_FRETE, VALOR_FRETE_API=sellerFreight, OUTRAS_DESPESAS=interestValue, INTEGRAR_XML=needInvoiceXML, SETOR, TIPO_PEDIDO, TABELA, DEPART, MARKETPLACE_INTERMEDIADOR_ID, TRANSPORTADORA, PREVISAO_ENTREGA, MAGALU_/MERCADOLIVRE_FULFILLMENT, SIT_SEPAR='I', IPI, endereço *_CLI; OBSERVACOES com accountName/marketPlaceId/Number/marketPlace (872-1678).
Situação (938-964): EA ou AI; Full AI; CANCELED -> CA.
Cliente CreateCNPJ; novo (1062-1172); existente sobrescreve endereço (1174-1213).
Intermediador fornecedor_marketplaces_ids MARKETPLACE='ANYMARKET' (1217-1280), falha sem ele.
Vendedor vendedores_sax_anymarket (marketPlace+TIPO_ANUNCIO; uUsuario.pas:807-827); GERAR_PARCELA/PREENCHER_FRETE (899-911).
Itens produto_anymarket_ids sku.partnerId/SKU ou id (1407-1446); rateio de desconto (1466-1492), frete/despesas (1613-1642), IPI (1531-1610); sem kits.
Parcelas (1691-1743). Gravação (4653-4700) sem transação; Protheus WMS (4708).
Full (4713-4905): FaturarPedido com *_MAGALU_FULFILLMENT_ID; com accessKey baixa XML e salvarProtNFe; sem chave transmite.
Shopee Full sem endereço removido (4920-4941).

## Fila
InserePendenciaIntegracao (FI:84-124); InserePendenciaIntegracaoAnyMarket (FI:698-995); prioridades MARCA 5, CATEGORIA 6, GRUPO 7, SUBGRUPO 8, PRODUTO 9, PRECO 11, ESTOQUE 12, FOTO 13, GRADE 14, FOTO_GRADE 15, STATUS 17, XML 18, NF 19, RASTREIO 20, SETOR 0. NF com enviado ao faturar cria rastreio (FI:745-791). Consumo u_IntegracaoSAXWeb.pas:735-814.

## Defeitos
- tipoAnuncio usado antes de calculado (891 vs 1352/1681) -> vendedor errado
- pedido existente sem NF é reimportado inteiro (826/830)
- pedidos+orçamentos: PENDING nunca importados (4622-4639)
- intermediador sempre accountName (1230-1260)
- desconto Shopee subtraído de todos os itens (1491)
- 'discountPrice ' com espaço (3038/3700/3918)
- fotos de grade índice x/i (2729, 2755); TStringStream com caminho (2644); FOTO_GRADE vazia (2502)
- ID gravado como SKU e buscado como ID, POST repetido (4007/4050; 3112/2801)
- estoque condição duplicada (350=358)
- dataAnyMarketToDate sem begin/end (174-185)
- laço infinito na consulta (1845-1872)
- FreeAndNil sem inicializar (1761, 4899); vazamentos (4594, 4247); aviso aiPrecode (4886)
- data da NF DataHoraContingencia, fuso fixo (3336, 4114)
- JSON por concatenação sem escape (2245, 3189, 3261, 4217, 4286, 3079, 4138)
- sem transação (4663-4699)
- Exit no laço de empresas (FI:807, 821, 902); MessageDlg no serviço (FI:116); XML antes da NF (FI:977-978)
- uVendedoresCupomSaxAnyMarket.pas duplicada (lixo)
- fixos: frete CIF (878), setor 1 (930), sexo M (1076)
