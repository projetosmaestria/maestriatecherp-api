# Conciliação marketplace — decisões (11/11/2026)

Tela nova no SAX Web, Financeiro > Conciliação marketplace, começando pelo Mercado Livre. Levantamento: `01_desktop_banco.md` (desktop e banco) e `02_api_mercado_pago_livre.md` (APIs). Aprovadas pelo usuário em 11/11/2026, com os ajustes de várias contas por empresa e do Full.

| # | Ponto | Decisão |
|---|---|---|
| 1 | Fonte | Relatório de liberações do Mercado Pago pela API + importação do mesmo arquivo como alternativa. Faturamento mensal do Mercado Livre (Full: armazenagem e tarifas) já na fase 1, em "Outros movimentos". Pedidos do Mercado Livre na fase 2 |
| 2 | Conexão | Várias contas por empresa, cada uma autorizada pela Loja de integrações (OAuth). Aplicação na conta da Xkey, retorno central em HTTPS (instalações em subpasta). Acessos criptografados, substituindo `integracao_mercadopago` (token em texto) |
| 3 | Casamento | Pedido ou carrinho (`ORDER_ID`/`PACK_ID`) × `cad_orca.PEDIDO_PARCEIRO_PRECODE`, conferindo empresa e valor; guardar os números do pedido, do carrinho e do pagamento |
| 4 | Baixa e tarifas | Título baixado pelo valor bruto; cada tarifa vira título a pagar já baixado, com plano e centro de custo (como a Conciliadora de cartões) |
| 5 | Data da baixa | Data de liberação do dinheiro |
| 6 | Conta da baixa | Uma conta movimento "Mercado Pago" por conta do marketplace; o saque para o banco vira transferência e entra na Conciliação bancária |
| 7 | Diferença de valor | Tolerância configurável por empresa; acima dela, pendente para decidir na tela (baixa parcial, desconto ou ignorar) |
| 8 | Parcelas | Baixar as parcelas do pedido em ordem até o valor liberado |
| 9 | Devolução, estorno, reclamação, chargeback após a baixa | Débito vinculado ao pedido, com aviso; a baixa não é desfeita automaticamente |
| 10 | Movimentos sem venda (reservas, publicidade, rendimentos, Full) | Bloco "Outros movimentos", com plano padrão por tipo |
| 11 | Padrões | Conta, planos, centro de custo e tolerância em Parâmetros da empresa (por conta do marketplace quando couber) |
| 12 | Tabelas | Tabela nova com o que vem da API (o Mercado Pago apaga depois de 12 meses); lote e vínculos nas tabelas do desktop, ampliando o ENUM `MARKETPLACE` e criando índices, para o estorno valer nos dois |
| 13 | Permissões | 465: conferir de fato .02 Processar e .03 Estornar; nova .04 Conectar conta (também no PERMISSOES.xml do desktop) |
| 14 | Estorno | Por lote e por pedido |
| 15 | Pedido sem venda ou sem título | Vínculo manual na tela |
| 16 | Comissões de marketplace do desktop | Fase 2 |
| 17 | Defeitos do desktop | Listar para a equipe do desktop, sem corrigir agora |
| 18 | Tela | Padrão de telas do CLAUDE.md: prévia, filtro avançado, colunas, exportação, histórico, auditoria e post na wiki |

Base de teste: banco DP no 192.168.100.241 (Grupar: vendas convencionais e Full). Pendências: acesso do usuário `xkey` a partir da VPN; aplicação do Mercado Livre/Mercado Pago na conta da Xkey (client id e secret) para o OAuth.

## Decisões da etapa 1 (base), aprovadas em 11/11/2026
1. Vendas do Full sem título: gerar o título e baixar na hora (contas a receber e DRE iguais às vendas comuns).
2. Tolerância padrão R$ 0,05 (`empresa_parametros.marketplace_tolerancia`; script e DP ajustados).
3. A mesma conta do Mercado Livre em duas empresas: recusar (409).
4. Vínculos órfãos deixados pelo desktop viram NULL (já feito no DP); os 7 de lotes ativos vão para a lista de defeitos do desktop.
5. Estorno pelo desktop de lote feito pela web: a tela avisa e o desktop passa a bloquear (lote com `MARKETPLACE_CONTA_ID`).
6. Títulos em mais de um lote ativo (45 no DP): listar para a equipe do desktop; a web confere a baixa pelo título.
7. AnyMarket sem número do pedido: confirmar que não há venda do Mercado Livre pela AnyMarket depois de 2021.

## Pendências para depois (pedido do usuário em 11/11/2026)
- Aplicação do Mercado Livre na conta PJ da Xkey: Client ID e Secret no `.env` da API, endereço HTTPS público da API para o retorno, chave `MARKETPLACE_CHAVE_CRIPTOGRAFIA` em cada servidor (e aplicação do Mercado Pago, se o token do Mercado Livre não valer no relatório de liberações).
- Grupar: relatório de liberações de exemplo (período curto), quantas contas no Mercado Livre e o administrador de cada uma, conta movimento do Mercado Pago, plano e centro de custo de cada tarifa (ou conferir os que o desktop gravou nos lotes do DP).
- Aplicar o script na engepad e no demo locais, commit da 465.04 no `PERMISSOES.xml` do newsax e gravar o script na `versao_script_sax`.
- Depois: etapa 2 (tela, baixa, tarifas como títulos a pagar baixados, estorno, Loja de integrações, wiki).
