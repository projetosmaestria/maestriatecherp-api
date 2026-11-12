# 08 — Etapa 6: transação, telas, gravação e consumidores (levantamento e proposta)

Levantamento de 11/11/2026, **sem alteração** de código, banco, front ou app. Base: `levantamento/00_decisoes.md`
(decisão 4 do escopo: transação por parâmetro da empresa; decisões da etapa 5), `07_endpoint.md` §6 e
`levantamento/05_cabecalho_gravacao_testes.md` §3–§4. Banco conferido na engepad local (Docker `mysql56`, só `SELECT`).
Fontes do desktop: `newsax` (ramo develop) `VENDAS/CadOrcamentos.pas`, `_Shared/entidade/uPedidoProdutoIBSCBS.pas`,
`_Shared/DADOS.pas`, `VENDAS/CADTRANSACOES.pas`.

A tabela de decisões está no fim (§9).

---

## 1. Parâmetro da transação de venda

### 1.1 Onde gravar

| Onde | O que há hoje | Serve? |
|---|---|---|
| `principal.empresas` (desktop: Empresa > Parâmetros) | só `TRANSACAO_TEF` e as transações do Precode (`TRANSACAO_ML_FULFILL_PRECODE_ID`, `..._B2W_...`, `TRANSA_MAGALU_...`), `UTILIZAR_TODAS_TRANSACOES_CCV` | não: nenhuma é "transação do pedido"; o desktop não tem tela para uma coluna nova |
| `principal.param_nfe` | nada de transação | não |
| `principal.parametros` | `TRANSFERENCIAS`, `FATURAR_AUTOMATICO` (N na engepad) | não (nível sistema; e `transacoes.FATURAR_AUTOMATICO` é a transação do faturamento automático/NFC-e, outro conceito — nenhuma marcada na engepad) |
| `parametro_api_sax_pedido_compra.TRANSACAO_VENDA_ID` | integração API SAX (pedido de compra → venda) | não (é da integração) |
| `config_pdv.TRANSACAO` | PDV | não |
| **`principal.empresa_parametros`** (só SAX Web, uma linha por empresa, `uk_empresa_parametros_empresa`) | já guarda os parâmetros só da web (separação, cotações, DRE, alçadas, faturamento do app) | **sim** — é a regra do catálogo: "os só do SAX Web ficam em `principal.empresa_parametros`" (`controllers/parametro/parametros_sistema.js` l. 115–135) |

O desktop **não grava** `cad_orca.TRANSACAO` (o insert de `cad_orca` em `CadOrcamentos.pas` l. 18096 não tem a coluna; ela
só é lida na consulta de l. 15958) e **não a usa ao faturar** o pedido (o faturista escolhe a transação na nota). Na
engepad os 2.859 registros têm `TRANSACAO = 0`. O desktop calcula o orçamento sem transação (`TRAN_TIPO`, IBS/CBS com
`TransacaoID := 0`, l. 2954–2958). Gravar a transação no pedido não muda nada no desktop hoje.

### 1.2 Proposta

- Coluna `empresa_parametros.transacao_venda int NULL` (código `transacoes.CODIGO` da mesma filial; `NULL`/0 = vazio).
- Catálogo `utils/parametros_catalogo.js`, assunto `vendas` (`VENDAS_EMPRESA`), `tabela: 'empresa_parametros'`,
  rótulo "Transação dos orçamentos e pedidos do SAX Web e do aplicativo", ajuda: "Transação fiscal usada para calcular os
  impostos (CFOP, regras de ICMS, IPI, PIS/COFINS, FCP e IBS/CBS) dos orçamentos, pedidos e ordens de serviço lançados
  no SAX Web e no aplicativo, gravada no pedido. Em branco, a tela mostra o campo Transação para o vendedor escolher.
  Preenchida, o campo fica oculto e vale esta. (Só no SAX Web e no aplicativo; o SAX desktop continua sem transação no
  orçamento.)"
- Tipo: hoje o catálogo aceita `sn | lista | numero | moeda | texto | data` (`helpers/parametros_catalogo.js` do front
  l. 17–40) e não tem lista que dependa da empresa. Proposta: tipo novo `transacao` (o front monta um select com as
  transações de saída da filial da aba, vindas da API; a API valida na gravação: existe na filial, `ENT_SAI='S'`,
  `CLI_FOR='C'`, ativa → senão 422). Alternativa mais simples: `numero` (como `REC_PADRAO`) + validação na gravação.
- Gravação com 315.03 (já é a regra da aba "Regras das telas"), log de alterações já existe.
- Script `scripts_banco/script_transacao_venda_web.sql` (`${DB_PREFIX}`, `USE` por seção, reexecutável, depois do
  `script_separacao_caixa_parametros.sql`), registrado no README da pasta e numa versão nova da `versao_script_sax`
  (comando direto, um `ALTER` por coluna/índice; só com autorização). Impacto no desktop: nenhum (tabela só da web).

### 1.3 Parâmetros distintos?

| Uso | Proposta |
|---|---|
| Pedido web e orçamento do app | **o mesmo parâmetro**: os dois gravam `cad_orca` pelo mesmo `POST/PUT /pedidos_venda`; a decisão 4 já fala em "web e app" |
| Ordem de serviço (`cad_orca.TIPO = 3`) | o mesmo, por ora (OS de serviço costuma ter outra transação: se aparecer o caso, acrescentar `transacao_os` com "vazio = a de venda") |
| Nota de entrada (web e app) | **nenhum parâmetro**: a transação já é campo obrigatório da nota (`entry_note.js` l. 426 `#transacao`; app `faturamento_entrada_form_screen.dart` l. 705) e define a operação (compra, devolução, retorno) |

### 1.4 Lista de transações oferecida na tela (parâmetro vazio)

`transacoes` da filial com `ENT_SAI='S'`, `CLI_FOR='C'`, `ATIVA='S'`, `TIPO IN ('V','O','T')`, restrita às liberadas ao
vendedor em `transacoes_vendedor` como o desktop (`DADOS.pas` `GetListaTransacoesVendedor` l. 18300: supervisor vê
todas). Na engepad: filial 1 = 11 de venda + 5 outras saídas; filial 2 = 6 + 1. Recomendo **não** filtrar `TRIBUT`
(remessa/bonificação sem tributos são pedidos válidos; o cálculo já avisa "transação que não calcula tributos"), ao
contrário do sugerido em 05 §4.5. O `GET /transacoes` atual (`controllers/geral/transacoes.js` l. 123) aceita só um
`tipo`, compara `req.supervisor == "N"` (fora da regra `helper.ehSupervisor`) e, com lista do vendedor vazia, mostra
todas — proposta: endpoint próprio `GET /pedidos_venda/transacoes?filial=` devolvendo `{ parametro: {codigo, nome} | null,
transacoes: [...] }`, usado pela web e pelo app.

---

## 2. Consumidores, um por um

Formato antigo = `POST /pedido/imposto` (adaptador `services/fiscal/tributacao/pedido_antigo.js`, aceita
`codigo_transacao`, `indicador_presenca`, `frete`, `consumidor_final` — l. 105–111 — mas ninguém manda).

### 2.1 Pedido web, computador — `app/Views/sales/budget.php` + `public/dist/js/pages/sales_new.js`

Carregado por `App\Controllers\Sales::formulario` (`app/Controllers/Sales.php` l. 117–131; budget e details).

- **Manda** (`sales_modules/impostos.js` `GetImpostos` l. 5–53): `filial_id`, `cliente_id`, `valor_frete_total`,
  `valor_seguro_total`, `produtos[]` com `sequencia` (`.produtos_seq`), `produto_id`, `quantidade`, `valor_unitario`,
  `desconto` (unitário × qtd), `valor_frete`/`seguro`/`outras_despesas` = **total do cabeçalho em cada item** (l. 17–19,
  28–32; o adaptador já trata "igual em todos = total"), `valor_total_liquido`, Lei 400/fator fixos. Números com
  `.replace('.','')` (só o 1º ponto, l. 14–21, 44–45). Não manda transação, presença, frete nem consumidor final.
- **Lê**: `Impostos()` l. 60–78 (totais nos campos `#base_ipi`… `#valor_difal`) → `TotalGeral()`
  (`helper_form_sale.js` l. 748–764: IPI + frete + seguro + outras + produtos + serviços + acréscimo, **sem ICMS ST,
  FCP-ST, ICMS recolhido e retenções**). Na gravação (`sales_new.js` `Salvar` l. 1093–1403): `GetImpostos()` l. 1125,
  casa o item por `produto_id` (l. 1201), copia 40 campos (l. 1203–1243), `aliq_val_ipi = aliquota_ipi || valor_ipi`
  (l. 1236), `total_liq = valor_total_liquido` (l. 1242, inofensivo aqui: a API recalcula `TOTAL_LIQ`) e grava por
  `POST/PUT /pedidos_venda` (l. 1400–1403) com o cabeçalho de impostos dos campos da tela (l. 1340–1356).
- Modal de impostos do item: `helper_form_sale.js` `modalImpostosProduto` l. 1477–1481 (também por `produto_id`).
- `SalvarOS` (l. 895, grava por `/pedido` antigo, l. 1055–1057) é código morto no computador: o botão `#salvar_os_btn`
  só existe em `general/sales/work_order/contents/3.php`, que no computador redireciona para `sales/budget?tipo=3`.
- **Onde entram os campos**: Transação — select novo no cabeçalho, antes de "Indicador de presença" (`budget.php`
  l. 727), oculto com o parâmetro, recalcula ao trocar. Presença já existe (l. 728–744, valores 0–5 e **9**). Frete já
  existe (l. 773). Consumidor final — campo novo (Sim/Não, segmentado) ao lado da presença, padrão do cadastro do
  cliente (`cad_clie.CONSUMIDOR_FINAL`, como o desktop `CadOrcamentos.pas` l. 7465), recalcula ao trocar.
- **Migrar para `POST /fiscal/impostos`?** Sim para a exibição (resposta por `sequencia`, `total.total`, avisos, IBS/CBS,
  FCP-ST): `impostos.js` passa a montar a entrada nova (presença/frete já em código NF-e; o `#frete` vira `modFrete`).
  A gravação deixa de copiar impostos (ver §3: a API recalcula).

### 2.2 Pedido web, celular — `app/Views/sales/m_budget.php` + `public/dist/js/pages/sales_mobile.js`

- **Manda**: o mesmo `GetImpostos` (importado l. 5). `Impostos()` em l. 68, 74, 536.
- **Erro 6 confirmado**: o ícone de impostos do item chama `GetImpostos(strct[1])` e **descarta o resultado**
  (l. 632–634) antes de abrir `#modal-impostos` — o modal abre vazio.
- **Gravação**: `Salvar` vem de `sales_modules/salvar.js` (import l. 23; botões l. 664–668), que ainda grava pelo
  **`POST/PUT /pedido` antigo** (`salvar.js` l. 381–385 → `services/vendas/pedidos.js` `create`/`update`, l. 894/978),
  casa por `produto_id` (l. 121), `aliq_val_ipi` com fallback (l. 156), `total_liq = valor_total_liquido` (l. 162: aqui
  **grava** o líquido com IPI + ST no `pro_orca.TOTAL_LIQ`, erro 9), números com `.replace('.','')` (l. 54–67, 267–299).
  O model antigo (`models/vendas/pedido.js`) não tem `transacao` nem `consumidor_final`. A OS do celular (`SalvarOS`
  l. 155–336) já usa `/pedidos_venda`, sem itens.
- **Onde entram**: Transação e consumidor final junto da presença (`m_budget.php` l. 635–643) e do frete (l. 703).
- **Migrar**: trocar `salvar.js` para `/pedidos_venda` (como o computador) e o cálculo para `/fiscal/impostos`.

### 2.3 Checklist do pedido — `app/Views/sales/checklist.php` + `sales_modules/checklist.js`

- Grava por `PUT /pedidos_venda/:id` (l. 307–323) com itens e o cabeçalho de impostos.
- **Erro 7, ao contrário do que o 05 dizia**: a célula `.produtos_desc` do checklist mostra o **desconto total** do item
  (`checklist.php` l. 372–376, `$produto->desconto` = `pro_orca.DESCONTO`), então a gravação está certa (l. 113), mas o
  `GetImpostos` multiplica de novo pela quantidade (`impostos.js` l. 14–16): o cálculo usa desconto × quantidade.
- Casa por `produto_id` (l. 169), `aliq_val_ipi` com fallback (l. 203). Não troca `total_liq` (o erro 9 só existe em
  `salvar.js` e, inofensivo, em `sales_new.js`).

### 2.4 Faturamento de entrada (nota de entrada) — `public/dist/js/financial/billings/entry_note.js`

- Importa `GetImpostos`/`Impostos` (l. 5) e **não chama**; a transação já é select2 (`#transacao`, l. 426).
- A gravação (`entry_note_helper.js` l. 1350: corpo único) vai para `services/financeiro/faturamento_entrada.js`, que
  grava **`mvto_tributos` zerado** para cada item (l. 256–261: "o fluxo do web também não calcula na API"), sem regra,
  CST nem alíquota em `mvto_produtos`. O app (`faturamento_entrada_form_screen.dart`) usa a mesma gravação.
- **Proposta**: sub-etapa própria (6F): a nota de entrada calcula por `POST /fiscal/impostos` (fornecedor/cliente,
  transação da nota, presença e frete que a tela já tem, l. 819–824 do app) e a gravação recalcula no servidor e grava
  `mvto_tributos`, as regras/alíquotas de `mvto_produtos` e os totais de `cad_nf`, como o `btnGravar` do NF.pas.

### 2.5 Orçamento/pedido do app — `saxweb-aplicativo` (ramo main)

- `lib/services/vendas/impostos_venda.dart`: `corpoImpostos` (l. 9–31) manda `filial_id`, `cliente_id`, itens com
  `sequencia` i+1, `desconto` total do item, frete/seguro/outras **0**; sem transação, presença, frete, consumidor.
  `daResposta` (l. 136–166) casa por `produto_id` (`firstOrNull`, l. 142, erro 2); `impostosDoItem` l. 100
  `aliq_val_ipi = _ou(aliquota_ipi, _ou(valor_ipi, 0))` — `_ou` trata 0 como ausente (l. 65–71), erro 3. Cabeçalho
  l. 152–162 (sem FCP-ST, ICMS próprio, DIFAL, IBS/CBS).
- `lib/screens/vendas/orcamentos/orcamento_form_screen.dart`: calcula só ao gravar (`_calcularImpostos` l. 583–591),
  total = produtos − descontos + IPI + ICMS ST (`regras_venda.dart` `TotaisVenda` l. 86–103; sem ICMS recolhido,
  FCP-ST, retenções), refaz parcelas e grava `POST pedidos_venda` (l. 649) com `frete` (letra, l. 604) e os impostos.
- **Onde entram**: Transação no cabeçalho, junto de Empresa/Cliente (l. 857), só quando o parâmetro está vazio (lista
  do endpoint §1.4). Consumidor final e presença: seguir o cadastro (cliente/empresa) sem campo no app — decisão §9.
- **Migrar**: sim, para `POST /fiscal/impostos` (resposta por `sequencia`, `total.total`). Versões antigas instaladas
  continuam chamando `/pedido/imposto` e mandando impostos: com o recálculo no servidor (§3) elas passam a gravar certo
  sem atualizar o app.

### 2.6 `POST /mvto_tributo` — `controllers/financeiro/mvto_tributo.js`

Sem chamada em nenhum consumidor (web, app, sax-separacao); `entry_note_helper.js` l. 1351 avisa para não chamar. Ver §4.

---

## 3. Gravação do pedido

### 3.1 O que o desktop grava (`CadOrcamentos.pas`)

- `cad_orca` (insert l. 18096): `CONSUMIDOR_FINAL` (checkbox `cbConsumidor`, l. 18477), `TRIBUTOS`, `BASE_ICMS_SUB`,
  `VALOR_ICMS_SUB`, `VALOR_ICMS_REC`, `BASE_IPI`, `TOTAL_IPI`, `BASE_ISSQN`, `ISSQN`, `SUBTR_*`, `ISSQN_RETIDO`, `INSS`,
  `IRRF`, `CSLL_DEST`, `COFINS_DEST`, `PIS_DEST`, `*_SUBTR`, `BASE_FCP`, `VALOR_FCP`, **`BASE_FCPST`, `VALOR_FCPST`**,
  `INDICADOR_PRESENCA` (índice do combo), `FRETE` (letra), `TOTAL_GERAL`. **Não grava `TRANSACAO`.**
- `TOTAL_GERAL` (l. 11598–11645): produtos − descontos + serviços − desconto dos serviços + frete + seguro + outras
  + **IPI** (fora da Lei 400) + **ICMS ST** + **ICMS recolhido** + **FCP-ST** (quando somado) − **ISS retido − INSS −
  IRRF − PIS/COFINS/CSLL retidos**.
- `pro_orca` (l. 19132): regras e alíquotas (`REGRA_ICMS, CST, ALIQ_ICMS, REC_ICMS, INCI_ICMS, DIFER, ALIQ_SUBST,
  INCID_SUBST, MARG_SUBST, ALIQ_SUBTR, INCID_SUBTR, PAUTA_SUBST, APLIC_MVA, REGRA_IPI, CST_IPI, TIPO_TRIBUT_IPI,
  ALIQ_VAL_IPI, FRETE_IPI, REGRA_FCP, ALIQ_FCP, BASE_ALIQUOTA_FCP, BASE_ICMS, VALOR_ICMS, REGRA_COFINS, ALIQ_COFINS,
  ALIQ_PIS, CST_*, RETER_COFINS, INCIDENCIA_*` (PIS/COFINS, IPI, II, outras), `ALIQUOTA_DIFAL, INCIDENCIA_DIFAL,
  CALCULAR_ALIQUOTA_DIFAL, BASE_CALCULO_ALIQUOTA_DIFAL, SUBTRAI_DESCONTO_BASE_IPI, SOMAR_*_TOTAL_NOTA_FISCAL,
  SUBTRAIR_ICMSST_BASE_*, BASE_CALCULO_ALIQUOTA_ICMSST, SOMAR_FCP_BASE_CALCULO_ICMSST`, `FRETE`, `SEGURO`, `OUTRAS_DESP`).
- `pro_orca_ibscbs` por item (`insertImpostoIBSCBS` l. 2653, chamado em l. 19332; `TPedidoProdutoIBSCBS.salvar`) e
  `ser_orca_ibscbs` por serviço (l. 2706, 19522, só se a tabela existir). Na alteração o desktop **apaga todos os
  `pro_orca` e regrava** (l. 18806), e o `ON DELETE CASCADE` leva o IBS/CBS junto.
- Não existe `mvto_orca` (conferido: nenhuma tabela `mvto_orca*`, `*orca*trib*` nos bancos engepad). Os impostos do item
  do pedido ficam só nas colunas de `pro_orca` (+ `pro_orca_ibscbs`/`ser_orca_ibscbs`).

### 3.2 O que a API grava hoje (`controllers/vendas/pedido_venda_gravacao.js`)

- `CABECALHO` (l. 32–60): `INDICADOR_PRESENCA` (o que vier: a web manda 9), `FRETE`, `TRIBUTOS`, `SUBTR_IRRF/INSS`,
  `BASE_IPI, TOTAL_IPI, IRRF, INSS, PIS_DEST, COFINS_DEST, CSLL_DEST, BASE_ICMS_SUB, VALOR_ICMS_SUB, VALOR_ICMS_REC,
  BASE_FCP, VALOR_FCP, BASE_ISSQN, ISSQN, ISSQN_RETIDO` — **valores digitados pela tela**. Falta: `TRANSACAO`,
  `CONSUMIDOR_FINAL`, `BASE_FCPST`, `VALOR_FCPST`, `SUBTR_ISSQN/CSLL`, `*_SUBTR`.
- `IMPOSTOS_ITEM` (l. 72–82): 29 colunas copiadas do corpo. Falta: `REC_ICMS, APLIC_MVA, FRETE_IPI, BASE_ALIQUOTA_FCP,
  INCIDENCIA_DIFAL, CALCULAR_ALIQUOTA_DIFAL, BASE_CALCULO_ALIQUOTA_DIFAL, RETER_COFINS, INCIDENCIA_IPI_*/II_*/OUTRAS_*`
  e as flags `SOMAR_*`/`SUBTRAIR_*`.
- `totais` (l. 257–267): `TOTAL_GERAL` = produtos + serviços − descontos + frete + seguro + outras + IPI + ICMS ST +
  acréscimo — **sem ICMS recolhido, FCP-ST e retenções** (diferente do desktop).
- `gravarProdutos` (l. 284–317): atualiza no lugar quando o produto da sequência não mudou; senão apaga e insere.
  **`pro_orca_ibscbs`/`ser_orca_ibscbs` não são gravados** (a resposta antiga nem tem IBS/CBS) e, na atualização no
  lugar, o IBS/CBS que o desktop tinha gravado fica velho.
- `validarPagamento` (l. 493–501): parcelas precisam fechar com o `TOTAL_GERAL` da API (±0,05). Com ICMS ST o total da
  web (sem ST, §2.1) não fecha → a web recebe 422 "As parcelas somam X e o total é Y" (erro 5 tem efeito na gravação).
- `/pedido` antigo (`services/vendas/pedidos.js` `pedidoItem` l. 40–150, `create` l. 894, `update` l. 978): grava o
  que vier, sem transação/consumidor; usado só pelo celular (`salvar.js`).

### 3.3 Proposta

**Recálculo no servidor**: `POST/PUT /pedidos_venda` chama `calcular()` (`services/fiscal/tributacao`, dentro da mesma
transação) com empresa, cliente, transação, consumidor final, presença, frete, cabeçalho (frete, seguro, outras,
desconto já rateado) e itens, e grava o resultado — os impostos mandados pelo corpo passam a ser ignorados (aceitos para
não quebrar o app antigo). Corrige de uma vez os erros 2, 3, 7 e 9 na gravação e garante que web, celular, checklist e
app gravem a mesma conta. A tela continua chamando o cálculo só para mostrar.

- `cad_orca`: `TRANSACAO` (regra: parâmetro da empresa preenchido → ele; senão a informada; edição mantém a gravada),
  `CONSUMIDOR_FINAL` (informado, senão o do cliente), `INDICADOR_PRESENCA` no índice do desktop (9 → 6), `FRETE`,
  totais de impostos do resultado (incl. `BASE_FCPST`, `VALOR_FCPST`) e `TOTAL_GERAL` pela fórmula do desktop
  (`total.total` do cálculo + acréscimo financeiro — conferir o acréscimo, que não está na fórmula do desktop).
- `pro_orca`: as 29 colunas + as que faltam (§3.2), do item calculado por `sequencia`. **Sem colunas novas** de
  base/valor por item (o desktop não tem e recalcula ao faturar; `BASE_ICMS`/`VALOR_ICMS` já existem).
- `pro_orca_ibscbs`/`ser_orca_ibscbs`: apagar e regravar o do item a cada gravação (o desktop faz o mesmo pelo
  cascade).
- `TRIBUTOS = 'N'`: grava impostos zerados (como o checkbox do desktop).
- Pedido aprovado (só dados gerais, `DADOS_GERAIS` l. 62–66): não recalcula; trocar a modalidade de frete não mexe nos
  impostos (aviso na tela).
- Auditoria: `transacao` e `consumidor_final` nos `ROTULOS` e no resumo (`resumoParaLog`).
- `GET /pedidos_venda/:id` (`controllers/vendas/pedido_venda.js` `read` l. 559) devolve `transacao` (código e nome),
  `consumidor_final`, `indicador_presenca`.

### 3.4 Revisão do banco (engepad local, 11/11/2026)

| Tabela / coluna | Estrutura | Preenchimento | Observação |
|---|---|---|---|
| `cad_orca.TRANSACAO` | `int(10) NOT NULL DEFAULT 0`, sem índice, sem FK | 2.859 registros, **todos 0**; órfãos 0 | sem FK (o desktop grava 0); validar na API (422). Índice não necessário agora |
| `cad_orca.CONSUMIDOR_FINAL` | `enum('S','N') NULL DEFAULT 'N'` | S 174, N 2.685, nulo 0 | 302 com N e cliente S: 294 de 2022–2024, 8 de 2025–2026 (cadastro mudou depois) — histórico, não mexer |
| `cad_orca.INDICADOR_PRESENCA` | `int(1) NOT NULL DEFAULT 1` | 0 = 132, 1 = 2.721, 6 = 6, **9 = 0** | a web ainda não gravou 9 aqui; ao abrir um pedido com 6, o select da web (0–5, 9) fica sem opção |
| `cad_orca.FRETE` | `enum('C','F','T','R','D','S') DEFAULT 'S'` | C 2.304, F 2, S 553 | ok |
| `cad_orca.BASE_FCPST/VALOR_FCPST` | `decimal(10,2) NULL` | — | a API não grava |
| `cad_orca` base/valor de ICMS e DIFAL | não existem | — | ficam só por item (`pro_orca.BASE_ICMS/VALOR_ICMS`); DIFAL não é guardado no pedido (como o desktop) |
| `cad_orca` índices/FK | `FILIAL`, `CLIENTE` indexados; FK de cliente, vendedor, moeda… | — | nada a mudar |
| `pro_orca` | PK `CODIGO`, `UNIQUE (ORCAMENTO, SEQUENCIA)`, índices em `PRODUTO`, `ORCAMENTO`… ; sem coluna de CFOP | 9.610 itens; `REGRA_ICMS > 0`: 0; `BASE_ICMS > 0`: 0; `REGRA_COFINS > 0`: 368 (**todos a regra 9, que não existe mais** em `regras_cofins`); `REGRA_IPI > 0`: 9; `ALIQ_VAL_IPI > 0` sem regra: 65 (17 pedidos de 2022, 9,75 % digitado no desktop — não é o erro 3) | órfãos de regra: retrato do cálculo da época, proposta não mexer (decisão §9); itens/serviços sem cabeçalho: 0 |
| `pro_orca_ibscbs` | PK `ID`; FK `PRO_ORCA_ID → pro_orca.CODIGO ON DELETE CASCADE`; FK `REGRA_IBSCBS_ID → regra_ibscbs.ID` (sem ON DELETE); **sem `UNIQUE(PRO_ORCA_ID)`** | 2.002 linhas (01/2026–09/2026), repetidas 0, `REGRA_IBSCBS_ID` nulo em todas, `VALOR_CBS > 0`: 0; 50 itens do período sem linha | proposta: `UNIQUE (PRO_ORCA_ID)` (o desktop apaga e regrava o item, nunca duas linhas) |
| `ser_orca_ibscbs` | idem com `SER_ORCA_ID → ser_orca.CODIGO ON DELETE CASCADE`, sem unique | 0 linhas | `UNIQUE (SER_ORCA_ID)` |
| `empresa_parametros` | PK `id`, `uk_empresa_parametros_empresa` | 1 linha | coluna nova `transacao_venda int NULL` |
| `transacoes` | PK `ID`, `UNIQUE (FILIAL, CODIGO)`, índices `ENT_SAI`, `TIPO`; tem `TIPO_PESSOA` (FISICA/JURIDICA/INDIFERENTE) | saída: 28 | lista §1.4 pode também respeitar `TIPO_PESSOA` (todas INDIFERENTE na engepad) |
| `transacoes_vendedor` | `UNIQUE (VENDEDOR, COD_TRANSACAO, EMPRESA)`, FK vendedor e empresa | 1.369 linhas | base da restrição por vendedor |

Front × API: a web manda `indicador_presenca` 9 e o banco usa índice 6; a web não manda `transacao`/`consumidor_final`;
o app manda `frete` (letra) só para a gravação. Nomes dos impostos do item batem com `IMPOSTOS_ITEM`.

Script único da etapa: `script_transacao_venda_web.sql` = coluna em `empresa_parametros` + os dois `UNIQUE` (antes,
conferir repetidos; repetidos podem ser removidos, órfãos não). Impacto no desktop dos índices: nenhum (uma linha por
item já é o comportamento dele). Backup das tabelas antes de aplicar.

---

## 4. Erros dos consumidores (07 §6.5 / 05 §4.4) e `/mvto_tributo`

| # | Erro | Confirmado em | Correção |
|---|---|---|---|
| 2 | Produto repetido casado por `produto_id` | `sales_new.js` l. 1201; `salvar.js` l. 121; `checklist.js` l. 169; `helper_form_sale.js` l. 1481; app `impostos_venda.dart` l. 142 | casar por `sequencia` (a resposta antiga já ecoa; a nova também); na gravação, sem efeito com o recálculo no servidor |
| 3 | `aliq_val_ipi` com o valor em R$ quando a alíquota é 0 | `sales_new.js` l. 1236; `salvar.js` l. 156; `checklist.js` l. 203; app l. 100 (`_ou` trata 0 como ausente) | usar só `aliquota_ipi` (0 é valor); some com o recálculo |
| 4 | `.replace('.', '')` só tira o 1º ponto (≥ 1.000.000,00 quebra) | `impostos.js` l. 14–21, 44–45; `salvar.js` l. 54–67, 188–213, 267–299; `checklist.js` l. 112–115, 229–277 | `DecimalToFloat` (`sales_modules/helper.js` l. 61, já usado em `sales_new.js` `numero`/`numeroTexto` l. 845–851) |
| 5 | `TotalGeral()` sem ICMS ST (e sem FCP-ST, ICMS recolhido, retenções) | `helper_form_sale.js` l. 748–764; app `TotaisVenda` l. 102 (tem ST, falta o resto) | a tela usa o `total.total` do cálculo (+ acréscimo); a API grava o mesmo; **hoje com ST a gravação web responde 422** (§3.2) |
| 6 | Celular descarta o resultado do item | `sales_mobile.js` l. 632–634 | chamar o mesmo `modalImpostosProduto` (por sequência) |
| 7 | Desconto no checklist | `checklist.php` l. 372–376 (desconto **total**) + `impostos.js` l. 14–16 (× qtd) | o cálculo do checklist usa desconto × quantidade; corrigir lendo o desconto conforme a tela (total no checklist) — com o recálculo no servidor a gravação já fica certa |
| 8 | Presença 9 gravada | `budget.php` l. 731–738 (0–5, 9); `m_budget.php` l. 637–643; `SelectIndicadorPresenca` (`sales_new.js` l. 36–39) recebe o índice da empresa (6) | a API converte 9 → 6 ao gravar e 6 → 9 ao devolver (a tela fica em código NF-e, o banco no índice do desktop) |
| 9 | `total_liq = valor_total_liquido` (com IPI + ST) | `salvar.js` l. 162 (grava pelo `/pedido` antigo); `sales_new.js` l. 1242 (inofensivo: a API recalcula); **não existe** em `checklist.js` | remover; migrar `salvar.js` para `/pedidos_venda` |
| 1/10 | Frete total por item; transação/presença/frete não enviados | `impostos.js` l. 17–19, 28–32 | o adaptador já trata (07 §4.1); a tela nova manda o cabeçalho uma vez e os quatro campos |

`POST /mvto_tributo` (`controllers/financeiro/mvto_tributo.js`, rota `routes/financeiro/mvto_tributo.js` l. 7,
`endpoints.js` l. 110) — os três defeitos confirmados:

- casa `impostos.produtos[i]` pela **posição** (l. 46–47);
- grava o DIFAL em **`VALOR_DIFER`** (diferimento, l. 54) — os campos do DIFAL em `mvto_tributos` são
  `BASE_ICMS_UF_DEST`/`VL_ICMS_UF_DEST`…;
- atualiza o CFOP pelo **`produto_id`** (l. 66–70; produto repetido recebe o do primeiro) e, sem transação, o CFOP
  agora volta sem ponto (`5949`) enquanto `mvto_produtos` grava `5.949`;
- **soma** base/valor de ICMS ao que já está no `cad_nf` a cada chamada (l. 86–98).

Sem nenhum chamador. **Proposta: descontinuar** — remover a rota, o controller e o Swagger (ou responder 410 por uma
versão), e a gravação de tributos passa a existir só dentro das gravações de nota (6F). Junto, apagar o bloco comentado
de `controllers/vendas/pedido.js` l. 189–250 (repasse antigo, com um token fixo no comentário l. 201).

---

## 5. Bloqueio da devolução acima do saldo

Hoje nenhuma gravação do SAX Web grava devolução **com nota de origem**: a nota de entrada (`faturamento_entrada.js`)
aceita transação de devolução (cliente ou fornecedor) mas não recebe a nota/itens de origem; não há faturamento de
saída pela web. O cálculo já avisa (`produtos.js` l. 246–247; `calculo/devolucao.js` `saldo` l. 310).

Proposta:
- Função única `conferirSaldoDevolucao(itens, { transaction })` em `services/fiscal/tributacao/devolucao.js`, que lê os
  itens de origem com `SELECT ... FOR UPDATE` (concorrência entre duas notas) e devolve a lista de problemas (422 com
  todos juntos: "Item 2: quantidade devolvida 5 maior que o saldo 3 do item 1 da nota 32811").
- Chamada em `faturamento_entrada.js` (leitura do corpo, junto dos outros `erros`) quando a nota trouxer a origem — o
  que entra na sub-etapa 6F (a tela de entrada ganha a nota/itens de origem) — e em qualquer gravação de devolução
  futura (faturamento de saída/devolução de compra).
- `POST /fiscal/impostos` continua só avisando (decisão 7 da etapa 4).

---

## 6. Remoção do `IMPOSTO_DELPHI`

O que sai: `services/vendas/pedidos.js` `imposto` (l. 1407–1413, o desvio) e `impostoDelphi` (l. 1416–1535), linha
comentada do `.env.example`, teste `test/fiscal/pedido_imposto_rota.test.js` (caso "IMPOSTO_DELPHI=S"), trechos do
Swagger/`07_endpoint.md` §4.3/README do serviço. O `API_HOST`/`API_PORT` continuam (transmissão de NF-e, impressão e
configuração de impressão do pedido usam o ServiceAPI: `services/financeiro/faturamento.js` l. 8,
`controllers/vendas/pedido.js` l. 349, 411).

Quando (decisão 1 da etapa 5: "remover quando a etapa 6 estiver em uso"): depois de (a) teste dourado no demo aprovado,
(b) 6B–6E publicadas e (c) **30 dias** de uso em cliente sem acionar a saída (log `console.warn` ao usar
`IMPOSTO_DELPHI`, a acrescentar já em 6B, para saber se alguém ligou). Sub-etapa final 6H.

---

## 7. Sub-etapas, ordem e dependências

| Sub-etapa | O que | Depende de | Repositórios |
|---|---|---|---|
| 6A | Script (`empresa_parametros.transacao_venda` + `UNIQUE` IBS/CBS do pedido), catálogo (tipo `transacao` ou `numero`, validação), aba "Regras das telas" mostra o select, `versao_script_sax` | — | api, saxweb3.0 (helper de parâmetros) |
| 6B | API: `GET /pedidos_venda/transacoes`; `calcular()`/adaptador usam o parâmetro quando a transação não vem (fim do "código 0"); presença 9↔6; aviso de uso do `IMPOSTO_DELPHI`; decidir CFOP com ponto (decisão 5 da etapa 5) | 6A | api |
| 6C | API: recálculo no servidor em `POST/PUT /pedidos_venda` (§3.3), `TRANSACAO`/`CONSUMIDOR_FINAL`, colunas que faltam, IBS/CBS, `TOTAL_GERAL` do desktop, leitura, auditoria; descontinuar `/mvto_tributo` e o bloco comentado | 6B | api |
| 6D | Web: `impostos.js` em `/fiscal/impostos` (sequência, total da API, modal por sequência), campos Transação e Consumidor final em `budget.php`/`m_budget.php`, celular grava por `/pedidos_venda`, `DecimalToFloat`, checklist | 6C | saxweb3.0 |
| 6E | App: `impostos_venda.dart` em `/fiscal/impostos`, campo Transação (parâmetro vazio), total da API, por sequência | 6C (pode correr junto da 6D) | saxweb-aplicativo |
| 6F | Nota de entrada (web e app): cálculo de entrada, gravação de `mvto_tributos`/`mvto_produtos`/`cad_nf` no servidor, nota de origem na devolução e bloqueio do saldo (§5) | 6C (mesmo padrão) | api, saxweb3.0, app |
| 6G | Teste dourado no demo (ST, DIFAL, FCP, IBS/CBS; pedido web, app e nota) e piloto | 6D, 6E (6F para a nota) | api/demo |
| 6H | Remover `IMPOSTO_DELPHI` e o repasse (§6) | 6G + 30 dias | api |

Ordem sugerida: 6A → 6B → 6C → (6D ∥ 6E) → 6G → 6F → 6H. A 6F pode virar uma etapa à parte se o usuário preferir
fechar primeiro as vendas.

## 8. Posts da wiki a atualizar

- `saxweb-parametros-da-empresa` — parâmetro novo no assunto Vendas (o que faz, vazio × preenchido).
- `saxweb-orcamentos-de-venda`, `saxweb-pedidos-de-venda`, `saxweb-ordens-de-servico` — campos Transação e Consumidor
  final, impostos calculados pela API (CFOP, ICMS ST no total, FCP-ST, IBS/CBS), avisos do cálculo, Pontos de atenção
  (transação sem regra de ICMS, transação restrita por vendedor, pedido aprovado não recalcula), prints novos do demo.
- Post do aplicativo de orçamento/pedido de venda (`saxapp-…`, conferir o slug publicado) — campo Transação e total com
  impostos.
- 6F: post da nota de entrada do SAX Web e `saxapp-nota-de-entrada-com-lotes` (já pendente) — impostos da nota e
  devolução com nota de origem.
- `saxweb-parametros-do-sistema` só se a 6B usar algum parâmetro do sistema (não previsto).

---

## 9. Decisões para o usuário

**Aprovadas pelo usuário em 11/11/2026 ("OK"), todas como recomendado.**

| # | Ponto | Recomendação |
|---|---|---|
| 1 | Onde guardar o parâmetro | `principal.empresa_parametros.transacao_venda` (só SAX Web; o desktop não tem nada equivalente e não grava transação no orçamento) |
| 2 | Parâmetros distintos | um só para orçamento/pedido/OS da web e do app; nota de entrada sem parâmetro (a transação já é obrigatória na nota); `transacao_os` só se surgir o caso |
| 3 | Tipo do parâmetro na tela | tipo novo `transacao` (select das transações de saída da empresa, validado na API); alternativa: código numérico |
| 4 | Lista de transações na tela | saída, cliente, ativa, tipos V/O/T, restrita por `transacoes_vendedor` como o desktop (supervisor vê todas), **sem** filtrar `TRIBUT`; endpoint `GET /pedidos_venda/transacoes` |
| 5 | Transação obrigatória com o parâmetro vazio | obrigatória para "Salvar e finalizar" (virar pedido) e opcional no orçamento em aberto (vazio = cálculo sem transação, com aviso) |
| 6 | Pedido já gravado ao mudar o parâmetro | a edição mantém a transação gravada; o parâmetro vale para os novos |
| 7 | Quem calcula na gravação | a API recalcula em `POST/PUT /pedidos_venda` e ignora os impostos do corpo (corrige 2, 3, 7, 9 e o app antigo de uma vez) |
| 8 | Consumidor final | campo na web (padrão do cliente, como o desktop) gravado em `cad_orca.CONSUMIDOR_FINAL`; no app segue o cadastro do cliente, sem campo |
| 9 | Presença e frete no app | seguem o cliente/empresa (presença) e o frete que o app já tem; sem campo novo |
| 10 | Presença 9 × 6 | a tela trabalha em código NF-e; a API grava o índice do desktop (9 → 6) e devolve 6 → 9 |
| 11 | `TOTAL_GERAL` | fórmula do desktop (com ICMS recolhido, FCP-ST e retenções), igual ao `total.total` do cálculo; tela e app usam o total da API para as parcelas |
| 12 | Colunas novas em `pro_orca` | não criar; gravar as que o desktop grava (acrescentar as que faltam) e o IBS/CBS em `pro_orca_ibscbs`/`ser_orca_ibscbs` |
| 13 | Índices | `UNIQUE (PRO_ORCA_ID)` e `UNIQUE (SER_ORCA_ID)` nas tabelas de IBS/CBS do pedido (0 repetidos na engepad) |
| 14 | Órfãos de regra no `pro_orca` (368 itens com a regra 9 de PIS/COFINS) | não mexer: retrato do cálculo da época, o desktop recalcula ao faturar |
| 15 | Migrar consumidores para `POST /fiscal/impostos` | sim (web e app) para exibir; `/pedido/imposto` fica para as versões antigas do app |
| 16 | Celular web | gravar por `/pedidos_venda` (abandonar o `/pedido` antigo em `salvar.js`) |
| 17 | Pedido aprovado (só dados gerais) | não recalcula impostos; troca de frete avisa |
| 18 | `POST /mvto_tributo` | descontinuar (sem chamadores; casa por posição, DIFAL no diferimento, soma ICMS em dobro); apagar também o bloco comentado com token em `controllers/vendas/pedido.js` |
| 19 | Nota de entrada (6F) | calcular e gravar os tributos no servidor como no pedido, numa sub-etapa depois das vendas |
| 20 | Bloqueio da devolução acima do saldo | função única no serviço de tributação, chamada nas gravações de nota com origem (6F), 422 com todos os itens; o endpoint só avisa |
| 21 | Remoção do `IMPOSTO_DELPHI` | depois do teste dourado e de 30 dias de uso em cliente sem acionar a saída (aviso no log desde a 6B) |
| 22 | Ordem | 6A → 6B → 6C → 6D ∥ 6E → 6G → 6F → 6H |

---

## 10. Andamento

### 11/11/2026 — 6A, 6B e 6C feitas (só a API; sem commit)

**6A — banco e parâmetro**

- `scripts_banco/script_transacao_venda_web.sql` (reexecutável, `USE` por seção, registrado no README da pasta):
  `empresa_parametros.transacao_venda INT NULL`; `UNIQUE (PRO_ORCA_ID)` em `pro_orca_ibscbs` e `UNIQUE (SER_ORCA_ID)` em
  `ser_orca_ibscbs` (só se a tabela existir), removendo antes as repetidas (fica a de maior ID). Testado num banco
  descartável com a estrutura do demo (com repetidas, duas vezes e sem `ser_orca_ibscbs`).
- Aplicado na **engepad e no demo locais** (Docker `mysql56`) em 11/11/2026, com backup (`mysqldump` de
  `empresa_parametros`, `pro_orca_ibscbs`, `ser_orca_ibscbs`) no scratchpad da sessão. engepad: 2.002 linhas de IBS/CBS,
  0 repetidas (nada removido). Não gravado na `versao_script_sax` nem em servidor remoto (pendente de autorização).
- Catálogo `utils/parametros_catalogo.js`: `transacao_venda` no assunto Vendas, nível empresa, `tabela: 'empresa_parametros'`,
  tipo novo **`transacao`** (min 0, max 99999). `controllers/parametro/parametros_sistema.js`: o
  `GET /parametros_sistema/empresa/:filial` manda `opcoes` (0 = "Em branco" + as transações de saída para cliente, ativas,
  V/O/T da empresa; a gravada que não serve mais aparece marcada); o `PUT` aceita 0/vazio (= NULL) e confere a transação
  (`transacao_venda.validar`, 422 "não serve para orçamentos e pedidos"); gravação com 315.03 e log como os demais.
- Front de parâmetros (`public/dist/js/helpers/parametros_catalogo.js`): **não alterado**. Hoje o tipo `transacao` cai no
  campo numérico (funciona digitando o código, com min/max). A 6D precisa desenhar `tipo === "transacao"` com `c.opcoes`
  como select (igual ao `lista`).

**6B — cálculo**

- `services/fiscal/tributacao/transacao_venda.js`: parâmetro, lista (restrita a `transacoes_vendedor` como o desktop:
  sem nenhuma liberada, nenhuma; supervisor e acesso restrito, todas; sem filtrar `TRIBUT`), validação e a regra
  parâmetro × informada × gravada (decisões 5 e 6).
- `GET /pedidos_venda/transacoes?filial=` (`controllers/vendas/pedido_venda_transacoes.js`): `{ parametro, transacoes,
  restrita_ao_vendedor }`; 404 para empresa não liberada.
- `calcular()`: com cliente e sem `transacao`, usa o parâmetro da empresa; sem parâmetro, venda sem código + aviso "Sem
  transação: ..." (o orçamento em aberto pode ficar sem transação — decisão 5); com fornecedor continua obrigatória. O
  `/pedido/imposto` segue a mesma regra do parâmetro, sem o aviso novo. Opção `incluirRegras` (itens com `regras`).
- Presença 9 ↔ 6 na gravação e na leitura do pedido (decisão 10). `IMPOSTO_DELPHI=S` registra cada uso com
  `console.warn` (decisão 21).
- CFOP com ponto (decisão 5 da etapa 5): sem mudança — `pro_orca` não tem CFOP; fica para a gravação da nota (6F).

**6C — gravação**

- `controllers/vendas/pedido_venda_gravacao.js` + `services/vendas/pedido_impostos.js` (mapeamento puro): `POST/PUT
  /pedidos_venda` chamam o serviço de tributação **dentro da transação do banco** e ignoram os impostos do corpo (as chaves
  `base_ipi`, `total_ipi`, `valor_icms_sub`... saíram do `CABECALHO`; dos itens só `peso` continua vindo do corpo).
- `cad_orca`: `TRANSACAO` (parâmetro, senão a informada; edição mantém a gravada; empresa trocada = como novo),
  `CONSUMIDOR_FINAL` (informado, senão o gravado, senão o do cliente), `INDICADOR_PRESENCA` (índice do desktop),
  bases/valores de IPI, ST, ICMS recolhido, FCP, **FCP-ST**, ISS, IRRF, INSS, PIS/COFINS/CSLL dos serviços (`*_DEST`;
  `*_SUBTR` = 0 como o desktop), `SUBTR_ISSQN`/`SUBTR_CSLL` aceitos do corpo; `TOTAL_GERAL` = `total.total` do cálculo +
  `ADIC_FINANCEIRO` (pedido só de serviços: + frete/seguro/outras).
- `pro_orca`: as colunas que o desktop grava (regras, CST, alíquotas, justificativas, incidências, flags `SOMAR_*`/
  `SUBTRAIR_*`, base dupla, MVA, FCP com a base da alíquota, enquadramento do IPI, frete/seguro/outras rateados);
  `ALIQ_VAL_IPI` = só a alíquota (erro 3). `ser_orca`: ISS, PIS/COFINS/CSLL e justificativas. IBS/CBS: apaga e regrava
  `pro_orca_ibscbs` (sempre, CST vazio = '000', regra 0 = NULL, como `TPedidoProdutoIBSCBS.salvar`) e `ser_orca_ibscbs`
  (só com regra, como o desktop). Edição só do cabeçalho recalcula os itens gravados. `TRIBUTOS = 'N'`: tudo zerado e sem
  linha de IBS/CBS.
- Transação obrigatória só para finalizar (422 "Escolha a transação para finalizar..."). Pedido aprovado: não recalcula;
  trocar o frete devolve `aviso`. Resposta com `avisos_impostos`. Auditoria: transação, consumidor final, presença,
  tributos, IPI, ICMS ST e FCP-ST no resumo.
- `GET /pedidos_venda/:id`: `transacao { codigo, nome } | null`, `consumidor_final`, `indicador_presenca` (código da
  NF-e), `tributos`, `icms_recolhido`, `fcp_st`.
- `POST /mvto_tributo`: sem chamadores (conferido em saxweb3.0, saxweb-aplicativo e sax-separacao; só um comentário em
  `entry_note_helper.js` mandando não chamar) → responde **410** (rota mantida uma versão; controller apagado; Swagger
  atualizado). Bloco comentado com o token fixo de `controllers/vendas/pedido.js` apagado (60 linhas; o token não aparece
  mais no repositório).

**Testes**: `npx jest test/fiscal` 280 (269 + 11: `test/fiscal/etapa6_pedido.test.js` e o caso do parâmetro em
`endpoint_impostos.test.js`, que trocou "endpoint novo exige a transação" pela regra da decisão 5); `npm run test:dourado`
31 (23 cenários + POST /fiscal/impostos + 7 de `test/integracao/pedido_venda_impostos.dourado.js`: transações, parâmetro,
sem transação/finalizar, gravação com ST/FCP-ST × cálculo, edição, finalizar com parcelas pelo total da API e aprovado sem
recálculo, parâmetro no novo); `npx jest` inteiro 1.552 de 1.553 (a falha é antiga e alheia: `test/compra/fornecedor.test.js`
chama `expect.toEqual`). API 3010 reiniciada e conferida na engepad (só leitura): transações da filial 1 (17) e 2 (7),
`/fiscal/impostos` sem transação com o aviso, `/pedido/imposto`, `/mvto_tributo` 410, catálogo com `opcoes`, leitura do
pedido 2883.

**Para a 6D (web) e a 6E (app)**: ver o relatório da entrega; em resumo, campo Transação pelo `GET /pedidos_venda/transacoes`
(oculto com o parâmetro), mandar `transacao`/`consumidor_final`/`indicador_presenca` (código da NF-e), parcelas pelo
`total_geral` da API (com ST), mostrar `avisos_impostos`, select do tipo `transacao` no helper de parâmetros, celular
gravando por `/pedidos_venda`. **Atenção**: com o parâmetro vazio, "finalizar" sem transação passa a responder 422 também
para a web atual e para versões instaladas do app — preencher o parâmetro nas empresas antes de publicar a 6C, ou
publicar junto com a 6D/6E.
