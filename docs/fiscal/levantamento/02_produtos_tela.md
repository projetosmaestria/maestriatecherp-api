# 02 — Itens de produto na tela da nota (NF.pas, Grid2)

Levantamento só de leitura do desktop (`/Users/rodneyfarias/newsax`, ramo develop). Escopo: os impostos que a decisão manda calcular **como a tela** — DIFAL, desoneração, ICMS monofásico (CST 61), ICMS recolhido, II/importação (UF `EX`), FCP, FCP-ST e FCP do DIFAL —, o rateio de frete, seguro, outras despesas e desconto do cabeçalho entre os itens, o total líquido do item, os totais de produtos e o total da nota. Também a semântica de arredondamento (`RoundDec`, `StrToFloat2`, `Currency`, `FormatFloat`).

Fontes, com as linhas do arquivo convertido para UTF-8/LF (iguais às do original):

| Arquivo | Rotinas |
|---|---|
| `Forms And Units/VENDAS/NF.pas` | `RecalcTributos` 6738, `TotalizaProd` 17952, `TotalizaNF` 19289, `edtTotDescProdutoExit` 47191, `getBaseCalculoICMSST` 37716, `getValorDIFAL` 37914, `getValorICMSST` 37959, `isProdutoDIFAL` 5228, `pmmVisualizarClculoDIFAL1Click` 40459, gravação `mvto_produtos` ~31440-31670 |
| `Forms And Units/_Shared/Funcoes.pas` | `StrToFloat2` 1365, `RoundDecimal` 2261, `TruncDec` 2273, `RoundDec` 2278, `FuncaoCamex` |
| `Forms And Units/_Shared/uFuncoesRegrasImpostos.pas` | `RegraICMS_New` 264, `RegraFCP` 1063, `getValorDIFALBaseDupla` 1512, `getValor*ICMSSTBaseDupla*` 1532-1690 |
| `Forms And Units/_Shared/UTributos.pas` | `TTributos.ZeraVariaveis_x` 1845 (campos `Double`, linhas 57-59) |
| `Forms And Units/VENDAS/NFe.pas` | DIFAL/FCP no XML 10115-10360 |

Convenções deste documento: `nf.pas:NNNN` = linha do NF.pas; `r2(x)` = `RoundDec(x, 2)` do desktop; `round2(x)` = arredondamento proposto para o Node (meio para cima, uma vez). Percentuais da grade estão em "por cento" (ex.: 18 = 18 %).

---

## 1. Arredondamento e tipos numéricos

### 1.1 `RoundDec(Valor: Extended; Casas: Integer): Extended` (Funcoes.pas:2278)

```pascal
Potencia := Power(10, Casas + 1);
Valor    := Trunc(Valor * Potencia) / Potencia;      // 1) trunca em Casas+1
Potencia := Power(10, Casas);
Result   := Round(Valor * Potencia) / Potencia;      // 2) Round do Delphi (banqueiro)
Potencia := Power(10, Casas + 1);
Difer    := Round((Abs(Valor) - Abs(Result)) * Potencia);
if Difer >= 5 then                                   // 3) corrige o banqueiro p/ "meio para cima"
  Result := Result + 10^-Casas  (com o sinal de Result)
```

Semântica resultante:

1. **Trunca em `Casas + 1` casas** (em direção a zero). Tudo além da casa `c+1` é descartado: `1,23499` → `1,234`.
2. `Round` do Delphi arredonda o empate para o par (banqueiro): `122,5` → `122`.
3. A correção soma uma unidade quando o dígito `c+1` era ≥ 5 e o passo 2 arredondou para baixo. **Resultado: meio para longe do zero, decidido só pelo dígito `c+1`** (`1,225` → `1,23`; `−1,225` → `−1,23`; `1,2249` → `1,22`).
4. **Efeito do binário/Extended**: o truncamento é feito sobre o valor binário. `Double` de entrada é estendido para `Extended` (64 bits de mantissa, ~19 dígitos), então valores decimais que em binário ficam logo abaixo do empate **caem para baixo**: `1,005` (Double = 1,00499999999999989…) → `×1000 = 1004,99999…` → trunca `1004` → `1,00`. Já valores que nascem de contas (ex.: `0,1 × 3`) podem ficar logo acima e subir. Na prática, a casa de empate depende de como o valor foi obtido.
5. Valores negativos: simétrico (trunc em direção a zero e correção com o sinal).

`RoundDecimal(var AValue: Double; ADecimal)` (Funcoes.pas:2261) é só `AValue := RoundDec(AValue, ADecimal)`. `TruncDec` = `Trunc(v × 10^c) / 10^c`.

**`Round` puro do Delphi** (banqueiro, sem a correção) aparece na gravação: `'(' + IntToStr(Round(x * 100)) + '/100)'` em todos os valores de `mvto_produtos` (nf.pas:31570-31600). Como as células já vêm com 2 casas, o efeito costuma ser nulo; para colunas com mais casas, o empate vai para o par.

### 1.2 `StrToFloat2(ValorString): Double` (Funcoes.pas:1365)

Remove o separador de milhar (`ThousandSeparator`, `.` no Brasil), `Trim`, e faz `StrToFloat` com o separador decimal do Windows (`,`). Texto vazio ou inválido → `0` (o `except` engole o erro). **Não arredonda nada por si**: o arredondamento vem do formato com que a célula foi escrita.

### 1.3 Leitura de célula já volta arredondada pelo formato

Toda conta de `TotalizaProd` lê a grade com `StrToFloat2(Grid2.Cells[...])`, e as células foram gravadas com `FormatFloat`. Portanto cada valor lido **já está arredondado** nas casas do formato da coluna:

| Coluna | Formato ao escrever | Casas lidas |
|---|---|---|
| `TOT_PROD`, `VDESC_PROD`, `FRETE_PROD`, `SEGURO_PROD`, `OUTRAS_PROD`, `ADUAN_PROD`, `IOF_PROD` | `#,##0.00` | 2 (exceto item importado de XML: `TOT_PROD` com 10 casas, nf.pas:4350) |
| `UNIT_PROD` | `FORM_UNIT` (casas de `ZCAD_FILIALDECIMAL_PROD_UNIT`) | `DEC_UNIT` |
| `ICMS_PROD`, `INCI_PROD`, `RECOL_PROD`, `DIFER_PROD`, `SUBST_PROD`, `ISUBST_PROD`, `MARG_PROD`, `ASUBTR_PROD`, `ISUBTR_PROD`, `FCP_PROD`, `PIS_PROD`, `COFINS_PROD`, `TEC_PROD` | `#,##0.00` | 2 |
| `PERCENTUAL_REGRA_ICMS_DIFAL_PRODUTO`, `INCIDENCIA_REGRA_ICMS_DIFAL_PRODUTO` | `#,##0.00` | 2 |
| `IPI_PROD` | `#,##0.00` (alíquota) / `#,##0.0000` (R$ por unidade) | 2 / 4 |
| `PAUTA_PROD` | `#,##0.000000` | 6 |
| `ALIQUOTA_ICMS_MONOFASICO_PRODUTO` | `#,####0.0000` | 4 |
| `BASE_ICMS_MONOFASICO_PRODUTO` (é uma **quantidade**) | `#,##0.00` | 2 (perde casas da quantidade) |
| `VALOR_REGRA_ICMS_DIFAL_PRODUTO`, `BASE_DIFAL_PRODUTO`, `VALOR_ICMS_PRODUTO`, `VALOR_ICMS_MONOFASICO_PRODUTO` | `#,##0.00` | 2 |

`FormatFloat` arredonda o **decimal obtido do valor binário** (meio para longe do zero sobre os dígitos gerados a partir do `Extended`). Para valores cujo binário fica abaixo do empate (`2,675` → 2,67499999…), o resultado depende da precisão usada na conversão — **a confirmar em teste no desktop** (não há o fonte da VCL no repositório). O total do DIFAL da nota é a soma dessas células já arredondadas (nf.pas:18590).

Os campos do cabeçalho são `TCurrencyEdit` (RxLib) com `DisplayFormat = '#,##0.00'` e `DecimalPlaces` padrão 2 (NF.dfm: `edtValFrete` 7281, `edtTotDescProduto` 9742, `edtTotalFatura` 10186, `edtBsCalcICMS` 10870, `edtTotalICMS` 10889). No RxLib o `Value` é `Extended`; a releitura de `Value` passa pelo texto do campo, o que tende a devolver o valor nas casas de `DecimalPlaces` — **a confirmar** (o fonte do RxLib não está no repositório). Os acumulados `edtBsCalcII.Value := edtBsCalcII.Value + …` dependem disso.

### 1.4 `Currency` × `Double`

- `Currency` = inteiro de 64 bits escalado por 10.000 (4 casas fixas). Atribuir um `Double` a uma `Currency` **arredonda em 4 casas** (empate para o par, modo padrão da FPU). Somas de `Currency` são exatas.
- Em `TotalizaProd` (nf.pas:17955) são `Currency`: `TOTAL_UNI`, `TOTAL_GERAL`, `TOTAL_DESC`, `DES_PROD`, `ICMS`, `RECOL`, `INCIDENCIA`, `DESONERACAO`, `DIFER`, `pSUBST`, `INCID_SUBST`, `MARGEM`, `ALIQ_SUBTR`, `INCID_SUBTR`, `COFINS`, `PIS`, `FRETE`, `SEGURO`, `OUTRAS`, `OUTRAS_ICMS`, `CALC_CTM`, `CTM_API`, `ALIQ_FCP`. Como vêm de células com ≤ 2 casas, a `Currency` não muda nada nelas.
- São `Double`: `TOTAL_IPI`, `ICMS_TEMP`, `BASE_TEMP`, `II`, `VA`, `Perc*`, `VAL_*`/`TOTAL_*` do rateio, `BASE_DIFAL`, `PERCENTUAL_DIFAL`, e todos os campos `fBase*x`/`fValor*x` de `TTributos` (UTributos.pas:57-59). Os acumulados globais da nota (`BASE_PRODUTOS`, `TOTAL_DIFAL`, `VALOR_ICMS`, `VALOR_ICMS_DESONERACAO`, `VALOR_SUBST`, `VALOR_RECOL`…) são `Double` (nf.pas:2209-2213); `VAL_FRETE`, `DESP_ADUAN`, `DESP_IOF` globais são `Currency` (nf.pas:2208) — e `TotalizaProd` tem um `VAL_FRETE: Double` **local** que esconde o global.
- `getValorDIFALBaseDupla` e `getValor*ICMSSTBaseDupla*` usam `Currency` nos intermediários: **cada passo é arredondado em 4 casas** (ICMS interestadual, base 1, base 2, ICMS interno).
- `RecalcTributos` (nf.pas:6742) declara `VAR_ICMS`, `VAR_INCI`, `VAR_DIFER`, `VAR_FCP`… como `Currency` e `VAR_IPI`, `VALOR_II`, `BASE_II` como `Double`; `AliquotaDIFALICMS`/`incidenciaDIFALICMS` como `Double` (vêm de `AsCurrency`).

**No Node:** trabalhar com valores decimais exatos (centavos inteiros ou biblioteca decimal), **uma** função `round2` meio para cima (longe do zero) sobre o valor decimal, aplicada nos mesmos pontos em que o desktop arredonda o valor final de cada imposto. Não emular truncamento em `c+1`, o `Extended` nem os arredondamentos em 4 casas da `Currency` (não é possível reproduzir o `Extended` em JavaScript bit a bit). Diferenças de 1 centavo em valores de empate binário (ex.: x,xx5 vindo de multiplicação) são esperadas e devem ser listadas no teste dourado como "arredondamento", não como erro.

---

## 2. Ordem de execução

```
(edição do item / troca de cliente, transação, UF, consumidor final, presença, frete, regra…)
   └─ RecalcTributos(Prod_Troc, AItemDevolucao)            nf.pas:6738
        ├─ se cbxTributos marcado: para cada item X de Grid2
        │    1. IPI e II (RegraIPIeII_New) + reajuste de TOT_PROD/UNIT_PROD na importação   6831-6900
        │    2. ICMS (RegraICMS_New ou RegraICMS_Devolucao) → colunas do item               6903-6997
        │    3. PIS/COFINS (RegraCofins)                                                     6999-7096
        │    4. FCP (RegraFCP), só se VAR_ICMS > 0 ou VAR_SUBST > 0                          7100-7114
        ├─ senão: zera as colunas de tributo e tira o II de TOT_PROD na importação          7236-7330
        ├─ TotalizaProd                                                                     17952
        ├─ (serviços) TotalizaServ
        └─ calcularIBSCBS
TotalizaProd(AAtualizarParcelas, AAtualizarTransporte)     nf.pas:17952
   1. somatório dos itens "aprovados" → edtTotBrutoProd, desconto, peso, volumes        18030-18118
   2. desconto total do cabeçalho (edtTotDescProduto) e seu máximo                       18100-18138
   3. rateio de frete, seguro, outras, aduaneiras e IOF entre os itens                    18140-18236
   4. se cbxTributos: por item — II, IPI, PIS/COFINS, ICMS, recolhido, DIFAL, desoneração,
      crédito SN, ST (MVA/CTM), monofásico, FCP/FCP-ST, retenções, incidências            18246-19058
   5. calcularIBSCBS(false); TotalizaNF                                                    19062-19063
   6. se valorDesoneracao > 0: edtTotalICMSDesoneracao := valor; edtBsCalcICMS := 0;
      edtTotalDIFAL := 0                                                                   19065-19070
TotalizaNF                                                  nf.pas:19289 → total da nota e parcelas
```

Quem chama `TotalizaProd` diretamente (sem `RecalcTributos`): saída de `edtValFrete` (`edtValFreteExit` 23590, com `AAtualizarTransporte = false`), `edtValSeguro` (47850), `edtTotalOUTROS` (23558), `edtTotDescProdutoExit` (47191, no fim), `ckbSomarOutrasDespesasBaseICMS`/`ckbSomarIPIBaseICMSDevolucao` em devolução (23053-23070). `ckbReterValorDesoneracao`, `edtTotalICMSDesoneracao` e `edtTotalICMSREC` (com foco) chamam só `TotalizaNF`.

**No Node:** uma função pura por item na ordem acima, depois os totais; o rateio do cabeçalho (desconto e despesas) acontece **antes** dos impostos do item. Os gatilhos de tela viram simplesmente "recalcular tudo" a cada requisição.

---

## 3. `RecalcTributos` — regras e o que vai para cada coluna (nf.pas:6738)

Só roda com `edtCodCliFor.Value > 0`. Com `cbxTributos` desmarcado, zera os tributos (seção 3.5).

### 3.1 IPI e II (6831-6900) — só se regra automática (`RIPI_PROD > 0` ou `STIPI_PROD = ''`) ou recálculo do XML de entrada

`RegraIPIeII_New(... 'E'|'S' ..., cmbConsumoFinal.Text[1], ..., cmbTransacao.Tag, ..., Cad.ZCAD_FILIALFILIAL)`; o sentido é `'E'` quando entrada não-devolução ou saída devolução.

Importação (`ENT_SAI = 'E'` e `UF_ORIG = 'EX'`) **quando a TEC da regra difere da TEC da célula** (6851-6876) — `TOT_PROD` é tratado como "com II por dentro":

```
L     = TOT_PROD − VDESC_PROD        se ZCAD_FILIALTIPO_DESC_TRIBUT = 'I'
      = TOT_PROD                     senão
II_ant  = L × TEC_ant / (TEC_ant + 100)
BASE_II = L − II_ant
II_novo = r2(BASE_II × TEC_nova / 100)
TOT_PROD  = BASE_II + II_novo (+ VDESC_PROD se 'I')      (FormatFloat 2 casas)
UNIT_PROD = TOT_PROD / QTDE_PROD                         (FORM_UNIT)
TEC_PROD  = TEC_nova
```

Colunas gravadas: `RIPI_PROD`, `STIPI_PROD`, `TIPI_PROD` ('Alíquota (%)' ou 'Val. p/ un. (R$)'), `IPI_PROD`, `SUBTRAIR_DESCONTO_BASE_IPI_PRODUTO`, `SOMA_II_TOTAL_PRODUTO` (= `IIIncideTotalProdutos` da regra), `FIPI_PROD`, `JIPI_PROD`.

### 3.2 ICMS (6903-6997) — só se regra automática (`RICMS_PROD > 0` ou CST com ≤ 1 caractere), devolução com regime diferente (`bRecalcDevolucao`) ou recálculo do XML

`RegraICMS_New(..., UF_ORIG, UF_DEST, REGIME_ORIG, ATIV_EMPR_ORIG, ATIV_EMPR_DEST, CONTRIB_DEST, cmbConsumoFinal.Text[1], TRAN_TIPO, SUFR…, LOCAL_DEST, produto, cmbTransacao.Tag, REGIME_DEST, ZCAD_FILIALFILIAL, …, clienteID (só na saída), cmPresenca.ItemIndex, cmbModalidFrete.ItemIndex)`.

Dentro de `RegraICMS_New` (uFRI:264-560), o que interessa a este documento:

- **UF de destino da busca**: se consumidor final = 'S', `AIndicadorPresenca = 1` e `AModalidadeFrete = 5`, busca a regra com a **UF de origem** (venda presencial sem frete = operação interna). Os índices: `cmPresenca` 0..5 = códigos 0..5 e 6 = código 9; `cmbModalidFrete` 0..4 = códigos 0..4 e **5 = "(Sem Frete)" = código 9** da NF-e.
- Da regra: `ALIQUOTA_DIFAL`, `CALCULAR_ALIQUOTA_DIFAL = 'S'`, `BASE_CALCULO_ALIQUOTA_DIFAL` ('UNICA'/'DUPLA'), `INCIDENCIA_DIFAL`, `USAR_DESONERACAO = 'S'`, `REC_ICMS`, `DIFER`, `INCID_ICMS`, `ALIQ_ICMS` (ou alíquota mensal do Simples), `BASE_CALCULO_ALIQUOTA_ICMSST`, `SOMAR_FCP_BASE_CALCULO_ICMSST` etc.
- Sem regra: DIFAL desligado, `IncidenciaDIFAL = 100`, `usarDesoneracao = False`.
- **`Cad.ZCAD_PARACALCULO_DIFAL_INTERESTADUAL = 'FIXO'`** (uFRI:536-556): se consumidor final = 'S' e `UFOrig <> UFDest` e não (presencial e sem frete), **sobrescreve** a regra: `AliquotaDIFAL = BuscarAliquotaInterEstadual(UFDest, UFDest)` (alíquota interna do destino), `CalcularAliquotaDIFAL = True`, `IncidenciaDIFAL = 100`, base 'DUPLA' se a UF está em `TUFDestinoDIFALBaseDupla`, senão 'UNICA'. Não confere contribuinte nem UF 'EX'.

Colunas escritas por item (6930-6997):

| Coluna | Valor |
|---|---|
| `RICMS_PROD` | código da regra |
| `CALCULAR_REGRA_ICMS_DIFAL_PRODUTO` | 'S'/'N' |
| `PERCENTUAL_REGRA_ICMS_DIFAL_PRODUTO` | `AliquotaDIFAL` (2 casas) |
| `BASE_CALCULO_ICMS_DIFAL_PRODUTO` | 'UNICA'/'DUPLA' |
| `INCIDENCIA_REGRA_ICMS_DIFAL_PRODUTO` | `IncidenciaDIFAL` (2 casas) |
| `USAR_DESONERACAO_ICMS_PRODUTO` | `BoolToStr(usarDesoneracao)` |
| `BASE_CALCULO_ICMS_ICMSST_PRODUTO`, `SOMAR_FCP_BASE_CALCULO_ICMSST_PRODUTO` | tipo de base dupla da ST, somar FCP na base da ST |
| `SOMA_IPI_BASE_PRODUTO`, `SOMA_IPI_BASE_ICMS_PRESUMIDO_PRODUTO`, `SUBTRAI_DESCONTO_BASE_ICMS_PRODUTO`, `SOMA_PIS/COFINS/II_BASE_ICMS_PRODUTO`, `CALCULO_IMPORTACAO_BASE_ICMS_PRODUTO`, `CALCULO_IMPORTACAO_TOTAL_NF_IGUAL_BASE_ICMS_PRODUTO`, `SOMA_FRETE_BASE_ICMS_PRODUTO` | da `TRegraICMS` |
| `ALIQUOTA_ICMS_MONOFASICO_PRODUTO` | `TRegraICMS.AliquotaICMSMonofasico` (4 casas) |
| `VALOR_ICMS_MONOFASICO_PRODUTO` | `BASE_ICMS_MONOFASICO_PRODUTO × Aliq / 100` (recalculado depois em `TotalizaProd`) |
| `STICMS_PROD` | origem da célula + `TRAT_TRIBUT` da regra |
| `ICMS_PROD`, `INCI_PROD`, `RECOL_PROD`, `DIFER_PROD`, `SUBST_PROD`, `ISUBST_PROD`, `PAUTA_PROD`, `MARG_PROD`, `ASUBTR_PROD`, `ISUBTR_PROD`, `INDECF_PROD`, `JICMS_PROD`, `JSUBST_PROD`, `CRED_*` | da regra |
| `DESONERACAO_PROD`, `INCIDENCIA_PIS`, `INCIDENCIA_COFINS` | `VAR_DESONERACAO`, `VAR_INCIDENCIA_PIS/COFINS` — **variáveis nunca atribuídas** em `RecalcTributos` (lixo de pilha; ver defeitos) |
| CST ≠ 61 | zera `ALIQUOTA_`, `BASE_` e `VALOR_ICMS_MONOFASICO_PRODUTO` (6990-6996) |

### 3.3 FCP (7100-7114)

`RegraFCP(VAR_FCP, UF_DEST, TRAN_TIPO, produto, CONTRIB_DEST, cmbConsumoFinal.Text[1], ATIV_EMPR_DEST, baseAliquotaFCP, bSomarTotalNotaFCP)` **só se `VAR_ICMS > 0` ou `VAR_SUBST > 0`**. A regra (uFRI:1063) filtra `regras_fcp` por transação, UF de destino, contribuinte, consumidor final, atividade e produto (`itens_regra_fcp` **sem filtrar o tipo** do item). Colunas: `RFCP_PROD`, `FCP_PROD` (alíquota), `BASE_ALIQUOTA_FCP_PRODUTO` ('BASE_ICMS…' = `tbaFCPICMS` ou `'BASE_ICMSST_DIFAL'` = `tbaFCPICMSST_DIFAL`), `SOMAR_TOTAL_FCP_PRODUTO`.

### 3.4 PIS/COFINS (6999-7096)

Fora do escopo deste documento (segue a gravação/UTributos), exceto as colunas que entram no total da nota: `RETER_VALOR_PROD`, `SOMA_PIS_TOTAL_VENDA_PRODUTO`, `SOMA_COFINS_TOTAL_VENDA_PRODUTO`.

### 3.5 Tributos desligados (7236-7330)

Na importação tira o II de `TOT_PROD` (`TOT_PROD = BASE_II (+ VDESC se 'I')`, `UNIT = TOT/QTDE`) e zera TEC, IPI, ICMS, ST, PIS/COFINS, FCP; `SOMA_FRETE_BASE_ICMS_PRODUTO = True`, CST PIS/COFINS '99'.

---

## 4. `TotalizaProd` — totais de produtos e rateio (nf.pas:17952)

Não roda para `TRAN_TIPO = 'H'` (conhecimento de transporte).

### 4.1 Itens que entram nos totais (18033-18056)

Item "aprovado" quando `APROV_PROD` ∈ {'A','P'}, ou 'C' com `TRAN_CUSTO_CORTESIA_PROD = 'S'`, ou 'G' com `TRAN_CUSTO_GARANTIA_PROD = 'S'`, ou 'D' com `TRAN_CUSTO_REPASSE_PROD = 'S'`. Só esses somam:

```
edtTotBrutoProd (TOTAL_GERAL) = Σ TOT_PROD
TOTAL_DESC                    = Σ VDESC_PROD   (com ajuste de DESCONTO_PERMUTA_PRODUTO, ver defeitos)
TOTAL_ORIGPROD                = Σ UNITORIG_PROD × QTDE_PROD
edtPeso_Liquido               = Σ PESO_PROD × QTDE_PROD × QUNID_PROD     (se MODELO ≠ 65 e frete ≠ "Sem frete")
edtQtdeVol                    = Σ VOLUMES_PRODUTO
```

Desconto do cabeçalho (18100-18138): `edtTotDescProduto.Value = TOTAL_DESC` (na permuta: `edtTotalFatur_E` se `TRAN_PERMITI_DESCONTO = 'S'`). Máximo: `TOTAL_GERAL − Σ TOTMIN_PROD` em venda/transferência/pedido sem `PermDesconto`.

### 4.2 Rateio do desconto do cabeçalho (`edtTotDescProdutoExit`, nf.pas:47191)

Quando o usuário digita o desconto total (`edtTotDescProduto` ou `edtPercDescProd`):

```
PercDesc = edtTotDescProduto × 100 / edtTotBrutoProd           (Double, sem arredondar)
para cada linha i, exceto a última:
   se TOT_PROD_i > 0:
      VDESC_i = Trunc(TOT_PROD_i × PercDesc) / 100 + SOBRA        ← TRUNCADO no centavo
      SOBRA = 0
      se venda/transf./pedido sem PermDesconto e TOT_i − VDESC_i < TOTMIN_i:
          SOBRA = VDESC_i − (TOT_i − TOTMIN_i);  VDESC_i = TOT_i − TOTMIN_i
      TOTAL_DESC += VDESC_i
   senão VDESC_i = 0
última linha: VDESC_n = edtTotDescProduto − TOTAL_DESC  (mesma trava do mínimo; se TOT_n = 0, VDESC_n = 0)
PDESC_i = VDESC_i × 100 / TOT_i   (2 casas)
repete a passada no máximo 2 vezes enquanto SOBRA > 0
```

Antes disso, se `Cad.ZCAD_PARAPERMITIR_VENDA_ABAIXO_CUSTO <> 'S'`, sem a permissão 031.22, na saída que não é devolução: bloqueia se `Σ TOT − desconto < Σ CMED_PROD × QTDE`.

Campos: `edtTotDescProduto`, `edtPercDescProd`, `edtTotBrutoProd`; parâmetros `ZCAD_PARAPERMITIR_VENDA_ABAIXO_CUSTO`, `TRAN_TOTAL_ENTRADA_DESCONTO_PERMUTA`, `edtTotalFatur_E` (permuta).

**No Node:** em centavos inteiros: `vdesc_i = floor(tot_i × desconto / bruto)` (truncado, exato, sem passar por percentual em ponto flutuante) para todos menos o último elegível, que recebe a sobra; aplicar a trava do preço mínimo como o desktop. O "último" deve ser o **último item com total > 0** (o desktop perde a sobra se a última linha tiver total zero).

### 4.3 Rateio de frete, seguro, outras despesas, aduaneiras e IOF (18140-18236)

```
L = edtTotBrutoProd − edtTotDescProduto           (só itens aprovados)
se L > 0:  PercFrete  = edtValFrete    × 100 / L
           PercSeguro = edtValSeguro   × 100 / L
           PercOutras = edtTotalOUTROS × 100 / L
           PercAduan  = DESP_ADUAN     × 100 / L
           PercIOF    = DESP_IOF       × 100 / L
senão todos 0  (tudo vai para o último item)
para cada linha X (TODAS as linhas, aprovadas ou não):
   se X é a última linha:  VAL = total do cabeçalho − Σ já rateado
   senão:                  VAL = r2((TOT_PROD_X − VDESC_PROD_X) × Perc / 100);  acumula
   RoundDecimal(VAL, 2)  → FRETE_PROD, SEGURO_PROD, OUTRAS_PROD, ADUAN_PROD, IOF_PROD
```

Ou seja: o rateio é **proporcional ao valor líquido do item (total − desconto)**, arredondado (não truncado) em 2 casas, e **o último item recebe a sobra**. Aduaneiras e IOF ficam como hoje (decisão 13: fora das bases).

Campos: `edtValFrete`, `edtValSeguro`, `edtTotalOUTROS`, `edtTotBrutoProd`, `edtTotDescProduto`; globais `DESP_ADUAN`, `DESP_IOF` (importação).

**No Node:** `valor_i = round2(despesa × liquido_i / L)` (sem o percentual intermediário), sobra no último item com líquido > 0; considerar só os itens que entram no total (ver defeitos D-03).

### 4.4 Total líquido do item

A tela **não tem coluna de total líquido**; em todas as contas o líquido do item é `TOTAL_UNI − DES_PROD`, onde (18253-18262):

```
TOTAL_UNI = UNITORIG_PROD e QTDE = 1     se TRAN_TIPO = 'L' (complemento)
          = TOT_PROD      e QTDE = QTDE_PROD   nos demais
DES_PROD  = VDESC_PROD
```

`TOT_PROD` na tela é `FormatFloat('#,##0.00', QTDE × UNIT)` (ex.: nf.pas:11798, 19650, 21503; na inclusão do pedido `r2(QUANTIDADE × PRECO)`, 9138). **Na gravação** para NF-e/NFC-e (modelo 55/65) o `TOTAL` de `mvto_produtos` é recalculado em cascata: `fTotal = QTDE×QUNID × UNIT/QUNID`, depois `RoundDec` em `DEC_UNIT` casas, `DEC_UNIT−1`, … até 2 (nf.pas:31532-31548; mesma coisa em 27026-27047). Esse é o valor que vira `vProd` no XML e pode diferir de 1 centavo de `TOT_PROD` (ex.: 1,2345 com `DEC_UNIT = 4`: cascata 1,2345 → 1,235 → 1,24; direto → 1,23).

**No Node:** `vProd_i = round2(qtde × unitário)` uma vez só; `líquido_i = vProd_i − desconto_i`; "total do item" = líquido + IPI + ST + FCP-ST (se soma) + frete + seguro + outras − desoneração (se retida) + PIS/COFINS somados, de modo que `Σ itens = total da nota` (o desktop não calcula esse total por item).

---

## 5. Impostos por item em `TotalizaProd` (18246-19058)

`FTrib.ZeraVariaveis_x` zera as bases/valores de cada item, **exceto `fBaseFCPx` e `fValorFCPx`** (UTributos:1845).

Leituras do item: `ICMS = ICMS_PROD`, `RECOL = RECOL_PROD`, `INCIDENCIA = INCI_PROD`, `DIFER = DIFER_PROD`, `FRETE`, `SEGURO`, `OUTRAS`, `ALIQ_FCP = FCP_PROD`, `baseAliquotaFCP = BASE_ALIQUOTA_FCP_PRODUTO`.

### 5.1 II — importação (`ENT_SAI = 'E'` e `UF_ORIG = 'EX'`) (18288-18343 / 18349-18372)

```
L  = TOTAL_UNI − DES_PROD          se TIPO_DESC_TRIBUT = 'I'
   = TOTAL_UNI                     se 'E'
II = L × TEC / (TEC + 100)          (sem arredondar)
se II > 0:
   se SOMA_II_TOTAL_PRODUTO (padrão True):  fValorIIx = II;  fBaseIIx = L − II        (II "por dentro" do total)
   senão:                                   fBaseIIx = L;    fValorIIx = L × TEC / 100 (sem arredondar)
                                            e, no desconto explícito, o II entra na base do IPI
   edtBsCalcII += fBaseIIx;  edtTotalII += fValorIIx;  TOTBASE_II, TOTVALOR_II idem
```

O II não entra no total da nota (seção 6): com `SOMA_II_TOTAL_PRODUTO`, ele já está dentro de `TOT_PROD`; sem, ele fica fora do total. Ele entra na base do ICMS se `SOMA_II_BASE_ICMS_PRODUTO` e pode sair da base do PIS/COFINS. "Cálculo de importação na base do ICMS" (`CALCULO_IMPORTACAO_BASE_ICMS_PRODUTO`, 18546-18557): `fBaseICMSx = fBaseICMSx / ((100 − ICMS)/100)` (ICMS por dentro).

Campos/parâmetros: `Cad.ZCAD_FILIALTIPO_DESC_TRIBUT` ('I' implícito = subtrai desconto; 'E' explícito), `TEC_PROD`, `SOMA_II_TOTAL_PRODUTO`, `ENT_SAI`, `UF_ORIG`.

**No Node:** igual, com `valor_II = round2(...)` no fim do item (o desktop não arredonda o II por item — o campo mostra 2 casas e a gravação/XML seguem UTributos; ver 01_*). Só para entrada com remetente `EX`.

### 5.2 Base e valor do ICMS (resumo, para o DIFAL/FCP)

```
OUTRAS_ICMS   = OUTRAS se ckbSomarOutrasDespesasBaseICMS marcado, senão 0
freteBaseICMS = FRETE, ou 0 se SOMA_FRETE_BASE_ICMS_PRODUTO = False
VALOR_IPI_ICMS = IPI do item se (REGIME_ORIG = 'N', não Lei 400) e
                 ((consumidor final 'S' e TRAN_TIPO ≠ 'D') ou ckbSomarIPIBaseICMSDevolucao visível e marcado)
impostosBaseICMS = PIS/COFINS/II do item conforme SOMA_*_BASE_ICMS_PRODUTO
L = TOTAL_UNI − DES_PROD   (ou TOTAL_UNI se TIPO_DESC_TRIBUT='E' e SUBTRAI_DESCONTO_BASE_ICMS_PRODUTO ≠ 'S')
fBaseICMSx = r2((L + freteBaseICMS + SEGURO + OUTRAS_ICMS + VALOR_IPI_ICMS + impostosBaseICMS) × INCIDENCIA/100)
  (entrada EX ou SN com CSOSN 900: troca VALOR_IPI_ICMS por TOTAL_IPI)                       18513-18541
ICMS_TEMP  = r2(fBaseICMSx × ICMS/100)
fValorICMSx = r2(ICMS_TEMP × (100 − DIFER)/100);  fValorDiferx = ICMS_TEMP − fValorICMSx       18559-18564
se fValorICMSx ≤ 0: fBaseICMSx = 0                                                            18570
```

### 5.3 ICMS recolhido (18565-18568)

```
BASE_TEMP = fBaseICMSx            (lido ANTES de zerar a base quando o ICMS é zero)
recol_i   = r2(BASE_TEMP × RECOL_PROD / 100)
VALOR_RECOL += recol_i;  FTrib.fValorRecICMSx = VALOR_RECOL   (← acumulado da nota, não do item)
edtTotalICMSREC = VALOR_RECOL    (TotalizaNF:19365) — entra no total da nota
```

Campo `edtTotalICMSREC` é editável (com foco dispara `TotalizaNF`), mas `TotalizaProd` o sobrescreve.

**No Node:** `recolhido_i = round2(base_ICMS_i × aliq_recol / 100)`, guardado por item; o total é a soma; entra no total da nota.

### 5.4 DIFAL na tela (18575-18590, `getValorDIFAL` 37914)

```
se fBaseICMSx = 0 e DIFER ≥ 95:   B = BASE_TEMP   (base antes de zerar)
senão:                            B = fBaseICMSx
BASE_PRODUTOS += B;  BASE_DIFAL_PRODUTO = B
VALOR_REGRA_ICMS_DIFAL_PRODUTO = FormatFloat(2, getValorDIFAL(B, X))
TOTAL_DIFAL += valor lido da célula (2 casas)          → edtTotalDIFAL (não entra no total da nota)
```

`getValorDIFAL(B, X)` — só se `CALCULAR_REGRA_ICMS_DIFAL_PRODUTO = 'S'`; senão 0:

```
inc  = INCIDENCIA_REGRA_ICMS_DIFAL_PRODUTO;  perc = PERCENTUAL_REGRA_ICMS_DIFAL_PRODUTO;  aInter = ICMS_PROD
'DUPLA':  getValorDIFALBaseDupla(B, perc, aInter)        ← a incidência NÃO é aplicada
          vInter = B × aInter/100;  B1 = B − vInter;  B2 = B1 / (1 − perc/100);  vInt = B2 × perc/100
          DIFAL = vInt − vInter                          (Currency: cada passo em 4 casas)
'UNICA':  DIFAL = (B × inc/100) × perc/100 − B × aInter/100
sem arredondamento, sem piso em zero (pode sair negativo e é gravado negativo)
```

A tela **não confere** UF, consumidor final, contribuinte nem UF `EX`: depende só do 'S' da regra (ou do `FIXO`, seção 3.2). A alíquota interestadual é sempre a do item (sem os 4 % de importado). `BASE_DIFAL_PRODUTO` é calculada antes do recálculo do CST 51 (5.6). O valor vai para `mvto_produtos.VALOR_DIFAL` (nf.pas:31458, 31664).

### 5.5 DIFAL no XML (NFe.pas:10115-10360)

Grupo `ICMSUFDest`, entrada:

- Primeiro (10119-10155), se **não** `operacaoPresencialVendaEstadual` (saída presencial com `Cad.ZCAD_NFEVENDA_ESTADUAL_OP_PRESENCIAL = 'S'`, NFe.pas:7708): `pFCPUFDest = ALIQ_FCP`; se `xVALOR_FCP > 0`, interestadual e (consumidor final ou `SOMAR_FCP_TOTAL_NOTA_FISCAL`): `vFCPUFDest = r2(xVALOR_FCP)`, `vBCFCPUFDest = r2(xBASE_FCP)`; `vBCUFDest = r2(xBASE_FCP)`; **`vICMSUFDest = xVALOR_DIFAL`** (valor da tela gravado).
- Depois (10157-10356), se UF emitente ≠ UF destinatário, destino ≠ 'EX', `CONS_FINAL = 'S'`, `CONTRIB = 'N'`, `xBASE_ICMS > 0` e não presencial estadual:
  - `vBCUFDest = xBASE_ICMS` (base gravada); `vBCFCPUFDest = xBASE_FCP`.
  - `REGRA`: se `CALCULAR_ALIQUOTA_DIFAL = 'S'`: `pICMSUFDest = ALIQUOTA_DIFAL × INCIDENCIA_DIFAL/100`, `pICMSInter = ALIQ_ICMS`.
  - `FIXO`/`ZERO`: idem para `pICMSUFDest`; `pICMSInter = 4` se `ORIGEM ∈ {1,2,3,6,7,8}` **e `FuncaoCamex(NCM)` = verdadeiro** (a função devolve verdadeiro quando o NCM **está** na tabela `camex`), senão `ALIQ_ICMS`.
  - Partilha: `iPercentualAtualDestino = 100`, `iPercentualAtualOrigem = 0` (após 2019; tabela por ano do `Date`).
  - Se `CALCULAR_ALIQUOTA_DIFAL = 'S'`: `baseDIFAL = xBASE_ICMS`;
    - 'DUPLA': `vBCUFDest = getValorBaseCalculoICMSSTBaseDupla(baseDIFAL, pICMSUFDest, pICMSInter, 0)`, `DIFAL = getValorDIFALBaseDupla(baseDIFAL, pICMSUFDest, pICMSInter)` (agora **com** a incidência, porque `pICMSUFDest` já a inclui).
    - 'UNICA': `DIFAL = baseDIFAL × pUFDest/100 − baseDIFAL × pInter/100` só se `pUFDest − pInter > 0`.
    - `ZERO`: `pICMSUFDest = 0`, `vICMSUFDest = 0`.
    - `REGRA`: dupla → `vICMSUFDest = DIFAL` (sem arredondar no item); única positiva → `vICMSUFDest = r2(DIFAL)`; única não positiva → `r2(0 × 100 %) = 0`.
    - `FIXO`: `vICMSUFDest = r2(DIFAL × 100/100)` (dupla pode sair negativa).
    - `vICMSUFRemet = r2(DIFAL × 0/100) = 0`; `pICMSInterPart = 100`.
  - `TotalICMSUFDestino += r2(vICMSUFDest)` (total do grupo no XML).

### 5.6 Fórmula final do DIFAL (decisão 6) — **No Node**

Por item de produto, uma conta só:

```
quando: destinatário consumidor final (indFinal = 1) E não contribuinte (indIEDest = 9)
        E UF destino ≠ UF emitente E UF destino ≠ 'EX'
        E base_ICMS_item > 0
        E regra de ICMS do item com CALCULAR_ALIQUOTA_DIFAL = 'S'
        (e, como o XML, não for saída presencial com o parâmetro de venda estadual presencial;
         a regra já é buscada com a UF de origem quando presencial e sem frete)
B       = base de ICMS do item (a mesma vBC do item no XML)
pInt    = ALIQUOTA_DIFAL × INCIDENCIA_DIFAL / 100          (FIXO: alíquota interna da UF destino, incidência 100)
pInter  = 4                      se ORIGEM ∈ {1,2,3,6,7,8} e NCM NÃO está na tabela camex
        = alíquota do ICMS do item, nos demais
se BASE_CALCULO_ALIQUOTA_DIFAL = 'DUPLA':
     vBCUFDest = (B − B × pInter/100) / (1 − pInt/100)     (sem FCP no divisor)
     bruto     = vBCUFDest × pInt/100 − B × pInter/100
senão:
     vBCUFDest = B
     bruto     = B × (pInt − pInter)/100
vICMSUFDest = round2(max(0, bruto))                          (uma vez, no fim do item; sem Currency)
pICMSInterPart = 100;  vICMSUFRemet = 0
FCP do destino:  vBCFCPUFDest = vBCUFDest;  pFCPUFDest = alíquota da regra de FCP do item
                 vFCPUFDest = round2(vBCFCPUFDest × pFCPUFDest/100)
CALCULO_DIFAL_INTERESTADUAL = 'ZERO': devolve vBCUFDest, pICMSUFDest, pICMSInter e pFCPUFDest calculados
                 e vICMSUFDest = 0  (o desktop zera também pICMSUFDest — não seguir)
'REGRA' e 'FIXO': mesma conta (FIXO só muda de onde vem pInt, como RegraICMS_New faz hoje)
totais: vICMSUFDest e vFCPUFDest da nota = soma dos valores dos itens (já arredondados)
```

Pendências para confirmar (registrar, não bloquear): (a) se o FCP do destino também deve ficar 0 no modo `ZERO`; (b) a exceção da tela "ICMS zerado com diferimento ≥ 95 % usa a base antes de zerar" — a fórmula acima usa a base do XML (zero nesse caso, então sem DIFAL).

### 5.7 Desoneração (18592-18620, 19004-19033, 19065-19070 e TotalizaNF)

```
se CST (2 dígitos) = '51' ou (CST = '90' e USAR_DESONERACAO_ICMS_PRODUTO):
   se não for "cálculo de importação": recalcula a base com o IPI FORA da incidência:
      fBaseICMSx = r2((L + freteBaseICMS + SEGURO + OUTRAS_ICMS + impostosBaseICMS) × INCIDENCIA/100) + VALOR_IPI_ICMS
   fValorICMSx = r2(r2(fBaseICMSx × ICMS/100) × (100 − DIFER)/100)
   se USAR_DESONERACAO: VALOR_ICMS_DESONERACAO += fValorDiferx      (diferido calculado na base ANTERIOR, 5.2)
   mostra lbmotivodeseneracao, cbmotivodesoneracao, ckbReterValorDesoneracao
CST '40','41','90' com USAR_DESONERACAO e o motivo ainda escondido:
   edtTotalICMSDesoneracao fica editável (valor digitado pelo usuário) e mostra motivo e "reter"
fim de TotalizaProd / TotalizaNF:
   se VALOR_ICMS_DESONERACAO > 0: edtTotalICMSDesoneracao = VALOR_ICMS_DESONERACAO
   valorDesoneracao = VALOR_ICMS_DESONERACAO
   se valorDesoneracao > 0: edtBsCalcICMS = 0 e edtTotalDIFAL = 0      ← zera a NOTA inteira
```

O valor desonerado = parte "diferida" do ICMS (`ICMS × DIFER %`), somado só dos itens com `USAR_DESONERACAO`. `VALOR_ICMS` (total do ICMS) não é corrigido pelo recálculo do CST 51 — ele foi somado antes (18573), com o valor da 5.2. A coluna `DESONERACAO_PROD` não entra em conta nenhuma.

No total da nota (seção 6): a desoneração é **subtraída**, e somada de volta se `ckbReterValorDesoneracao` estiver visível e desmarcado. Campos: `edtTotalICMSDesoneracao`, `cbmotivodesoneracao` (motivo, gravado em `MOTIVO_DESONERACAO`), `ckbReterValorDesoneracao`, gravado `VALOR_ICMS_DESONERADO` no cabeçalho.

**No Node (decisão 7):** por item com `USAR_DESONERACAO` e CST 20/30/40/41/51/70/90 conforme a regra: `vICMSDeson_i = round2(ICMS que seria devido × percentual desonerado)` (para CST 51/90 com diferimento, o diferido do item sobre a **mesma** base usada no item); só esse item tem base de ICMS e DIFAL zerados; os demais itens mantêm base e DIFAL. Total desonerado = soma dos itens; o total da nota subtrai a desoneração uma vez só, quando "reter" estiver marcado (campo da requisição; padrão = valor do desktop, ver defeitos D-09).

### 5.8 ICMS monofásico — CST 61 (18284-18286, 18880-18882; base na inclusão do item 46530-46538)

```
na inclusão do item:  BASE_ICMS_MONOFASICO_PRODUTO = CONVERSAO_UNIDADE_TRIBUTARIA_PRODUTO × QTDE_PROD   (2 casas)
ALIQUOTA_ICMS_MONOFASICO_PRODUTO = TRegraICMS.AliquotaICMSMonofasico                                       (4 casas)
VALOR_ICMS_MONOFASICO_PRODUTO = BASE × ALIQUOTA / 100      (FormatFloat 2)   ← trata como %
editBaseICMSMonofasico  += BASE;  editValorICMSMonofasico += VALOR
CST ≠ 61 (RecalcTributos): zera alíquota, base e valor
XML: qBCMonoRet = BASE_ICMS_MONOFASICO, adRemICMSRet = ALIQUOTA_ICMS_MONOFASICO, vICMSMonoRet = VALOR_ICMS_MONOFASICO (NFe.pas:9357-9364)
```

**No Node (decisão 14):** `qBCMono_i = qtde_i × fator de conversão para a unidade tributável` (sem arredondar em 2 casas; até 4 casas como no leiaute), `adRem = alíquota ad rem da regra em R$ por unidade`, `vICMSMono_i = round2(qBCMono_i × adRem)` — **sem dividir por 100**. Recalcular a base sempre que a quantidade mudar.

### 5.9 FCP e FCP-ST (18884-18916)

Só se `RFCP_PROD <> '0'`:

```
se BASE_ALIQUOTA_FCP_PRODUTO = 'BASE_ICMSST_DIFAL':
    fBaseFCPx = fBaseSUBSTx (base da ST após getBaseCalculoICMSST)
    se fBaseFCPx ≤ 0:           (sem ST → FCP do DIFAL)
        fBaseFCPx = BASE_DIFAL_PRODUTO × INCIDENCIA_REGRA_ICMS_DIFAL_PRODUTO / 100
        fValorFCPx = r2(fBaseFCPx × ALIQ_FCP/100);  edtBsCalcFCP += ;  edtTotalFCP +=
        GroupBoxFCP.Caption = 'FCP'
    senão:                      (FCP-ST)
        fValorFCPx = r2(fBaseFCPx × ALIQ_FCP/100);  edtBaseFCPST += ;  edtTotalFCPST +=
        GroupBoxFCP.Caption = 'FCP/ST'
senão (base do ICMS):
    fBaseFCPx = fBaseICMSx;  fValorFCPx = r2(fBaseFCPx × ALIQ_FCP/100);  edtBsCalcFCP/edtTotalFCP +=
```

A base da ST com FCP (`getBaseCalculoICMSST`/`getValorICMSST`, 37716/37959): `SOMAR_FCP_BASE_CALCULO_ICMSST_PRODUTO = 'S'` soma a alíquota do FCP no divisor das bases duplas 1 e 3; a dupla 2 usa sempre `FCP_PROD`; a dupla 4 usa a base simples e `(alíqST − alíqICMS)`.

No total da nota: o FCP comum **não** entra; o FCP-ST entra (`ftotFCPST = edtTotalFCPST`) só se `GroupBoxFCP.Caption = 'FCP/ST'` (legenda deixada pelo **último** item com FCP) e algum item tiver `SOMAR_TOTAL_FCP_PRODUTO` (19385-19400); com Lei 400 na 1ª linha não entra.

**No Node:** FCP sobre a base do ICMS do item quando a regra diz base do ICMS; FCP-ST sobre a base da ST do item; FCP do DIFAL pela fórmula da 5.6 (mesma base do DIFAL, sem aplicar de novo a incidência). Cada um `round2` por item. FCP-ST soma no total da nota por item, quando a regra de FCP daquele item manda somar (`SOMAR_TOTAL_NOTA`), independentemente da ordem dos itens.

---

## 6. `TotalizaNF` — total da nota (nf.pas:19289)

Só com tributos (`cbxTributos`) os campos de imposto são preenchidos (19304-19378):

```
CSOSN 101/201: BASE_PRODUTOS −= base de crédito; VALOR_ICMS −= crédito (e texto em mkeDadosAdic5)
edtBsCalcICMS   = BASE_PRODUTOS                 edtTotalDIFAL = TOTAL_DIFAL
edtTotalICMS    = VALOR_ICMS                    edtTotalICMSDesoneracao = VALOR_ICMS_DESONERACAO (se > 0)
edtBsCalcST     = BASE_SUBST                    edtTotalICMSST = r2(VALOR_SUBST)
edtTotalICMSREC = VALOR_RECOL
edtTotalCOFINS/edtTotalPIS = soma dos itens, ou ValorIncidencia* quando há "ICMS incide"
```

Total (`edtTotalFatura`), na ordem do código:

```
VAL_FRETE (global) = edtValFrete se VAL_FRETE = 0, ou se VAL_FRETE < edtValFrete            19296-19300

1) se LEI400IPI_PROD da 1ª linha = 'S':
     T = ST + ICMSREC + OUTROS + SEGURO + VAL_FRETE − DESONERACAO
         + (Serv − DescServ) + (Prod − DescProd) − (ISSReter + INSS + IRRF_NF + CSLL_NF)
   senão:
     T = IPI + IPIDevolvido + ST + ftotFCPST + ICMSREC + OUTROS + SEGURO + VAL_FRETE − DESONERACAO
         + (Serv − DescServ) + (Prod − DescProd) − (ISSReter + INSS + IRRF_NF + CSLL_NF)
     se TRAN_SERVICOS = 'S': T −= edtTotalIRRF
2) se 0 < retPIS+retCOFINS (itens com RETER_VALOR_PROD) ≤ T:  T −= retPIS + retCOFINS + DESONERACAO   ← 2ª subtração
3) retenções de serviço (PIS/COFINS/CSLL) ≤ T e IRRF = 0: T −= retenções de serviço
4) se IRRF > 0 ou cbxIRRF marcado, ou CSLL > 0 ou cbxCSLL marcado: T é recalculado do zero
     = IPI + IPIDev + ST + ftotFCPST + ICMSREC + OUTROS + SEGURO + VAL_FRETE      (sem desoneração)
       + (Serv − DescServ) + (Prod − DescProd)
       − (ISSReter + INSS + COFINS_SERV + PIS_SERV + CSLL_SERV + CSLL_NF);  − IRRF se TRAN_SERVICOS
5) se ckbReterValorDesoneracao visível e desmarcado: T += DESONERACAO
6) T += TOTAL_PIS_SOMAR_FATURAMENTO + TOTAL_COFINS_SOMAR_FATURAMENTO
7) entrada EX com CALCULO_IMPORTACAO_BASE_ICMS e CALCULO_IMPORTACAO_TOTAL_NF da 1ª linha: T = edtBsCalcICMS
```

Não entram no total: DIFAL, FCP comum, FCP do DIFAL, II (já está no `TOT_PROD` quando "II incide no total"), ICMS monofásico, aduaneiras e IOF. Depois, se `TRAN_GERA_FINANCEIRO = 'S'` e `T > 0`, gera as parcelas.

Campos: `edtTotBrutoProd`, `edtTotDescProduto`, `edtTotBrutoServ`, `edtTotDescServ`, `edtValFrete`, `edtValSeguro`, `edtTotalOUTROS`, `edtTotalIPI`, `edtTotalIPIDevolvido`, `edtTotalICMSST`, `edtTotalFCPST`, `edtTotalICMSREC`, `edtTotalICMSDesoneracao`, `ckbReterValorDesoneracao`, `edtTotalISSQNReter`, `edtTotalIRRF`, `edtTotalCSLL`, `cbxIRRF`, `cbxCSLL`, `cbxTributos`, `edtTotalFatura`. Transação: `TRAN_TIPO`, `TRAN_SERVICOS`, `TRAN_PERM`, `TRAN_GERA_FINANCEIRO`.

**No Node:**

```
total = Σ vProd − Σ vDesc + Σ vFrete + Σ vSeg + Σ vOutro
      + Σ vIPI (+ IPI devolvido) + Σ vST + Σ vFCPST (itens cuja regra de FCP manda somar)
      + Σ ICMS recolhido
      − Σ vICMSDeson (só se "reter desoneração")
      + Σ PIS/COFINS dos itens marcados "somar no total"
      + serviços − descontos de serviço − retenções (ver documento de serviços)
```

Lei 400 segue a decisão 3 (IPI cheio, como a gravação). Cada termo é a soma dos valores por item já arredondados; desoneração subtraída uma vez.

---

## 7. Campos de tela e parâmetros por conta

| Conta | Campos de tela | Parâmetros / transação / cadastro |
|---|---|---|
| Disparo geral | `cbxTributos`, `edtCodCliFor`, `cmbConsumoFinal`, `cmPresenca` (índice), `cmbModalidFrete` (índice), `cmbTransacao.Tag`, `cmbEmpresa` | `Cad.ZCAD_FILIALFILIAL`, `UF_ORIG`, `UF_DEST`, `REGIME_ORIG/DEST`, `CONTRIB_DEST`, `ATIV_EMPR_*`, `SUFR_*`, `LOCAL_DEST`, `TRAN_TIPO`, `ENT_SAI` |
| Desconto | `edtTotDescProduto`, `edtPercDescProd`, `edtTotBrutoProd`, `edtTotalFatur_E` | `ZCAD_PARAPERMITIR_VENDA_ABAIXO_CUSTO`, permissão 031.22, `PermDesconto`, `TRAN_TOTAL_ENTRADA_DESCONTO_PERMUTA`, `TRAN_TIPO_PERMUTA`, `TRAN_PERMITI_DESCONTO`; `TOTMIN_PROD`, `CMED_PROD` |
| Rateio de despesas | `edtValFrete`, `edtValSeguro`, `edtTotalOUTROS` | `DESP_ADUAN`, `DESP_IOF`; `TRAN_CUSTO_CORTESIA_PROD`, `TRAN_CUSTO_GARANTIA_PROD`, `TRAN_CUSTO_REPASSE_PROD` (itens aprovados) |
| Base do ICMS | `ckbSomarOutrasDespesasBaseICMS`, `ckbSomarIPIBaseICMSDevolucao` | `ZCAD_FILIALTIPO_DESC_TRIBUT`, regra de ICMS (`INCID_ICMS`, `SUBTRAIR_DESCONTO_BASE_ICMS`, `SOMA_*_BASE_ICMS`, `SOMA_FRETE_BASE_ICMS`) |
| II / importação | — | `ZCAD_FILIALTIPO_DESC_TRIBUT`, regra de IPI/II (TEC, `IIIncideTotalProdutos`), regra de ICMS (`CALCULO_IMPORTACAO_BASE_ICMS`, `CALCULO_IMPORTACAO_TOTAL_NF`) |
| ICMS recolhido | `edtTotalICMSREC` | regra de ICMS `REC_ICMS` |
| DIFAL | `cmbConsumoFinal`, `cmPresenca`, `cmbModalidFrete` | `ZCAD_PARACALCULO_DIFAL_INTERESTADUAL` (REGRA/FIXO/ZERO), `ZCAD_NFEVENDA_ESTADUAL_OP_PRESENCIAL` (XML), regra de ICMS (`CALCULAR_ALIQUOTA_DIFAL`, `ALIQUOTA_DIFAL`, `INCIDENCIA_DIFAL`, `BASE_CALCULO_ALIQUOTA_DIFAL`), `TUFDestinoDIFALBaseDupla`, alíquota interna da UF (FIXO), `cad_prod.ORIGEM`, NCM × tabela `camex` |
| Desoneração | `edtTotalICMSDesoneracao`, `cbmotivodesoneracao`, `ckbReterValorDesoneracao` | regra de ICMS `USAR_DESONERACAO`, `DIFER`, CST |
| Monofásico | — | `TRegraICMS.AliquotaICMSMonofasico`, `CONVERSAO_UNIDADE_TRIBUTARIA_PRODUTO` |
| FCP / FCP-ST | — | `regras_fcp` (`ALIQUOTA`, `BASE_ALIQUOTA`, `SOMAR_TOTAL_NOTA`), regra de ICMS `SOMAR_FCP_BASE_CALCULO_ICMSST`, `BASE_CALCULO_ALIQUOTA_ICMSST` |
| Total da nota | `edtTotalFatura` e os da seção 6 | `TRAN_SERVICOS`, `TRAN_GERA_FINANCEIRO`, `TRAN_PERM` |
| Casas decimais | — | `ZCAD_FILIALDECIMAL_PROD_UNIT` (`DEC_UNIT`/`FORM_UNIT`), `ZCAD_FILIALDECIMAL_PROD_QTDE` |

---

## 8. Defeitos e o que fazer no Node

| # | Onde | Defeito no desktop | No Node |
|---|---|---|---|
| D-01 | `RecalcTributos` nf.pas:6742, 6972-6974 | `VAR_DESONERACAO`, `VAR_INCIDENCIA_PIS`, `VAR_INCIDENCIA_COFINS` nunca recebem valor: a grade recebe lixo de pilha. | Não existem como entrada; nada a herdar. |
| D-02 | nf.pas:7100 | `RegraFCP` só é chamada se `VAR_ICMS > 0` ou `VAR_SUBST > 0`; senão `VAR_RFCP`/`VAR_FCP`/base/somar **ficam com o valor do item anterior** (ou indefinido no 1º). `VAR_ICMS` também fica do item anterior quando a regra de ICMS do item é manual (bloco 6903 pulado). | Buscar a regra de FCP para todo item; sem regra = FCP zero. Usar a alíquota de ICMS do próprio item. |
| D-03 | `TotalizaProd` 18140-18236 | Percentuais calculados sobre os itens aprovados, mas o rateio percorre **todas** as linhas (cortesia/garantia sem custo também recebem frete) e a sobra vai para a **última linha**, mesmo não aprovada ou com total zero. Com líquido ≤ 0, tudo vai para a última. | Ratear só entre os itens que entram no total, proporcional ao líquido; sobra no último item elegível. |
| D-04 | `edtTotDescProdutoExit` 47264-47321 | Desconto truncado via `Trunc(TOT × PercDesc)` em ponto flutuante (pode perder 1 centavo por item além do truncamento); linhas não aprovadas recebem desconto; se a última linha tem total zero, a sobra some e `Σ VDESC ≠ desconto do cabeçalho`. | Truncar em centavos inteiros (`floor(tot × desc / bruto)`), sobra no último item com total > 0, conferir `Σ = cabeçalho`. |
| D-05 | 18045-18050 | `TOTAL_DESC` soma o desconto de permuta duas vezes quando `VDESC < DESCONTO_PERMUTA`. | Desconto do item = o valor do item; permuta tratada no documento de permuta. |
| D-06 | nf.pas:31532-31548 e 27026-27047 | `TOTAL` gravado em NF-e/NFC-e com arredondamento em cascata (`DEC_UNIT` → 2), diferente de `TOT_PROD` da tela. | `vProd = round2(qtde × unitário)` uma vez. Listar as diferenças no teste dourado. |
| D-07 | `getValorDIFAL` 37914-37956 | DIFAL da tela: base dupla ignora a incidência; nenhuma das duas trava em zero (grava DIFAL negativo); interestadual sem os 4 % de importado; sem conferir consumidor final/contribuinte/UF; `Currency` em cada passo da base dupla; diverge do XML. | Fórmula única da seção 5.6. |
| D-08 | `FuncaoCamex` (Funcoes.pas) e NFe.pas:10183-10186 | 4 % aplicado quando o NCM **está** na Camex (lista de produtos sem similar nacional, que justamente **não** usam 4 %): condição invertida. A função também fecha `ZQuery14` e usa `ZQuery15`. | 4 % para origem 1,2,3,6,7,8 com NCM **fora** da Camex (decisão 6). |
| D-09 | nf.pas:19065-19070 | Com qualquer desoneração > 0, zera a base de ICMS e o DIFAL **da nota inteira**. | Decisão 7: zerar só os itens com desoneração. |
| D-10 | nf.pas:18592-18615 | No CST 51/90, a desoneração soma o diferido calculado na base **anterior** ao recálculo do CST 51 (IPI fora da incidência), e `VALOR_ICMS` e `BASE_DIFAL_PRODUTO` também ficam com os valores anteriores. | Uma base por item; diferido/desonerado, ICMS e DIFAL sobre a mesma base. |
| D-11 | nf.pas:19313, 19357 | `edtTotalICMSDesoneracao` nunca volta a zero (a linha está comentada): ao tirar o item desonerado, o valor antigo continua subtraído do total. | Total desonerado sempre = soma dos itens atuais. |
| D-12 | nf.pas:19422-19426 | Com retenção de PIS/COFINS de produto, a desoneração é subtraída **duas vezes**; no ramo IRRF/CSLL ela some; com o "reter" invisível ela é sempre subtraída. | Subtrair uma vez, conforme "reter desoneração". |
| D-13 | nf.pas:18566-18568 | `FTrib.fValorRecICMSx` recebe o acumulado da nota (`VALOR_RECOL`), não o do item. | Recolhido por item; total = soma. |
| D-14 | nf.pas:6956, 18285, 46530-46538 | ICMS monofásico tratado como percentual (`/100`); base (quantidade) gravada com 2 casas e calculada só na inclusão do item (não acompanha a troca de quantidade; após um CST ≠ 61 a base fica zerada). | Decisão 14: `vICMSMono = round2(qBCMono × adRem)`, `qBCMono = qtde × fator`, sempre recalculado. |
| D-15 | nf.pas:19397 | FCP-ST soma no total conforme a **legenda do último item** com FCP e se **qualquer** item manda somar. | Somar o FCP-ST de cada item cuja regra manda somar. |
| D-16 | nf.pas:18893 | FCP do DIFAL usa `BASE_DIFAL × incidência do DIFAL` (reduz a base de novo) e ignora a base dupla. | Base do FCP do destino = base do DIFAL (5.6). |
| D-17 | `RegraFCP` uFRI:1110-1113 | `itens_regra_fcp` sem filtrar o tipo do item (produto, classificação e grupo podem coincidir pelo número). | Decisão 11: filtrar o tipo. |
| D-18 | `UTributos.ZeraVariaveis_x` | Não zera `fBaseFCPx`/`fValorFCPx` (ficam do item anterior quando o item não tem regra de FCP). | Variáveis por item, sempre novas. |
| D-19 | nf.pas:19296-19300 | O total usa o `VAL_FRETE` global, que só é igualado ao campo por `edtValFreteChange` e em `TotalizaNF` só pode aumentar (`if VAL_FRETE < edtValFrete`); `TotalizaProd` usa um `VAL_FRETE` local diferente. Qualquer caminho que mude o global sem passar pelo campo deixa total e rateio diferentes. | Frete da nota = soma do frete dos itens = campo informado. |
| D-20 | nf.pas:18995-18999 (PIS/COFINS no total) | `TOTAL_PIS/COFINS_SOMAR_FATURAMENTO := ValorIncidencia*` (atribuição do acumulado de **todos** os itens, não soma dos marcados). | Somar só os itens marcados (ver documento de PIS/COFINS). |
| D-21 | nf.pas:19402, 19455-19461 | Lei 400 e "total da NF = base do ICMS" decididos pela **1ª linha** da grade. | Por item (Lei 400 segue a decisão 3); "total = base" só se todos os itens tiverem o indicador. |
| D-22 | `RegraICMS_New` uFRI:536-556 (FIXO) | O modo FIXO liga o DIFAL para consumidor final de outra UF sem conferir contribuinte nem UF `EX`. | Condição da 5.6 vale para todos os modos. |
| D-23 | presença/frete | A busca da regra usa `ItemIndex` dos combos (presença 6 = código 9; frete 5 = código 9). | Receber os códigos da NF-e e converter só na comparação (`indPres = 1` e `modFrete = 9`). |
| D-24 | II (18291-18372) | II por item não é arredondado; `edtTotalII` soma valores com mais de 2 casas. | `round2` por item; total = soma. |
| D-25 | arredondamento | `RoundDec` trunca em `c+1` e decide o empate pelo valor binário; `Currency` arredonda em 4 casas (empate para o par) nos intermediários; gravação usa `Round` banqueiro. | Decimal exato e `round2` meio para cima uma vez por valor final (seção 1). |

---

## 9. Conferência da etapa 2 (11/11/2026)

Cálculo de produtos do Node (`services/fiscal/tributacao/calculo/*` e `produtos.js`) comparado com os valores gravados
pelo desktop em `mvto_tributos` na base local **engepad** (MySQL do Docker `mysql56`, só `SELECT`). Notas inteiras mais
recentes, não canceladas, com `mvto_tributos` de produto, sem conhecimento de transporte.

Dois modos:

- **Foto**: as regras vêm da foto gravada no item (`mvto_produtos`: CST, alíquotas, incidências, flags; para os flags
  da regra de ICMS, `regras_icms` quando `REGRA_ICMS <> 0`, como o UTributos faz). Isola o cálculo.
- **Busca**: `calcularProdutos` com as regras buscadas hoje no cadastro (CFOP, ICMS, IPI, FCP, PIS/COFINS) e o
  cabeçalho montado por `contexto.carregarCabecalho` a partir de `cad_nf` (empresa, cliente/fornecedor, transação,
  consumidor final, presença e frete convertidos para os códigos da NF-e).

Campos comparados (2 casas): base e valor do IPI, base e valor do ICMS, diferido, recolhido, base e valor da ST, base e
valor do PIS e da COFINS, FCP, crédito do Simples e II.

### 9.1 Saídas — 247 notas, 901 itens

| Modo | Resultado |
|---|---|
| Foto | **901 de 901 itens iguais em todos os 15 campos** (49 itens com PIS/COFINS, 73 com desconto, 3 com ICMS e diferimento) |
| Busca — valores | Iguais, exceto 25 itens (PIS/COFINS) e 3 itens (ICMS), explicados abaixo |
| Busca — regras | CFOP igual em 900 de 901; alíquota do ICMS igual em 898 |

Diferenças da busca, todas explicadas:

1. **PIS/COFINS em 18 itens e CST de IPI em 18** (filial 2, transação 19 "Venda prestação/produto"): as regras de
   PIS/COFINS 10 e de IPI 7 são específicas por transação e só têm o item de transação 19 **da filial 1**
   (`itens_regra_cofins` / `itens_regra_ipi_ii` com `FILIAL = 1`). O desktop não confere a filial do item de transação
   e aplicou a regra da filial 1 à nota da filial 2; o Node confere (diferença do desktop já documentada na etapa 1:
   o código da transação é por empresa). Correção no cadastro: ligar a transação 19 da filial 2 às regras.
2. **Devolução de compra (filial 1, transação 3): ICMS em 3 itens, PIS/COFINS em 7, CST de IPI em 2, CFOP em 1**
   (ex.: notas 32862, 32901, 32943 com CST 051/551 e 19,5 % digitados, `REGRA_ICMS = 0`): os impostos foram copiados da
   nota de origem. Devolução com a nota de origem é a etapa 4 (decisão 2 da etapa 1).
3. **CST do ICMS em 883 itens, sem efeito nos valores** (o ICMS gravado e o calculado são zero em todos):
   - 829 itens sem regra de ICMS nos dois lados (`REGRA_ICMS = 0` gravado, CST digitado ou vindo do pedido — a tela só
     recalcula com regra automática). As transações de saída mais usadas da engepad não têm nenhuma regra de ICMS
     (filial 1: 34 "Simples remessa", 20, 21, 58, 67, 3; filial 2: 12, 65). O Node devolve o aviso "Sem regra de ICMS
     para a transação X" com o ICMS zerado (decisão 1 da etapa 1).
   - 54 itens em que a regra geral 6 (`TIPO_TRANS = '*'`, CST 51, alíquota 0) casa hoje e o item tem outro CST gravado
     (041/090/141/241/290/741): 26 deles com `REGRA_ICMS = 0` gravado (filial 1, transação 13) e os demais com a
     própria regra 6 gravada e o CST mudado à mão (filial 1, transações 13, 20 e 29). Cadastro, não cálculo.
4. **CST de IPI em 2 itens** (filial 1, transação 13): sem CST gravado; hoje há regra de IPI com CST 99. Sem valor.

### 9.2 Entradas — 103 notas, 250 itens (complemento)

| Campo (foto) | Iguais | Observação |
|---|---|---|
| ICMS (base, valor, diferido), IPI (base), ST, FCP, II | 250 de 250 | 77 itens com ICMS (CST 000 e 051, alíquotas de 4 a 19,5 %), 19 com diferimento parcial (CST 051), 36 com IPI |
| Valor do IPI | 248 | 2 itens com 1 centavo (6,69 × 6,70): valor do XML do fornecedor |
| PIS/COFINS | 195 | 55 itens sem a exclusão do ICMS embora `INCIDENCIA_PIS = 1` |
| Crédito do Simples | 246 | 4 itens CST 090 com crédito gravado (fornecedor do Simples) |

As diferenças das entradas vêm de **notas importadas do XML do fornecedor**: nelas o desktop não roda o cálculo
(`if not bImportouProdutosXML`, NF.pas:32637) e grava os tributos do XML; não são referência para o cálculo. A busca de
regras nas entradas não foi usada como critério pelo mesmo motivo (os CST são os do fornecedor).

### 9.3 O que a engepad não cobre

Não há ST, DIFAL, FCP, FCP-ST, CTM, desoneração, monofásico nem Simples (a empresa é do regime normal, PR, desconto
explícito, `CALCULO_DIFAL_INTERESTADUAL = REGRA`). Esses casos ficam nos testes sem banco
(`test/fiscal/calculo_impostos.test.js`, `test/fiscal/calculo_item_totais.test.js`) e, depois, nas notas fictícias do
ambiente demo (decisão de 10/11/2026).

### 9.4 Diferenças do desktop aplicadas no cálculo (resumo)

Todas citadas no JSDoc dos módulos como "Diferença do desktop": rateio só entre itens do total e sobra no último com
valor (D-03, D-04); II arredondado (D-24); IPI por unidade sem II/desconto na quantidade (defeito 16); IPI efetivo do
item na base do ICMS e da ST (defeitos 14 e 15); CST 51 com uma base só (defeito 10, D-10); base zero no total quando
o item não tem ICMS (defeito 11); recolhido por item (D-13); ST: uma dedução (decisão 1), DUPLA_4 própria, FCP
condicional nas duplas, pauta sem margem herdada, flag do IPI em todos os ramos, incidência 0 = 100 %, nunca negativa,
CTM com o ICMS próprio e o CNAE da regra também na entrada, base do ICMS a subtrair reduzida (defeitos 2, 3, 5–9, 13);
FCP por item, regra buscada sempre, 2 casas (D-02, D-18, defeito 18); DIFAL e FCP do destino pela decisão 6 (D-07,
D-08, D-16, D-22); desoneração só no item e subtraída uma vez (decisão 7, D-09 a D-12); monofásico em R$ por unidade
(decisão 14, D-14); PIS/COFINS com o ICMS destacado e `max(0)` no fim (defeito 17); FCP-ST somado por item (D-15);
PIS/COFINS somados só dos itens marcados (D-20); crédito do Simples por alíquota (defeito 21).
