# 03 — Tributos por item que vão à NF-e (`TTributos.NewRecalcular_Tributos`)

Levantamento só de leitura do desktop (ramo develop do `newsax`), 10/11/2026.
Fontes: `Forms And Units/_Shared/UTributos.pas` (citado como `UTributos.pas:NNNN`), `Forms And Units/VENDAS/NFe.pas`
(`NFe.pas:NNNN`, função `ADDNFe` a partir da 6615), funções auxiliares em `_Shared/uFuncoesRegrasImpostos.pas`
(`uFRI:NNNN`), `VENDAS/FuncoesVendas.pas`, `VENDAS/entidades/uRegraICMS.pas`, `_Shared/Funcoes.pas` (`RoundDec`).
Estrutura das tabelas conferida no MySQL local (`engepad_principal` / `engepad_publico`, `SHOW CREATE TABLE` /
`information_schema`).

Decisões aplicadas (de `00_decisoes.md`): **1** (ST subtrai o ICMS próprio uma vez), **3** (Lei 400: IPI cheio, como a
gravação), **4** (exclusão do ICMS da base do PIS/COFINS por item), **7** (desoneração só no item). Onde a decisão muda o
desktop, o texto traz o comportamento do desktop e, em seguida, **No Node:**.

---

## 1. Onde a rotina é chamada e o que faz

- `NF.pas:32641` (`btnGravarClick`): só quando `cbxTributos`/`cbxTributosEnt` marcados, `TRANSF_IMPOSTOS = 'N'`,
  transação diferente de `H` e a nota **não** veio de XML importado (nesse caso os tributos vêm da grade
  `GridTributosImportados`). Também chamada por `VendaRapida.pas:3911`, `VendaRapidaV2.pas:4129`,
  `PDV/uVendaRapidaFaturamento.pas:403`, `Lotes.pas:1247`, `uFaturamentoUtils.pas:5393`, `FuncoesVendas.pas:8140`,
  `GeradorMvtoTributos.pas:101`, `AltTributos.pas:3065`, `u_consultaLoteMontagem.pas:1789` e pelo ServiceAPI
  (`ProjetoServiceAPI.dpr` usa o mesmo `_Shared/UTributos.pas`).
- `Forms And Units/PDV/UTributos.pas` é **outra cópia, bem diferente** (projeto PDV antigo, `PDV/UFuncao.pas:1652`); fora
  deste levantamento.
- Fluxo (`UTributos.pas:568-1729`):
  1. `DELETE FROM mvto_tributos WHERE CHAVE_MVTO = :chave` (`:651`), **fora de transação**.
  2. Lê o cabeçalho (`:654-689`): `cad_nf` + `transacoes` (TIPO, ENT_SAI) + `series` + `empresas` + `cad_clie`/`cad_forn`.
  3. Abre `Cad.ZCAD_FILIAL` (empresa da nota: `ESTADO`, `REGIME_TRIBUT`, `TIPO_DESC_TRIBUT`) (`:699-702`).
  4. Para cada `mvto_produtos` com `TIPO = 'F'` (`:764-1527`): calcula e insere uma linha `PROD_SERV = 'P'`.
  5. Para cada `mvto_servicos` (`:1529-1653`): insere `PROD_SERV = 'S'` (PIS/COFINS/CSLL/ISS).
  6. Atualiza os totais de `cad_nf` (`:1656-1712`); erro no `UPDATE` é engolido (`try … except end`).
- Retorna `False` se a nota não existe ou se um `INSERT` falhar (sai no meio, com parte das linhas gravadas).

### 1.1 Origem / destino (`UTributos.pas:705-720`)

| Situação | UF_ORIG / REGIME_ORIG | UF_DEST |
|---|---|---|
| Entrada que não é `P`/`D`, ou saída `P`/`D` (devolução/…) | UF e regime do **participante** (`cad_forn` quando `CLI_FOR <> 'C'`) | UF da empresa |
| Demais (saída normal, entrada de devolução) | UF e regime da **empresa** | UF do participante |

`REGIME_ORIG = 'N'` (regime normal) é o que libera o IPI na base do ICMS (seção 4). Para importação (entrada com
fornecedor `EX`), `REGIME_ORIG` é o `REGIME_TRIBUT` do fornecedor estrangeiro.

### 1.2 Dados lidos

| Origem | Campos usados |
|---|---|
| `cad_nf` | `PARA_CONSUMO` (consumidor final), `SOMAR_OUTRAS_DESPESAS_BASE_ICMS`, `SOMAR_IPI_BASE_ICMS_DEVOLUCAO`, `DEDUCOES_ISS`, `PEDIDO`, `DADOS5`, `CODIGO_CLI_FOR`, `FILIAL` |
| `transacoes` | `TIPO` (`L` usa `VALOR_UNITARIO` como total; `D` devolução; `P`), `ENT_SAI` |
| `empresas` (`ZCAD_FILIAL`) | `ESTADO`, `REGIME_TRIBUT` (`S`/`SE`/`N`), **`TIPO_DESC_TRIBUT`** (`I` implícito / `E` explícito, padrão `E`) |
| `cad_clie` / `cad_forn` | `ESTADO`, `REGIME_TRIBUT`, `CONTRIB`, `ATIV_EMPR`, `FIS_JUR` (lidos, quase não usados no cálculo) |
| `mvto_produtos` (foto das regras gravada pela tela) | `TOTAL`, `VALOR_UNITARIO`, `QUANTIDADE`, `FATOR_QTDE`, `VALOR_DESCONTO`, `FRETE`, `SEGURO`, `OUTRAS_DESP`, `CST` (char 4: origem + CST/CSOSN), `ALIQ_ICMS`, `INCI_ICMS`, `REC_ICMS`, `DIFER`, `ALIQ_SUBST`, `INCID_SUBST`, `MARG_SUBST`, `PAUTA_SUBST`, `APLIC_MVA` (`A`/`B`), `ALIQ_SUBTR`, `INCID_SUBTR`, `CST_IPI`, `TIPO_TRIBUT_IPI` (`A` alíquota / `V` valor por unidade), `ALIQ_VAL_IPI`, `FRETE_IPI`, `IPI_DEVOLVIDO`, `SUBTRAI_DESCONTO_BASE_IPI`, `TEC`, `II_INCIDE_TOTAL_PRODUTOS` (padrão `S`), `ALIQ_PIS`, `ALIQ_COFINS`, `FRETE_COFINS`, `INCIDENCIA_PIS`/`INCIDENCIA_COFINS` (int, `1` = exclui ICMS), `INCIDENCIA_IPI_*`, `INCIDENCIA_II_*`, `INCIDENCIA_OUTRAS_*` (`N` = exclui), `SUBTRAIR_ICMSST_BASE_PIS`/`_COFINS`, `ALIQ_FCP`, `REGRA_FCP`, `INCIDENCIA_DIFAL` (padrão 100), `VALOR_DIFAL`, `REGRA_ICMS`, `BASE_CALCULO_ALIQUOTA_ICMSST` (`UNICA`, `DUPLA_1..4`), `SOMAR_FCP_BASE_CALCULO_ICMSST`, `SUBTRAIR_DESCONTO_BASE_ICMS` e, quando `REGRA_ICMS = 0`, `SOMA_PIS_BASE_ICMS`, `SOMA_COFINS_BASE_ICMS`, `SOMA_II_BASE_ICMS`, `CALCULO_IMPORTACAO_BASE_ICMS`, `CALCULO_IMPORTACAO_TOTAL_NF`, `SOMA_FRETE_BASE_ICMS`, `SOMAR_IPI_BASE_ICMS_PRESUMIDO`, `SOMAR_TOTAL_IPI_BASE_ICMSST` |
| `regras_icms` (banco público, `uRegraICMS.pas:79`) quando `REGRA_ICMS <> 0` | **substitui** os flags acima: `SUBTRAI_DESCONTO_BASE_ICMS`, `SOMAR_TOTAL_IPI_BASE_ICMSST`, `SOMA_PIS/COFINS/II_BASE_ICMS`, `CALCULO_IMPORTACAO_BASE_ICMS`, `CALCULO_IMPORTACAO_TOTAL_NF`, `SOMA_FRETE_BASE_ICMS`, `SOMAR_IPI_BASE_ICMS_PRESUMIDO`, **`CTM`** (`M` MVA / `C` CTM / vazio = MVA). Se a regra não existir mais, valem os padrões do construtor (`'N'`, `False`, `''`). |
| `regras_fcp.BASE_ALIQUOTA` (público) | `BASE_ICMS` ou `BASE_ICMSST_DIFAL` |
| `regras_ativ.CTM` + `cli_ativ`/`cad_ativ` (público) | percentual CTM (só `CTM = 'C'`) |
| `mvto_tributos`+`mvto_produtos` da última entrada | ICMS-ST unitário para excluir da base do PIS/COFINS (`FuncoesVendas.pas:1503`) |
| `importacao_planilha_servicos_itens` | base de ISS por item do pedido (serviços) |
| `parametros` | **nenhum** parâmetro é lido nesta rotina |

### 1.3 Arredondamento e tipos

- `RoundDec(v, n)` (`Funcoes.pas`): trunca em `n+1` casas e arredonda o último dígito "meio para cima" (afastando do
  zero). Equivale a `ROUND_HALF_UP` sobre o valor truncado em `n+1` casas — com o ruído de ponto flutuante do `Trunc`
  (ex.: `1.005` pode virar `1.00`).
- Campos de classe `Currency` (4 casas fixas, arredondamento bancário na atribuição): `TOTAL_UNI`, `DES_PROD`,
  alíquotas, `INCI_ICMS`, `DIFER`, frete/seguro/outras, `CALC_CTM`, `CTM_API`; as funções de base dupla usam
  intermediários `Currency`. `QTDE`, `VA`, `BASE_TEMP`, `ICMS_TEMP`, `TOTAL_IPI` e as variáveis `f…y` são `Double`.
- `TOTAL_UNI = RoundDec(mvto_produtos.TOTAL, 2)` (`TOTAL` é `decimal(16,7)`, sem desconto); `TIPO_TRANS = 'L'` usa
  `RoundDec(VALOR_UNITARIO, 2)` (`:812-815`).
- `QTDE = QUANTIDADE / FATOR_QTDE`, `QUNID = FATOR_QTDE` ⇒ `QTDE × QUNID = QUANTIDADE` (`:817-818`).
- Vários valores **não** são arredondados no código e só ficam com 2 casas porque a coluna é `decimal(10,2)` (o MySQL
  arredonda meio para cima): `BASE_IPI`, `BASE_SUBST`, `BASE_SUBTR` (MVA), `BASE_PIS`, `BASE_COFINS`, `BASE_FCP`,
  `BASE_II`, `VALOR_II`, `VALOR_MVA`, `VALOR_SUBST` das bases duplas, `VALOR_FCP` (arredondado a 4 casas).
  `BASE_FCPST`, `VALOR_FCPST` e `ALIQ_FCPST` são **`float(10,2)`/`float(5,2)`** (ponto flutuante, não decimal).
- Os totais de `cad_nf` somam ora valores arredondados (`RoundDec(…,2)` em IPI, ST), ora não (FCP com 4 casas, bases
  sem arredondar) — o total gravado pode diferir em centavos da soma das linhas de `mvto_tributos`.

---

## 2. Desconto: implícito × explícito (`empresas.TIPO_DESC_TRIBUT`) — decisão 2

`V = TOTAL_UNI`, `D = VALOR_DESCONTO` do item.

| Imposto | `I` (implícito) | `E` (explícito) |
|---|---|---|
| II | `V − D` | `V` |
| IPI (alíquota) | `V − D` | `V`, menos `D` só com `SUBTRAI_DESCONTO_BASE_IPI = 'S'` |
| IPI (por unidade) | quantidade (sem desconto) | quantidade − `D` se `SUBTRAI_DESCONTO_BASE_IPI = 'S'` (defeito, ver §13) |
| IPI que entra na base do ICMS / da ST | `V − D` | `V` (ignora `SUBTRAI_DESCONTO_BASE_IPI`) |
| ICMS próprio | `V − D` | `V − D` se `SUBTRAIR_DESCONTO_BASE_ICMS`, senão `V` |
| ICMS a subtrair, ST (MVA e CTM) | `V − D` | `V − D` (sempre) |
| PIS/COFINS | `V − D` | `V − D` (sempre) |

**No Node:** seguir exatamente esta tabela, imposto a imposto (decisão 2), corrigindo só os defeitos listados no fim.

---

## 3. II — Imposto de Importação (`UTributos.pas:856-878` e `912-930`)

Só quando `ENT_SAI = 'E'`, `UF_ORIG = 'EX'` e `TEC > 0`. `Vii = V − D` (implícito) ou `V` (explícito).

- `II_INCIDE_TOTAL_PRODUTOS = 'S'` (o II já está dentro do total do item, padrão da coluna):
  `VALOR_II = Vii × TEC / (TEC + 100)`; se `> 0`, `BASE_II = Vii − VALOR_II`.
- Senão: `BASE_II = Vii`; `VALOR_II = BASE_II × TEC / 100`.
- Nenhum dos dois é arredondado no código (2 casas só pela coluna). Frete, seguro, despesas aduaneiras e IOF **não**
  entram na base (decisão 13: continua assim).
- `valorIIParaBaseIPI = VALOR_II` só quando `II_INCIDE_TOTAL_PRODUTOS <> 'S'` (quando o II está embutido no total ele
  já está em `V`).
- `cad_nf.VALOR_II` **não** é atualizado por esta rotina (vem da tela); o XML usa `cad_nf.VALOR_II` no total
  (`NFe.pas:11487`) e `mvto_tributos.BASE_II/VALOR_II` no item (`NFe.pas:9905-9912`).

## 4. IPI (`UTributos.pas:880-972`)

Só quando `CST_IPI <> ''`.

- `vFreteIPI = FRETE + SEGURO + OUTRAS_DESP` se `FRETE_IPI = 'S'`, senão 0.
- Alíquota (`TIPO_TRIBUT_IPI = 'A'`):
  - implícito: `BASE_IPI = vFreteIPI + (V − D) + valorIIParaBaseIPI`
  - explícito: `BASE_IPI = vFreteIPI + V + valorIIParaBaseIPI`, `− D` se `SUBTRAI_DESCONTO_BASE_IPI = 'S'`
  - `VALOR = RoundDec(BASE_IPI × ALIQ_VAL_IPI / 100, 2)`
- Por unidade (`'V'`): `BASE_IPI = QUANTIDADE + valorIIParaBaseIPI` (explícito: `− D` com o flag);
  `VALOR = RoundDec(BASE_IPI × ALIQ_VAL_IPI, 2)`.
- `IPI_DEVOLVIDO = 'S'`: o valor vai para `VALOR_IPI_DEVOLVIDO` e `VALOR_IPI = 0`.
- Se `VALOR_IPI ≤ 0` e `VALOR_IPI_DEVOLVIDO ≤ 0` ⇒ `BASE_IPI = 0`.
- `BASE_IPI` não é arredondada no código; o total (`TOT_BASE_IPI`) soma `RoundDec(base, 2)`.

**Lei 400 (decisão 3).** A tela (`NF.pas:18323-18385`) reduz a base do IPI por `INC_LEI_400_IPI` quando
`LEI_400_IPI = 'S'`; a gravação (`UTributos`) **ignora** esses campos e o XML (`NFe.pas:8327` lê `LEI_400_IPI` mas não usa)
leva o IPI cheio de `mvto_tributos`. Ou seja, a tela mostra um IPI e a NF-e sai com outro.
**No Node:** IPI cheio (como a gravação/XML); `LEI_400_IPI`/`INC_LEI_400_IPI` não entram no cálculo. Registrar para a
equipe do desktop que a tela diverge da nota.

### 4.1 IPI que entra na base do ICMS (`UTributos.pas:978-1006`)

Só se `REGIME_ORIG = 'N'`:
- `'A'`: `TOTAL_IPI = RoundDec((vFreteIPI + Vipi + valorIIParaBaseIPI) × ALIQ_VAL_IPI / 100, 2)`, com
  `Vipi = V − D` (implícito) ou `V` (explícito, **sem** olhar `SUBTRAI_DESCONTO_BASE_IPI`).
- `'V'`: `TOTAL_IPI = RoundDec((QUANTIDADE + valorIIParaBaseIPI) × ALIQ_VAL_IPI, 2)`.
- `VALOR_IPI_ICMS = TOTAL_IPI` se `PARA_CONSUMO = 'S'` ou (`TIPO = 'D'` e `SOMAR_IPI_BASE_ICMS_DEVOLUCAO = 'S'`); senão 0.
- Regime `S`/`SE`: `TOTAL_IPI = VALOR_IPI_ICMS = 0`.
- Calculado mesmo com `CST_IPI` vazio e com `IPI_DEVOLVIDO = 'S'` (ver §13).

## 5. ICMS próprio (`UTributos.pas:1008-1136`)

### 5.1 PIS/COFINS "primeira passada" (só para a base do ICMS na importação, `:1010-1019`)
`vFreteCof = FRETE + SEGURO + OUTRAS_DESP` se `FRETE_COFINS = 'S'`; `basePC = V − D + vFreteCof`;
`PIS1 = RoundDec(basePC × ALIQ_PIS/100, 2)`, `COFINS1` idem.

### 5.2 Base
```
impostos = 0
se ENT_SAI = 'E' e UF_ORIG = 'EX':
    impostos += PIS1   (SOMA_PIS_BASE_ICMS)
    impostos += COFINS1 (SOMA_COFINS_BASE_ICMS)
    impostos += VALOR_II (SOMA_II_BASE_ICMS)
freteICMS = FRETE se SOMA_FRETE_BASE_ICMS, senão 0          (vale para qualquer operação)
outrasICMS = OUTRAS_DESP se cad_nf.SOMAR_OUTRAS_DESPESAS_BASE_ICMS = 'S', senão 0
Vicms = V − D  (implícito, ou explícito com SUBTRAIR_DESCONTO_BASE_ICMS)  |  V (explícito sem o flag)
BASE_ICMS = RoundDec((Vicms + freteICMS + SEGURO + outrasICMS + VALOR_IPI_ICMS + impostos) × INCI_ICMS/100, 2)
```
(`:1042-1051`). `INCI_ICMS = 0` ⇒ base 0 (não significa 100 %).

**OS 691** (`:1053-1069`): na entrada com `UF_ORIG = 'EX'`, ou `REGIME_ORIG = 'S'` com CSOSN `900`, a base é recalculada
trocando `VALOR_IPI_ICMS` por `TOTAL_IPI` (IPI entra mesmo sem consumidor final). Para o Simples o ramo é inútil:
`TOTAL_IPI` só é diferente de 0 com `REGIME_ORIG = 'N'` (§13).

**Cálculo "por dentro" da importação** (`:1071-1083`): entrada `EX` com `CALCULO_IMPORTACAO_BASE_ICMS`:
`BASE_ICMS = BASE_ICMS / ((100 − ALIQ_ICMS)/100)` — **sem arredondar** (2 casas só pela coluna).
`CALCULO_IMPORTACAO_TOTAL_NF` é lido e não é usado aqui.

### 5.3 Valor, diferimento, recolhido (`:1085-1106`)
```
ICMS_TEMP   = RoundDec(BASE_ICMS × ALIQ_ICMS/100, 2)     (DefICMSBase)
VALOR_ICMS  = RoundDec(ICMS_TEMP × (100 − DIFER)/100, 2)
VALOR_DIFER = ICMS_TEMP − VALOR_ICMS
VALOR_REC_ICMS = RoundDec(BASE_ICMS × REC_ICMS/100, 2)
se VALOR_ICMS ≤ 0: BASE_ICMS = 0
TOT_VAL_ICMS  += VALOR_ICMS
TOT_BASE_ICMS += (BASE_ICMS = 0 e DIFER ≥ 95) ? base antes de zerar : BASE_ICMS
```

### 5.4 CST 51 (`:1108-1125`)
Se `Copy(CST,2,2) = '51'` e não usou o cálculo de importação, a base é refeita **com o IPI fora da redução**:
`BASE_ICMS = RoundDec((Vicms + freteICMS + SEGURO + outrasICMS + impostos) × INCI/100, 2) + VALOR_IPI_ICMS`
(no explícito sem o flag usa `V − 0`). O valor, porém, é `RoundDec(DefICMSBase × (100 − DIFER)/100, 2)` — **da base
antiga** (com o IPI dentro da redução) — e `VALOR_DIFER`, `TOT_BASE_ICMS` e `TOT_VAL_ICMS` já foram acumulados com a
base antiga. Com 100 % de diferimento a base do item volta a aparecer (o `zerar` do 5.3 é desfeito).

### 5.5 Simples Nacional — CSOSN 101/201 (`:1127-1136` e `:1469-1477`)
`CST` (4 caracteres) com `Copy(CST,2,3)` = `101`/`201`: `ALIQ_CREDICMS = ALIQ_ICMS`, `VALOR_CREDICMS = VALOR_ICMS`;
acumula `fTotValorCredIcms`/`fTotBaseCredIcms`. **Depois** do PIS/COFINS e do FCP, se `VALOR_CREDICMS = VALOR_ICMS`,
zera `VALOR_ICMS` e `BASE_ICMS` do item. No fim, `TOT_BASE_ICMS`/`TOT_VAL_ICMS` descontam os acumulados (só se forem
maiores ou iguais) e `cad_nf.DADOS5` recebe "PERMITE O CRÉDITO DE ICMS NO VALOR DE R$ … COM A ALÍQUOTA DE … %"
(alíquota do último item), **substituindo** o que havia em `DADOS5` (`:1656-1668`).

## 6. ICMS a subtrair / presumido (`UTributos.pas:1138-1184`)

`valorICMSSubtrair = 0`. Só com `INCID_SUBTR > 0`.

- `CTM` = `M` ou vazio (MVA):
  ```
  BASE_SUBTR = (V − D) + FRETE + SEGURO + outrasICMS   (+ TOTAL_IPI se SOMAR_IPI_BASE_ICMS_PRESUMIDO)
  valorICMSSubtrair = BASE_SUBTR × INCID_SUBTR/100 × ALIQ_SUBTR/100          (sem arredondar)
  VALOR_SUBTR = RoundDec(BASE_SUBTR × INCID_SUBTR/100 × ALIQ_SUBTR/100, 2)
  se VALOR_SUBTR ≤ 0: BASE_SUBTR = 0
  ```
  `BASE_SUBTR` gravada é a base **sem** a redução `INCID_SUBTR` e sem arredondar. Frete entra sempre (não olha
  `SOMA_FRETE_BASE_ICMS`). O `if SOMAR_TOTAL_IPI_BASE_ICMSST = 'N' then TOTAL_IPI := 0` daqui é inócuo (a ST recalcula).
- `CTM = 'C'`:
  ```
  BASE_SUBTR = RoundDec(((V − D) + FRETE + SEGURO + outrasICMS) × INCID_SUBTR/100, 2)  (+ VALOR_IPI_ICMS se SOMAR_IPI_BASE_ICMS_PRESUMIDO)
  VALOR_SUBTR = ICMS_TEMP = RoundDec(BASE_SUBTR × ALIQ_SUBTR/100, 2)
  ```
  Aqui o IPI somado é `VALOR_IPI_ICMS` (só consumidor final), no MVA é `TOTAL_IPI`.

## 7. ICMS-ST (`UTributos.pas:1186-1375`)

Calcula com `ALIQ_SUBST > 0` e CST diferente de `60` e CSOSN diferente de `500` (para **qualquer** outro CST; o XML
só emite a ST em 10/30/70/90 e CSOSN 201/202/203/900).

### 7.1 MVA (`CTM` = `M`/vazio, `:1187-1280`)
```
IPI_ST ('A') = RoundDec((vFreteIPI + Vipi) × ALIQ_VAL_IPI/100, 2)   (Vipi = V − D implícito | V explícito; sem II; qualquer regime, qualquer CST_IPI)
IPI_ST ('V') = RoundDec(QUANTIDADE × ALIQ_VAL_IPI, 2)

se PAUTA_SUBST > 0:
    BASE = PAUTA × QUANTIDADE + FRETE + SEGURO + outrasICMS + IPI_ST       (sem redução, IPI sempre, VA não é calculado)
senão se INCID_SUBST > 0:
    IPI_ST = 0 se SOMAR_TOTAL_IPI_BASE_ICMSST = 'N'
    B0  = (V − D) + FRETE + SEGURO + outrasICMS + IPI_ST
    VA  = B0 × MARG_SUBST/100
    BASE = (B0 + VA) × INCID_SUBST/100
senão:                                                                     (INCID_SUBST 0/NULL)
    B0  = (V − D) + FRETE + SEGURO + outrasICMS + IPI_ST                   (IPI sempre, ignora o flag)
    VA  = B0 × MARG_SUBST/100
    BASE = B0 + VA
VALOR_MVA = VA
se APLIC_MVA <> 'A': BASE = VA                                             ('B' = só a margem)
BASE_SUBST = BASE                                                          (sem arredondar)
STbruto = RoundDec(BASE × ALIQ_SUBST/100, 2)
```
Valor (`:1238-1249`):

| Caso | `VALOR_SUBST` gravado |
|---|---|
| A: `ALIQ_SUBTR > 0` e `ALIQ_ICMS ≠ ALIQ_SUBTR` | `STbruto − RoundDec(valorICMSSubtrair, 2)` |
| B: `ALIQ_SUBTR > 0` e `ALIQ_ICMS = ALIQ_SUBTR` | `STbruto − VALOR_ICMS` (ICMS próprio, já com diferimento) |
| C: `ALIQ_SUBTR = 0` | `STbruto` (nenhuma dedução) |
| resultado `< 0` | recalcula `STbruto − RoundDec(valorICMSSubtrair,2)` — pode continuar negativo e não é limitado a 0 |

### 7.2 Base dupla (`:1251-1280`, funções `uFRI:1532-1644`)

`B = BASE_SUBST`, `aE = ALIQ_SUBST`, `aI = ALIQ_ICMS`, `fc = ALIQ_FCP` se `SOMAR_FCP_BASE_CALCULO_ICMSST = 'S'`, senão 0.
Os resultados **substituem** `VALOR_SUBST` e `BASE_SUBST` da tabela anterior (intermediários `Currency`, 4 casas).

| Opção | Base gravada | Valor gravado |
|---|---|---|
| `DUPLA_1` | `(B − B·aI)/(1 − (aE+fc))` | `base·aE − B·aI` |
| `DUPLA_2` | `(B − B·aI)/(1 − (aE+ALIQ_FCP))` (FCP sempre) | `base·(aE − aI)` |
| `DUPLA_3` | `B/(1 − (aE+fc))` | `[B/(1 − (aE+ALIQ_FCP))]·(aE − aI)` — FCP no valor, não na base |
| `DUPLA_4` (pretendido, `uFRI:1627-1644`) | `B` | `B·(aE − aI)` |
| `DUPLA_4` (executado) | funções da **DUPLA_1** com FCP 0: `(B − B·aI)/(1 − aE)` | `base·aE − B·aI` |

Depois: `se VALOR_SUBST ≤ 0: BASE_SUBST = 0` (o valor negativo fica).
Nas bases duplas o "ICMS interestadual" deduzido é `B·aI`, calculado sobre a base **já com MVA**, e não o ICMS próprio
da operação.

### 7.3 CTM (`CTM = 'C'`, `:1282-1370`)
- Percentual: saída → `cli_ativ` (sequência 1 do cliente) × `regras_ativ` por CNAE **e** `regra = REGRA_ICMS`;
  entrada → `empresas.CNAE` → `cad_ativ` → `regras_ativ.CNAE = cad_ativ.CODIGO` **sem filtrar a regra** (pega qualquer
  linha). Sem linha ⇒ CTM 0.
- `CTM_API` = IPI como o `IPI_ST` do 7.1.
- Pauta: `BASE = PAUTA × QUANTIDADE + FRETE + SEGURO + outrasICMS + CTM_API`; com `INCID_SUBST > 0`:
  `BASE = RoundDec(((V − D) + FRETE + SEGURO + outrasICMS) × INCID_SUBST/100, 2) + CTM_API`; senão soma direta.
- `VA = BASE × MARG_SUBST/100` (`VALOR_MVA`); com `APLIC_MVA = 'A'` a margem **não** é somada
  ("divergência de valores"); com `'B'`, `BASE = VA`.
- `CALC_CTM = BASE × ctm/100`; `VALOR_SUBST = CALC_CTM`;
  `BASE_SUBST = (ICMS_TEMP + CALC_CTM) / ALIQ_SUBST × 100`, onde `ICMS_TEMP` é o último valor da variável: o ICMS a
  subtrair do 6 (CTM com `INCID_SUBTR > 0`) ou, senão, o **ICMS recolhido** do 5.3.
- Bases duplas como no 7.2.
- Na base de teste (engepad) as 11 regras de ICMS têm `CTM = 'M'`.

### 7.4 Totais da ST
`TOT_VAL_SUBST += RoundDec(VALOR_SUBST, 2)`, `TOT_BASE_SUBST += RoundDec(BASE_SUBST, 2)` → `cad_nf.VALOR_ICMS_SUB` e
`BASE_ICMS_SUB` (valor **antes** da dedução que o XML faz, §9).

### 7.5 Decisão 1 — ST subtrai o ICMS próprio uma vez
Desktop: a dedução pode ocorrer **duas vezes**: na gravação (casos A/B e nas bases duplas, que já devolvem
"interno − interestadual") e de novo no XML (`vICMSST = VALOR_SUBST − VALOR_SUBTR`, `NFe.pas:9450-9455`, quando
`VALOR_SUBTR > 0` e `VALOR_SUBST ≥ VALOR_SUBTR`). No caso C não há dedução nenhuma. No Simples (CSOSN 201/202/203/900,
`NFe.pas:9764-9800`) o XML usa `VALOR_SUBST` sem nova dedução.

**No Node:**
```
deducao = VALOR_SUBTR                  se INCID_SUBTR > 0 e ALIQ_SUBTR > 0   (ICMS presumido/a subtrair)
        = VALOR_ICMS (próprio)        se ALIQ_SUBTR > 0 e INCID_SUBTR = 0 (ou ALIQ_SUBTR = ALIQ_ICMS, caso B)
        = 0                            caso C (como o desktop — confirmar com o fiscal se deve deduzir o ICMS próprio)
UNICA:      vICMSST = max(0, RoundHalfUp(BASE_SUBST × aE, 2) − deducao)
DUPLA_x:    vICMSST = max(0, valor da base dupla)  (a função já deduz o interestadual; não deduzir de novo)
VALOR_SUBST gravado = vICMSST (líquido); o XML não subtrai mais nada; cad_nf.VALOR_ICMS_SUB = Σ vICMSST
```
Manter `VALOR_SUBTR`/`BASE_SUBTR` gravados para o SPED, com `BASE_SUBTR` já reduzida e arredondada nos dois ramos.

## 8. PIS/COFINS (`UTributos.pas:1376-1426`) — decisão 4

```
vFreteCof = FRETE + SEGURO + OUTRAS_DESP   se FRETE_COFINS = 'S', senão 0
stPIS    = ICMS-ST unitário da última entrada da filial × QUANTIDADE   se SUBTRAIR_ICMSST_BASE_PIS = 'S'
stCOFINS = idem                                                       se SUBTRAIR_ICMSST_BASE_COFINS = 'S'
BASE_PIS    = max(V − D + vFreteCof − stPIS, 0)
BASE_COFINS = max(V − D + vFreteCof − stCOFINS, 0)
se INCIDENCIA_PIS = 1:          BASE_PIS −= VALOR_ICMS do item
se INCIDENCIA_IPI_PIS = 'N':    BASE_PIS −= VALOR_IPI
se INCIDENCIA_II_PIS = 'N':     BASE_PIS −= VALOR_II
se INCIDENCIA_OUTRAS_PIS = 'N': BASE_PIS −= OUTRAS_DESP
(COFINS igual com INCIDENCIA_COFINS / *_COFINS)
VALOR_PIS    = RoundDec(BASE_PIS × ALIQ_PIS/100, 2)
VALOR_COFINS = RoundDec(BASE_COFINS × ALIQ_COFINS/100, 2)
```
- "Última entrada" (`FuncoesVendas.pas:1503`): `mvto_tributos.VALOR_SUBST / mvto_produtos.QUANTIDADE` da nota de
  entrada (`transacoes.ENT_SAI = 'E'`) mais recente da filial com o produto (por `DATA_EMISSAO desc, CODIGO desc`).
- O ICMS excluído é o `VALOR_ICMS` do momento: já com diferimento e com o refazer do CST 51, mas **antes** do zerar do
  CSOSN 101/201 (no Simples exclui o valor do crédito). As subtrações depois do `max(…,0)` podem deixar a base negativa.
- Não há cálculo por quantidade (`UNIT_PIS`/`UNIT_COFINS`) nesta rotina.

**No Node:** excluir o ICMS por item como acima (decisão 4), usando o ICMS destacado do item (0 para CSOSN 101/201),
aplicar `max(0, …)` no fim e calcular PIS/COFINS por quantidade (`CST 03`: `qBCProd = quantidade tributável`,
`valor = qtd × UNIT_*`).

## 9. FCP (`UTributos.pas:1428-1467`)

Só com `ALIQ_FCP > 0`. Lê `regras_fcp.BASE_ALIQUOTA` de `REGRA_FCP` (regra 0/inexistente ⇒ `BASE_ICMS`).

- `BASE_ICMSST_DIFAL`:
  - com ST (`BASE_SUBST > 0`): `BASE_FCP = BASE_FCPST = BASE_SUBST`, `VALOR_FCPST = RoundDec(BASE_FCPST × ALIQ_FCP/100, 2)`,
    `ALIQ_FCPST = ALIQ_FCP`, `VALOR_FCP = 0` (a `BASE_FCP` fica preenchida e vai para `cad_nf.BASE_FCP`).
  - sem ST: `BASE_FCP = BASE_TEMP × INCIDENCIA_DIFAL/100`, `VALOR_FCP = RoundDec(BASE_FCP × ALIQ_FCP/100, 4)` —
    `BASE_TEMP` é a base do ICMS **antes** de zerar ou, se a ST foi calculada e deu ≤ 0, a base da ST com MVA.
- `BASE_ICMS`: `BASE_FCP = BASE_ICMS` (depois do zerar, antes do CSOSN), `VALOR_FCP = RoundDec(BASE_FCP × ALIQ_FCP/100, 4)`.
- Totais: `TOT_BASE_FCP`, `TOT_VAL_FCP` (4 casas), `TOT_BASE_FCPST`, `TOT_VAL_FCPST`.

## 10. Serviços (`UTributos.pas:1529-1653`) — resumo
`PIS/COFINS/CSLL = RoundDec((TOTAL − DESC) × aliq/100, 2)`; `BASE_ISS = TOTAL − DESC − cad_nf.DEDUCOES_ISS` (em **cada**
item); substituída por `importacao_planilha_servicos_itens.BASE_ISSQN` do item do pedido (`ITEM_PEDIDO = COMPLEMENTO`;
`COMPLEMENTO = 'FORNECIMENTO DE MATERIAL'` ⇒ 0); `VALOR_ISS = RoundDec(base × ALIQ_ISS/100, 4)` (`decimal(10,4)`);
`VALOR_ISS_RETIDO = VALOR_ISS` se `RETER_ISS = 'S'`. `RETER_PIS_COFINS` é lido e não usado. Detalhes de serviços e
retenções ficam no levantamento da tela (decisões 8 e 10).

## 11. Totais gravados em `cad_nf` (`UTributos.pas:1656-1712`)
`BASE_IPI`, `VALOR_IPI`, `VALOR_IPI_DEVOLVIDO`, `BASE_ICMS_SUB`, `VALOR_ICMS_SUB`, `BASE_ICMS`, `VALOR_ICMS` (com o
desconto do crédito do Simples), `BASE_FCP`, `VALOR_FCP`, `BASE_FCPST`, `VALOR_FCPST`, `VALOR_DIFAL` (= Σ
`mvto_produtos.VALOR_DIFAL`, calculado pela tela), `TOTAL_PRODUTOS` (Σ `TOTAL`, mesmo no tipo `L`), `DESC_PROD`,
`DESC_SERV`, `DADOS5`. **Não** atualiza `TOTAL_NF`, `VALOR_II`, PIS/COFINS da nota, `VALOR_ICMS_REC`,
`VALOR_ICMS_DESONERADO`. `mvto_tributos.VL_ICMS_UF_DEST = mvto_produtos.VALOR_DIFAL` (DIFAL e monofásico: outros
levantamentos; esta rotina não calcula ICMS monofásico).

---

## 12. Como o XML (`NFe.pas`, `ADDNFe`) usa `mvto_tributos`

Leitura por item: `NFe.pas:9204-9271` (`SELECT M.* FROM mvto_tributos WHERE CHAVE_MVTO, PROD_SERV, ITEM`); `VALOR_DIFAL`
vem de `mvto_produtos` (`:9266`).

### 12.1 ICMS (CST, `NFe.pas:9319-9615`)
- `orig` = 1º caractere do `CST`; CST = 2 últimos. `modBC = 3` para 00/10/20/51/70/90.
- `pRedBC = 100 − INCI_ICMS` para 20/70 e para 51/90 com `0 < INCI ≤ 100`.
- 00/10/20/51/70/90: `vBC = BASE_ICMS`, `pICMS = ALIQ_ICMS`, `vICMS = VALOR_ICMS`; com `VALOR_DIFER > 0`:
  `vICMSOp = VALOR_ICMS + VALOR_DIFER`, `pDif = VALOR_DIFER × 100 / (VALOR_ICMS + VALOR_DIFER)` (recalculado dos
  valores arredondados, não o `DIFER` do cadastro), `vICMSDif = VALOR_DIFER`.
- ST 10/30/70/90: `modBCST` = 5 (pauta), 0 (`APLIC_MVA = 'A'` e MVA 0), senão 4; `pMVAST = MARG_SUBST` (> 0);
  `pRedBCST = 100 − INCID_SUBST` se `INCID_SUBST < 100` (**INCID 0 sai como 100 % de redução**, embora o cálculo trate 0
  como "sem redução"); `vBCST = BASE_SUBST`; `pICMSST = ALIQ_SUBST`;
  **`vICMSST = VALOR_SUBST − VALOR_SUBTR`** se `VALOR_SUBTR > 0`, `VALOR_SUBST > 0` e `VALOR_SUBST ≥ VALOR_SUBTR`,
  senão `VALOR_SUBST` (pode sair negativo).
- FCP-ST (10/30/70/90, emitente fora de SC/AC/AP/CE/PA, interestadual, `VALOR_FCP > 0`): `vBCFCPST = BASE_FCP`,
  `vFCPST = VALOR_FCP`, `pFCPST = ALIQ_FCP`; se ainda 0, usa `BASE_FCPST/VALOR_FCPST/ALIQ_FCPST`.
- CST 60: `vBCSTRet/vICMSSTRet` de `mvto_tributos` ou da última entrada (SPED); fora deste levantamento.
- FCP próprio (CST fora de 10/30/60/70/90, emitente fora da lista): `vBCFCP/vFCP/pFCP` de `BASE_FCP/VALOR_FCP/ALIQ_FCP`,
  exceto interestadual + consumidor final + não contribuinte (vai para `ICMSUFDest`); soma em `VALOR_TOTAL_FCP`.
- `ICMSUFDest` (`:10120-10160`): `pFCPUFDest = ALIQ_FCP`; `vFCPUFDest = RoundDec(VALOR_FCP,2)`,
  `vBCFCPUFDest = RoundDec(BASE_FCP,2)` quando interestadual e (consumidor final ou `SOMAR_FCP_TOTAL_NOTA_FISCAL`);
  `vICMSUFDest` = DIFAL (recalculado adiante, `:10250-10355`; ver levantamento do DIFAL).

### 12.2 CSOSN (`NFe.pas:9621-9809`)
- 900: `vBC = BASE_ICMS`, `vICMS = RoundDec(RoundDec(BASE × ALIQ,2) × (100 − DIFER)/100, 2)` (recalcula no XML).
- 101/201/900 com emitente `REGIME_TRIBUT = 'S'`: `pCredSN = ALIQ_CREDICMS`, `vCredICMSSN = VALOR_CREDICMS`.
- 201/202/203/900: `vBCST = BASE_SUBST`, `pICMSST`, `vICMSST = VALOR_SUBST` (sem a dedução de `VALOR_SUBTR`).
- `fSomaBaseICMSST += vBCST`, `fSomaValorICMSST += vICMSST` (CST e CSOSN, `:9807-9808`).

### 12.3 IPI, II, PIS, COFINS
- IPI (`:9850-9892`): `IPI_DEVOLVIDO = 'S'` → `vIPIDevol = VALOR_IPI_DEVOLVIDO`, `pDevol = 100`; CST tributado
  `'A'` → `vBC = BASE_IPI`, `pIPI`, `vIPI = VALOR_IPI`; `'V'` → `qUnid = BASE_IPI` (quantidade, que pode ter II/desconto
  somados — §13), `vUnid = ALIQ_VAL_IPI`, `vIPI = VALOR_IPI`.
- II (`:9896-9916`): entrada, produto, UF `EX`: `vBC = BASE_II`, `vDespAdu = DESP_ADUAN`, `vII = VALOR_II`, `vIOF = IOF`.
- PIS (`:9927-9971`): CST 01/02/50 (ou 99 com alíquota): `vBC = BASE_PIS` (0 se alíquota ≤ 0), `pPIS`; CST 03 (ou 99
  sem alíquota): `qBCProd = BASE_PIS` (**valor em R$**), `vAliqProd = UNIT_PIS`; `vPIS = VALOR_PIS` para 01/02/03/50/99.
  PIS-ST: `vBC = BASE_PIS`, `vPIS = RoundDec(BASE_PIS × ALIQ_PIS_ST/100, 2)` ou `BASE_PIS × UNIT_PIS_ST`. COFINS igual
  (COFINS-ST por unidade usa `QUANTIDADE × UNIT_COFINS_ST`, `:10110`).

### 12.4 Desoneração (`NFe.pas:8448-8492`) — decisão 7
Só itens CST 40/41 com `cad_nf.MOTIVO_DESONERACAO > 0`: `vICMSDeson = RoundDec(VALOR_ICMS_DESONERADO × TOTAL_item /
cad_nf.TOTAL_PRODUTOS, 4→3→2)` — rateio pelo total de **todos** os produtos (itens tributados também "consomem" parte do
rateio); ajuste de até R$ 0,05 só se o último item da nota for 40/41. Motivo 7 (SUFRAMA) marca `indDeduzDeson = 1`.
Total: `vICMSDeson = cad_nf.VALOR_ICMS_DESONERADO` (`:11508`) e **`vICMS = 0` para a nota inteira** quando há
desoneração (`:11343-11346`), zerando o ICMS dos itens tributados (o total deixa de bater com a soma dos itens). Nota
complementar tem outro trecho (`:10946-10957`, valor truncado).
**No Node:** `vICMSDeson` só nos itens com desoneração, rateado entre eles (pelo total desses itens, ajuste do resto no
último deles); o ICMS do item desonerado é 0; o total `vICMS` é a soma dos `vICMS` dos itens; `vICMSDeson` total = soma
dos itens.

### 12.5 Totais (`NFe.pas:11328-11560`)
| Tag | Origem |
|---|---|
| `vBC` | `cad_nf.BASE_ICMS`; entrada `EX` com cálculo de importação: Σ `vBC` dos itens |
| `vICMS` | `cad_nf.VALOR_ICMS`, ou 0 se houver desoneração |
| `vBCST` / `vST` | Σ itens (`fSomaBaseICMSST` / `fSomaValorICMSST`, já com a dedução do XML) — **difere** de `cad_nf.VALOR_ICMS_SUB` |
| `vFCP` / `vFCPST` / `vFCPSTRet` / `vFCPUFDest` | somas do laço (`ValorVCP`, `ValorVFCPST`…); `vFCP` 0 ⇒ `VALOR_TOTAL_FCP`; `vFCPST` 0 ⇒ `cad_nf.VALOR_FCPST` |
| `vII` / `vIPI` / `vIPIDevol` | `cad_nf.VALOR_II` / `VALOR_IPI` / `VALOR_IPI_DEVOLVIDO` |
| `vPIS` / `vCOFINS` | Σ itens |
| `vNF` | `vProd + vFrete + vSeg + vST + vOutro + vII + vIPI − vDesc + vFCPST + vIPIDevol`; menos `vFCPST` se passar de `cad_nf.TOTAL_NF` e nenhum item tiver `SOMAR_FCP_TOTAL_NOTA_FISCAL`; fórmulas próprias para importação RS/RO/SC e nota de ajuste. Não deduz `vICMSDeson` com `indDeduzDeson = 1`. |

---

## 13. Defeitos e o que fazer no Node

| # | Defeito no desktop | Onde | No Node |
|---|---|---|---|
| 1 | ST deduzida duas vezes (gravação nos casos A/B e bases duplas + XML `VALOR_SUBST − VALOR_SUBTR`); caso C sem dedução | `UTributos.pas:1238-1249`, `NFe.pas:9450-9455` | Decisão 1 (§7.5): uma dedução, valor líquido gravado, XML sem nova subtração. Caso C: confirmar com o fiscal |
| 2 | `DUPLA_4` usa as funções da `DUPLA_1` (com FCP 0) em vez de `getValor…BaseDupla4` | `UTributos.pas:1272-1276`, `1362-1366` | Base `B`, valor `B·(aE − aI)` |
| 3 | `DUPLA_3`: FCP sempre no valor e condicional na base; `DUPLA_2` ignora `SOMAR_FCP_BASE_CALCULO_ICMSST` | `UTributos.pas:1262-1271` | Usar o mesmo `fc` (condicional ao flag) na base e no valor em todas as duplas |
| 4 | Bases duplas deduzem `B·aI` sobre a base já com MVA, não o ICMS próprio | `uFRI:1532-1600` | Manter a fórmula (é a regra do cadastro), mas com valor ≥ 0 e sem dedução extra; levar ao fiscal |
| 5 | Pauta: `VA` não é calculado e fica o da linha/nota anterior (campo da classe) → `VALOR_MVA` errado e, com `APLIC_MVA = 'B'`, base = margem herdada | `UTributos.pas:1208-1236`, `1316-1333` | `VA = 0` (ou não aplicável) na pauta; zerar tudo por item |
| 6 | Pauta e `INCID_SUBST = 0` somam o IPI na base da ST ignorando `SOMAR_TOTAL_IPI_BASE_ICMSST`; pauta ignora `INCID_SUBST` | `UTributos.pas:1208-1227` | Respeitar o flag em todos os ramos; aplicar redução também na pauta (confirmar) |
| 7 | `INCID_SUBST = 0` é "sem redução" no cálculo e `pRedBCST = 100` no XML | `NFe.pas:9437-9441` | Tratar 0/NULL como 100 % de incidência nos dois; `pRedBCST` só se `0 < INCID < 100` |
| 8 | ST negativa não é limitada; base zerada e valor negativo gravado/somado e enviado | `UTributos.pas:1248-1249`, `1278-1279` | `max(0, …)` |
| 9 | CTM: `BASE_SUBST` usa `ICMS_TEMP`, que pode ser o ICMS a subtrair ou o **ICMS recolhido**; com `APLIC_MVA = 'A'` a margem não entra; entrada busca `regras_ativ` sem filtrar a regra | `UTributos.pas:1290-1337` | Usar explicitamente o ICMS próprio do item; definir com o fiscal se a margem entra; filtrar `REGRA` também na entrada |
| 10 | CST 51: valor do ICMS calculado com a base antiga (IPI dentro da redução) e totais acumulados antes do refazer | `UTributos.pas:1103-1125` | Calcular a base uma vez (IPI fora da redução no 51) e valor/diferimento/totais a partir dela |
| 11 | Item com `DIFER ≥ 95` (não 51) tem `vBC = 0` mas o total soma a base → rejeição 531 | `UTributos.pas:1100-1106` | Total = Σ itens; decidir a base do item (manter a base no diferimento total, como o 51) |
| 12 | Bases não arredondadas no código (IPI, ST, subtrair, PIS/COFINS, FCP, II, importação por dentro), arredondadas só pelo `decimal(10,2)`; FCP com 4 casas; `BASE_FCPST/VALOR_FCPST` em `float` | §1.3 | Arredondar cada base e valor do item em 2 casas (meio para cima) no serviço; totais = Σ dos itens já arredondados |
| 13 | `BASE_SUBTR` (MVA) gravada sem a redução `INCID_SUBTR`; MVA soma `TOTAL_IPI` e CTM `VALOR_IPI_ICMS` no presumido | `UTributos.pas:1144-1189` | Gravar a base reduzida nos dois ramos; mesma regra de IPI (definir qual) |
| 14 | OS 691 para Simples + CSOSN 900 nunca soma o IPI (`TOTAL_IPI = 0` fora do regime normal) | `UTributos.pas:1053-1069`, `980-1006` | Calcular o IPI do item independente do regime e decidir pelo flag |
| 15 | IPI na base do ICMS/ST calculado com `CST_IPI` vazio, com `IPI_DEVOLVIDO` e, no explícito, sem `SUBTRAI_DESCONTO_BASE_IPI` → diverge do `vIPI` | `UTributos.pas:980-1006`, `1196-1206` | Usar o `VALOR_IPI` efetivo do item (0 sem CST/IPI devolvido), com a mesma base do IPI |
| 16 | IPI por unidade: soma o II (R$) e subtrai o desconto (R$) da quantidade | `UTributos.pas:897-904`, `954-963` | Base = quantidade tributável; II e desconto não entram |
| 17 | PIS/COFINS: exclusão do ICMS usa o crédito do Simples (antes do zerar do CSOSN 101/201); subtrações após o `max(…,0)` podem deixar base negativa; por quantidade (CST 03) não calculado e `qBCProd` recebe R$; PIS-ST por unidade usa a base em R$ | `UTributos.pas:1393-1426`, `NFe.pas:9946-10012` | Decisão 4 com ICMS destacado; `max(0, …)` no fim; implementar por quantidade |
| 18 | FCP `BASE_ICMSST_DIFAL` sem ST usa `BASE_TEMP` (pode ser a base da ST com MVA ou a base do ICMS antes de zerar); com ST grava `BASE_FCP` = base ST com `VALOR_FCP = 0` e infla `cad_nf.BASE_FCP`; FCP normal sai como FCP-ST em item com ST interestadual | `UTributos.pas:1437-1456`, `NFe.pas:9458-9466` | Base explícita: ICMS do item × `INCIDENCIA_DIFAL` (DIFAL) ou base ST (FCP-ST); `BASE_FCP` só quando há `VALOR_FCP` |
| 19 | Lei 400: tela reduz a base do IPI, gravação/XML não | `NF.pas:18323-18385` | Decisão 3: IPI cheio; avisar o desktop |
| 20 | Desoneração zera o `vICMS` da nota inteira e rateia por todos os produtos | `NFe.pas:8448-8471`, `11343-11346` | Decisão 7 (§12.4) |
| 21 | Crédito do Simples substitui `DADOS5` inteiro e usa a alíquota do último item | `UTributos.pas:1656-1668` | Acrescentar a frase às observações, por alíquota |
| 22 | `DEDUCOES_ISS` da nota subtraída em cada item de serviço; `FloatToStr` monta SQL com vírgula decimal | `UTributos.pas:1570-1573`, `1633-1640` | Ratear a dedução; gravar com parâmetros |
| 23 | Sem transação: `DELETE` + `INSERT`s + `UPDATE` (erro do `UPDATE` engolido); `REGRA_FCP` consultada a cada item | `UTributos.pas:651`, `1516`, `1711` | Uma transação; carregar regras uma vez |
| 24 | `vST` do XML (Σ itens com dedução) ≠ `cad_nf.VALOR_ICMS_SUB` (sem dedução) → financeiro/total da nota divergem do XML | `UTributos.pas:1373`, `NFe.pas:11445-11448` | Com a decisão 1 os dois passam a ser a mesma soma |
| 25 | `TOTAL_PRODUTOS` soma `TOTAL` (7 casas) enquanto o cálculo usa `RoundDec(TOTAL,2)`; tipo `L` calcula sobre `VALOR_UNITARIO` mas totaliza `TOTAL` | `UTributos.pas:812-815`, `1523` | Arredondar o total do item uma vez e usar o mesmo valor no cálculo e no total |
| 26 | `vNF` não deduz `vICMSDeson` quando `indDeduzDeson = 1` | `NFe.pas:11536-11538` | Deduzir (regra da NT), confirmar com o fiscal |

Arredondamento no Node: `ROUND_HALF_UP` em 2 casas com aritmética decimal (sem ponto flutuante), aplicado nos mesmos
pontos em que o desktop usa `RoundDec` e também nas bases hoje deixadas para o MySQL; nos testes de comparação, aceitar
diferença de R$ 0,01 só onde o desktop depende do `Currency` (4 casas, bancário) das bases duplas.
