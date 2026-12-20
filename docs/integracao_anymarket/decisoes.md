# Integração AnyMarket — decisões (20/12/2026)

Pedido: "migre a integração com anymarket". Alteração sem chamado: "Melhoria interna: integração com a AnyMarket no
SAX Web (como no desktop)". Levantamento: `01_desktop_nucleo.md` (núcleo `uIntegracaoAnyMarket.pas`),
`02_desktop_telas_banco.md` (telas, fila, serviço, permissões e banco) e `03_api_anymarket.md` (API atual da AnyMarket).
Todas as decisões abaixo foram aprovadas como recomendadas em 20/12/2026.

## Decisões
1. **Etapas**: (1) configuração, pedidos e retorno (nota, XML, rastreio, conclusão, cancelamento), estoque e preço;
   (2) catálogo (produto, grade, marca, categorias, locais de estoque, fotos); (3) faturamento automático do Full.
2. **Leitura dos pedidos pelo feed** (`GET /v2/orders/feeds` → `GET /v2/orders/{id}` → `PUT /v2/orders/feeds/{id}`) a
   cada 5 minutos, como no desktop; webhook (`/v2/callbacks/rules`) numa etapa seguinte.
3. **Autenticação**: `gumgaToken` (v2) + header `platform`, gravado cifrado (AES-256-GCM) em `CREDENCIAIS_WEB`, como
   na Loja Integrada; cliente HTTP preparado para o OAuth2 da v3. 429 tratado; novas tentativas em 5, 15, 60 e 240
   minutos.
4. **Quem processa**: `PROCESSADO_POR = 'WEB'` por empresa; ao gravar "SAX Web" a tela desliga `INTEGRACAO_AUTOMATICA`
   da empresa (o serviço do desktop não importa em dobro). Pedido já importado pelo desktop (`cad_orca.ANYMARKET='S'`,
   `ID_INTERNA` = id AnyMarket, mesma filial) é adotado, não duplicado.
5. **Situação do pedido**: PENDING → orçamento (EA); PAID_WAITING_SHIP → pedido (AI); orçamento pago depois é aprovado
   (versão conferida); CANCELED → cancelado se ainda não faturado; as opções "pedidos" e "orçamentos" funcionam juntas
   (o desktop deixava os PENDING de fora e reimportava o pedido sem nota).
6. **Cliente já cadastrado**: só os campos vazios são preenchidos; o endereço de entrega vai só no pedido.
7. **Intermediador**: `fornecedor_marketplaces_ids` (MARKETPLACE='ANYMARKET') por marketPlace, depois marketPlaceId,
   depois accountName (o desktop terminava sempre no accountName). Sem intermediador o pedido fica pendente com o aviso
   "Intermediador sem cadastro" (dado fiscal da NF-e).
8. **Vendedor** por marketplace + tipo de anúncio (`vendedores_sax_anymarket`), com o tipo de anúncio calculado antes
   da busca; sem vendedor ligado entra o vendedor padrão com aviso no pedido.
9. **Rateios** de desconto, frete e outras despesas proporcionais ao valor de cada item (corrige o desconto da Shopee).
10. **Padronizado (kit)** no pedido desmembrado nos itens, valor na proporção dos preços (como na Loja Integrada).
11. **Estoque**: soma dos setores marcados (`integracao_anymarket_setor_est`), modos real, atual e customizado; estoque
    por local da AnyMarket (`stockLocalId`) na etapa 2.
12. **Preço** conforme `definitionPriceScope`: COST (custo no `PUT /v2/stocks`), SKU (preço do SKU) ou SKU_MARKETPLACE
    (`PUT /v2/skus/marketplaces/prices`, campo `discountPrice` sem o espaço do desktop).
13. **Fotos** (etapa 2) pela URL pública servida pela API, sem o FTP do cliente.
14. **Full** (etapa 3, depende do faturamento de saída web); até lá o pedido Full entra como pedido (AI) com o aviso
    "faturar manualmente".
15. **Permissões**: 1014.01 (ou 315) para a configuração; 433.50 (integrar dados), 433.51 (sincronizar pedidos) e
    433.52 (excluir pendências), os mesmos códigos do desktop. Sem código novo.
16. **Banco** (script `script_integracao_anymarket.sql`): únicos em `integracao_anymarket.EMPRESA_ID`,
    `produto_anymarket_filial (PRODUTO_ID, EMPRESA_ID)`, `grade_anymarket_filial (GRADE_ID, EMPRESA_ID)` e
    `grade_anymarket_ids` (repetidos removidos antes, órfãos → NULL); índice em `vendedores_sax_anymarket`; colunas
    `CREDENCIAIS_WEB` e `PROCESSADO_POR`; tabela `pedido_anymarket` (pedidos lidos e tentativas).
17. **Telas**: Integrações > AnyMarket (página única com cards por empresa), Pedidos lidos da AnyMarket, fila de envio,
    Mais ações de Produtos/Grades > AnyMarket (vínculo e códigos por filial), cartão AnyMarket no fornecedor
    (transportadora e UFs) — campos só com a integração ativa.
18. **Fora**: CONEMB/OCOREN por FTP, fila FEED, Protheus WMS, CorpEM e a consulta de produtos da AnyMarket (volta na
    etapa 2 se necessária).
19. **Testes**: simulador no demo (`demo/anymarket_simulado.js`); sandbox da AnyMarket quando houver token.

## Em aberto
- Cliente que usa a AnyMarket hoje e base para conferir (só leitura): a DP tem pedidos AnyMarket só até 11/2025.
- Token de sandbox (v2) ou credenciais OAuth (v3).
