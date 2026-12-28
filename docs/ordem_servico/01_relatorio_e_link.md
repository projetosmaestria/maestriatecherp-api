# Ordem de serviço: relatório e link de pagamento

Levantamento e decisões de 24/12/2026. Desktop: `../newsax`, ramo `develop` (só consulta). Alteração sem chamado (melhoria interna).

## O que o desktop faz

| Item | Onde |
|---|---|
| "Relatório Ordem Serviço" no menu da consulta | `Forms And Units/VENDAS/ORCAMENTOS.pas`, `ppRelatorioOrdemServico` (l. 545 e 909); modelos `RELATORIO/arquivos_de_relatorio/relatorioOrdemServico*.fr3` |
| "Link de pagamento" do orçamento/OS | `Forms And Units/VENDAS/ORCAMENTOS.pas`, `ppLinkPagamentoOrcamento` (l. 684 e 963); `FINANCEIRO/objetos/uLinkPagamentoOrcamento.pas` |
| Vendedor/técnico procurado também entre os vinculados à OS (`vend_orca`) | `ORCAMENTOS.pas` l. 3691 a 3732 |

Nenhuma tabela, coluna ou permissão nova.

## Como estava no SAX Web

- O Relatório personalizado só aparecia em Orçamentos. A consulta da OS mostra apenas as em aberto, reprovadas e canceladas; as que viram pedido passam para Pedidos de venda.
- O link de pagamento recusava a OS e aceitava registro já faturado.

## Decisões aprovadas (24/12/2026)

1. Completar o Relatório personalizado, sem criar outra tela. Ele passa a existir também na OS (`general/work_orders/relatorio`) e cobre as **duas fases**, como o desktop.
2. Agrupamentos novos: **estado** do cliente (todos os relatórios) e **tipo de OS** (só na OS).
3. Técnico: o da execução. Sem ele, o colaborador do tipo técnico vinculado à OS (`vend_orca`).
4. "Relatório de ordens de serviço" no Mais ações da OS abre a mesma tela.
5. Permissão 017.08, só com as empresas liberadas ao usuário.
6. Link de pagamento também na OS, inclusive na que já virou pedido (1027.07).
7. A janela mostra "OS 123". O documento do título continua `ORCAMENTO 123`, que é o texto que o desktop grava.
8. Registro faturado por completo (`FI`) ou baixado (`BM`) **não gera link**, em orçamento, OS e pedido: o faturamento já criou os títulos, e o link do registro cobraria o cliente duas vezes. A mensagem manda gerar pelo título, em Recebimentos. O faturado em parte (`FP`) continua gerando.

## Permissões do relatório da OS

| Para | Exige |
|---|---|
| Gerar | 017.08 |
| Ver as em aberto / as que viraram pedido | 017.04 / 019.04 (uma basta; cada fase só entra com a dela) |
| Ver as de outros vendedores na consulta | 017.13 / 019.09, conforme a fase |
| Relatório de outros vendedores | 017.47 e, para quem tem 019.04, também 019.26 |
| Custo e margem | 017.42 e, para quem tem 019.04, também 019.23 |

Sem a permissão de outros vendedores entram só as OS em que o usuário é o vendedor ou um dos dois técnicos da OS.

## Código

- `controllers/vendas/pedido_venda.js` (tela interna `os_todas`), `controllers/vendas/pedido_venda_relatorio.js`, `services/vendas/relatorio_orcamentos.js`
- `controllers/financeiro/link_pagamento_gerar.js` (`alvoDoRegistro`)
- Testes: `test/vendas/relatorio_ordens_servico.test.js`, `test/vendas/relatorio_orcamentos.test.js`, `test/financeiro/link_pagamento_registro.test.js`
- Demo: `demo/dados/ordens_servico.js`

## Fora desta etapa

Aprovação da OS pela conta corrente do vendedor (464.11).
