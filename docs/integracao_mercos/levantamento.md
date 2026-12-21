# Integração Mercos — levantamento (19/12/2026)

Fonte: SAX desktop (`../newsax`, ramo develop) — tela "Integração MERCOS" (parâmetros por empresa), motor da integração
(classes `TMercos*` e `TFornecedor.CreateTransportadoraMERCOS`) e a base de testes do servidor 241 (somente leitura,
dados de cliente: nunca usados em prints nem na wiki).

## Tabelas
| Banco | Tabela | Uso |
|---|---|---|
| principal | `integracao_mercos` | Parâmetros por empresa (`EMPRESA_ID`): ativo (`INTEGRACAO_MERCOS` = ATIVO/INATIVO), URL e tokens, integração automática, produtos, estoque (`SINCRONIZAR_ESTOQUE` ESTOQUE_REAL/ESTOQUE_CUSTOMIZADO + `FORMULA_ESTOQUE`), clientes, pedidos, cor, status, setor, centro de custo, empresa do pedido, campo extra do prazo e datas de controle |
| principal | `mercos_setor_estoque` | Setores somados no estoque enviado |
| principal | `mercos_tabela_preco` | Tabelas de preço enviadas (`PADRAO` S/N) |
| principal | `mercos_tipo_pedido` | Status do pedido por tipo de pedido |
| publico | `<entidade>_mercos_ids` | Código da Mercos (`MERCOS_ID`) por registro e empresa; no produto também `UNIDADE_ID` |
| publico | `<entidade>_mercos_filial` | Marca "Integrar" por registro e empresa; no cliente também `SEGMENTO_MERCOS_ID` |
| publico | `pendencias_integracao` | Fila do desktop (`API = 'MERCOS'`) |
| publico | `transportadora_mercos` | Aba "Mercos" do cadastro de fornecedores (desktop e web); **não** é lida pelo motor |

Entidades com vínculo: cliente (`cad_clie`), fornecedor/transportadora (`cad_forn`), forma de pagamento (`cad_fpgt`),
tipo de recebimento (`financeiro.tip_rece`), status (`cad_status`), tipo de pedido (`tipos_pedidos`) e produto
(`cad_prod`). A marca de `produto_mercos_filial` não é usada pelo motor: o produto vai pela marca "Site"
(`cad_prod.DESTACAR`) e pelos parâmetros.

## Estoque customizado
Itens do checklist do desktop e o que gravam em `FORMULA_ESTOQUE`: estoque geral (`+funEstoqueGeral`), pedidos de compra
(`+funProdCompra`), montagem (`+funAcabEmMont`), pedidos de venda (`-funProdVenda`), ordens de serviço
(`-funProdOrdemServico`), transferências (`+funMvtoTransferenciaEnt-funMvtoTransferenciaSai`), empenho
(`-funAjusteEmpenhoProducao`), lotes de montagem (`-funSubEmMont`), pedidos de montagem (`-funSubEmPed`) e orçamentos
(`-funProdOrcamentoVenda`).

## API da Mercos
- v1 (`https://app.mercos.com/api/v1`), cabeçalhos `ApplicationToken` e `CompanyToken`; pedidos em `/v2`.
- 50 registros por chamada; `MEUSPEDIDOS_LIMITOU_REGISTROS` indica que há mais, lidos com `alterado_apos`.
- `429` devolve `tempo_ate_permitir_novamente` (segundos).

## Uso real (241, 19/12/2026, só leitura)
- Integração ativa e automática em mabe, dke (empresa 2) e miranda2015; eletran2015 inativa.
- Fila acumulada: Miranda ~33 mil itens; Mabe 440 de estoque e 71 de nota; DKE 24 de contas a receber e 5 alterações.
- Banco: 190 repetidos em `produto_mercos_filial` (mabe); 2 em `cliente_mercos_filial` e 1 em `produto_mercos_filial`
  (dke); poucos órfãos; 9 códigos vazios em `forma_pagamento_mercos_ids` (dke); o mesmo código da Mercos em dois
  clientes (dke 4381/4382) e numa forma de pagamento.
