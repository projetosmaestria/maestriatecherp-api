# Ordem de faturamento: ordem de recebimentos e cancelar (330.08) pelo SAX Web

- **Data:** 20/12/2026.
- **Pedido:** continuação do faturar pela ordem de faturamento (`02_faturar_estornar.md`), "pode fazer". Sem chamado: melhoria interna.
- **Fontes do desktop** (`../newsax`, ramo `develop`, só consulta):
  - `Forms And Units/VENDAS/OrdensFatur.pas`: Cancelar `Cancelar1Click` l. 472-588, `criarVinculo` l. 816-863, seleção dos pedidos e títulos l. 1323-1349;
  - `Forms And Units/VENDAS/FuncoesVendas.pas`: `Faturar` l. 1785, valor da nota de recebimento l. 4352-4361, itens da nota de recebimento l. 19408-19460, `CancelarFatur` l. 10947-12460 (log l. 12453).
- **Antes desta etapa:** `01_levantamento.md` (cadastro e consulta) e `02_faturar_estornar.md` (faturar e estornar a ordem de pedidos e contratos).

## 1. Resumo do levantamento

**Ordem de recebimentos (`ORDEM_FATURAMENTO_RECEBIMENTO = 'S'`)**

- A ordem junta os **títulos já recebidos** das parcelas dos contratos/pedidos da ordem (`OrdensFatur.pas:1323-1349`). Cada título recebido vira **uma nota** (`FuncoesVendas.pas:1785`, modo recebimento).
- O valor da nota é o **valor do título** (`FuncoesVendas.pas:4352-4361`), e os itens são os serviços da parcela, proporcionais a esse valor (`:19408-19460`).
- A nota **não gera título**: o `ct_receb` já existente é ligado à nota pelo `CHAVE_MVTO` e a parcela fica marcada como faturada (`par_orca.FATURADO`).
- A ligação com a ordem é a mesma do faturar (`criarVinculo`, `OrdensFatur.pas:816-863`): `fatur_ordem`.

**Cancelar a ordem (`Cancelar1Click`, `OrdensFatur.pas:472-588`)**

- Só aceita ordem faturada (`SITUACAO = 'F'`, l. 482) e pede confirmação (l. 492).
- Para cada nota da ordem (`fatur_ordem`), chama `CancelarFatur` (l. 515) e, com o WMS ativo, desfaz o endereçamento da nota (`amz_historico`, l. 518-545).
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
- **Parcela com produtos**: recusada como pendência ("continua no SAX desktop").
- **Itens**: os serviços da parcela; sem ligação parcela–item, todos os serviços aprovados do pedido, proporcionais ao valor do título.
- **Valor da nota** é sempre o do título, independente das opções da transação; frete e seguro zerados.
- **Pedido**: quantidade faturada e situação não mudam com a nota de recebimento (`itens_ped_fatur` com quantidade 0, só para o vínculo).
- **Responsável financeiro**: destinatário com o endereço do cadastro do responsável.
- **Estorno e exclusão** de nota de recebimento: só desligam o título (`CHAVE_MVTO = 0`) e soltam a parcela dele (`FATURADO = 'N'`); o título pago continua.

**Cancelar**

- **Bloqueios** (prévia mostra o motivo, nada é alterado): nota de entrada; não transmitida ou rejeitada ("use Excluir no Gerenciador ou Estornar na ordem"); em transmissão ou processamento; denegada; autorizada sem SysNF; título gerado pela nota pago ou com boleto; comissão paga; conta corrente do vendedor; devolução lançada; cheques; crédito já usado; balanço encerrado depois da emissão (sem a liberação do 033.43).
- **NFS-e** cancelada no órgão com o motivo 1 (erro na emissão).
- **Erro depois do órgão**: a mensagem diz que a nota já está cancelada no órgão e que, ao tentar de novo, o órgão não é chamado outra vez.
- **Nota já cancelada no órgão** (situação "C" no SysNF): cancela só no SAX.
- **Ordem**: pode ser cancelada em aberto se já tiver notas; sem notas, a mensagem orienta "Excluir". Cancelamento parcial devolve a ordem faturada para "em aberto" (para faturar de novo o que foi solto); total marca "C" e solta os pedidos sem forçar a situação (a situação é recalculada pelo estorno do pedido).
- **Gerenciador**: o "Cancelar" do card do SysNF passou a usar o cancelamento completo (033.03) em vez de só marcar a nota (033.20).
- **Banco**: nenhum script novo; usa colunas que já existem (`JUSTIFICATIVA_CANCELAMENTO` e `VENDEDOR_ID_CANCELAMENTO` só quando existem na base).

## 4. Defeitos do desktop não copiados

1. O desktop marca a ordem como cancelada e solta os pedidos mesmo com nota que não pôde ser cancelada (`OrdensFatur.pas:551-565`); a web só marca "C" com todas canceladas e lista as pendências.
2. O desktop força `SITUACAO = "AI"` em todos os pedidos da ordem (l. 553), inclusive contratos e pedidos que ainda têm outra nota; a web deixa a situação recalculada pelo estorno de cada pedido.
3. O desktop só cancela ordem faturada ("F"); uma ordem em aberto com parte das notas (faturamento parcial) ficava sem caminho. A web aceita a ordem em aberto quando ela já tem notas.

## 5. Onde está

| Parte | Arquivo |
|---|---|
| Regras do recebimento | `services/vendas/ordem_faturamento/faturar_regras.js` (`valorDoTitulo`, `servicosNoValor`, `motivoTitulo`) |
| Faturar recebimentos | `services/vendas/ordem_faturamento/recebimentos.js`, `faturar.js`; modo `recebimento` em `services/vendas/faturar_pedido/gravacao.js` |
| Estorno da nota de recebimento | `services/vendas/faturar_pedido/estorno.js` (`notaDeRecebimento`) |
| Cancelamento (serviço único) | `services/financeiro/faturamento_cancelamento.js` |
| Cancelar a ordem | `services/vendas/ordem_faturamento/cancelar.js` |
| Estoque | `services/estoque/movimento.js` (`manterCancelado`) |
| Rotas | `GET/POST /ordem_faturamento/:id/cancelar`, `GET/POST /faturamentos/:id/cancelar` |
| Testes | `test/vendas/ordem_faturamento_recebimentos.test.js`, `ordem_faturamento_cancelar.test.js`, `faturar_pedido_estorno_recebimento.test.js`, `test/financeiro/faturamento_cancelamento.test.js`, `faturamentos_cancelar_rota.test.js` |
| Demo | `demo/dados/ordem_faturamento_recebimentos.js` |
| Front | `saxweb3.0`: `public/dist/js/general/billing_orders/utils/{faturar,acoes}.js`, `public/dist/js/financial/billings/utils/{alteracoes,acoes,sysnf}.js` |

## 6. Pendências

- **Cancelamento no órgão pelo SysNF**: testado só com simulação nos testes automáticos; conferir numa base de testes com SysNF em homologação (NF-e, NFC-e e NFS-e).
- **Parcela com produtos** na ordem de recebimentos: continua no desktop.
- **WMS**: o cancelamento não desfaz o endereçamento da nota (`amz_historico`), como o desktop faz com o WMS ativo; com o recurso WMS ativo, conferir antes de usar.
- **Liberação do balanço encerrado (033.43)** no cancelamento: não existe na web.
- **Wiki**: revisar os posts "SAX Web: ordem de faturamento" e do Gerenciador de faturamentos com o cancelar e a ordem de recebimentos; depois, preencher o `link_wiki` da novidade.
