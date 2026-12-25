# Ordem de faturamento: ordem de recebimentos e cancelar (330.08) pelo SAX Web

- **Data:** 20/12/2026.
- **Pedido:** continuação do faturar pela ordem de faturamento (`02_faturar_estornar.md`), "pode fazer". Sem chamado: melhoria interna.
- **Fontes do desktop** (`../newsax`, ramo `develop`, só consulta):
  - `Forms And Units/VENDAS/OrdensFatur.pas`: Cancelar `Cancelar1Click` l. 472-588, `criarVinculo` l. 816-863, seleção dos pedidos e títulos l. 1323-1349;
  - `Forms And Units/VENDAS/FuncoesVendas.pas`: `Faturar` l. 1785, produtos da nota de recebimento l. 3611-3700 (quantidade `PD.QUANTIDADE` e só os itens da parcela), valor l. 4352-4361 (serviços) e l. 4704-4712 (produtos), preço dos produtos l. 6931-6943 e dos serviços l. 7878-7891, itens da parcela `getCodigoServicoOrcamentoPorRecebimento`/`getCodigoProdutoOrcamentoPorRecebimento` l. 19445-19493, `CancelarFatur` l. 10947-12460 (log l. 12453);
  - WMS: `Forms And Units/ARMAZEM/entidades/uEnderecoProdutoUtils.pas` (`ExclusaoFaturaArmazem` l. 53-110), chamado em `OrdensFatur.pas` (Cancelar l. 518-545, Estornar l. 331-360), `VENDAS/objetos/UNotaFiscalUtils.pas` l. 164-190 (cancelamento do Gerenciador) e `VENDAS/ConsNF.pas` l. 5081-5160 (exclusão da nota).
- **Antes desta etapa:** `01_levantamento.md` (cadastro e consulta) e `02_faturar_estornar.md` (faturar e estornar a ordem de pedidos e contratos).

## 1. Resumo do levantamento

**Ordem de recebimentos (`ORDEM_FATURAMENTO_RECEBIMENTO = 'S'`)**

- A ordem junta os **títulos já recebidos** das parcelas dos contratos/pedidos da ordem (`OrdensFatur.pas:1323-1349`). Cada título recebido vira **uma nota** (`FuncoesVendas.pas:1785`, modo recebimento).
- O valor da nota é o **valor do título** (`FuncoesVendas.pas:4352-4361` e `:4704-4712`), e os itens são os produtos e os serviços da parcela (`:19445-19493`), proporcionais a esse valor, só quando a transação tem "Faturar serviço/produto pelo valor do recebimento" (`FATURAR_SERVICO_VALOR_RECEBIMENTO`, `FATURAR_PRODUTO_VALOR_RECEBIMENTO`).
- **Parcela com produtos no desktop**: cada produto vai com a quantidade inteira do pedido (`PD.QUANTIDADE`, `:3611-3612`), o estoque é baixado pela regra da transação (sem condição para o recebimento) e o pedido soma `QTDE_MOV`/`QTDE_FATURADA` como num faturamento comum; o preço é o valor do título rateado (`:6931-6943`). O tipo de item que a transação não fatura (`PRODUTOS`/`SERVICOS`) fica de fora sem aviso.
- A nota **não gera título**: o `ct_receb` já existente é ligado à nota pelo `CHAVE_MVTO` e a parcela fica marcada como faturada (`par_orca.FATURADO`).
- A ligação com a ordem é a mesma do faturar (`criarVinculo`, `OrdensFatur.pas:816-863`): `fatur_ordem`.

**Cancelar a ordem (`Cancelar1Click`, `OrdensFatur.pas:472-588`)**

- Só aceita ordem faturada (`SITUACAO = 'F'`, l. 482) e pede confirmação (l. 492).
- Para cada nota da ordem (`fatur_ordem`), chama `CancelarFatur` (l. 515) e, com o WMS ativo (`parametros.ATIVAR_RECURSOS_WMS`), desfaz o endereçamento da nota (`amz_historico`, l. 518-545) com `ExclusaoFaturaArmazem`: na linha de saída a quantidade volta ao endereço (`amz_endereco_produto.QTDE_POSICAO`) e a posição fica ocupada (`amz_predios_endereco.OCUPADO`); na de entrada a quantidade sai (se o endereço tiver) e a posição é desocupada ao zerar; o histórico da nota é apagado, o lote de pedidos volta a reservado (`amz_endereco_lotes_ped.ENDERECO_FLAG = 'R'`, `QTDE_FATURADA = 0`) e o log "WMS - O produto ... foi adicionado no endereço ..." é gravado. O Estornar da ordem e a exclusão da nota fazem o mesmo.
- No fim, **sempre** solta os pedidos (`ORDEM_FATUR`, `DESC_ORDEM`, `FATUR_ORDEM` zerados e `SITUACAO = "AI"`, l. 551-557) e marca a ordem como cancelada (`SITUACAO = 'C'`, l. 560-565), mesmo que alguma nota não tenha sido cancelada; essas aparecem só numa mensagem (l. 574-580).
- Grava o log "CANCELAMENTO DA ORDEM DE FATURAMENTO - Cód.: ; Empresa: ; Transação: ; Data de cadastro:" (l. 568).

**Cancelar o faturamento (`CancelarFatur`, `FuncoesVendas.pas:10947-12460`)**

| Ponto | Regra no desktop |
|---|---|
| Estoque | movimentos da nota ficam com `CANCELADA = 'S'` (não são apagados) |
| Títulos | os gerados pela nota são excluídos; os preservados (contrato, recebimento) perdem o `CHAVE_MVTO` |
| Pedido | volta a quantidade faturada e a situação |
| Comissões, créditos, ordem | apaga `comis_ger`, `cred_clie`, `fatur_ordem`, `shp_fatur_ordem`; `shp_extras.ID_FATUR = 0` |
| Nota | `cad_nf.CANCELADA = 'S'` e `DATA_CANCELAMENTO` (menos na denegada) |
| Log | l. 12453: "CANCELAMENTO DO FATURAMENTO - Número: ; Emissão; Empresa; Tipo; Transação; Cliente/Fornec.; Valor" |

## 2. Decisões aprovadas

**Recebimentos**

- **R1.** Uma nota por título recebido da ordem, ligada ao título pelo `CHAVE_MVTO`.
- **R2.** Valor da nota = valor do título.
- **R3.** Mesmo fluxo do faturar da ordem (prévia, segundo plano, sino, pendências, "Faturar os pendentes").
- **R4.** O destinatário segue a opção da ordem (cliente ou responsável financeiro).

**Cancelar**

- **C1.** Um único serviço de cancelamento de faturamento na API, usado pelo Gerenciador de faturamentos (033.03) e pelo Cancelar da ordem (330.08).
- **C2.** Nota autorizada: cancela no órgão pelo SysNF quando ele está ativo para o documento; sem SysNF, a mensagem orienta cancelar no SAX desktop.
- **C3.** Justificativa obrigatória (15 a 255 caracteres).
- **C4.** Desfaz o mesmo que o `CancelarFatur` do desktop.
- **C5.** Ordem cancelada em segundo plano, nota a nota, com pendências; a ordem só vira "C" quando todas as notas foram canceladas. Auditoria e log do desktop; filiais do usuário; no front, "Cancelar" no "Mais ações" e na visualização, com justificativa, prévia e resultado.

## 3. Decisões tomadas na implementação (para revisão)

**Recebimentos**

- **Só título recebido** (`VALOR_PAGO > 0`) entra; título em aberto aparece na prévia como fora, com o motivo.
- **Parcela com produtos** (20/12/2026, segunda entrega): entra na nota junto com os serviços da parcela. Sem ligação parcela–item, todos os produtos e serviços aprovados do pedido. Cada item vai com a quantidade inteira do pedido (como o desktop) e o valor do título é rateado entre todos pelo líquido de cada um, com os centavos no último (`faturar_regras.itensNoValor`).
- **Estoque dos produtos**: a nota do recebimento **não movimenta o estoque** (o movimento é gravado com `ENT_SAI = 'X'`, sem setor, separação nem lotes, e sem o saldo do cliente); a prévia e o resultado avisam. *Decisão a confirmar* (abaixo).
- **Transação que não fatura o que a parcela tem** (produtos com `PRODUTOS = 'N'` ou serviços com `SERVICOS = 'N'`): o título fica pendente com o motivo. *Decisão a confirmar*.
- **Impostos que somam ao total** (IPI, ICMS-ST, FCP-ST): se a nota com produtos não fechar no valor do título, nada é gravado e o título fica pendente ("fature no SAX desktop"). *Decisão a confirmar*.
- **Itens**: os produtos e serviços da parcela; sem ligação parcela–item, todos os aprovados do pedido, proporcionais ao valor do título.
- **Valor da nota** é sempre o do título, independente das opções da transação; frete e seguro zerados.
- **Pedido**: quantidade faturada e situação não mudam com a nota de recebimento (`itens_ped_fatur` com quantidade 0, só para o vínculo, de produtos e serviços).
- **Responsável financeiro**: destinatário com o endereço do cadastro do responsável.
- **Estorno e exclusão** de nota de recebimento: só desligam o título (`CHAVE_MVTO = 0`) e soltam a parcela dele (`FATURADO = 'N'`); o título pago continua.

**Cancelar**

- **Bloqueios** (prévia mostra o motivo, nada é alterado): nota de entrada; não transmitida ou rejeitada ("use Excluir no Gerenciador ou Estornar na ordem"); em transmissão ou processamento; denegada; autorizada sem SysNF; título gerado pela nota pago ou com boleto; comissão paga; devolução lançada; cheques; crédito já usado; balanço encerrado depois da emissão (sem a liberação do 033.43).
- **NFS-e** cancelada no órgão com o motivo 1 (erro na emissão).
- **Erro depois do órgão**: a mensagem diz que a nota já está cancelada no órgão e que, ao tentar de novo, o órgão não é chamado outra vez.
- **Nota já cancelada no órgão** (situação "C" no SysNF): cancela só no SAX.
- **Ordem**: pode ser cancelada em aberto se já tiver notas; sem notas, a mensagem orienta "Excluir". Cancelamento parcial devolve a ordem faturada para "em aberto" (para faturar de novo o que foi solto); total marca "C" e solta os pedidos sem forçar a situação (a situação é recalculada pelo estorno do pedido).
- **Gerenciador**: o "Cancelar" do card do SysNF passou a usar o cancelamento completo (033.03) em vez de só marcar a nota (033.20).
- **Banco**: nenhum script novo; usa colunas que já existem (`JUSTIFICATIVA_CANCELAMENTO` e `VENDEDOR_ID_CANCELAMENTO` só quando existem na base).
- **WMS** (20/12/2026, segunda entrega): com `ATIVAR_RECURSOS_WMS = 'S'` e as tabelas `amz_*` no banco, o cancelamento (Gerenciador e Cancelar da ordem) e a exclusão (Gerenciador e Estornar da ordem) desfazem o endereçamento da nota na **mesma transação** (`services/estoque/wms_nota.js`), com o log do desktop depois da transação e o aviso "Armazém (WMS): o endereçamento de N item(ns) foi desfeito" no resultado. A linha do histórico com direção `X` segue a nota.
- **Conta corrente do vendedor** (24/12/2026): não impede mais o cancelamento; os lançamentos da nota são estornados na mesma transação (`docs/conta_corrente_vendedor/01_aprovacao_e_faturamento.md`).

### Decisões a confirmar

1. **Produtos sem movimentar o estoque na nota do recebimento.** O desktop baixa o estoque da quantidade inteira do item em cada nota de parcela (um contrato de 12 parcelas tira 12 vezes o mesmo produto) e ainda soma a quantidade faturada no pedido. Como a nota do recebimento não consome o pedido (decisão confirmada), a web não movimenta o estoque: a mercadoria sai do estoque pelo faturamento/remessa do pedido. Alternativa, se preferirem: baixar o estoque só na primeira nota de cada item (exige guardar o que já foi baixado).
2. **Transação da ordem que não fatura o tipo de item da parcela** (ex.: parcela com produtos e transação só de serviços): a web deixa o título pendente; o desktop tirava os produtos da nota sem avisar e punha o valor inteiro do título nos serviços (nota fiscal de serviço cobrando mercadoria). O cadastro da ordem de recebimentos só aceita transação com serviços (`SERVICOS = 'S'`), então parcela com produtos precisa de transação de produtos e serviços.
3. **Nota com produtos e impostos por fora** (IPI, ICMS-ST): o total passa do valor recebido; a web deixa o título pendente para o desktop, em vez de emitir nota maior que o título ou embutir o imposto no preço.

## 4. Defeitos do desktop não copiados

1. O desktop marca a ordem como cancelada e solta os pedidos mesmo com nota que não pôde ser cancelada (`OrdensFatur.pas:551-565`); a web só marca "C" com todas canceladas e lista as pendências.
2. O desktop força `SITUACAO = "AI"` em todos os pedidos da ordem (l. 553), inclusive contratos e pedidos que ainda têm outra nota; a web deixa a situação recalculada pelo estorno de cada pedido.
3. O desktop só cancela ordem faturada ("F"); uma ordem em aberto com parte das notas (faturamento parcial) ficava sem caminho. A web aceita a ordem em aberto quando ela já tem notas.
4. Na nota do recebimento com produtos e serviços e as duas opções "pelo valor do recebimento" na transação, o desktop põe o valor inteiro do título nos produtos e de novo nos serviços (`TOTAL_PROD` e `TOTAL_SERV` = valor, `FuncoesVendas.pas:4352-4361` e `:4704-4712`): a nota sai com o dobro do título. A web rateia o título uma vez entre todos os itens.
5. Preço do produto na nota do recebimento (`FuncoesVendas.pas:6931-6943`): com um produto, unitário = valor do título com a quantidade inteira (total = quantidade × título); com vários, unitário = valor ÷ soma dos unitários × valor. Os dois casos erram o total; a web calcula o unitário para que quantidade × unitário − desconto feche no valor do título.
6. Baixa do estoque e quantidade faturada do pedido a cada parcela (ver decisão a confirmar 1).
7. WMS: o desktop desfazia o endereçamento mesmo quando o `CancelarFatur` da nota falhava (`OrdensFatur.pas:515-518`), somava a quantidade num endereço que não existia mais (UPDATE sem linha: a quantidade se perdia) e, na entrada sem quantidade suficiente no endereço, não fazia nada nem avisava. A web desfaz na transação do cancelamento/exclusão, recria o endereço na mesma posição e avisa o que não pôde ser baixado.

## 5. Onde está

| Parte | Arquivo |
|---|---|
| Regras do recebimento | `services/vendas/ordem_faturamento/faturar_regras.js` (`valorDoTitulo`, `itensNoValor`, `motivoTitulo`) |
| Faturar recebimentos | `services/vendas/ordem_faturamento/recebimentos.js` (`ajustarRecebimento`, `conferirTotal`), `faturar.js`; modo `recebimento` em `services/vendas/faturar_pedido/gravacao.js` (produtos sem estoque) e `dados.itensAFaturar` (`semEstoque`) |
| WMS (endereçamento) | `services/estoque/wms_nota.js`, chamado por `faturamento_cancelamento.js` e `faturamento_exclusao.js` |
| Estorno da nota de recebimento | `services/vendas/faturar_pedido/estorno.js` (`notaDeRecebimento`) |
| Cancelamento (serviço único) | `services/financeiro/faturamento_cancelamento.js` |
| Cancelar a ordem | `services/vendas/ordem_faturamento/cancelar.js` |
| Estoque | `services/estoque/movimento.js` (`manterCancelado`) |
| Rotas | `GET/POST /ordem_faturamento/:id/cancelar`, `GET/POST /faturamentos/:id/cancelar` |
| Testes | `test/vendas/ordem_faturamento_recebimentos.test.js`, `faturar_pedido_recebimento_produtos.test.js`, `ordem_faturamento_cancelar.test.js`, `faturar_pedido_estorno_recebimento.test.js`, `test/financeiro/faturamento_cancelamento.test.js`, `faturamentos_cancelar_rota.test.js`, `wms_nota.test.js` |
| Demo | `demo/dados/ordem_faturamento_recebimentos.js` |
| Front | `saxweb3.0`: `public/dist/js/general/billing_orders/utils/{faturar,acoes}.js`, `public/dist/js/financial/billings/utils/{alteracoes,acoes,sysnf}.js` |

## 6. Pendências

- **Cancelamento no órgão pelo SysNF**: testado só com simulação nos testes automáticos; conferir numa base de testes com SysNF em homologação (NF-e, NFC-e e NFS-e).
- **Decisões a confirmar** da seção 3 (estoque dos produtos, transação sem o tipo de item, impostos por fora).
- **Parcela com produtos**: testada no demo com série sem documento eletrônico; conferir uma NF-e de homologação (CFOP e impostos da regra da transação) antes de usar em cliente.
- **WMS**: testado no demo com um armazém fictício (montado e apagado no teste); o faturar da ordem pela web continua fora com o WMS ligado (o endereçamento do lote é do desktop).
- **Liberação do balanço encerrado (033.43)** no cancelamento: não existe na web.
- **Wiki**: revisar os posts "SAX Web: ordem de faturamento" e do Gerenciador de faturamentos com o cancelar e a ordem de recebimentos; depois, preencher o `link_wiki` da novidade.
