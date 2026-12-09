# Ordem de Faturamento — levantamento e decisões (09/12/2026)

Tela do SAX desktop: **Vendas > Ordem de Faturamento** (`VENDAS/OrdensFatur.pas`, cadastro em
`VENDAS/CadOrdemFaturPed.pas`, impressão em `VENDAS/RelOrdemFatur.pas`; menu em `u_menuvendas.pas`
`MenuOrdemFaturamentoClick`, permissão 330.01). Fonte conferido: `C:\Sax` develop (8f0dc86a23).

Agrupa contratos/pedidos (ou parcelas recebidas) para faturar de uma vez, com a transação, a série e o plano de contas
das notas. O botão Faturar do desktop gera as notas (NF-e/NFS-e), baixa estoque, gera o financeiro e mexe no armazém;
estornar e cancelar excluem/cancelam essas notas.

Outras telas com o mesmo nome no desktop, **fora deste escopo**: `TFrmConsultaOrdemFaturamentoFaturamento`
(Vendas > Ordem de faturamento > Faturamento, 469.01) e `TFRM_ConsultaOrdensFaturCondominio` (Shopping, 707.01). A
ordem de repasse da imobiliária já está no SAX Web (`services/imobiliaria/ordem_repasse*`).

## Escopo desta etapa

| Desktop | SAX Web |
|---|---|
| Consulta (Em aberto / Faturada / Cancelada, busca de até 10 palavras, valor total, lotes do pedido) | sim — grade com colunas configuráveis, filtro avançado, exportação (330.06) |
| Nova (330.02) / Alterar (330.03) — `CadOrdemFaturPed` | sim |
| Excluir (330.05) | sim, só a ordem sem faturamentos ligados |
| Visualizar/imprimir (330.09) — `RelOrdemFatur` | sim (PDF montado no front) |
| Faturar (330.04) | **não** — continua no desktop |
| Estornar (330.07) | **não** — continua no desktop (exclui as notas geradas) |
| Cancelar (330.08) | **não** — continua no desktop (cancela as notas na Receita) |
| Distribuição de valores (`btnDistribValores`, `Form_ManipVal`) | não editável; a web mostra e mantém o que foi gravado |
| Botão da grade "baixar recebimento / ver parcelas" (`GridButtonClick`) | não (abre telas de baixa do financeiro) |

Motivo: faturar/estornar/cancelar dependem da geração e exclusão de notas, estoque, financeiro, WMS e comunicação com a
Receita, com dezenas de ramos (contrato de editora, garantia/cortesia/assinatura, distribuição, NBS, liberação de
venda com desbloqueio do cliente). Ficam para uma etapa própria, reaproveitando `services/vendas/faturar_pedido` e
`services/financeiro/faturamento_exclusao`.

## Tabelas

- `principal.ordens_fatur` — cabeçalho (situação `A`/`F`/`C`; `VENC_CONTR` em `MM/AAAA`; multifaturamento em
  `TRANSGAR/SERIEGAR/PLANCONTASGAR`, `TRANSCOR/...`, `TRANSACAO_ASSINATURA/...`; distribuição; NBS em
  `UTILIZAR_NBS_INFORMADO`, `ITEM_SERVICO_NBS`, `CODIGO_SERVICO_MUNICIPIO`, `TRIBUTACAO_MUNICIPIO_ID` — colunas que nem
  todo banco tem, conferidas em `information_schema`).
- `principal.cad_orca.ORDEM_FATUR` / `DESC_ORDEM` / `FATUR_ORDEM` — pedido ligado, desconto da ordem e nota gerada.
- `principal.par_orca.ORDEM_FATUR` / `FATURADO` — parcela ligada (ordem de recebimentos e contratos).
- `principal.fatur_ordem (FATUR, ORDEM)` — notas geradas pela ordem.
- `financeiro.ct_receb` — títulos das parcelas (ordem de recebimentos; valor total pelo `VALOR_PAGO`).

### Revisão do banco (nenhuma alteração aplicada)

- `cad_orca` **não tem índice em `ORDEM_FATUR`**: o desktop soma o total de cada ordem com um `SELECT` por linha
  (lê a tabela inteira a cada linha). A web soma só as ordens da página numa consulta agrupada (uma leitura por página).
  Sugestão para o script do desktop: `ALTER TABLE cad_orca ADD INDEX ORDEM_FATUR (ORDEM_FATUR)`.
- `fatur_ordem` tem `UNIQUE (FATUR, ORDEM)` e nenhum índice que comece por `ORDEM` (a coluna de faturamentos e a
  conferência da exclusão leem o índice inteiro). Sugestão: `ALTER TABLE fatur_ordem ADD INDEX ORDEM (ORDEM)`.
- Volumes vistos (servidor local): 4.411 ordens, 15.821 ligações com notas, 49 mil pedidos. Listagem ~0,5 s.

## Regras levadas para a API

- **Listagem** (`ExibirDados`): situações marcadas (padrão: em aberto, como a tela abre); busca por palavras no início do
  código, razão social/fantasia da empresa, nome da transação ou série; mais novas primeiro; valor total como
  `ZQuery1CalcFields` (recebimentos: soma do `VALOR_PAGO`; pedidos: `(TOTAL_GERAL + DESC_PROD - DESC_ORDEM)`, devolução
  negativa — sem `DESC_SERV`, como o desktop).
- **Cadastro** (`btnGravarClick`): empresa, transação, série e plano obrigatórios; transações de saída da empresa
  (`ENT_SAI = 'S'`, `TIPO` V/O, ativas; com multifaturamento só `FATPRODUTOS = 'CONVENCIONAL'`; na ordem de recebimentos
  só com serviços); séries `SERIE1..SERIE5` da transação; plano operacional e ativo; plano padrão da transação;
  série de NFS-e (modelo/mod. Sintegra 99 de origem própria) exige o item da lista de serviços e libera NBS/tributação;
  série modelo 21/22 exige o tipo de utilização; "considerar frete no recebimento" só com "não faturar frete";
  destinatário (cliente/responsável) só na ordem de recebimentos; avisos quando a transação fatura pelo valor dos itens
  e não pelo recebido.
- **Seleção** (`CadOrdemFaturPed.ExibirDados`): os 7 tipos (Todos, Orçamentos, O.S., Contratos, Lote, Recebimentos,
  Pedidos) com as mesmas condições, filtros de empresa ((TODAS)/(QUALQUER)/empresa), emissão, baixa, vencimento,
  texto, vendedor, série e ID interna; pedidos de fulfillment fora; desconto da ordem só com separação `I`, entre 0 e o
  total sem descontos (padrão: o desconto do próprio pedido); devolução (tipo 5) só agrupando o mesmo cliente.
- **Gravação**: insere/atualiza `ordens_fatur`, liga `cad_orca` (com o código de serviço no município da planilha de
  serviços importada, quando houver) e, na ordem nova, as parcelas com vencimento no mês do "vencimento dos contratos";
  na ordem de recebimentos, as parcelas.
- **Exclusão**: solta pedidos (`ORDEM_FATUR`, `DESC_ORDEM`, `FATUR_ORDEM`) e parcelas e apaga a ordem.
- **Logs**: `log` do desktop com os mesmos textos (1 inclusão, 2 alteração, 3 exclusão) e auditoria do SAX Web.

## Diferenças em relação ao desktop

1. Faturar, estornar e cancelar continuam no desktop (ver escopo).
2. Exclusão só da ordem **sem faturamentos ligados**; a faturada precisa ser estornada no desktop antes. Os pedidos
   voltam livres **sem mudar a situação** (o desktop punha todos em "AI" mesmo sem nada faturado).
3. Alteração só da ordem **em aberto** (o desktop abria a faturada sem o botão Gravar; a web mostra em modo leitura).
4. Pedido já ligado a **outra ordem em aberto** não aparece para uma ordem nova (nos tipos Orçamentos/Pedidos/Todos/
   O.S./Lote o desktop só olhava as parcelas do mês, e um pedido sem parcela no mês entrava em duas ordens). Contratos
   seguem o desktop.
5. Ao tirar um pedido na alteração, as parcelas dele ligadas a esta ordem também são soltas (o desktop soltava só o
   pedido). Nos pedidos que continuam as parcelas ficam como estão (o desktop religava **todas** as parcelas do pedido
   ao alterar, inclusive as de outros meses de um contrato).
6. A ordem de recebimentos pode ser alterada (no desktop a grade abria sem as parcelas marcadas e não deixava gravar).
7. O desconto digitado depois de marcar o pedido é gravado (no desktop só valia o desconto da hora em que o pedido foi
   marcado).
8. Listagem, seleção e cadastro seguem as **empresas liberadas** ao usuário (o desktop listava as ordens de todas).
9. A seleção traz no máximo 5.000 linhas (com aviso para filtrar mais).
10. Os pedidos escolhidos são conferidos de novo ao gravar (outra pessoa pode tê-los posto em outra ordem); tudo numa
    transação, com trava das linhas.

Mantidos como no desktop: a ordem nova liga só as parcelas com vencimento no mês do "vencimento dos contratos" em
qualquer tipo; o total da listagem não desconta `DESC_SERV`; o filtro "Somente destacados/pronta-entrega" do
desktop não filtrava nada e não foi levado.

## Permissões (330)

01 Acessar (tela e consultas da API) · 02 Nova · 03 Alterar · 04 Faturar (desktop) · 05 Excluir ·
06 Relatórios (exportação da grade) · 07 Estornar (desktop) · 08 Cancelar (desktop) · 09 Visualizar/imprimir.
