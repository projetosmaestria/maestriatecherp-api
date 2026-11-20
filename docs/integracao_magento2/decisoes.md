# Integração Magento 2 — respostas e decisões (19/11/2026)

Levantamento: `levantamento.md`.

## Respostas do usuário
1. Cliente que usa hoje: **Jhon Roger** — base `rem_` no 192.168.100.241 (só leitura: SELECT pontual, um banco por
   consulta; nunca subir a API contra ela). Não há mais clientes no Magento 1.
2. Versão: **Adobe Commerce / Magento Open Source (community)**. Autenticação: token de integração como Bearer (exige
   `oauth/consumer/enable_integration_as_bearer` ligado a partir da 2.4.4) com OAuth 1.0a como alternativa.
3. Normalmente **1 site (website) por empresa**.
4. O **catálogo é sincronizado a partir do SAX** (o SAX é a fonte; a loja não altera produto no SAX).
5. Pedido **pago** entra como **pedido aprovado**; pedido **pendente de pagamento** entra como **orçamento**.
6. Etapa 1 autorizada em 19/11/2026: banco, cliente HTTP, simulador no demo e parâmetros.

## Item 7 — meios de pagamento → parcelas (aprovado em 19/11/2026)
- De-para por empresa na configuração da integração: **código do método de pagamento do Magento**
  (`payment.method`, ex.: `checkmo`, `pagarme_creditcard`, `mercadopago_custom`, `pix`) → **tipo de recebimento do SAX**
  (tip_rece) e, opcionalmente, **forma de pagamento/condição**.
- Parcelas: usar o número de parcelas que a loja informa (`payment.additional_information` / `extension_attributes`,
  ex.: `installments`), com o valor total do pedido dividido igualmente e o vencimento pela regra do tipo de
  recebimento (prazo do cartão, à vista para PIX/boleto pago). Sem informação de parcelas → 1 parcela.
- Juros cobrados pela loja (diferença entre total pago e total dos itens + frete) vão como acréscimo; desconto da
  loja como desconto do pedido.
- Método sem de-para: o pedido é importado com o **tipo de recebimento padrão da integração** e fica marcado como
  pendência "Método de pagamento sem de-para" para o usuário ajustar (não perde o pedido).
- Conferir na base `rem_` quais métodos e quantas parcelas aparecem nos pedidos já importados pelo desktop antes de
  fechar a lista padrão.

Aprovação de 19/11/2026: implementar as sugestões acima. A montagem das parcelas é um serviço próprio do módulo
(`services/integracao/magento2/pagamento.js`), testado com o simulador, usado depois pela importação de pedidos (etapa 2).

## Etapa 2 — decisões de 19/11/2026 (recomendadas, aprovadas)
1. Padrões dos pedidos mantidos: vendedor padrão, setor dos pedidos, transportadora padrão, frete CIF, CPF pelo
   atributo `cpf`, bundle de preço fixo dividido pelos itens, total do SAX diferente do da loja → parcelas pelo SAX com
   aviso.
2. Intermediador do marketplace não é exigido para a loja própria.
3. Separação automática do desktop (`SEPARAR_PRODUTOS_PEDIDO`) fica para depois.
4. Desconto máximo e regras de venda (contato obrigatório etc.) não se aplicam ao pedido da loja.
5. Cliente cadastrado antes de o pedido falhar continua cadastrado, como no desktop.
6. Commit e envio das etapas 1 e 2, com o script gravado na versao_script_sax.

## Etapas 3, 4 e 5 — regras adotadas (20/11/2026, a confirmar com o usuário onde marcado ⚠)
Implementação: `services/integracao/magento2/` (`fila.js`, `estoque.js`, `precos.js`, `retorno.js`), rotas
`/integracao/magento2/empresa/:id/fila*`, gancho em `services/precos/extensoes.js` e no cancelamento de
`controllers/vendas/pedido_venda.js`; script `script_integracao_magento2.sql` seção 8.

**Fila (etapa 3)** — `pendencias_integracao` com API `MAGENTO2` no formato do desktop; só empresas com `PROCESSADO_POR =
'WEB'`; envio pelo estado atual; sucesso apaga a linha (se não foi renovada no meio); erro conta em `CONTEUDO_JSON` com
nova tentativa em 5, 15, 60 e 240 min, até 5; depois (ou erro que precisa do usuário) fica "aguardando você" (reenviar
433.68, excluir 433.70). Pendência renovada pelo SAX depois do erro volta a ter as 5 tentativas. NF-e não autorizada
"aguarda" sem gastar tentativa. Rotina a cada minuto (`MAGENTO2_AGENDADO=S`, nunca com `SAX_SEM_CRON`) e conferência
noturna às 02:30 (opção por empresa). Objetos de catálogo ficam na fila sem mexer (etapa 6).

**Estoque** — produtos com `produto_magento2_filial.INTEGRAR_MAGENTO2 = 'S'` e SKU em `produto_magento2_ids`; soma dos
setores de `integracao_magento2_setor_est` por `getEstoqueReal` (`services/compras/setor.js`, ganhou o parâmetro de
fórmula própria); `SINCRONIZAR_ESTOQUE` respeitado com o defeito 7 corrigido (atual = `funEstoqueAtual`, real = fórmula do
sistema, customizado = `FORMULA_ESTOQUE`; fórmula vazia = erro, não 0); sem setor = erro (não zera a loja); negativo = 0;
`is_in_stock`/`status` pelo saldo; MSI em lotes de 100 (`source-items`) ou legado (`stockItems`). As rotinas que mexem em
estoque já geravam a pendência pela rotina única (`services/estoque/integracoes.js`, entrada MAGENTO2): conferido.

**Preço (etapa 4)** — `integracao_magento2_tabela_preco`: 1ª sem grupo = preço base (`base-prices`), com grupo = tier
price por POST (quantidade 1, todos os sites, como o desktop; grupo numérico vira o código pelo `customerGroups/{id}`);
promoção marcada e na validade = `special-price` com `price_to` = validade 23:59:59 e `price_from` mantido enquanto a
promoção é a mesma (senão hoje 00:00); promoção que acabou sai por `special-price-delete`. Valores pelo serviço de preços
(`tabelas.contexto`, índice do indexado). Pendência `PRECO_PRODUTO` pelo `extensoes.aoGravarPreco` (todas as gravações
do serviço) só quando a tabela gravada é da integração, com `INTEGRAR_PRECO <> 'N'` e o produto marcado. Grupo: promoção
sem validade vale no grupo (desktop).

**Retorno (etapa 5)** — sempre pelo `entity_id`. Nota (`NOTA_FISCAL`): comentário com a nota (status opcional), fatura só
com o pedido todo faturado (FI/BM) e se a loja ainda não faturou (`total_invoiced`), envio com o número da nota quando
`ATUALIZA_PEDIDO_ENVIADO_FATURAR = 'S'`. Rastreio: `ship` e, se já houver envio, `shipment/track`. Cancelamento:
`orders/{id}/cancel`; faturado na loja = pendência para o usuário. Geração: gancho no cancelamento da tela de Vendas (na
transação) e varredura a cada minuto dos pedidos importados pela web (o faturamento de venda é do desktop, que não
enfileira pedido importado pela web porque não tem `COD_EXTERNO`). Excluir a pendência marca como avisado.

**Perguntas ao usuário**
1. ⚠ Fatura (invoice) só com o pedido todo faturado; faturamento parcial recebe só o comentário. Serve?
2. ⚠ Avisar a loja com a NF-e ainda não transmitida (situação N) — como o desktop — ou esperar a autorização sempre?
3. ⚠ Estoque real com MSI desconta duas vezes o pedido da própria loja (a loja reserva). Recomendar "saldo atual" nesse caso?
4. ⚠ Grupo de cliente: quantidade fixa 1 e todos os sites (desktop). Precisa de preço por quantidade de verdade?
5. ⚠ Pendências de catálogo de empresa migrada para a web ficam paradas até a etapa 6: manter o desktop enviando
   catálogo (trava só de pedidos/estoque/preço/retorno) ou esperar a etapa 6?
6. ⚠ Avisar alguém (notificação do sino) quando uma pendência esgota as tentativas? Quem?
7. ⚠ Estoque de pedido aprovado com "estoque real": hoje só vai à loja na próxima movimentação ou na conferência noturna.
8. A versão do desktop da seção 8 (`versao_sax/script_integracao_magento2_retorno.sql`) precisa de número reservado e
   autorização para entrar na `versao_script_sax`.

## Etapas 3 a 5 — respostas do usuário (20/11/2026, aprovadas as recomendações)
1. **Fatura** só com o pedido todo faturado no SAX (FI/BM); faturamento parcial recebe só o comentário. Já era assim.
2. **Nota**: a loja só é avisada com a NF-e **autorizada** (`SITUACAO_NFE = 'A'`); a não transmitida (N), em transmissão
   ou rejeitada espera (sem gastar tentativa) e a varredura só enfileira nota autorizada. Diferente do desktop, que
   avisava ao gravar a nota.
3. **MSI com "estoque real"**: vai automaticamente o **saldo atual** (`funEstoqueAtual`), porque a loja já reserva os
   pedidos dela e o estoque real os descontaria de novo. A tela explica isso ao lado da opção. A fórmula própria
   continua valendo como foi escrita.
4. **Preço por grupo**: fica como está (quantidade 1, todos os sites).
5. **Catálogo**: as pendências de catálogo (produto, fotos, marca, grupo, grade, padronizado) continuam com o desktop
   até a etapa 6; a web não mexe nelas. **O ajuste do desktop para respeitar `PROCESSADO_POR = 'WEB'` (decisão 18) deve
   pular só a importação de pedidos e os objetos que a web envia (estoque, preço, nota, rastreio, entregue e status do
   pedido) e continuar processando as pendências de catálogo dessas empresas.**
6. **Sino**: quando uma pendência esgota as tentativas automáticas (ou cai num erro que precisa do usuário), a fila
   cria uma notificação (`utils/notificacao.js`, tipo `MAGENTO2_FILA`, link `param/integracoes/magento2/<empresa>`) para
   os usuários ativos com a 433.68 e a empresa liberada (`usuario_filial`) e para os supervisores. Uma notificação por
   empresa por rodada, com até 10 pendências listadas; cada pendência só entra na rodada em que esgotou (reenviar à mão
   e errar de novo não avisa outra vez; pendência renovada pelo SAX volta a ter as 5 tentativas e pode avisar de novo).
7. **Estoque depois de aprovar ou cancelar pedido** (estoque real): fica como está — vai na próxima movimentação do
   produto ou na conferência noturna.
