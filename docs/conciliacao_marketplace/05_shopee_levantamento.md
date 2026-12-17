# Conciliação marketplace — Shopee: levantamento e continuidade (17/12/2026)

Chamado: https://app.xkeysti.com.br/v2/chamados/details/52493 (cliente da base `rem`). Chamado anterior, ainda aberto, do
mesmo cliente: 51354 (Mercado Livre, Shopee e Magazine).

**Situação: só levantamento. Nenhum código da conciliação, tabela ou tela foi alterado.** Este ramo traz este documento e o
script `demo/publicar_demo.sh`. Antes de programar faltam a revisão do banco e a lista de decisões para o Rodney aprovar (seção 8).

## 1. Pedido e caminho escolhido

O cliente precisa conciliar as vendas da Shopee no SAX Web e mandou a planilha `Order_all_20260501_20260531_maio.xlsx`.

- **A planilha sozinha não concilia.** É o relatório de pedidos por data de criação: tem valor total, comissão, taxa de serviço e
  data de conclusão, mas não tem data de liberação, valor creditado, saques, ajustes nem saldo.
- O Rodney pediu para buscar os valores **pela API da Shopee**. É o caminho a seguir.
- O chamado 51354 tem anexado `my_balance_transaction_report_shopee_20260514_20260520.xlsx`. Pelo nome é o extrato da carteira.
  **Não foi baixado nem lido**; serve para conferir o resultado da API ou como alternativa por arquivo.
- O desktop tem um layout Shopee (`TLeituraArquivoMarketPlaceShopee`, em
  `../newsax/Forms And Units/FINANCEIRO/uLeituraArquivoMarketPlace.pas`), mas de outro relatório: colunas "Ver" = `Order`, "ID do pedido",
  "Preço do produto", "Taxa de comissão líquida" e "Taxa de serviço líquida". Não lê a planilha do chamado.

Os anexos têm nome, telefone e endereço de compradores: baixe pelo chamado e **não coloque no repositório, no demo nem em prints**.

## 2. A planilha `Order_all` (maio/2026)

416 pedidos em 431 linhas (uma por item): 292 concluídos sem devolução, 34 concluídos com devolução aprovada, 90 cancelados.

- As colunas de valor do pedido (Valor Total, Total global, comissão, taxa de serviço, frete, cupom, Pix) **se repetem em cada
  item**: somar as linhas dá valor errado. "Subtotal do produto" e "Quantidade" são do item.
- Valor Total = produtos + frete pago pelo comprador (confere nos 292 concluídos sem devolução).
- Total global = Valor Total − Pix − cupom − moedas/100 (271 dos 292; os outros têm mais algum desconto).
- Há pedido com devolução aprovada e Valor Total diferente de zero: devolução não é sempre valor zerado.

## 3. Base `rem` (192.168.100.241, só leitura)

| Verificação | Resultado |
|---|---|
| Pedidos da planilha que estão no SAX | 296 de 416 |
| Fora do SAX | 120: 53 cancelados e 67 concluídos, estes criados de 01 a 14/05 (motivo não verificado) |
| Número da Shopee em `cad_orca.PEDIDO_PARCEIRO_PRECODE` | 29 de 2.318 pedidos; nos outros 2.289 está o **texto** `null` |
| Onde o número está | `cad_orca.OBSERVACOES`, `saleChannelOrderId: <número> saleChannelName: SHOPEE` |
| Números repetidos | nenhum |
| Cancelados na Shopee com nota e título no SAX | 11 (o cliente deve conferir) |

`localizacao.pedidosPorNumero()` já procura em OBSERVACOES quando o campo não acha, então o casamento tende a funcionar sem mudança.
A origem do texto `null` (importação da Plug4Market, desktop ou API) não foi investigada.

**O valor do título não segue uma regra única.** Nos 259 pedidos concluídos que estão no SAX: 121 iguais ao Valor Total, 122 iguais ao
Total global, 4 só aos produtos, 12 a nenhum (nos exemplos vistos, devoluções com o valor zerado na planilha). Um deles não tem
título, e foi comparado pelo total do pedido. Quando os dois totais são iguais, o pedido foi contado em Valor Total.

Hipótese a confirmar com a API, vista num exemplo só: título = Valor Total fecha com as taxas **brutas** e título = Total global com as
**líquidas** (99,90 − 11,99 − 18,00 = 94,91 − 9,85 − 15,15 = 69,91). A diferença seria o desconto de Pix devolvido pela Shopee nas taxas.

A `rem` já tem as tabelas `marketplace_*`, com 1 conta e cerca de 551 movimentos (não verifiquei de qual marketplace).

## 4. API da Shopee

Confirmado no guia oficial da Shopee Brasil (<https://seller.br.shopee.cn/edu/article/27314> e
<https://seller.br.shopee.cn/edu/article/15334>; só abrem no navegador):

| Consulta (`v2.payment.*`) | Entrega |
|---|---|
| `get_escrow_list` | Pedidos liberados no período (`release_time_from`/`release_time_to` obrigatórios): `order_sn`, `payout_amount`, `escrow_release_time` |
| `get_escrow_detail` e `_batch` | `order_income`: `escrow_amount` (muda até concluir o pedido), `commission_fee`, `service_fee`, `net_commission_fee`, `net_service_fee`, `seller_product_rebate`, `pix_discount` |
| `get_wallet_transaction_list` | Extrato da carteira, só lojas locais: 101/102 liberação (+/−), 201/202/203 saque criado/concluído/cancelado |

- **Autorização:** link assinado (HMAC-SHA256 com a Partner Key, vale 5 min) → código de uso único (10 min) → tokens **por loja** (`shop_id`).
  Um aplicativo atende várias lojas. A autorização vale até 365 dias.
- **Tokens:** acesso de 4 h; renovação de 30 dias e **uso único** (grave sempre o novo). Partner Key trocada a cada 180 dias.
- **Aplicativo:** o tipo define as consultas liberadas; Go Live em cerca de 48 h. A Shopee pede a lista de IPs de saída (sem ela, há dados mascarados).
- Há ambiente de testes (sandbox), com limitações.

**Só em fontes de terceiros, a confirmar:** janela de 15 dias e página de até 100 em `get_escrow_list`; lote de até 50 (recomendado 20) no
`_batch`; `escrow_release_time` só na lista. **Não confirmado:** campos de devolução e ajuste, limites de requisição. A referência oficial
(open.shopee.com) não foi lida. Não achei consulta de repasse na Plug4Market, então a ligação é direta com a Shopee.

## 5. O que reaproveitar

| Peça | Onde |
|---|---|
| Baixa, tarifas, estorno, lotes, vínculo manual, diferença | `services/marketplace/mercado_livre/conciliacao.js` |
| Casamento com pedido e título; busca no SAX | `.../casamento.js`, `.../localizacao.js` |
| Gravação sem repetir movimento | `.../movimentos.js` |
| Contas e parâmetros por tipo | `.../contas.js` |
| OAuth, estado assinado, token cifrado | `.../oauth.js`, `.../estado.js`, `.../cripto.js` |
| Rotas e controllers | `routes/financeiro/conciliacao_marketplace.js`, `controllers/financeiro/conciliacao_marketplace*.js` |
| Tabelas | `scripts_banco/script_conciliacao_marketplace.sql` e `..._filiais.sql` |
| Tela | `../saxweb3.0`: `app/Controllers/Financial/Marketplace_reconciliation.php` e `public/dist/js/financial/marketplace_reconciliation/` |

Regras em vigor: `00_decisoes.md` e `04_etapa2_arquivo.md`. Permissão 465 (.01 a .04). Os serviços estão na pasta `mercado_livre`: decidir
se o que é comum sai de lá. Conferir se o ENUM `conciliacao_financeiro_marketplace.MARKETPLACE` já aceita `SHOPEE` nas bases.

## 6. Cadastro na Shopee e ambiente de teste

**Conta de desenvolvedor:** criada pelo Rodney. Sem o perfil aprovado não aparece a opção de criar aplicativo. O perfil é
**Third-party Partner Platform** (o outro tipo só atende lojas próprias). O formulário chegou à etapa 4 e **não foi enviado**; está aberto só no
navegador do Rodney, então provavelmente terá de ser refeito.

| Campo da etapa 4 | Resposta |
|---|---|
| Serviços | Accounting and Finance, Product/Listing Management, WMS, CRM e `ERP` (incluído à mão) |
| URL do produto | `https://erp.xkeysti.com.br/` |
| Usuário e senha de teste | **faltam** (dependem do ambiente abaixo) |
| Quantidade de vendedores | **falta** (Rodney informa) |
| Outras plataformas | Mercado Livre (só aceita uma incluída à mão) |
| Remarks | `SAX Web is an ERP for Brazilian sellers. We will use Shopee APIs for payment reconciliation. Login: enter company ID (CNPJ) <CNPJ>, then the test username and password.` |

A Shopee entra no sistema para avaliar: **não envie antes de o login funcionar de fora da rede**. Depois da aprovação: aplicativo do tipo ERP
System, endereço de retorno HTTPS da API e IPs de saída. Partner ID e Partner Key só no `.env`.

**Banco de teste `saxdemo_*` no 192.168.100.241: INCOMPLETO, não use.** A VPN caiu durante a carga: só o `publico` tem os dados; `principal` está
parcial, os outros estão vazios e todos estão sem gatilhos. Para refazer, com a VPN ligada e o demo local em dia:

```
RECRIAR=S demo/publicar_demo.sh saxdemo 192.168.100.241
```

O script foi testado de ponta a ponta no MySQL local (1.453 tabelas e 19 gatilhos iguais, 1 min); **no 241 esta versão ainda não rodou**, e pela
VPN é bem mais lento (a estrutura levou uns 12 min por passada).

Depois da cópia, **antes de expor**:
1. Trocar as senhas de todos os `publico.cad_vend` (a do demo está no `demo/README.md`) e limpar `SENHA_EMAIL`.
2. Apagar ou trocar tokens e credenciais: `principal.parametro_api_sax`, `integracao_assinaturaeletronica`, `integracao_conciliadora`,
   `integracao_helena`, `integracao_projuris`, `agenda_link`, `agenda_solicitacao`, `orcamento_link`, `cotacao_fornecedor_resposta`;
   `financeiro.cobranca_convenio`, `tip_rece.SENHA_CRESOL`; `publico.projeto_portal_link`.
3. Desativar `principal.integracao_empresa` (conciliadora, google_agenda, mercadolivre e projuris estão ativas).
4. Criar um usuário só para a Shopee, sem supervisor, com vendas, produtos e financeiro. Inativar depois da aprovação.
5. Cadastrar na Xkey o CNPJ fictício (no demo, 11.222.333/0001-81) com o prefixo `saxdemo` e o IP do banco. Sem isso o site não acha a empresa.
6. Testar em janela anônima, fora da rede.

## 7. Proposta (ainda não aprovada)

1. **Conexão:** autorizar a loja pela Loja de integrações, com token cifrado e renovação.
2. **Busca:** liberações, detalhe e extrato da carteira, por rotina diária e por botão na tela.
3. **Conciliação:** na tela atual; baixa na data da liberação; comissão e taxas como títulos a pagar já baixados; estorno por lote.
4. **Saques e ajustes:** em "Outros movimentos", como no Mercado Livre. Cancelado fica fora; devolvido não baixa sozinho.
5. Simulador da Shopee em `demo/`, testes, documentação da API, post da wiki e novidade.

## 8. Pendências

| O que falta | Quem |
|---|---|
| Servidor da empresa de teste: o `erp.xkeysti.com.br` alcança o 241 ou o banco fica em outro? | Rodney |
| Quantidade de vendedores atendidos e envio do formulário | Rodney |
| IPs de saída dos servidores da API, inclusive de clientes com servidor próprio, e endereço de retorno | Rodney |
| Autorização da loja pelo cliente, quando a conexão estiver pronta | Cliente |
| Revisão do banco (`marketplace_*`) e lista de decisões, **antes de programar** | Quem continuar |

Decisões a levar: regra do valor (título pelo Valor Total × Total global); taxas brutas ou líquidas; devolução total e parcial; saque como
transferência; conta movimento da carteira Shopee; planos e centros de cada taxa; alternativa por arquivo (extrato da carteira), sim ou não.
