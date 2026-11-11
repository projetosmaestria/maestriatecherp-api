# 05 — Cabeçalho fiscal, permuta, gravação, testes e consumidores do cálculo

Levantamento de 10/11/2026 (só leitura). Fontes: `Forms And Units/VENDAS/NF.pas` e `NF.dfm` (newsax, convertidos de latin1), `VENDAS/FuncoesVendas.pas`, `VENDAS/NFe.pas`, `_Shared/objetos/uImpostosPedido.pas`, `uFuncoesRegrasImpostos.pas`; banco local `engepad_*` (MySQL 5.6 no contêiner `mysql56`, só `SHOW`/`SELECT`). As linhas citadas são do `NF.pas` quando não houver outra indicação.

Base: `00_decisoes.md` (transação por parâmetro da empresa, presença e frete recebidos com os códigos da NF-e, defeitos do desktop corrigidos no Node).

---

## 1. Cabeçalho fiscal da nota (NF.pas)

### 1.1 Variáveis e de onde vêm

Declaradas no `TForm_NF` (l. 2215): `REGIME_ORIG, REGIME_DEST, SUFR_ORIG, SUFR_DEST, UF_ORIG, UF_DEST, CONSUMIDOR_FINAL, CNPJ_DESTINO, CNPJ_ORIGEM`; além delas `ATIV_EMPR_ORIG/DEST`, `CONTRIB_DEST`, `FIS_JUR_DEST`, `LOCAL_DEST` (código IBGE da cidade do destino), `ENT_SAI`, `TRAN_TIPO`, `TRANSACAO_ID`.

| Variável | Empresa (`principal.empresas`, `Cad.ZCAD_FILIAL`) | Cliente (`publico.cad_clie`) | Fornecedor (`publico.cad_forn`) |
|---|---|---|---|
| UF | `ESTADO` | `ESTADO` (endereço principal, **não** o de entrega) | `ESTADO` |
| SUFRAMA | `SUFRAMA` | `SUFRAMA` | `SUFRAMA` |
| Atividade | `ATIV_EMPR` enum D,I,O,M,E,F,P,R,U | `ATIV_EMPR` | `ATIV_EMPR` |
| Regime | `REGIME_TRIBUT` enum S,SE,N | `REGIME_TRIBUT` | `REGIME_TRIBUT` |
| Contribuinte | `CONTRIB` N/S | `CONTRIB` | `CONTRIB` |
| Física/jurídica | (sempre `'J'`) | `FIS_JUR` | `FIS_JUR` |
| Cidade IBGE | `COD_CIDADE_IBGE` | `COD_CIDADE_IBGE` | `COD_CIDADE_IBGE` |
| Consumidor final | — | `CONSUMIDOR_FINAL` (S/N) | `PARA_CONSUMO` (N/S) |
| Presença | `INDICADOR_PRESENCA` (−1 = sem padrão) | `INDICADOR_PRESENCA` (−1 = usa o da empresa) | — (não lê) |
| Frete padrão | `FRETE` enum C,F,T,R,D,S | `FRETE` | — |

### 1.2 Transação (`cmbTransacaoChange`, l. 36062–36460; `cmbTransacaoEnter` l. 51889; `cmbTransacaoExit` l. 21986)

- Busca `transacoes` por **NOME + FILIAL** (l. 36198). Chave real: `PRIMARY KEY (ID)`, `UNIQUE (FILIAL, CODIGO)`.
- `cmbTransacao.Tag := CODIGO` (l. 36309) — é o código usado em todas as regras (ICMS, IPI, PIS/COFINS, CFOP) e gravado em `cad_nf.TRANSACAO` (l. 30742+). `TRANSACAO_ID := ID` (l. 36208/36304) — usado só no IBS/CBS (`FImpostoIBSCBS.TransacaoID`, l. 6428). Ligação nota → transação: `cad_nf.FILIAL = transacoes.FILIAL AND cad_nf.TRANSACAO = transacoes.CODIGO` (conferido: 0 notas sem transação na engepad).
- `TRAN_TIPO := transacoes.TIPO` (l. 36363): `L` complemento, `C` compra, `H` conhecimento de transporte, `D` devolução, `O` outras, `T` transferência, `V` venda, `P` permuta.
- `ENT_SAI` **não** vem da transação: é propriedade do formulário, definida por quem abre a tela (menu Entrada/Saída; construtores automáticos l. 44655–44698) e filtra a lista de transações (`transacoes.ENT_SAI`, l. 47462). Na permuta alterna: `Enter` → `'E'` (l. 51892), `Exit` → `'S'` (l. 22009).
- `TRIBUT` (`cbxTributos.Checked`, l. 36443) liga o cálculo; `TRANSF_IMPOSTOS = 'S'` (l. 36383, 36787) libera a digitação manual dos totais (base, ICMS, DIFAL…) e **não grava `mvto_tributos`** (l. 32638).
- `CLI_FOR` da transação decide se o parceiro é cliente ou fornecedor (`DadosCliente`/`DadosFornecedor`).
- Combinações na engepad (`SELECT TIPO, ENT_SAI, CLI_FOR, TRIBUT, TRANSF_IMPOSTOS`): C/E/F, H/E/F, D/E/C, D/S/F, O/E/C, O/E/F, O/S/C, O/S/F, V/S/C, L/S/C (com TRANSF_IMPOSTOS S).
- Defeito: no início de `cmbTransacaoChange` (l. 36085) a origem/destino é zerada com o `ENT_SAI`/`TRAN_TIPO` **da transação anterior** (o `TRAN_TIPO` só é atualizado na l. 36363); o parceiro é reconsultado depois, então o efeito é transitório.

### 1.3 Inversão origem × destino

Regra única, repetida em l. 6846, 13333, 13403, 16029, 16266, 16375, 17484, 36085:

```
invertida = (ENT_SAI = 'E' and TRAN_TIPO <> 'D') or (ENT_SAI = 'S' and TRAN_TIPO = 'D')
```

| Operação | ENT_SAI / TIPO | Origem | Destino | Observação |
|---|---|---|---|---|
| Venda, outras saídas, transferência (saída), exportação | S / V,O,T | empresa | parceiro | normal |
| Compra, outras entradas, importação | E / C,O,H | parceiro | empresa | invertida |
| Devolução de venda (entrada) | E / D | empresa | cliente | **não** inverte: repete o sentido da venda original para achar as mesmas regras |
| Devolução de compra (saída) | S / D | fornecedor | empresa | inverte (sentido da compra original) — **exceto** OS 783 (l. 16355): empresa Simples e fornecedor não Simples → empresa é origem |
| Permuta (itens de entrada, Grid6) | — | empresa | cliente | usa o mesmo sentido da venda (defeito, ver §2) |

Detalhes por procedimento:

- **DadosCliente** (l. 13173; montagem em 13398–13442): invertida → `UF_ORIG/SUFR_ORIG/ATIV_EMPR_ORIG` do cliente, mas `REGIME_ORIG` **da empresa** (l. 13407, comentário `//'S'`), `CONTRIB_DEST`/`ATIV_EMPR_DEST`/`REGIME_DEST`/`LOCAL_DEST` da empresa, `FIS_JUR_DEST='J'`, `cmbConsumoFinal := 0` (NÃO). Normal → empresa origem, cliente destino, consumidor final = `cad_clie.CONSUMIDOR_FINAL='S'`.
- **DadosFornecedor** (l. 16181; montagem em 16355–16420): invertida → `REGIME_ORIG` do fornecedor, salvo em devolução (empresa); consumidor final = `cad_forn.PARA_CONSUMO` em todos os casos.
- Cliente/fornecedor não encontrado ou com CPF/CNPJ inválido (l. 13333–13365, 16029–16062, 16266–16300): valores provisórios (origem vazia/`'U'`, `REGIME_ORIG='S'` ou da empresa, destino `'S'`/`'N'`/`'F'`).
- **Importação**: entrada de fornecedor com `ESTADO='EX'` → `UF_ORIG='EX'`; II e despesas aduaneiras só quando `ENT_SAI='E' and UF_ORIG='EX'` (l. 5732, 6851, 7241, 9127). **Exportação**: `UF_DEST='EX'` (l. 13455, 16422). CFOP: entrada 3/2/1, saída 7/6/5 conforme EX / UF diferente / igual (l. 3504–3518).
- **Transferência** (`TIPO='T'`): saída normal para a filial de destino cadastrada como cliente; a entrada na filial de destino (`NotaEntTranf`, l. 23639, chamada em l. 34822) copia os valores da saída, sem recalcular.
- `REGIME_ORIG = 'S'` decide só o título CSOSN/CST da grade; `'SE'` (sublimite) cai no "Normal".

### 1.4 Consumidor final, presença e frete

- Consumidor final: `cmbConsumoFinal` (itens `NÃO`,`SIM` — `.dfm` l. 1046); gravado em `cad_nf.PARA_CONSUMO` (`Text[1]` = N/S).
- Presença (`cmPresenca`): padrão da empresa ao abrir (l. 20416); no cliente, `cad_clie.INDICADOR_PRESENCA` se ≠ −1, senão o da empresa (l. 13398–13401); fornecedor não altera. Muda o cálculo ao trocar (`cmPresencaChange`, l. 23037 → `RecalcTributos`, exceto devolução). Gravada como **índice do combo** em `cad_nf.INDICADOR_PRESENCA` (l. 30770). Se a empresa estiver com −1 e o cliente também, o combo fica −1 e grava −1 (na engepad não há; o faturamento automático força 0, l. 8460).
- Modalidade do frete (`cmbModalidFrete`): padrão `empresas.FRETE` via `StrToFreteCompradorSax` (`FuncoesVendas.pas` l. 19872: C,F,T,R,D,S → 0..5), forçada 1 (FOB) em conhecimento `H` (l. 36753). `cmbModalidFreteChange` (l. 47863) **zera frete e seguro** quando o índice > 0 (fora de `H`). Gravada como `cmbModalidFrete.ItemIndex + 1` (l. 30905) em `cad_nf.FRETE enum('C','F','T','R','D','S')` — o MySQL converte o número no n-ésimo valor do enum, então fica a letra.
- Presença e frete entram nas regras **como índice do combo** (`RegraICMS_New` l. 6927, `RegraCFOP` l. 6734, IBS/CBS l. 6429). Regra embutida em `uFuncoesRegrasImpostos.pas` l. 312 e 1185: **consumidor final + presencial (1) + sem frete (5) → UF de destino = UF de origem** (operação tratada como interna para ICMS e CFOP); DIFAL `FIXO` só se `presença <> 1 ou frete <> 5` (l. 540).

### 1.5 Conversão índice do combo × códigos da NF-e

Itens conferidos no `NF.dfm` (`cmPresenca` l. 16265; `cmbModalidFrete` l. 6410).

| Presença: índice (banco: `cad_nf`, `cad_orca`, `cad_clie`, `empresas`) | Texto do combo | `indPres` NF-e |
|---|---|---|
| 0 | Não se aplica | 0 |
| 1 | Presencial | 1 |
| 2 | Não presencial, internet | 2 |
| 3 | Não presencial, teleatendimento | 3 |
| 4 | NFC-e entrega a domicílio | 4 |
| 5 | Presencial, fora do estabelecimento | 5 |
| 6 | Não presencial, outros | 9 |
| −1 | (sem padrão) | — (inválido) |

A geração do XML confirma: `INDICADOR_PRESENCA = '6'` → `indPres 9`, demais iguais (`NFe.pas` l. 7702–7705). Distribuição engepad: `cad_nf` 0=30.293, 1=110, 2=1, 6=9; `cad_orca` 0/1/6; `cad_clie` −1/0/1/6.

| Frete: índice | Letra (`cad_orca`, `cad_nf`, `empresas`, `cad_clie`) | Texto | `modFrete` NF-e |
|---|---|---|---|
| 0 | C | Emitente (CIF) | 0 |
| 1 | F | Destinatário (FOB) | 1 |
| 2 | T | Terceiros | 2 |
| 3 | R | Próprio remetente | 3 |
| 4 | D | Próprio destinatário | 4 |
| 5 | S | Sem frete | 9 |

Conversão do XML: `NFe.pas` l. 6751 (`Case N.FRETE When "C" Then 0 … Else 9`). Observação: `cmbModalidFreteChange` trata `4` como "Remetente" e ignora o 3 (só afeta a tela de transporte).

---

## 2. Permuta / trocas (Grid6, `TotalizaTroc` l. 17562, `NotaEntPerm` l. 24795)

**O que é**: transação `TIPO='P'` em que o cliente entrega mercadoria (troca) como parte do pagamento de uma venda. A transação de permuta aponta para a transação de venda (`transacoes.TRANS_PERMUTA`); a tela ganha a aba "Outros – Entrada" (Grid6, `tabSheet1`). Ao gravar, a venda é a nota principal (`btnGravarClick`) e `NotaEntPerm` grava uma **segunda nota de entrada** (`cad_nf` com `TRANSACAO = COD_TRANS_PERM`, itens em `mvto_produtos`). O valor da entrada vira crédito: `cad_nf.CREDITO_UTILIZADO = edtTotalFatur_E − edtTotCreditoPermuta`, `PERMUTA_CREDITO`. Opções da transação: `ENTRADA_PERMUTA_OBRIGATORIO`, `TOTAL_ENTRADA_DESCONTO_PERMUTA` (o total da entrada vira desconto rateado nos itens da venda — `edtTotalFatur_EChange` → coluna `DESCONTO_PERMUTA_PRODUTO`), `PERMITIR_DESCONTO_DEVOLUCAO` (desconto da venda = total da entrada), `TRIBUT` (liga `cbxTributosEnt`).

**Como calcula** (`TotalizaTroc`): soma total/desconto da Grid6; rateia **frete, seguro e outras da venda** (`edtValFrete`, `edtValSeguro`, `edtTotalOUTROS`) pelos itens de troca, resto no último; com `cbxTributosEnt` calcula por item IPI, ICMS (base × incidência + IPI), diferimento, ST por MVA ou CTM, PIS/COFINS (base = total − desconto + despesas se `FRETE_COFINS`). Em `TotalizaNF` (l. 19467–19511): total da entrada = IPI + ST + seguro_E + outras_E + `VAL_FRETE_TROCA` + (produtos − desconto) − INSS − IRRF − retenções PIS/COFINS; crédito restante = entrada − total da venda. As regras dos itens de troca vêm de `RecalcTributos` (l. 7373–7430) com `TRAN_TIPO='P'`.

**Defeitos** (corrigir no Node e listar para a equipe do desktop):

1. Origem/destino da entrada não invertidos: os itens de troca usam `UF_ORIG/UF_DEST` da venda (l. 7373, 7398), embora a mercadoria venha do cliente.
2. Rateio usa o frete/seguro/outras **da venda**, mas o total da entrada usa `VAL_FRETE_TROCA`/`edtValSeguro_E`/`edtValOutras_E` — base e total incoerentes.
3. `VALOR_ICMS_TROC` e `BASE_TROCA` não são zerados no início (só em `Zerar`, l. 20896): acumulam a cada recálculo.
4. ST da troca soma em `BASE_SUBST`/`VALOR_SUBST` (da venda) e nunca em `BASE_SUBST_TROC`/`VALOR_SUBST_TROC` (sempre 0 na tela).
5. Bloco MVA lê a **Grid2** (venda) na linha da troca: `STICMS_PROD`, `TIPI_PROD`, `FIPI_PROD`, `IPI_PROD` (l. 17765–17782); "subtrair desconto da base" lido da última linha da Grid2 (l. 17736).
6. `fBaseSUBTRx` calculado e sobrescrito na linha seguinte; no CTM, `TOTAL_IPI` usado sem cálculo e `ICMS_TEMP` herdado do ICMS próprio quando não há subtração.
7. Base do IPI só existe se `REGIME_ORIG='N'` e consumidor final (l. 17708), senão 0 — sem fundamento; `fValorDIFERx` não é zerado se `ICMS_TEMP < valor`.
8. PIS/COFINS sem excluir o ICMS (contra a decisão 4); retenção de CSLL zerada e nunca calculada.
9. `NotaEntPerm` não grava `mvto_tributos` da entrada (só totais no `cad_nf` e alíquotas no `mvto_produtos`).
10. Desconto de permuta (`edtTotalFatur_EChange`) sem arredondamento por item e sem resto no último; em `TotalizaProd` (l. 18048–18053) o desconto da permuta é subtraído e somado de novo (conta confusa: resultado = desconto do item, ou desconto + permuta quando este for maior).
11. `TRANSACAO_ID` da permuta é sobrescrito pelo da transação de venda (l. 36304): o IBS/CBS da entrada usa o ID errado.

No Node: tratar a permuta como **duas operações** no mesmo pedido de cálculo — a venda normal e uma entrada (origem = cliente, destino = empresa, transação de permuta), com frete/seguro/outras próprios da entrada e os mesmos cálculos de item das entradas; devolver o total da entrada e o crédito.

---

## 3. Gravação e testes

### 3.1 Onde a nota grava

`btnGravarClick` (l. 28354): `cad_nf` (l. 30742) com `ERRO_GRAV='S'`, itens, tributos e no fim `ERRO_GRAV='N'` (l. 34860). Itens de produto em `mvto_produtos` (l. 31474) com **`TIPO='F'`** (l. 31665) e `ENT_SAI = cTIPO_MOV` (`E`, `S` ou `X` conforme movimenta estoque, l. 29785–30353); linhas `TIPO='ORIGEM'` (l. 31687) são o produto de origem/engenharia (excluir). `mvto_tributos` só quando `(cbxTributos or cbxTributosEnt) and TRANSF_IMPOSTOS='N' and TRAN_TIPO<>'H'` e não for XML importado (l. 32636–32652): `FTrib.NewRecalcular_Tributos(ENT_SAI, CHAVE)` **relê os itens gravados e recalcula** (por isso é a referência por item); com XML importado, grava o que veio do XML (`GridTributosImportados`, l. 32655). IBS/CBS do produto: `insertImpostoIBSCBS` (l. 5168, chamado na l. 31677); do serviço: l. 32571.

Colunas reais (engepad, `SHOW CREATE TABLE`):

- **`cad_nf`** (PK `CODIGO`): entrada — `FILIAL, TRANSACAO, CLI_FOR, CODIGO_CLI_FOR, PARA_CONSUMO enum(N,S), INDICADOR_PRESENCA int(1), FRETE enum(C,F,T,R,D,S), ESTADO_CLI_FOR, CODIGO_IBGE_CLI_FOR` (endereço de **entrega**: do pedido ou `cad_clie.ESTADO_E`, l. 30636–30700), `VALOR_FRETE, VALOR_SEGURO, VALOR_OUTRAS_DESPESAS, DESP_ADUAN, IOF, DESC_PROD, DESC_SERV, NF_DEVOLVIDA, SOMAR_OUTRAS_DESPESAS_BASE_ICMS, SOMAR_IPI_BASE_ICMS_DEVOLUCAO, RETER_VALOR_ICMS_DESONERADO, motivo_desoneracao, TRAT_TRIBUT, UTILIZAR_UNIDADE_TRIBUTACAO_PRODUTOS, ID_MOEDA, indice_moeda, ITEM_SERVICO, COD_IBGE_MUNICIPIO_CREDOR_ISS, SUBTR_ISSQN/INSS/IRRF/CSLL`; resultado — `TOTAL_PRODUTOS, BASE_ICMS, VALOR_ICMS, BASE_ICMS_SUB, VALOR_ICMS_SUB, VALOR_ICMS_REC, VALOR_DIFAL, BASE_FCP, VALOR_FCP, BASE_FCPST, VALOR_FCPST, VALOR_ICMS_DESONERADO, BASE_ICMS_MONOFASICO, VALOR_ICMS_MONOFASICO, BASE_IPI, VALOR_IPI, VALOR_IPI_DEVOLVIDO, BASE_II, VALOR_II, PIS_DEST, COFINS_DEST, CSLL_DEST, PIS_SUBTR, COFINS_SUBTR, CSLL_SUBTR, TOTAL_SERVICOS, BASE_ISSQN, ISSQN, ISSQN_RETIDO, DEDUCOES_ISS, INSS, IRRF, TOTAL_NF`; filtros — `CANCELADA, ERRO_GRAV, SITUACAO_NFE enum(N,T,R,P,A,D,C), CHAVE_NFE, NF_OUTRO_SISTEMA, DATA_EMISSAO`. Não há coluna de "XML importado".
- **`mvto_produtos`** (PK `CODIGO`; `UNIQUE (CHAVE_MVTO, ITEM, TIPO, ENT_SAI, ENCERRAMENTO_PARCIAL_ID)`): entrada — `PRODUTO, GRADE, PADRONIZADO, UNIDADE, ITEM_UNID, FATOR_VAL, FATOR_QTDE, QUANTIDADE` (já × fator, unidade base), `VALOR_UNITARIO` (÷ fator), `VALOR_DESCONTO, TOTAL, FRETE, SEGURO, OUTRAS_DESP, DESP_ADUAN, IOF, TEC, LEI_400_IPI, INC_LEI_400_IPI`; regras/alíquotas aplicadas — `CFOP` (com ponto, ex. `6.915`), `REGRA_ICMS, CST, ALIQ_ICMS, REC_ICMS, INCI_ICMS, DIFER, ALIQ_SUBST, INCID_SUBST, MARG_SUBST, APLIC_MVA, ALIQ_SUBTR, INCID_SUBTR, PAUTA_SUBST, REGRA_IPI, CST_IPI, TIPO_TRIBUT_IPI, ALIQ_VAL_IPI, FRETE_IPI, REGRA_COFINS, CST_PIS, CST_COFINS, ALIQ_PIS, ALIQ_COFINS, UNIT_PIS, UNIT_COFINS, FRETE_COFINS, RETER_VALOR, REGRA_FCP, ALIQ_FCP, ALIQUOTA_DIFAL, CALCULAR_ALIQUOTA_DIFAL, BASE_CALCULO_ALIQUOTA_DIFAL, INCIDENCIA_DIFAL, BASE_CALCULO_ALIQUOTA_ICMSST, SOMAR_FCP_BASE_CALCULO_ICMSST, ALIQUOTA_ICMS_MONOFASICO`, flags `SOMA_*_BASE_ICMS, SUBTRAIR_*, INCIDENCIA_*, USAR_DESONERACAO_ICMS, SOMAR_*_TOTAL_NOTA_FISCAL`; resultado guardado aqui — `VALOR_DIFAL, BASE_ICMS_MONOFASICO, VALOR_ICMS_MONOFASICO, VALOR_CREDITO_PRESUMIDO`.
- **`mvto_servicos`** (PK `CODIGO`; `UNIQUE (CHAVE_MVTO, ITEM)`): `SERVICO, QUANTIDADE, VALOR_UNITARIO, VALOR_DESCONTO, TOTAL, CFOP, REGRA_ISS, ALIQ_ISS, RETER_ISS, RETER_PIS_COFINS, REGRA_COFINS, CST_PIS/COFINS, ALIQ_PIS/COFINS, ALIQ_CSLL, TOTALIZA_EM_CSLL, NATUREZA_BASE_CREDITO_SPED`.
- **`mvto_tributos`** (PK `CODIGO`; `UNIQUE (CHAVE_MVTO, PROD_SERV, ITEM)`; `PROD_SERV enum(P,S,C)`): `BASE_IPI, VALOR_IPI, VALOR_IPI_DEVOLVIDO, BASE_ICMS, VALOR_ICMS, VALOR_REC_ICMS, VALOR_DIFER, BASE_SUBST, VALOR_SUBST, VALOR_MVA, BASE_SUBTR, VALOR_SUBTR, BASE_PIS_COFINS, BASE_PIS, BASE_COFINS, VALOR_PIS, VALOR_COFINS, BASE_ISS, VALOR_ISS decimal(10,4), VALOR_ISS_RETIDO, BASE_CSLL, VALOR_CSLL, BASE_II, VALOR_II, ALIQ_CREDICMS, VALOR_CREDICMS, BASE_FCP, VALOR_FCP, BASE_FCPST, VALOR_FCPST, ALIQ_FCPST` (float), DIFAL — `BASE_ICMS_UF_DEST, ALIQ_ICMS_UF_DEST, ALIQ_ICMS_INTER, VL_ICMS_UF_DEST, VL_ICMS_UF_REM, VL_FCP_UF_DEST`, `UTILIZOU_ST`. Sem desoneração por item.
- **`mvto_produtos_ibscbs`** (FK `MOVIMENTO_PRODUTO_ID → mvto_produtos.CODIGO ON DELETE CASCADE`) e **`mvto_servico_ibscbs`** (`MOVIMENTO_SERVICO_ID`, **sem FK**: 177 órfãos na engepad): `REGRA_IBSCBS_ID, SITUACAO_TRIBUTARIA_IBSCBS, CLASSIFICACAO_TRIBUTARIA_IBSCBS, VALOR_BASE_CALCULO, ALIQUOTA_IBS_ESTADUAL/MUNICIPAL, ALIQUOTA_CBS, REDUCAO_*, ALIQUOTA_EFETIVA_*, DIFERIMENTO_*, DEVOLUCAO_*, VALOR_IBS_ESTADUAL, VALOR_IBS_MUNICIPAL, VALOR_CBS, VALOR_DIFERIMENTO_*, VALOR_DEVOLUCAO_*`, grupo regular (`*_REGULAR`). Sem duplicados por item. Primeiro registro: 28/10/2025.

### 3.2 Receita do teste dourado (base engepad)

**Notas elegíveis** (3.702 na engepad; conferência: somas de `mvto_tributos` batem com `cad_nf` em BASE_ICMS, VALOR_ICMS, IPI e ST em 100 %; PIS 5, COFINS 4 e total de produtos 3 divergem; 151 notas têm item sem `mvto_tributos`):

```sql
-- Cabeçalho (entrada do cálculo)
SELECT n.CODIGO, n.FILIAL, n.DATA_EMISSAO,
       n.TRANSACAO AS transacao_codigo, t.ID AS transacao_id, t.TIPO, t.ENT_SAI, t.CLI_FOR,
       n.CLI_FOR, n.CODIGO_CLI_FOR, n.PARA_CONSUMO, n.INDICADOR_PRESENCA, n.FRETE,
       n.ESTADO_CLI_FOR AS uf_entrega, n.CODIGO_IBGE_CLI_FOR,
       n.VALOR_FRETE, n.VALOR_SEGURO, n.VALOR_OUTRAS_DESPESAS, n.DESP_ADUAN, n.IOF,
       n.DESC_PROD, n.DESC_SERV, n.NF_DEVOLVIDA, n.SOMAR_OUTRAS_DESPESAS_BASE_ICMS,
       n.SOMAR_IPI_BASE_ICMS_DEVOLUCAO, n.RETER_VALOR_ICMS_DESONERADO, n.motivo_desoneracao,
       n.SUBTR_ISSQN, n.SUBTR_INSS, n.SUBTR_IRRF, n.SUBTR_CSLL, n.COD_IBGE_MUNICIPIO_CREDOR_ISS,
       COALESCE(c.ESTADO, f.ESTADO) AS uf_cadastro, COALESCE(c.CONTRIB, f.CONTRIB) contrib,
       COALESCE(c.ATIV_EMPR, f.ATIV_EMPR) ativ, COALESCE(c.REGIME_TRIBUT, f.REGIME_TRIBUT) regime,
       COALESCE(c.SUFRAMA, f.SUFRAMA) suframa, COALESCE(c.FIS_JUR, f.FIS_JUR) fis_jur,
       COALESCE(c.COD_CIDADE_IBGE, f.COD_CIDADE_IBGE) ibge_cadastro
FROM ${P}_principal.cad_nf n
JOIN ${P}_principal.transacoes t ON t.FILIAL = n.FILIAL AND t.CODIGO = n.TRANSACAO
JOIN ${P}_principal.empresas e ON e.FILIAL = n.FILIAL
LEFT JOIN ${P}_publico.cad_clie c ON n.CLI_FOR = 'C' AND c.CODIGO = n.CODIGO_CLI_FOR
LEFT JOIN ${P}_publico.cad_forn f ON n.CLI_FOR = 'F' AND f.CODIGO = n.CODIGO_CLI_FOR
WHERE n.CANCELADA = 'N' AND n.ERRO_GRAV = 'N' AND n.SITUACAO_NFE = 'A'
  AND t.TRIBUT = 'S' AND t.TRANSF_IMPOSTOS = 'N' AND t.TIPO NOT IN ('L', 'H', 'P')
  -- só emissão própria: exclui entradas digitadas/importadas do XML do fornecedor
  AND SUBSTRING(n.CHAVE_NFE, 7, 14) = REPLACE(REPLACE(REPLACE(e.CNPJ, '.', ''), '/', ''), '-', '')
  AND n.NF_OUTRO_SISTEMA = 0
  -- todos os itens com tributos gravados
  AND NOT EXISTS (SELECT 1 FROM ${P}_principal.mvto_produtos p
                  LEFT JOIN ${P}_principal.mvto_tributos x
                         ON x.CHAVE_MVTO = p.CHAVE_MVTO AND x.PROD_SERV = 'P' AND x.ITEM = p.ITEM
                  WHERE p.CHAVE_MVTO = n.CODIGO AND p.TIPO = 'F' AND x.CODIGO IS NULL);
```

```sql
-- Itens (entrada) + esperado por item
SELECT p.CODIGO AS mvto_id, p.ITEM, p.PRODUTO, p.GRADE, p.PADRONIZADO, p.UNIDADE, p.FATOR_QTDE, p.FATOR_VAL,
       p.QUANTIDADE, p.VALOR_UNITARIO, p.VALOR_DESCONTO, p.TOTAL, p.FRETE, p.SEGURO, p.OUTRAS_DESP,
       p.DESP_ADUAN, p.IOF, p.TEC, p.LEI_400_IPI, p.INC_LEI_400_IPI,
       -- regra/alíquota escolhida (comparar com a do Node; REGRA_* = 0 quando não houve regra automática)
       p.CFOP, p.REGRA_ICMS, p.CST, p.ALIQ_ICMS, p.INCI_ICMS, p.DIFER, p.ALIQ_SUBST, p.MARG_SUBST, p.REGRA_IPI,
       p.CST_IPI, p.TIPO_TRIBUT_IPI, p.ALIQ_VAL_IPI, p.REGRA_COFINS, p.CST_PIS, p.ALIQ_PIS, p.CST_COFINS,
       p.ALIQ_COFINS, p.REGRA_FCP, p.ALIQ_FCP, p.ALIQUOTA_DIFAL, p.VALOR_DIFAL, p.VALOR_ICMS_MONOFASICO,
       -- valores esperados
       x.BASE_ICMS, x.VALOR_ICMS, x.VALOR_DIFER, x.BASE_SUBST, x.VALOR_SUBST, x.BASE_IPI, x.VALOR_IPI,
       x.BASE_PIS, x.VALOR_PIS, x.BASE_COFINS, x.VALOR_COFINS, x.BASE_FCP, x.VALOR_FCP, x.BASE_FCPST,
       x.VALOR_FCPST, x.BASE_ICMS_UF_DEST, x.VL_ICMS_UF_DEST, x.VL_FCP_UF_DEST, x.BASE_II, x.VALOR_II,
       i.SITUACAO_TRIBUTARIA_IBSCBS, i.CLASSIFICACAO_TRIBUTARIA_IBSCBS, i.VALOR_BASE_CALCULO,
       i.VALOR_IBS_ESTADUAL, i.VALOR_IBS_MUNICIPAL, i.VALOR_CBS
FROM ${P}_principal.mvto_produtos p
LEFT JOIN ${P}_principal.mvto_tributos x ON x.CHAVE_MVTO = p.CHAVE_MVTO AND x.PROD_SERV = 'P' AND x.ITEM = p.ITEM
LEFT JOIN ${P}_principal.mvto_produtos_ibscbs i ON i.MOVIMENTO_PRODUTO_ID = p.CODIGO
WHERE p.CHAVE_MVTO = :codigo AND p.TIPO = 'F'
ORDER BY p.ITEM;

-- Serviços: mvto_servicos s LEFT JOIN mvto_tributos x ON x.CHAVE_MVTO = s.CHAVE_MVTO AND x.PROD_SERV = 'S' AND x.ITEM = s.ITEM
--           LEFT JOIN mvto_servico_ibscbs i ON i.MOVIMENTO_SERVICO_ID = s.CODIGO

-- Totais esperados: as colunas de resultado de cad_nf (3.1).
```

**Montagem do caso**: transformar cada nota em um JSON do `POST /fiscal/impostos` (cabeçalho com transação = `transacao_codigo` e `transacao_id`, presença convertida para `indPres` pela tabela 1.5, frete pela letra → `modFrete`; itens com quantidade e unitário **na unidade de venda**: `QUANTIDADE / FATOR_QTDE` e `VALOR_UNITARIO × FATOR_QTDE`, ou mandar a unidade base e o fator), gravar o esperado em arquivo (fixture) e comparar campo a campo com tolerância de R$ 0,01 por item e por total. Guardar também `REGRA_*` e `CFOP` para conferir a regra escolhida. Cobrir na engepad: outras saídas (3.490), devoluções de compra (70), vendas (132), importações com UF EX (8); IBS/CBS desde 28/10/2025. **Falta cobertura** de ST, DIFAL, FCP e desoneração na engepad (0 notas próprias autorizadas com esses valores): obter os casos em outra base de teste ou no ambiente demo.

**Filtros (por quê)**:
- `CANCELADA='N'`, `SITUACAO_NFE='A'` (autorizada = o que saiu no XML) e `ERRO_GRAV='N'` (gravação completa).
- `TRANSF_IMPOSTOS='N'` (impostos digitados à mão; sem `mvto_tributos`), `TIPO` fora de `L` (complemento, digitado), `H` (conhecimento) e `P` (permuta, defeitos do §2).
- XML importado: não há marca na `cad_nf`; os tributos vieram do XML do fornecedor (`GridTributosImportados`). O filtro de CNPJ da chave = empresa elimina as entradas de terceiros; `NF_OUTRO_SISTEMA = 1` é nota antiga redigitada.
- Notas com item sem `mvto_tributos` (151) e itens `TIPO='ORIGEM'`.
- Opcional: `xml_fatur.XML_NFE` (623 notas) para conferir o esperado no próprio XML (vBC, vICMS… por `det`).

**Limitações**:
- **Cadastro atual × da época**: o cálculo usa o cadastro (cliente, produto, regras, parâmetros) do momento da emissão; o teste lê o de hoje. Mitigar: comparar as alíquotas/CST gravadas no item (`ALIQ_ICMS`, `CST`, `ALIQ_PIS`…) com as que o Node escolheu e separar "regra diferente" (cadastro mudou) de "conta diferente" (defeito de cálculo); preferir notas recentes; regras alteradas depois da nota (log `log_alteracao`) invalidam o caso.
- **UF de entrega**: os impostos usam `cad_clie.ESTADO` (endereço principal), mas `cad_nf.ESTADO_CLI_FOR` guarda o de entrega (pedido ou `ESTADO_E`). Na engepad há **1.387 notas** com `cad_clie.ESTADO <> ESTADO_CLI_FOR`; usar o UF do cadastro na entrada e marcar como incerto quando diferirem.
- Regra forçada/editada na tela (o desktop permite trocar regra e alíquota do item) aparece como divergência; a decisão é usar sempre a regra do cadastro.
- `REGIME_ORIG` da empresa na entrada de cliente, inversões da devolução e OS 783 precisam ser reproduzidos para a comparação (ou listados como divergência esperada).

---

## 4. Consumidores atuais do cálculo

### 4.1 Caminho atual

`POST /pedido/imposto` (`api/routes/vendas/pedido.js` l. 61 → `controllers/vendas/pedido.js` l. 250) → `services/vendas/pedidos.js::imposto` (l. 1401): valida `filial_id`, `cliente_id` (ou `fornecedor_id`), `produtos`; repassa o corpo para o ServiceAPI Delphi `http://API_HOST:API_PORT/sax/imposto?token=` (timeout 20 s) → `uDmService.pas` → `TImpostosPedido` (`uImpostosPedido.pas`). Em erro, o controller responde `500` com o objeto `Error` (vira `{}`).

O Delphi já aceita `indicador_presenca` (−1), `frete` (letra) e `codigo_transacao` (0) — l. 278–280 —, mas **nenhuma tela envia**; o ICMS do pedido é chamado com `'V'` fixo, transação 0 e sem presença/frete (l. 590–633); o CFOP só é calculado com transação (l. 1173: vazio quando 0); `suframa = 'S'` compara o número do SUFRAMA com `'S'` (l. 1186); UF do cliente = endereço principal. `valor_total_liquido` devolvido = bruto − desconto + IPI + recolhimento + ST (l. 1168).

### 4.2 JSON enviado

| Campo | Web (`impostos.js` `GetImpostos`) | App (`impostos_venda.dart` `corpoImpostos`) |
|---|---|---|
| `filial_id`, `cliente_id` | `#filial_id`, `#cliente_id` | empresa e cliente |
| `produtos[].sequencia` | `.produtos_seq` ou i+1 | i+1 |
| `produtos[].produto_id` | `.produtos_id` | `produtoId` |
| `quantidade`, `valor_unitario` | texto da grade | número |
| `desconto` | desconto unitário × qtd | desconto total do item |
| `valor_frete`, `seguro`, `outras_despesas` | **o total do cabeçalho em cada item** (`#valor_frete`, `#valor_seguro`, `#outras_despesas`) | 0 |
| `valor_total_liquido` | `.produtos_total` | `total` |
| `lei_400_ipi`, `incidencia_lei_400_ipi`, `fator_quantidade` | false, 0, 1 fixos | idem |
| `valor_frete_total`, `valor_seguro_total` | do cabeçalho | 0 |
| presença, frete, transação | não envia | não envia |

### 4.3 Campos de resposta usados e o que é gravado

- **Totais na tela** (`Impostos()`, `impostos.js` l. 60–99): `base_ipi, valor_ipi, valor_cofins, valor_pis, base_icms, valor_icms, base_icmsst, valor_icmsst, valor_recolhimento, base_fcp, valor_fcp, valor_difal` → `#base_ipi, #total_ipi, #confins_dest, #pis_dest, #base_icms, #valor_icms, #base_icms_sub, #valor_icms_sub, #valor_icms_rec, #base_fcp, #valor_fcp, #valor_difal`; depois `TotalGeral()` (`helper_form_sale.js` l. 748): IPI + frete + seguro + outras + produtos + serviços + acréscimo — **sem ICMS ST**.
- **Por item** (gravação: `sales_new.js` l. 1125–1250, `salvar.js` l. 40–165, `checklist.js` l. 100–205; app `impostosDoItem`): `regra_pis_cofins, aliquota_pis, incidencia_pis, base_pis, valor_pis, cst_pis, aliquota_cofins, incidencia_cofins, base_cofins, valor_cofins, cst_cofins, aliquota_difal, base_difal, valor_difal, regra_icms, aliquota_icms, incidencia_icms, base_icms, valor_icms, cst_icms→cst, aliquota_icms_subtracao, incidencia_icms_subtracao, aliquota_icmsst, incidencia_icmsst, margem_icmsst, pauta_icmsst, base_icmsst, valor_icmsst, regra_ipi, cst_ipi, tipo_tributo_ipi, aliquota_ipi (ou valor_ipi)→aliq_val_ipi, regra_fcp, aliquota_fcp, base_fcp, valor_fcp, valor_recolhimento, diferimento_icms→difer`; `salvar.js`/`checklist.js` também trocam `total_liq` por `valor_total_liquido`.
- **API nova** `POST/PUT /pedidos_venda` (`controllers/vendas/pedido_venda_gravacao.js`): `IMPOSTOS_ITEM` (l. 72–82) grava em `pro_orca` só `REGRA_COFINS, ALIQ_PIS, INCIDENCIA_PIS, CST_PIS, ALIQ_COFINS, INCIDENCIA_COFINS, CST_COFINS, ALIQUOTA_DIFAL, REGRA_ICMS, ALIQ_ICMS, INCI_ICMS, BASE_ICMS, VALOR_ICMS, CST, ALIQ_SUBTR, INCID_SUBTR, ALIQ_SUBST, INCID_SUBST, MARG_SUBST, PAUTA_SUBST, REGRA_IPI, CST_IPI, TIPO_TRIBUT_IPI, ALIQ_VAL_IPI, SUBTRAI_DESCONTO_BASE_IPI, REGRA_FCP, ALIQ_FCP, DIFER, PESO`; descarta bases/valores de ST, FCP, DIFAL, PIS/COFINS e IPI (o `pro_orca` não tem essas colunas). `CABECALHO` (l. 32–60) grava `BASE_IPI, TOTAL_IPI, PIS_DEST, COFINS_DEST, BASE_ICMS_SUB, VALOR_ICMS_SUB, VALOR_ICMS_REC, BASE_FCP, VALOR_FCP, INDICADOR_PRESENCA, FRETE`; **não grava `TRANSACAO`, `CONSUMIDOR_FINAL`, base/valor de ICMS nem DIFAL** (`cad_orca` não tem `BASE_ICMS`/`VALOR_ICMS`/`VALOR_DIFAL`). `TOTAL_LIQ = bruto − desconto` (l. 301) e `TOTAL_GERAL` (l. 264) = produtos + serviços − descontos + frete + seguro + outras + IPI + ICMS ST + acréscimo. IBS/CBS do pedido (`pro_orca_ibscbs`, `ser_orca_ibscbs`) não é gravado.
- **`POST /mvto_tributo`** (`controllers/financeiro/mvto_tributo.js`): calcula só para saída de cliente e grava `mvto_tributos` casando `impostos.produtos[i]` **pela posição**; `valor_difal` gravado em `VALOR_DIFER` (diferimento); atualiza o CFOP por `produto_id` (produto repetido recebe o do primeiro); **soma** base/valor de ICMS ao que já está no faturamento (dupla contagem a cada chamada). Hoje sem chamada no front (`entry_note_helper.js` l. 1351 avisa para não chamar).
- **`financial/billings/entry_note.js`**: importa `GetImpostos`/`Impostos` (l. 5) e não usa; `m_entry_note.js` l. 100 comentado. A nota de entrada não calcula impostos pela API.
- **App** (`orcamento_form_screen.dart` l. 583–660): calcula ao gravar, mostra "Total com impostos" (IPI + ICMS ST somados), grava por `POST /pedidos_venda` com `impostos.cabecalho` (`base_ipi, total_ipi, confins_dest, pis_dest, base_icms_sub, valor_icms_sub, valor_icms_rec, base_fcp, valor_fcp`) e os impostos de cada item; se falhar, grava sem impostos e avisa.

### 4.4 Erros dos consumidores

1. **Frete total repetido em cada item** (web): `valor_frete`, `seguro` e `outras_despesas` de cada item recebem o total do cabeçalho — com N itens a base leva N × frete.
2. **Produto repetido casado por `produto_id`**: web (`find(p => p.produto_id == …)`) e app (`where(...).firstOrNull`) pegam sempre o primeiro cálculo; o segundo item do mesmo produto (outra quantidade/desconto) grava os impostos do primeiro. `mvto_tributo.js` faz o inverso (casa por posição e atualiza CFOP por produto).
3. **`aliq_val_ipi`**: `prodImp.aliquota_ipi || prodImp.valor_ipi` (web `salvar.js` l. 156, `sales_new.js` l. 1236, `checklist.js` l. 203) e `_ou(aliquota_ipi, _ou(valor_ipi, 0))` no app (l. 100): com alíquota 0 grava o **valor em R$** do IPI como alíquota.
4. Números lidos com `.replace('.', '')` (só o primeiro ponto): valores acima de 999.999,99 quebram (`impostos.js` l. 14–21, `salvar.js`).
5. `TotalGeral()` da web não soma ICMS ST (nem FCP ST), enquanto a API e o app somam: parcelas da web não fecham com o total da API quando há ST.
6. `GetImpostos(id)` no celular (`sales_mobile.js` l. 633) descarta o resultado (o modal de impostos do item abre vazio) e manda o frete total para o único item.
7. `checklist.js` manda o desconto unitário (sem × quantidade) para a gravação, enquanto a consulta de impostos usou desconto × quantidade.
8. Presença da web com valor 9 em "outros" (`app/Views/sales/budget.php` l. 731–738): o desktop grava índice 6 em `cad_orca.INDICADOR_PRESENCA`; a web gravaria 9 (índice inexistente).
9. `salvar.js`/`checklist.js` trocam `total_liq` por `valor_total_liquido` (inclui IPI + ST): no caminho antigo `/pedido` o total líquido do item fica com impostos.
10. Nenhum consumidor envia transação, presença ou frete; sem transação o CFOP volta vazio.

### 4.5 Onde fica o campo de transação (decisão do parâmetro)

Parâmetro novo por empresa em **Empresas > Parâmetros da empresa** (`principal.empresas`, ex.: `TRANSACAO_VENDA_WEB int` = `transacoes.CODIGO` da mesma filial; não há coluna parecida hoje — só `TRANSACAO_TEF` e as do Precode). Vazio → a tela mostra o campo; preenchido → campo oculto, vale o parâmetro. Gravação em `cad_orca.TRANSACAO` (já existe, `int`, hoje sempre 0 na engepad); o cálculo recebe `CODIGO` e resolve o `ID` para o IBS/CBS.

| Tela | Onde | Arquivos |
|---|---|---|
| Vendas > Orçamentos / Pedidos / OS (web) | cabeçalho, ao lado de Empresa/Cliente (antes de "Indicador de presença", `budget.php` l. 729, e "Frete", l. 773); recalcular ao trocar | `app/Views/sales/budget.php`, `m_budget.php`, `public/dist/js/pages/sales_new.js`, `sales_mobile.js`, `sales_modules/impostos.js`, `salvar.js`, `checklist.js`; API: `transacao_id: ['TRANSACAO','codigo']` em `CABECALHO` de `pedido_venda_gravacao.js` |
| Faturamento > Nota de entrada (web) | já tem `#transacao` (select2, `entry_note.js` l. 426): passar ao cálculo de entrada | `financial/billings/entry_note.js`, `entry_note_helper.js` |
| Orçamento no app | cabeçalho do formulário, junto de empresa/cliente; oculto com o parâmetro | `lib/screens/vendas/orcamentos/orcamento_form_screen.dart`, `lib/services/vendas/impostos_venda.dart` (`corpoImpostos`, `corpoPedidoVenda`) |

A lista de transações oferecida deve vir de `transacoes` da filial com `ENT_SAI='S'`, `TIPO IN ('V','O','T')` (venda/outras/transferência) e `TRIBUT='S'`, como o desktop filtra por `ENT_SAI`.

---

## Defeitos e o que fazer no Node

| # | Defeito (desktop ou consumidor) | Onde | No Node |
|---|---|---|---|
| 1 | Presença e frete trafegam como índice do combo; −1 possível | NF.pas l. 30770, 30905; regras em `uFuncoesRegrasImpostos` | Receber `indPres` (0–5, 9) e `modFrete` (0–4, 9); converter para o índice só ao consultar regras (9→6 e 9→5); recusar −1 (422) ou cair no padrão da empresa/cliente |
| 2 | Regra "consumidor final + presencial + sem frete → operação interna" escondida nas funções de regra | `uFuncoesRegrasImpostos` l. 312, 1185 | Aplicar explicitamente no cabeçalho (UF destino efetiva) e devolver no resultado |
| 3 | `REGIME_ORIG` da empresa na entrada de cliente; inversão da devolução; exceção OS 783 | l. 13407, 16355–16420 | Função única `montarCabecalho(operacao)` com a tabela 1.3; regime da origem sempre do parceiro quando ele é a origem (listar a mudança para o desktop); manter OS 783 até o fiscal confirmar |
| 4 | Transação: regras por `CODIGO`, IBS/CBS por `ID`; permuta sobrescreve o ID | l. 36208, 36304, 36309 | Receber `transacao` (CODIGO) + filial; resolver `ID` na API; para permuta, cada parte com a sua transação |
| 5 | `ENT_SAI`/`TRAN_TIPO` da transação anterior ao trocar | l. 36085 | Cabeçalho calculado do zero a cada chamada (sem estado) |
| 6 | `'SE'` (sublimite) tratado como Normal só por comparar com `'S'` | l. 13443, 16419 e outras | Tratar regime como enum S/SE/N em todas as regras |
| 7 | Frete/seguro zerados quando a modalidade não é CIF | l. 47863 | Não zerar; aceitar frete com qualquer modalidade e avisar quando modFrete ≠ 0 e frete > 0 |
| 8 | UF do endereço principal × UF de entrega | l. 30636–30700; `uImpostosPedido` l. 551 | Usar o endereço principal (como o desktop) e devolver um aviso quando o de entrega for de outra UF; decisão fiscal pendente |
| 9 | Permuta: 11 defeitos (§2) | `TotalizaTroc`, `NotaEntPerm` | Entrada como operação própria (origem = cliente), despesas próprias, totais zerados por cálculo, ST/IPI da própria troca, PIS/COFINS sem ICMS, gravar tributos da entrada |
| 10 | `suframa = 'S'`, transação 0, `'V'` fixo, presença/frete ignorados no cálculo do pedido | `uImpostosPedido.pas` l. 610–633, 1186 | Usar SUFRAMA preenchido, a transação do parâmetro/tela e o tipo dela |
| 11 | Frete total em cada item | `impostos.js` l. 17–30 | API recebe só o total do cabeçalho e rateia (proporcional a total − desconto, 2 casas, resto no último), como `TotalizaProd`; ignorar frete por item enviado pelo front antigo |
| 12 | Produto repetido casado por `produto_id` | web `salvar.js`, `sales_new.js`, `checklist.js`; app l. 142 | Resposta por `sequencia` (eco do que veio, obrigatória e única); consumidores casam por sequência |
| 13 | `aliq_val_ipi` recebendo o valor em R$ | web 3 arquivos; app l. 100 | Resposta com `aliquota_ipi` sempre preenchida (0 quando não houver) e `valor_ipi` separado; consumidores sem fallback |
| 14 | `valor_total_liquido` com impostos | `uImpostosPedido` l. 1168; `salvar.js` | Devolver `valor_total_liquido` = bruto − desconto e `valor_total_com_impostos` à parte |
| 15 | Total da web sem ICMS ST | `helper_form_sale.js` l. 748 | Devolver `total_nota` calculado na API (mesma fórmula do `TotalizaNF`) e a tela usar esse valor |
| 16 | `pro_orca`/`cad_orca` sem colunas de base/valor de ST, FCP, DIFAL, PIS/COFINS por item; transação não gravada; IBS/CBS do pedido não gravado | `pedido_venda_gravacao.js` | Gravar `TRANSACAO`, `CONSUMIDOR_FINAL`; IBS/CBS em `pro_orca_ibscbs`/`ser_orca_ibscbs`; avaliar colunas novas em `pro_orca` na revisão do banco (ou recalcular ao faturar) |
| 17 | `POST /mvto_tributo`: casamento por posição, DIFAL em `VALOR_DIFER`, soma dupla no faturamento | `controllers/financeiro/mvto_tributo.js` | Descontinuar ou reescrever sobre o serviço novo (substituir, não somar) |
| 18 | Presença 9 gravada pela web em `cad_orca` | `budget.php` l. 738 | Gravar o índice do desktop (9→6) até o banco mudar de convenção |
| 19 | Erro do `/pedido/imposto` responde `500 {}` | `controllers/vendas/pedido.js` l. 255 | 422 com a lista de problemas (produto sem dados fiscais, transação inválida) e 503 se o cálculo falhar |
| 20 | Números com `.replace('.', '')` | `impostos.js`, `salvar.js` | Consumidores usam `numeroTexto`/`DecimalToFloat` (todos os pontos) |
| 21 | `mvto_servico_ibscbs` sem FK (177 órfãos) | banco | Script na revisão do banco: órfãos → `NULL` e FK com `ON DELETE CASCADE` (avisar o desktop) |
| 22 | Teste dourado: sem marca de XML importado; base engepad sem ST/DIFAL/FCP | §3.2 | Filtro pelo CNPJ da chave; obter casos de ST/DIFAL/FCP em outra base ou no demo; separar "regra diferente" de "conta diferente" |
