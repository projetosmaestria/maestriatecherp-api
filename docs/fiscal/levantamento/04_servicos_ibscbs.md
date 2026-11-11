# 04 — Serviços, retenções, IBS/CBS e total da nota (NF.pas)

Levantamento só de leitura do desktop (`/Users/rodneyfarias/newsax`, ramo develop). Linhas referentes à cópia convertida para UTF-8/LF de:

- `Forms And Units/VENDAS/NF.pas` (58.156 linhas) — tela da nota;
- `Forms And Units/_Shared/Classes/uCalculadoraIBSCBS.pas` — `TImpostoIBSCBS`, `TItemImpostoIBSCBS`;
- `Forms And Units/_Shared/entidade/uRegraIBSCBS.pas` — busca da regra de IBS/CBS;
- `Forms And Units/_Shared/entidade/uMovimentoServicoIBSCBS.pas` / `uMovimentoProdutoIBSCBS.pas` — gravação;
- `Forms And Units/_Shared/uFuncoesRegrasImpostos.pas` — `RegraISSQN` (564), `RegraCofins` (~660);
- `Forms And Units/VENDAS/NF.dfm` — textos e estados dos controles.

Decisões aplicadas (de `00_decisoes.md`): **5** (base IBS/CBS = total − desconto − ICMS), **8** (caixas de retenção fazem o que dizem), **9** (lista de UFs da regra IBS/CBS vale; sem UF vale para todas), **10** (IBS/CBS de serviço: buscar pelo serviço; não zerar fora da NFS-e), **11** (itens das regras filtram o tipo), **12** (opção "N" nos campos de aplicação vale como geral), **3** e **7** (citadas no total da nota). Onde a decisão muda o desktop, o texto traz o comportamento atual e, em seguida, **No Node:**.

> Banco local: as colunas de `mvto_produtos_ibscbs` e `mvto_servico_ibscbs` saíram do `insert` das classes de gravação e foram conferidas depois com `SHOW CREATE TABLE` na engepad (10/11/2026): as duas tabelas têm as mesmas colunas; bases e valores `decimal(15,2)`; alíquotas, reduções, alíquotas efetivas e diferimentos `decimal(5,2)` (2 casas — o Node deve devolver as alíquotas com 2 casas para bater com o gravado); `SITUACAO_TRIBUTARIA_IBSCBS` enum de 15 CSTs (000…830) e `SITUACAO_TRIBUTARIA_REGULAR_ID` enum de 11; `CLASSIFICACAO_*` varchar(6); `DEVOLUCAO_*` enum S/N; chave estrangeira para `regra_ibscbs` (ON UPDATE CASCADE) e, no produto, para `mvto_produtos.CODIGO` (ON DELETE CASCADE) — no serviço não há chave para `mvto_servicos`.

---

## 1. Ordem de execução (tela)

```
RecalcTributos(Prod_Troc)                         NF.pas 6738
 ├─ produtos (Grid2) ... TotalizaProd             17952
 │    └─ (fim) calcularIBSCBS(false)              19062  → recalcula IBS/CBS pela regra JÁ NA GRADE
 │         TotalizaNF                             19064
 ├─ serviços (Grid3), se cbxTributos marcado      7161–7231
 │    por serviço: RegraCofins(...,'S',...) + RegraISSQN(...)
 │    TotalizaServ                                7231 → 19074
 │       ├─ (corpo só se VAL_FRETE = 0 — ver D1)
 │       ├─ TotalizaNF                            19280
 │       ├─ zera FTrib.fTotReter*_Serv, TOTAL_RETENCAO
 │       └─ calcularIBSCBSServico                 19286 → 6510
 ├─ cbxTributos desmarcado: zera regras/alíquotas de produtos e serviços, desmarca cbxIRRF/cbxCSLL (7328–7344) e TotalizaServ
 ├─ if Grid3 vazio then calcularIBSCBS (True)     7355–7356  ← só aqui o IBS/CBS de PRODUTO busca a regra
 └─ permuta (Grid6) ... TotalizaTroc
```

Outros gatilhos: `cmbMunicipioIncidenciaISSChange` (47912) → `RecalcTributos`; `cmbRespRecolhimentoISSChange` (47945) → `TotalizaServ` + `TotalizaNF`; `cbxIRRFClick` (57753) → `TotalizaServ` + `TotalizaNF`; `cbxINSSClick` (58108), `cbxCSLLClick` (57921), `cbxISSQNClick` (58101) → `edtTotal*Change` + `TotalizaNF`; `edtTotalDeducoesISSExit` (42438) → `TotalizaNF`; abas `tshIBSCBSEnter/Show` (40391/40396) → `calcularIBSCBSServico`; gravação (`btnGravarClick`, 28354) → por serviço recalcula e grava `mvto_servico_ibscbs` (32556–32578), por produto `insertImpostoIBSCBS` (24323/24340/27217/31677).

---

## 2. Serviços (Grid3)

### 2.1 Regras por serviço — `RecalcTributos` 7161–7231

Para cada linha `X` da Grid3 (com `cbxTributos` marcado):

1. `sCFOP_AUX := CodigoCFOPFatur('S', X)`.
2. **PIS/COFINS/CSLL** — `RegraCofins(..., TRAN_TIPO, Padroniz='N', ProdServ='S', COD_SERV, CFOP, cmbTransacao.Tag, ..., UF_DEST, vTOTALIZA_EM_CSLL)` (regras_cofins; para serviço filtra `APLIC_SERV` G / E com `SUBAPLIC_SERV` S=serviço ou G=grupo do serviço em `itens_regra_cofins` `PROD_SERV="S"`, mais CFOP e transação). Grava na grade: `RCOFINS_SERV`, `COFINS_SERV`, `PIS_SERV`, `CSLL_SERV` (alíquotas %), `CST_COFINS_SERV`, `CST_PIS_SERV`, justificativas, `FRETE_COFINS_SERV`, **`RETER_VALOR_SERV`** (S = o PIS/COFINS/CSLL do serviço é retido pelo tomador), `TOTALIZA_EM_CSLL`. Guarda também `temp_VAR_COFINS/PIS/CSLL` (globais, valor da **última** linha).
3. **ISSQN** — `RegraISSQN(filial, UF empresa, UF_DEST, cad_filial.REGIME_TRIBUT_SERVICO, ATIV_EMPR empresa, ATIV_EMPR_DEST, CONTRIB_DEST, consumidor final, 'V', SUFRAMA empresa, SUFRAMA dest, COD_SERV, ..., IntToStr(LOCAL_DEST))`. Grava `RISSQN_SERV`, `ALIQISSQN_SERV`, `RETERISSQN_SERV` (S/N). Só na **linha 1**: posiciona `cmbRespRecolhimentoISS` (P→PRESTADOR, T→TOMADOR), `cmbSituacaoLondrina` (TT/TP/TF/IS/NT/SI/CA) e `edtItemListaServico := ITEM_LISTA_SERVICO` (+ `LocalizaItemListaServico`).
4. `CFOP_SERV := CFOPFatur('S', X)`.

`RegraISSQN` (`uFuncoesRegrasImpostos.pas` 564): tabela `regras_issqn` (banco público), `TIPO_TRANS`, `UF_EMIT`, `REGIME_EMIT` (recebe o **regime de serviço** da empresa, `cad_filial.REGIME_TRIBUT_SERVICO`), `SUFR_EMIT`, `ATIV_EMIT`, `UF_DEST`, `CONTRIB`, `CONSUM_FINAL`, `SUFR_DEST`, `ATIV_DEST` com `"*"`; `APLIC_SERV = "G"` ou `"E"` com `itens_regra_issqn` `TIPO="S"` (serviço) **ou** `TIPO="F"` (filial); `APLICACAO_CIDADE = "GERAL"` ou `"ESPECIFICA"` com `cidades_regra_issqn.CODIGO_IBGE = LOCAL_DEST`. Ordem: `PRIOR_SERV` (E antes de G), `SUBPRIOR_SERV`, `TIPO_TRANS desc`, … `APLICACAO_CIDADE desc`, `LIMIT 1`. Devolve `ALIQ_ISSQN`, `RETER_ISSQN`, `RESP_RETENCAO_ISS`, `ITEM_LISTA_SERVICO`, `TRIBUTACAO_MUNICIPIO_ID`, `SITUACAO_ISS_LONDRINA`. Sem regra: alíquota 0, reter N, responsável P, item 0, situação TP.

Observações:
- O tipo da transação é sempre `'V'` na chamada (também em nota de entrada/compra). **No Node:** passar o tipo real da transação (`TRAN_TIPO`); regra cadastrada com `*` continua valendo.
- `cbxTributos` desmarcado (7328–7344): zera regras/alíquotas de PIS/COFINS/CSLL do serviço, CST 99, desmarca `cbxIRRF`/`cbxCSLL`; o ISS **não** é zerado (a alíquota de ISS da grade continua).

### 2.2 Totais e ISS — `TotalizaServ` 19074–19287

Fórmulas por linha (`TOT_SERV` = total bruto da linha, `VDESC_SERV` = desconto):

| Grandeza | Fórmula (desktop) |
|---|---|
| Total bruto serviços (`edtTotBrutoServ`) | Σ `TOT_SERV` das linhas com `APROV_SERV` = A, ou C/G/D com a transação mandando custear cortesia/garantia/repasse (`TRAN_CUSTO_*_SERV = 'S'`) |
| Desconto serviços (`edtTotDescServ`) | Σ `VDESC_SERV` das mesmas linhas |
| Base PIS/COFINS/CSLL da linha | `TOT_SERV − VDESC_SERV` |
| PIS/COFINS/CSLL da linha | `RoundDec(base × alíq / 100, 2)` cada um |
| Só se `edtTotBrutoServ ≥ VALOR_MINIMO_RETENCAO` (da regra de COFINS da linha) | soma em `VALOR_PIS_SERV`, `VALOR_COFINS_SERV`, `VALOR_CSLL_SERV`; se `RETER_VALOR_SERV = 'S'`, soma também em `FTrib.fTotReterPis/Cofins/Csll_Serv` |
| Percentual de serviço (`REDUCAO_SERVICO_SERV`) | se 0 e saída com `LOCAL_DEST > 0`: lê `cidades_cliente.PERC_SERVICO/PERC_MATERIAL` (cliente × IBGE do destino) e grava na grade; se `cmbMunicipioIncidenciaISS` visível e informado (`Tag > 0`): zera os dois |
| Base ISS da linha | `TOT_SERV − VDESC_SERV`; se percentual > 0: `base × percentual / 100` (é o **percentual que forma a base**, não redução) |
| ISS da linha | `RoundDec(baseISS × ALIQISSQN / 100, 2)` |
| ISS total (`edtTotalISSQN`) | Σ ISS das linhas |
| ISS retido (`edtTotalISSQNReter`) | Σ ISS das linhas com `RETERISSQN_SERV = 'S'` |
| Base ISS (`edtBaseISSQN`) | Σ base ISS das linhas cuja alíquota "> '0'" (comparação de **texto**, ver D4) |
| IRRF (`edtTotalIRRF`) | se `REGIME_ORIG = 'N'` e `FIS_JUR_DEST = 'J'` e **cbxIRRF desmarcado**: `RoundDec((bruto − desc) × parametros.IRRF / 100, 2)` |
| INSS (`edtTotalINSS`) | se `cbxINSS.Enabled`: `RoundDec((bruto − desc) [× percentual/100 da última linha] × parametros.INSS / 100, 2)` |
| CSLL total (`edtTotalCSLL`) | `VALOR_CSLL_SERV` |
| Dedução ISS (`edtTotalDeducoesISSExit` 42438) | `edtBaseISSQN := fBaseISSQN − deduções`; `edtTotalISSQN := base × AliqISSDeducao / 100` (sem arredondar; alíquota da última linha); `edtTotalISSQNReter := edtTotalISSQN` |

Valor mínimo de retenção (fim do laço, 19242–19261): se `TOTAL_RETENCAO` (= PIS + COFINS + CSLL dos serviços) `< VALOR_MINIMO_RETENCAO` (da **última** regra lida), zera em **todas** as linhas a regra de COFINS, as alíquotas de PIS/COFINS/CSLL e os CSTs, e zera os totais e retenções; senão chama `MantenImposto` (43534), que grava em **todas** as linhas as alíquotas `temp_VAR_*` (da última linha). `ZeraImpostoServico` (3186) faz o mesmo que o ramo "zera" e não é chamada em lugar nenhum.

Município de incidência (`cmbMunicipioIncidenciaISSChange` 47912): converte o nome em IBGE (ACBrIBGE ou `CAD.CodigoMunIBGE`), grava em `cmbMunicipioIncidenciaISS.Tag`, **substitui `LOCAL_DEST` e `iCodIBGE`** pelo município, escreve o nome em `mkeDADOSAdic3` e chama `RecalcTributos`. Vai para `cad_nf.COD_IBGE_MUNICIPIO_CREDOR_ISS`.

Responsável pelo recolhimento (`cmbRespRecolhimentoISSChange` 47945): PRESTADOR → todas as linhas `RETERISSQN_SERV = 'N'`, `RISSQN_SERV = '0'`, zera `edtTotalISSQNReter`/`edtBaseISSQN`; TOMADOR → `RETERISSQN_SERV = 'S'`, `RISSQN_SERV = '0'`. Vai para `cad_nf.RESP_RETENCAO_ISS` (P/T).

Situação de Londrina (`cmbSituacaoLondrina`): habilitada só quando a empresa é de Londrina (IBGE 4113700, 23467), no lugar do responsável; códigos TT/TP/TF/IS/NT/SI/CA (30589) gravados em `cad_nf.SITUACAO_ISS_LONDRINA`. **Não entra em cálculo** — só NFS-e.

Item da lista de serviço / NBS (`edtItemListaServico`, `edtItemListaServicoNBS`, `cbTRIBUTACAO_MUNICIPIO`): um só por nota (cabeçalho), vindo da regra de ISS da linha 1; só NFS-e e, hoje, chave da busca do IBS/CBS de serviço (ver 3.4).

**No Node (serviços/ISS):**
- Calcular por linha, sempre (independente do frete): base = `total − desconto`; base ISS = base × (percentual de serviço / 100, se > 0); ISS = round2(baseISS × alíq / 100); ISS retido da linha = ISS se a linha (regra ou responsável TOMADOR) reter.
- Percentual de serviço: o informado na linha; se vazio, `cidades_cliente` (cliente × município de incidência ou do destino); município de incidência informado **não** apaga o percentual (ver D7 — confirmar com o fiscal; até lá manter como o desktop: zera).
- Base ISS total = Σ bases das linhas com alíquota > 0 (número, não texto).
- Dedução: por nota, distribuída proporcionalmente às bases das linhas com ISS (ou aceita por linha); ISS = round2((base − dedução) × alíq / 100) por linha; **ISS retido só das linhas retidas** e a dedução sobrevive a qualquer recálculo.
- Município de incidência: campo próprio (`municipio_incidencia_iss`), usado na regra de ISS (`cidades_regra_issqn`) e no percentual de serviço; não sobrescrever o município de destino usado pelo IBS/CBS e pelas outras regras.
- Responsável: `PRESTADOR`/`TOMADOR` aplicado depois da regra e respeitado em todo recálculo (o desktop perde a escolha no próximo `RecalcTributos`).
- Alíquotas de PIS/COFINS/CSLL **por linha** (sem `MantenImposto`); valor mínimo de retenção ver 2.3.

### 2.3 Retenções — como está e como deve funcionar (decisão 8)

Controles (todos com a dica "Marque aqui para Subtrair este valor do Total do Faturamento e das Parcelas", `NF.dfm`):

| Caixa | Gravada em `cad_nf` | Variável que o total usa |
|---|---|---|
| `cbxISSQN` "Total ISS" (desabilitada no dfm) | `SUBTR_ISSQN` | nenhuma — o total sempre subtrai `edtTotalISSQNReter` |
| `cbxINSS` | `SUBTR_INSS` | `VALOR_INSS_NF := edtTotalINSS` se marcada, senão 0 (`edtTotalINSSChange` 45164) |
| `cbxIRRF` | `SUBTR_IRRF` | `cbxIRRFClick` 57753: marcar move o valor de `edtTotalIRRF` para `VALOR_IRRF_NF` e zera o campo; desmarcar devolve |
| `cbxCSLL` | `SUBTR_CSLL` | `VALOR_CSLL_NF := edtTotalCSLL` se marcada (`edtTotalCSLLChange` 42427) |
| `cbReterIRRF` (invisível) | — | `cbReterIRRFClick` 58045 |

Ao importar pedido, `cbxIRRF`/`cbxINSS` vêm de `cad_orca.SUBTR_IRRF/SUBTR_INSS` (14155).

Comportamento real (somando `TotalizaServ` + `TotalizaNF`):
- **IRRF invertido**: o IRRF só é calculado com a caixa **desmarcada** (19237); com ela marcada, `TotalizaServ` zera `edtTotalIRRF` e não recalcula, e a nota grava `IRRF = 0` com `SUBTR_IRRF = 'S'`. Desmarcada, o IRRF é subtraído do total quando `TRAN_SERVICOS = 'S'`. Ou seja: marcada = não subtrai (e perde o valor); desmarcada = subtrai.
- **CSLL**: entra duas vezes no bloco final (`VALOR_CSLL_SERV + VALOR_CSLL_NF`) quando a caixa está marcada; e, como `edtTotalCSLL > 0` sempre que há alíquota, o bloco final quase sempre roda.
- **PIS/COFINS/CSLL de serviço**: no bloco final (19434–19444) são subtraídos **inteiros** (`VALOR_*_SERV`, não só os retidos por `RETER_VALOR_SERV`), independentemente de caixa.
- **ISS**: subtrai `edtTotalISSQNReter` sempre (vem da regra/responsável); a caixa não age.
- **INSS**: calculado se `cbxINSS.Enabled` (nunca alterado no código), subtraído só se marcada — é a única que faz o que diz.
- Valor mínimo: compara `edtTotBrutoServ` (bruto) com o mínimo da regra de cada linha para somar, e depois compara a **soma dos tributos** com o mínimo da última regra para zerar — e zera as **alíquotas e CST** (o tributo próprio some da nota, não só a retenção).

**No Node — como deve funcionar:**
1. Calcular sempre, por linha, PIS/COFINS/CSLL do serviço (próprios, com CST da regra) e, por nota, IRRF e INSS:
   - IRRF = round2((bruto − desconto dos serviços) × `parametros.IRRF` / 100) quando a empresa é do regime normal (`REGIME_ORIG = 'N'`) e o tomador é PJ; senão 0.
   - INSS = round2((bruto − desconto) × percentual de serviço/100 (se houver; por linha, não da última) × `parametros.INSS` / 100).
   - CSLL = Σ CSLL das linhas.
2. Valor retido de PIS/COFINS/CSLL = Σ das linhas com `RETER_VALOR` = S, **só se** o total retido (PIS + COFINS + CSLL retidos) ≥ `VALOR_MINIMO_RETENCAO` da regra (usar o maior mínimo entre as regras das linhas retidas, ou o da regra se for única); abaixo do mínimo, a retenção é 0 e **os tributos próprios e CSTs continuam**.
3. Cada caixa decide só se o valor **sai do total da nota e das parcelas**, nunca se é calculado nem se é gravado:
   - `subtrair_iss` — padrão = responsável TOMADOR / regra com reter S; subtrai o ISS retido.
   - `subtrair_inss`, `subtrair_irrf`, `subtrair_csll` — subtraem INSS, IRRF e CSLL (o CSLL subtraído é o retido do item 2, ou o total se a caixa estiver marcada e nenhuma linha tiver `RETER_VALOR`? → **decidir**; proposta: a caixa CSLL subtrai o CSLL retido; sem linha retida, subtrai o CSLL total).
   - PIS/COFINS retidos (linhas com `RETER_VALOR = S`) sempre subtraem, como hoje para produtos (OS 757_2).
4. Gravar os valores calculados em `cad_nf` (`IRRF`, `INSS`, `CSLL_DEST`, `ISSQN_RETIDO`, `PIS_SUBTR/COFINS_SUBTR/CSLL_SUBTR`) e as caixas em `SUBTR_*` com o significado "subtraído do total". O valor nunca vai a 0 por causa da caixa.
5. Retenções valem só com `cbxTributos` marcado (sem tributos: IRRF/INSS/CSLL = 0, como o `else` de 19393).

---

## 3. IBS/CBS

### 3.1 Entradas por item

| Origem | Produto — `calcularIBSCBS` 6383 | Serviço — `calcularIBSCBSServico` 6510 |
|---|---|---|
| Item | índice da linha | sequência na lista |
| Chave da regra | `ProdutoID = COD_PROD` | `ServicoID = edtItemListaServico` (**item da lista de serviço do cabeçalho**, não o serviço) |
| Base | `TOT_PROD − VDESC_PROD − VALOR_ICMS_PRODUTO` (decisão 5) | `(QTDE × UNIT − VDESC) − (QTDE × UNIT − VDESC) × ALIQISSQN/100` (tira o ISS calculado sem percentual de serviço) |
| Tributo devolvido | `VALOR_DEVOLUCAO_IBS_ESTADUAL/MUNICIPAL/CBS_PRODUTO` da grade | não informado |

Cabeçalho (`TImpostoIBSCBS`): `UFOrigem = UF_ORIG`, `UFDestino = UF_DEST`, `RegimeOrigem = REGIME_ORIG`, `TipoEmpresaOrigem/Destino = ATIV_EMPR_*`, `ContribuinteDestino = CONTRIB_DEST`, `ConsumidorFinalDestino = cmbConsumoFinal.Text[1]`, `RegimeDestino = REGIME_DEST`, `TipoTransacao = TRAN_TIPO`, `SUFRAMAOrigem/Destino`, `LocalidadeDestino = LOCAL_DEST` (vira o município de incidência do ISS, se informado), `TransacaoID = TRANSACAO_ID` (`transacoes.ID`), `EmpresaID`, `IndicadorPresenca = cmPresenca.ItemIndex`, `ModalidadeFrete = cmbModalidFrete.ItemIndex`, `ClienteID = edtCodCliFor` só na saída (0 na entrada).

Índices dos combos (`NF.dfm`): presença índice 0–5 = códigos 0–5, índice 6 = código 9; modalidade índice 0–4 = códigos 0–4, índice 5 = 9 (sem frete). **No Node:** receber os códigos da NF-e e usá-los direto.

### 3.2 Busca da regra — `uRegraIBSCBS.pas`

`CreateBuscaRegra` (346, produto), tabela `regra_ibscbs` (principal), `DOCUMENTO_FISCAL = "NFE"`:
- UF de destino: se consumidor final **e** presença = 1 **e** modalidade = sem frete (índice 5 / código 9) → usa a UF de origem.
- `ORIGEM_CST = "*"` ou `LIKE '%<origem>;%'` (origem do produto); `TIPO_TRANSACAO in ("*", tipo)`; `EMPRESA_ID in (0, empresa)`.
- Dois ramos: `INVERTER_DESTINATARIO_EMITENTE = "N"` (emitente = empresa; inclui `CONSUMIDOR_FINAL`) ou `"S"` (emitente/destinatário trocados; **sem** `CONSUMIDOR_FINAL`). Em ambos, UF por `itens_regra_ibscbs_uf.UF_DESTINATARIO in ("*", UF)` — regra **sem** linha em `itens_regra_ibscbs_uf` nunca é encontrada.
- `APLICACAO_LOCAL` G / E (`itens_regra_ibscbs` TIPO L = IBGE destino); `APLICACAO_TRANSACAO` G / E (TIPO T = transação); `APLICACAO_PRODUTO` G / C (grupo, subgrupo, marca, classificação fiscal, `TIPO_PRODUTO` posicional) / E com `SUBAPLICACAO_PRODUTO` P (produto), C (classificação), N (CEST), G (grupo) — **sem filtro de TIPO** em `itens_regra_ibscbs`; `APLICACAO_ATIVIDADE` G / E (CNAE do cliente em `cli_ativ`).
- Ordem: transação, produto, subaplicação, local, atividade, depois especificidade dos campos; `LIMIT 1`. Sem regra → `Create(0)` (tudo zero).

`CreateBuscaRegraServico` (541): igual, sem origem/CST e sem troca de UF; serviço por `APLICACAO_SERVICO = "G"` **ou** `SUBAPLICACAO_SERVICO in (S, I, B)` comparando `itens_regra_ibscbs.ITEM_ID` com o **mesmo** `ServicoID` nos três casos (S = serviço, I = item da lista, B = NBS deveriam ser chaves diferentes), sem filtro de `TIPO` e sem exigir `APLICACAO_SERVICO = "E"`; o `CASE` usa `"s"` minúsculo.

`CreateBuscaRegraCTe` (508): só para CT-e (fora do escopo da nota).

**No Node:** regra com lista de UFs vale para as UFs da lista; regra sem UF vale para todas (decisão 9); `itens_regra_ibscbs` sempre filtrado pelo `TIPO` do item (decisão 11; conferir no banco os valores de TIPO usados para produto, classificação, CEST, grupo, serviço, item da lista e NBS); campo de aplicação "N" = geral (decisão 12); serviço buscado pelo **código do serviço** (S), pelo item da lista do serviço (I) e pelo NBS do serviço (B), cada um com a sua chave (decisão 10); manter as prioridades e a troca de UF do consumidor final presencial sem frete.

### 3.3 Cálculo do item — `TItemImpostoIBSCBS.calcular` (calc 483–535)

Com `R` = regra, `B` = base (para cada um de IBS estadual, IBS municipal e CBS):

```
se R.SituacaoTributaria.REGIME_TRIBUTACAO = 'NENHUM' → B := 0      (situacao_tributaria_ibscbs)
alíq_efetiva   = alíq − alíq × redução/100
valor_cheio    = B × alíq_efetiva/100
valor_diferido = valor_cheio × diferimento/100
valor          = valor_cheio − valor_diferido
se devolução (flag da regra) → valor := valor − valor_tributo_devolvido (do item)
regular        = B × alíq_regular/100        (sem redução, sem diferimento; CST/cClassTrib "regular" da regra)
```

- Tipos: tudo `Currency` (4 casas; a conversão de ponto flutuante arredonda pelo FPU). Não há arredondamento a 2 casas na classe.
- Produto: o resultado vai à grade com `FormatFloat('#,##0.00')` (inclusive alíquotas e reduções) e a gravação lê da grade → valores **e alíquotas** ficam com 2 casas por item. Serviço: grava direto do objeto (4 casas; o banco arredonda conforme o tipo da coluna).
- `regraIBSCBSToGrid` (8465), usado por `calcularIBSCBS(false)` no fim de `TotalizaProd`: recalcula com a regra montada a partir da grade (`gridIBSCBSToRegra` 51530) e base nova; ou seja, alterações manuais da grade (menu "Alterar IBS/CBS") sobrevivem ao recálculo de produtos.
- Totais do objeto (`totalizar` 416): somas simples dos valores dos itens; a tela não usa — totaliza pela grade.

**No Node:** mesma fórmula; alíquotas com 4 casas (como o XML, `pIBSUF`/`pIBSMun`/`pCBS`); por item, arredondar a 2 casas (meio para cima) o valor cheio, o diferido, o valor final e o regular; total = soma dos itens arredondados. Base com 2 casas. Regime NENHUM → base 0 e valores 0, mas CST/cClassTrib continuam no item. Devolução: só desconta com a flag da regra e o valor devolvido informado no item (devolução referenciada); nunca negativo? → o desktop deixa ficar negativo; **No Node:** limitar a 0 e avisar.

### 3.4 Serviços — fluxo atual

`calcularIBSCBSServico` (6510):
1. Se não há serviço → `totalizaIBSCBSServico` (zera os campos de total) e sai.
2. **Limpa `FImpostoIBSCBS.listaItens`** (o mesmo objeto dos produtos).
3. Um item por linha da Grid3 com `ServicoID = edtItemListaServico` e base `bruto − bruto × alíqISS/100`.
4. `Calcular`; com `ARecalcular = True` (padrão) → `totalizaIBSCBSServico`; com `False` (menu `popIBSCBSServico`) abre o cadastro da regra com os valores do 1º item para edição — o que o usuário altera **não volta** para os itens (só retotaliza).
5. Nada é gravado na Grid3: o IBS/CBS de serviço só existe no objeto e nos totais da aba.

`totalizaIBSCBSServico` (6624): zera os 16 campos da aba IBS/CBS e soma os itens do objeto (base igual para IBS estadual, municipal, CBS e regular); o **CBS regular soma `ValorCBS`** em vez de `ValorCbsRegular`.

Gravação (`btnGravarClick` 32556–32578), por serviço: limpa a lista de novo, cria um item (mesma base e `ServicoID` do cabeçalho), `Calcular`, grava `mvto_servico_ibscbs` via `TMovimentoServicoIBSCBS.itemImpostoIBSCBSToMovimentoServicoIBSCBS` + `salvar`. Edições manuais não existem para serviço.

Importação de NFS-e (XML, ~4750–5082): cria um único item com os valores e alíquotas do XML (`gIBSCBS`) e totaliza.

Interação com produtos (nota com produtos e serviços):
- `RecalcTributos` só busca a regra de IBS/CBS de produto quando **não há serviço** (7355); com serviço, os produtos ficam com a regra que já estava na grade (zero para itens novos).
- `TotalizaServ` (chamado depois de `TotalizaProd`) termina em `calcularIBSCBSServico`, que limpa a lista e **sobrescreve os totais da aba** só com os serviços; os totais de produtos somem da tela (a gravação dos produtos usa a grade e não é afetada).

**No Node (decisão 10):**
- Cada linha de serviço tem o seu IBS/CBS, calculado por regra buscada pelo **serviço** (código, item da lista e NBS do próprio serviço), em qualquer documento (NF-e conjugada, NFS-e, pedido) — não só na NFS-e, e sem apagar o dos produtos.
- Base do serviço: `total − desconto − ISS da linha` (o ISS calculado em 2.2, já com percentual de serviço e dedução), simétrico à decisão 5 (total − desconto − ICMS). Confirmar com o fiscal; o desktop usa `alíq × bruto`.
- Itens de produto e de serviço em listas separadas; totais IBS/CBS da nota = produtos + serviços (e por grupo, se a resposta precisar).
- Totais regulares com os valores regulares.
- Edição manual do IBS/CBS de serviço (se houver no web) vale para o item e é gravada.
- Gravar `mvto_servico_ibscbs` por `mvto_servicos.CODIGO` com o resultado do mesmo cálculo da tela (não recalcular com outra chave na gravação).

### 3.5 Tabelas gravadas

`mvto_produtos_ibscbs` (`uMovimentoProdutoIBSCBS.pas` ~409, chamado por `insertImpostoIBSCBS` 5168 com valores da Grid2) e `mvto_servico_ibscbs` (`uMovimentoServicoIBSCBS.pas` 401) têm as mesmas colunas, mudando só a chave:

| Coluna | Conteúdo |
|---|---|
| `MOVIMENTO_PRODUTO_ID` / `MOVIMENTO_SERVICO_ID` | `mvto_produtos.CODIGO` / `mvto_servicos.CODIGO` |
| `REGRA_IBSCBS_ID` | regra usada (0 = sem regra) |
| `SITUACAO_TRIBUTARIA_IBSCBS`, `CLASSIFICACAO_TRIBUTARIA_IBSCBS` | CST e código da classificação (cClassTrib) |
| `VALOR_BASE_CALCULO` | base |
| `ALIQUOTA_IBS_ESTADUAL`, `ALIQUOTA_IBS_MUNICIPAL`, `ALIQUOTA_CBS` | alíquotas cheias |
| `REDUCAO_ALIQUOTA_*` | % de redução |
| `ALIQUOTA_EFETIVA_*` | alíquotas efetivas |
| `DIFERIMENTO_*` | % de diferimento |
| `DEVOLUCAO_*` | flags S/N |
| `VALOR_IBS_ESTADUAL`, `VALOR_IBS_MUNICIPAL`, `VALOR_CBS` | valores devidos |
| `VALOR_DIFERIMENTO_*` | valores diferidos |
| `VALOR_DEVOLUCAO_*` | tributo devolvido (serviço: sempre 0) |
| `SITUACAO_TRIBUTARIA_REGULAR_ID`, `CLASSIFICACAO_TRIBUT_REGULAR_ID` | CST/classificação da tributação regular (no produto grava o **código** da classificação no campo "ID") |
| `ALIQUOTA_*_REGULAR`, `VALOR_*_REGULAR` | tributação regular |

Leitura: `uNFSeX.pas` (165, 1503, 2143, 2841) e `usysnfAPI.pas` (446, 1130) usam `mvto_servico_ibscbs` para montar a NFS-e (grupo IBSCBS só quando CST e classificação estão preenchidos; diferimentos; percentual aproximado de tributos).

Totais da aba IBS/CBS (`edit*IBS*`, `edit*CBS*`) não são gravados em `cad_nf` e **não entram no total da nota**.

---

## 4. `TotalizaNF` — total da nota (19289–19480)

Ordem:

1. Frete: `VAL_FRETE := edtValFrete` se `VAL_FRETE = 0` e o campo > 0, ou se o campo for maior.
2. Se a transação não é H/L (ou L com produtos) — zera e preenche os totais de produtos:
   - CSOSN 101/201 com crédito (`FTrib.fTotValorCredIcms > 0`): `BASE_PRODUTOS −= fTotBaseCredIcms`, `VALOR_ICMS −= fTotValorCredIcms` (nas globais; ver D12) e texto de crédito em `mkeDadosAdic5`.
   - `edtBsCalcICMS = BASE_PRODUTOS`, `edtTotalDIFAL = TOTAL_DIFAL`, `edtTotalICMS = VALOR_ICMS`, desoneração (`edtTotalICMSDesoneracao` só se > 0), ST (`RoundDec(VALOR_SUBST, 2)`), ICMS recolhido.
   - `edtTotalCOFINS = VALOR_COFINS_PROD + VALOR_COFINS_SERV` (ou `ValorIncidenciaCOFINS`); idem PIS.
   - com `cbxTributos` desmarcado: só zera `edtTotalIRRF`.
3. FCP-ST no total só se o grupo for "FCP/ST" e algum item tiver `SOMAR_TOTAL_FCP_PRODUTO`.
4. Total:
   - **Lei 400** (só olha a linha 1, `LEI400IPI_PROD = 'S'`): `ST + ICMS recolhido + outras + seguro + frete − desoneração + (serv − desc serv) + (prod − desc prod) − (ISS retido + VALOR_INSS_NF + VALOR_IRRF_NF + VALOR_CSLL_NF)` — sem IPI e sem FCP-ST.
   - **Normal**: `IPI + IPI devolvido + ST + FCP-ST + ICMS recolhido + outras + seguro + frete − desoneração + (serv − desc serv) + (prod − desc prod) − (ISS retido + VALOR_INSS_NF + VALOR_IRRF_NF + VALOR_CSLL_NF)`; se `TRAN_SERVICOS = 'S'`: `− edtTotalIRRF`.
5. PIS/COFINS retidos de produtos (OS 757_2): se 0 < retidos ≤ total → `total −= retidos + desoneração` (desoneração subtraída **de novo**).
6. PIS/COFINS/CSLL retidos de serviço: se 0 < retidos ≤ total e `edtTotalIRRF = 0` → `total −= retidos`.
7. Se `edtTotalIRRF > 0` ou `cbxIRRF` marcada, ou `edtTotalCSLL > 0` ou `cbxCSLL` marcada → **recalcula do zero**: fórmula normal **sem** desoneração e sem `VALOR_IRRF_NF`, subtraindo `ISS retido + VALOR_INSS_NF + VALOR_COFINS_SERV + VALOR_PIS_SERV + VALOR_CSLL_SERV + VALOR_CSLL_NF`; se `TRAN_SERVICOS = 'S'`: `− edtTotalIRRF`. Descarta os passos 4–6 (inclusive retenções de produtos e a fórmula da Lei 400).
8. `ckbReterValorDesoneracao` visível e desmarcada → `+ desoneração`.
9. `+ TOTAL_PIS_SOMAR_FATURAMENTO + TOTAL_COFINS_SOMAR_FATURAMENTO`.
10. Entrada de importação (`UF_ORIG = 'EX'`) com as duas flags de importação na linha 1 → total = base de ICMS.
11. Permuta (`TRAN_PERM = 'S'`): total das entradas = `IPI + ST + seguro + outras + frete troca + (prod − desc) − (INSS troca + IRRF troca)`, menos PIS/COFINS retidos de troca; crédito = entradas − total, se positivo.
12. `GeraParcelas` se a transação gera financeiro e o total > 0.

A importação de XML de NF3-e (`ImportaNF3e`, 3902; total em 4676–4679) usa uma fórmula própria parecida com a "normal" do passo 4.

**No Node — total da nota (uma fórmula só, por componentes):**

```
mercadorias   = Σ (total − desconto) dos produtos
servicos      = Σ (total − desconto) dos serviços considerados (aprovados / cortesia… conforme a transação)
acrescimos    = IPI (decisão 3: sempre, inclusive Lei 400) + IPI devolvido + ST + FCP-ST (se a regra do item manda somar)
                + ICMS recolhido + outras despesas + seguro + frete
                + PIS/COFINS "somar ao faturamento"
desoneracao   = Σ desoneração dos itens que a têm (decisão 7); subtrai se "reter valor" (padrão sim)
retencoes     = ISS retido (se subtrair_iss) + INSS (se subtrair_inss) + IRRF (se subtrair_irrf)
                + CSLL retido/total (se subtrair_csll, ver 2.3) + PIS/COFINS retidos (produtos e serviços, RETER_VALOR = S)
total_nota    = mercadorias + servicos + acrescimos − desoneracao − retencoes
importação com "total = base ICMS" → total_nota = base ICMS (como hoje)
```

Cada parcela sai do `total_nota`. Devolver na resposta cada componente separado (para a tela mostrar e para conferir com o desktop). Aduaneiras e IOF fora (decisão 13). IBS/CBS não entram no total (informativo em 2026; rever quando passar a compor o preço).

---

## 5. Defeitos e o que fazer no Node

| # | Onde | Defeito no desktop | No Node |
|---|---|---|---|
| D1 | `TotalizaServ` 19084 | `if (VAL_FRETE = 0) then` sem bloco: o corpo inteiro (totais, PIS/COFINS/CSLL, ISS, IRRF, INSS) só roda **sem frete**; com frete, os totais de serviço ficam velhos | Calcular sempre, independente do frete |
| D2 | `TotalizaServ` 19077–19078 | `VALOR_ISSQN`, `VALOR_ISSQN_RETER`, `BASE_SERVICOS` (locais) não são zerados antes de somar | Acumuladores começam em 0 |
| D3 | `TotalizaServ` | `VALOR_MINIMO_RETENCAO`, `TOTAL_RETENCAO`, `fPercServico`, `ALIQ_ISSQN` (dedução) são globais/da última linha | Tudo por linha; mínimo de retenção pela regra das linhas retidas |
| D4 | 19224 | `Grid3.Cells[ALIQISSQN_SERV] > '0'` compara texto (`'0,00' > '0'` é verdadeiro) → base de ISS soma linhas sem ISS | Comparar número (`aliquota > 0`) |
| D5 | 19242–19261, `MantenImposto` 43534, `ZeraImpostoServico` 3186 | Abaixo do mínimo zera alíquotas e CST de PIS/COFINS/CSLL de **todas** as linhas (some o tributo próprio); acima, `MantenImposto` copia as alíquotas da última linha para todas; `ZeraImpostoServico`/`MantenImposto` testam a linha 1 em vez da `X`; `ZeraImpostoServico` não é usada | Alíquotas e CST por linha, nunca copiados; o mínimo só zera a **retenção** |
| D6 | `TotalizaServ` 19216 vs 19112 | Tributos e ISS calculados em todas as linhas, mas o total só soma as aprovadas/custeadas (cortesia/garantia/repasse) | Mesmo filtro de linhas para total, tributos e ISS |
| D7 | 19212–19217 | Município de incidência informado zera o percentual de serviço do cliente (`cidades_cliente`) | Manter como o desktop até o fiscal confirmar; registrar como pergunta |
| D8 | `edtTotalDeducoesISSExit` 42438 | Dedução: sem arredondar, alíquota da última linha, ISS retido = ISS total mesmo sem retenção, e perdida no próximo `TotalizaServ` | Ver 2.2 (proporcional, por linha, persistente) |
| D9 | `cmbRespRecolhimentoISSChange` 47945; `RecalcTributos` 7189 | A escolha PRESTADOR/TOMADOR é desfeita pelo próximo recálculo (a regra regrava `RETERISSQN_SERV`) | Responsável informado prevalece sobre a regra |
| D10 | `cmbMunicipioIncidenciaISSChange` 47927 | Sobrescreve `LOCAL_DEST` (destino de todas as regras, inclusive IBS/CBS e CFOP) | Campo próprio, só para ISS e percentual de serviço |
| D11 | `RegraISSQN` chamada em 7169 | Tipo de transação fixo `'V'` | Tipo real da transação |
| D12 | `TotalizaNF` 19321–19325 | Crédito do Simples (CSOSN 101/201) subtraído das globais `BASE_PRODUTOS`/`VALOR_ICMS` a **cada** chamada de `TotalizaNF` (acumula se `TotalizaProd` não rodar antes) | Calcular uma vez, a partir dos itens |
| D13 | `TotalizaServ` 19238; `cbxIRRFClick` 57753 | IRRF calculado só com a caixa desmarcada; marcada zera e grava 0 | Decisão 8 — ver 2.3 |
| D14 | `TotalizaNF` 19434–19444 | Bloco IRRF/CSLL refaz o total: subtrai PIS/COFINS/CSLL de serviço **inteiros** (não só retidos), CSLL em dobro (`VALOR_CSLL_SERV + VALOR_CSLL_NF`), descarta desoneração, retenções de produtos e a fórmula Lei 400 | Fórmula única da seção 4 |
| D15 | `TotalizaNF` 19422 | Retidos de produtos (OS 757_2) subtraem a desoneração uma segunda vez | Desoneração uma vez só |
| D16 | `TotalizaNF` 19428; `TotalizaServ` 19281–19284 | Retenções de serviço (`fTotReter*_Serv`) zeradas logo depois do `TotalizaNF` do serviço: um `TotalizaNF` chamado depois (produto, campos) deixa de subtraí-las | Retenções calculadas junto com o total, sem estado entre chamadas |
| D17 | `TotalizaNF` 19403 | Lei 400 decidida pela linha 1 e sem IPI/FCP-ST no total | Decisão 3: IPI cheio no total; Lei 400 por item |
| D18 | `cbxISSQN` (dfm, desabilitada) | Caixa sem efeito; o ISS retido sempre sai do total | `subtrair_iss` com padrão pelo responsável/regra |
| D19 | `TotalizaServ` 19270 | INSS depende de `cbxINSS.Enabled` (nunca mudado no código) e usa o percentual de serviço da última linha | INSS por linha com o percentual da linha |
| D20 | `calcularIBSCBSServico` 6542; gravação 32561 | Regra de IBS/CBS de serviço buscada pelo item da lista de serviço do cabeçalho (`edtItemListaServico`), não pelo serviço | Decisão 10 — buscar pelo serviço |
| D21 | `CreateBuscaRegraServico` (regra 541) | Subaplicações S/I/B comparam a mesma chave; sem filtro de `TIPO`; não exige `APLICACAO_SERVICO = "E"`; `CASE "s"` minúsculo | Chave própria por subaplicação, filtro de TIPO (decisão 11) |
| D22 | `CreateBuscaRegra`/`…Servico` | Regra sem linha em `itens_regra_ibscbs_uf` nunca é encontrada | Decisão 9 — sem UF vale para todas |
| D23 | `CreateBuscaRegra` 426–440 (regra) | Ramo invertido não filtra `CONSUMIDOR_FINAL` | Filtrar consumidor final também no ramo invertido |
| D24 | `calcularIBSCBSServico` 6525; `RecalcTributos` 7355 | Lista única de itens: o serviço apaga os itens de produto; com serviço na nota, o IBS/CBS de produto não busca regra e os totais da aba mostram só serviços | Decisão 10 — listas separadas, totais somados, nada zerado |
| D25 | `totalizaIBSCBSServico` 6671 | CBS regular soma `ValorCBS` | Somar `ValorCbsRegular` |
| D26 | `calcularIBSCBSServico(False)` 6577–6613 | Edição manual do IBS/CBS de serviço não é aplicada aos itens nem gravada; a gravação recalcula tudo | Edição por item, gravada como calculada na tela |
| D27 | `calcularIBSCBSServico` 6533–6540 | Base do serviço = bruto − bruto × alíq ISS (ignora percentual de serviço e dedução; usa `QTDE × UNIT` e não `TOT_SERV`) | Base = total − desconto − ISS da linha (confirmar com o fiscal) |
| D28 | `TItemImpostoIBSCBS.calcular` | Sem arredondamento a 2 casas (Currency 4 casas); produto arredonda pela grade (também alíquotas a 2 casas), serviço não | Round2 por item nos valores; alíquotas com 4 casas |
| D29 | `TItemImpostoIBSCBS.calcular` 522–529 | Devolução pode deixar o valor negativo | Mínimo 0 e aviso |
| D30 | `RecalcTributos` 7328–7344 | `cbxTributos` desmarcado não zera o ISS das linhas | Sem tributos: ISS, retenções e IBS/CBS = 0 (confirmar com o fiscal se o ISS deve seguir) |

Para a equipe do desktop: D1–D30 são os pontos a corrigir no NF.pas e nas classes; os que dependem de confirmação fiscal estão marcados (D7, D27, D30 e a regra da caixa CSLL em 2.3).

---

## 6. Conferência da etapa 3 (11/11/2026)

Cálculo de serviços e IBS/CBS do Node (`calculo/servico.js`, `calculo/ibscbs.js`, `servicos.js` e o IBS/CBS acrescentado a
`produtos.js`) comparado com o que o desktop gravou na base local **engepad** (MySQL do Docker `mysql56`, só `SELECT`;
script de conferência fora do repositório). Notas de saída não canceladas, sem conhecimento de transporte. Dois modos,
como na etapa 2:

- **Foto**: alíquotas, CST, "reter" e regra de IBS/CBS lidos do item gravado (`mvto_servicos`, `mvto_servico_ibscbs`,
  `mvto_produtos_ibscbs`; regime pela `situacao_tributaria_ibscbs` do CST gravado). Isola o cálculo.
- **Busca**: `calcularServicos` / `calcularProdutos` com as regras de hoje e o cabeçalho de `contexto.carregarCabecalho`
  (município de incidência, dedução, responsável, item da lista e NBS lidos de `cad_nf`).

### 6.1 Serviços — 2.352 notas, 3.544 linhas

Só 177 notas (182 linhas) com a transação tributando têm `mvto_tributos` de serviço: são as gravadas pela tela
(`btnGravarClick` → `UTributos`). As outras 849 notas tributadas (2/19 e 1/6, muitas de NFS-e) têm `cad_nf.ISSQN`,
`ISSQN_RETIDO`, `BASE_ISSQN` e `CSLL_DEST` zerados, `REGRA_COFINS = 0` com CST 99 e alíquotas antigas: não passaram pela
gravação da tela e não são referência.

| Comparação (notas gravadas pela tela) | Iguais |
|---|---|
| Foto — `mvto_tributos`: base e valor do ISS, ISS retido, base e valor de PIS, COFINS e CSLL | **182 de 182 em todos** |
| Foto — `cad_nf`: TOTAL_SERVICOS, DESC_SERV, ISSQN, ISSQN_RETIDO, BASE_ISSQN, CSLL_DEST | **177 de 177 em todos** |
| Busca — alíquota do ISS e valor do ISS | 182 de 182 |
| Busca — reter ISS (com o responsável de `cad_nf.RESP_RETENCAO_ISS`) | 181 de 182 |
| Busca — regra de ISS | 139 (43: TOMADOR escolhido; o desktop grava a regra 0, o Node mantém o código da regra) |
| Busca — regra e alíquotas de PIS/COFINS/CSLL | 150 / 175 (25 da filial 2, transação 6, gravadas sem regra; 7 com a regra 9, que não existe mais — CSLL 9 %) |
| Busca — CFOP | 171 (11 da filial 2, transação 19, gravadas sem CFOP; hoje 6301/5301) |
| Busca — regra de IBS/CBS / alíquotas / CBS | 144 de 145 / 87 / 134 (a regra 5 foi alterada: o 0,1 % passou do IBS estadual para o municipal) |

Cobertura: ISS em 1.079 linhas, "reter ISS" em 604, desconto em 600, CSLL em 559, dedução do ISS em 1 nota, município
de incidência em 5. **Não cobertos**: percentual de serviço (`cidades_cliente` vazia), IRRF e INSS de saída (`parametros.IRRF`
e `INSS` = 0; só há IRRF/INSS em 55 notas de entrada, digitadas/importadas), valor mínimo de retenção e "reter valor" de
PIS/COFINS (nenhuma regra com RETER_VALOR = S). Esses casos ficam nos testes sem banco
(`test/fiscal/calculo_servicos_ibscbs.test.js`) e, depois, no ambiente demo.

IBS/CBS de serviço (linhas com `mvto_servico_ibscbs` em transação tributando, todas as notas; base do Node = líquido −
ISS da linha):

| Período | Linhas | Resultado |
|---|---|---|
| a partir de 10/03/2026 | 166 | 158 iguais; 8 com 1 centavo — o desktop tira o ISS sem arredondar (`líquido × (1 − alíq.)`, D27) e o Node tira o ISS da nota (arredondado) |
| até 10/03/2026 | 66 | o desktop gravou a base = líquido (versão que não tirava o ISS) |

Com a base gravada, os valores batem (IBS municipal 232 de 232; IBS estadual e CBS só diferem onde a base difere).
Transações que não calculam tributos (1/35 e 1/62): 510 linhas com IBS/CBS gravado (valores zero); o Node zera (D30).

### 6.2 IBS/CBS de produtos — 992 notas, 4.451 itens

| Comparação | Iguais | Diferenças |
|---|---|---|
| Foto — valores (IBS estadual, municipal, CBS) | 4.436 / 4.451 / 4.443 | 1 centavo em 10 itens (transação 35) e 5 itens da 1/29 com valores alterados à mão (menu "Alterar IBS/CBS") |
| Foto — base (total − desconto − ICMS, decisão 5) | 3.950 | 479 com base 0 gravada **sem regra** (418 em notas com serviço — D24: com serviço na nota o desktop não calcula o IBS/CBS dos produtos; 61 de notas até 02/2026); 13 com 1 centavo; 10 outras |
| Busca — regra | 1.665 | ver abaixo |

Diferenças de regra na busca, todas de cadastro ou de decisão já tomada:

1. 1.459 itens da 1/34 ("Simples remessa") e 105 da 1/20, 2/12, 1/29, 1/60 gravados sem regra antes de 28/07/2026; hoje a
   regra 4 (CST 410, regime NENHUM, base 0) vale para essas transações.
2. **1.144 itens da transação 35, que não calcula tributos**, com a regra 5 gravada: o desktop calcula o IBS/CBS mesmo com
   a caixa "Tributos" desmarcada; o Node zera (ponto para decisão abaixo).
3. 56 itens (2/19, 1/67, 2/65, 1/47) com a regra 5: hoje ela tem `APLICACAO_PRODUTO = 'N'` (não se aplica a produtos,
   decisão 12) — o cadastro mudou depois da gravação. 22 itens da 1/29 trocam a regra 5 pela 4 pelo mesmo motivo.

### 6.3 Diferenças do desktop aplicadas (resumo)

Citadas no JSDoc dos módulos como "Diferença do desktop": cálculo independente do frete e sem estado entre chamadas
(D1, D2, D16); alíquotas, CST e valor mínimo por linha, o mínimo só zera a retenção (D3, D5); base do ISS por número (D4);
mesmo filtro de linhas para total e tributos (D6); dedução rateada e ISS retido só das linhas retidas (D8); responsável
informado prevalece (D9, D18); município de incidência só para ISS e percentual (D10); tipo real da transação na regra de
ISS (D11, etapa 1); IRRF calculado com a caixa marcada ou não e caixas que só decidem o que sai do total (decisão 8, D13,
D14); INSS com o percentual de cada linha (D19); IBS/CBS de serviço buscado pelo serviço e em listas separadas de produtos
e serviços, somadas nos totais (decisão 10, D20, D21, D24); regra sem UF vale para todas (decisão 9, D22); CBS regular
somado do regular (D25); base do serviço = líquido − ISS (D27); arredondamento por item com alíquota efetiva de 4 casas
(D28); devolução nunca negativa (D29); sem tributos, ISS/retenções/IBS-CBS zerados (D30). Mantido como o desktop até o
fiscal confirmar: município de incidência zera o percentual de serviço (D7) e o ramo invertido da regra de IBS/CBS sem
consumidor final (D23).

Observação: o cabeçalho deste levantamento descreve a decisão 12 como "N vale como geral"; vale a versão reconfirmada em
`00_decisoes.md` ("N" = a regra não vale naquela dimensão), que é a implementada em `regras/*.js`.
