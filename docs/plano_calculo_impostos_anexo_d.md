# Anexo D do plano de impostos: algoritmo do cálculo por item e armadilhas de paridade

Complemento de `plano_calculo_impostos.md`. Fonte: `TItemImpostosPedido.calcular`, `sax/_Shared/objetos/uImpostosPedido.pas` (392-1194), mais as funções de regra de `sax/_Shared/uFuncoesRegrasImpostos.pas`. Levantado em 09/11/2026, somente leitura (nada do Delphi foi alterado).

Notação: `Bruto = quantidade × valor_unitario`; `Desc` = desconto; `Frete`, `Seg`, `OutD` = frete, seguro e outras despesas do item; `QF = quantidade × fator_quantidade`; `r2(x)` = `RoundDec(x, 2)`; `Emp` = empresa; `Dest` = cliente ou fornecedor.

Tudo vale quando `Aprovado` não é 'R' nem 'T' (padrão do item é 'A', `uPedidoProduto.pas:332`). Com 'R' ou 'T', `valor_total_liquido` = 0 e nada é calculado; permuta também não calcula.

## D.0 Contexto

- Dest: UF, consumidor final (fornecedor: `ParaConsumo = 'S'`), SUFRAMA, regime, atividade (1º caractere), contribuinte (fornecedor: `ContribuinteICMS`), código do cliente e código IBGE da cidade.
- Emp: UF, regime, atividade, SUFRAMA, código e `TipoDescontoTributos` (`TIPO_DESC_TRIBUT`: 'I' ou 'E').

## D.1 Regras (Anexo B e D.7)

ICMS (`RegraICMS_New`), PIS/COFINS/CSLL (`RegraCofins`), IPI (`RegraIPIeII_New`) e FCP (`RegraFCP`). A transação é fixa em venda ('V'); o IPI recebe entrada/saída fixa 'S'; o código da transação é 0 (ver D.8, item 8).

## D.2 IPI

Só se a regra tem `CST_IPI`; senão base e valor = 0.

- **Tipo 'A' (alíquota):** `fr` = (`FRETE_BASE` = 'S') ? `Frete + Seg + OutD` : 0.
  - `TipoDescontoTributos = 'I'`: base = `r2(fr + Bruto − Desc)`; com Lei 400: `r2((fr + Bruto − Desc) × inc400/100)`.
  - Senão: base = `r2(fr + Bruto)`; com Lei 400: `r2((fr + Bruto) × inc400/100)`; se a regra manda subtrair o desconto e o tipo é 'E': base −= `Desc`.
  - valor = `r2(base × aliq/100)`.
- **Tipo 'V' (valor por unidade):** base = `r2(QF)`; com Lei 400: `r2((quantidade + fator) × inc400/100)` (ver D.8, item 2); se subtrai desconto e o tipo é 'E': base −= `Desc`; valor = `r2(base × aliq)`.
- Se valor ≤ 0: base = 0.

## D.3 ICMS

1. `ipiIcms` = (Emp.regime = 'N' e consumidor final e não Lei 400) ? valor do IPI : 0.
2. `base0 = r2((Bruto − Desc + Frete + Seg + OutD) × incidênciaICMS/100) + ipiIcms`.
3. `icms0 = r2(base0 × aliq/100)`; `icms = r2(icms0 × (100 − diferimento)/100)`.
4. Se `icms ≤ 0`, `base0 = 0`. A base final é a de antes de zerar quando `base0 = 0` e diferimento ≥ 95; senão é `base0`. Valor = `icms`. (`base0` e `icms` ficam guardados como `fBaseICMSx` e `fValorICMSx` para PIS/COFINS e ST.)
5. **DIFAL:** se a regra manda calcular, `valor_difal = (baseICMS × incidênciaDIFAL/100 × alíquotaDIFAL/100) − baseICMS × alíquotaICMS/100`, **sem arredondar**; senão 0. `base_difal` nunca é preenchida (sai 0).
6. **Recolhimento:** `r2((r2((Bruto − Desc + Frete + Seg + OutD) × incidênciaICMS/100) + valorIPI) × REC_ICMS/100)`.

## D.4 ICMS-ST

Só se a alíquota de ST > 0 e o CST (posições 2 a 4) não é '60' nem '500'. A variante vem de `regras_icms.CTM`.

**MVA (`CTM` = 'M' ou vazio)**

- IPI do ST: tipo 'A' → `r2((fr + Bruto − (Desc se 'I')) × aliqIPI/100)`; tipo 'V' → `r2(QF × aliqIPI)`.
- `ipiPresumido` = esse IPI se `SOMAR_IPI_BASE_ICMS_PRESUMIDO` = 'S', senão 0. O IPI só entra na base do ST se `SOMAR_TOTAL_IPI_BASE_ICMSST` = 'S' (senão vira 0; ver D.8, item 1).
- Base:
  - com pauta > 0: `pauta × QF + Frete + Seg + OutD + IPI`;
  - senão `t = Bruto − Desc + Frete + Seg + OutD + IPI` e `VA = t × MVA/100`; com incidência de ST > 0 a base é `(t + VA) × incidênciaST/100`; sem incidência, `t + VA`.
- Redução (incidência de subtração > 0): `ICMSSubtrairAux = (baseSubtr × incSubtr/100) × aliqSubtr/100`, com `baseSubtr = Bruto − Desc + Frete + Seg + OutD + ipiPresumido`.
- `APLIC_MVA` = 'A': base cheia; outro valor: só o `VA`.
- Valor:
  - se há subtração e `aliqICMS ≠ aliqSubtr`: `r2(base × aliqST/100) − ICMSSubtrairAux`;
  - senão: `r2(base × aliqST/100) − icmsNormal`;
  - se ≤ 0, repete descontando `ICMSSubtrairAux`; se ainda ≤ 0, a base vai a 0.

**CTM (`CTM` = 'C')** (linhas 989-1070)

- Usa `regras_ativ.ctm` do CNAE principal do cliente (`cli_ativ.sequencia = 1`).
- `ICMS_AUX = baseST × ctm/100`; valor do ST = `ICMS_AUX`; `baseST = ((icmsNormal + ICMS_AUX) / aliqST) × 100`; se o valor ≤ 0, a base vai a 0.
- A composição da base (IPI, pauta, MVA) está nas linhas 1001-1056.

## D.5 PIS e COFINS

- `fr` = (`FRETE_BASE` da regra) ? `Frete + Seg + OutD` : 0; `baseP = Bruto − Desc + fr`.
- `stCofins` e `stPis` = (a regra pede subtrair o ST) ? `stUnit × quantidade` : 0, com `stUnit = VALOR_SUBST ÷ QUANTIDADE` do `mvto_tributos` da **última nota de entrada** do produto na filial (`getValorUnitarioICMSSTUltimaNotaEntrada`, `FuncoesVendas.pas:1503`; ordem `DATA_EMISSAO DESC, CODIGO DESC`; 0 sem nota ou sem ST).
- Valores iniciais: `COFINS = r2((baseP − stCofins) × aliqCofins/100)`; `PIS = r2((baseP − stPis) × aliqPis/100)`.
- `incPIS` = (índice de incidência do PIS = 0); `incCOFINS` análogo.
- **PIS:**
  - `bP` = `incPIS` ? `base0` (base do ICMS) : `baseP`;
  - `bP −= stPis`; se `INCIDENCIA_IPI_PIS` ≠ 'S': `bP −= valorIPI`;
  - acumulado: se **não** `incPIS`, `((bP − icmsNormal) × aliqPis)/100`; senão `(bP × aliqPis)/100`.
- **COFINS:**
  - `bC` = (não `incCOFINS` ou não `incPIS`) ? `baseP` : `base0`;
  - `bC −= stCofins`; se `INCIDENCIA_IPI_COFINS` ≠ 'S': `bC −= valorIPI`;
  - acumulado: se **não** `incCOFINS`, `((bC − icmsNormal) × aliqCofins)/100`; senão `(bC × aliqCofins)/100`.
- `baseIncidência += (base0 − icmsNormal)` quando `incCOFINS` ou `incPIS` é falso.
- Base de PIS e de COFINS = `baseIncidência` se > 0; senão `baseP`.
- **Se o acumulado de PIS (ou de COFINS) for > 0, ele substitui o valor inicial arredondado.** Como o acumulado é calculado em todos os casos com base e alíquota positivas, na prática o valor final **não passa pelo `r2`** (fica no `Currency` de 4 casas).

## D.6 FCP, total líquido e CFOP

- **FCP:** se a regra existe, base = `Bruto − Desc` e valor = `r2(base × aliqFCP/100)`. A regra também define "base da alíquota" e "somar ao total da nota", mas o serviço **não** os usa.
- **Total líquido** devolvido: `Bruto − Desc + valorIPI + recolhimento + valorST`.
- **CFOP:** só se `codigo_transacao ≠ 0`. Chama `RegraCFOP(UF emitente, UF destino, ST = (alíquota ST > 0 ou CST 60/500), atividade do emitente, atividade do destinatário, contribuinte, 'P', produto, filial, transação, SUFRAMA, consumidor final, presença, frete)`. Sem transação, `cfop` sai vazio.

## D.7 Regras auxiliares lidas (resolvedores por prioridade, banco `publico`)

- **`RegraCofins` (linha 652):**
  - Tabelas: `regras_cofins`, `itens_regra_cofins` (`PROD_SERV` = P, S, C ou T) e `itens_regra_cofins_uf`.
  - Filtros: tipo de transação, origem ('BR' ou 'EX'), regime e atividade do emitente, destino ('BR' ou 'EX'), pessoa (física ou jurídica), consumidor final, SUFRAMA, atividade e regime do destinatário, UF.
  - Aplicação por produto (grupo, subgrupo, marca, classificação, fornecedor de `for_prod`, tipo; ou produto, classificação, grupo), por CFOP e por transação.
  - Saída: alíquotas de COFINS e PIS (CSLL só para serviço), CSTs ('99' se vazio), `FRETE_BASE`, `RETER_VALOR`, `TOTALIZA_EM_CSLL`, justificativas, índices e flags de incidência (IPI, II, outras despesas), somar ao total da nota, subtrair o ICMS-ST da base.
  - Sem regra: tudo 0, CST '99', flags de incidência verdadeiras.
- **`RegraFCP` (1063):** `regras_fcp` e `itens_regra_fcp`; filtros de transação, UF de destino, contribuinte, consumidor final e atividade; aplicação por produto. Saída: alíquota, `BASE_ALIQUOTA`, `SOMAR_TOTAL_NOTA`. Sem regra: alíquota 0.
- **`RegraCFOP` (1153):** lê de `transacoes` o `ENT_SAI` e os CFOPs permitidos (`CFOP01` a `CFOP08`) e escolhe em `regras_cfop` (só as ativas) conforme ST, domínio (exterior = 'N', interestadual = 'I', estadual = 'E'), atividades, contribuinte, SUFRAMA e produto ou serviço. O primeiro dígito vem da direção (entrada 1/2/3, saída 5/6/7), seguido de `.` e o CFOP da regra. Sem regra: vazio.
- **`RegraISSQN` (564):** `regras_issqn`, `itens_regra_issqn` (serviço = 'S' ou filial = 'F') e `cidades_regra_issqn` (por código IBGE). Sem regra: alíquota 0, retenção 'N', responsável 'P'. O serviço atual não a chama; entra com o ISS na Fase 2.
- **Ainda não lidas:** `RegraContribPrev` (902) e `RegraICMS_Devolucao` (1352). São das retenções e da devolução, fora do serviço atual; lê-las ao chegar nessas fases.

## D.8 Armadilhas de paridade (complementam a seção 3 do plano)

1. **`ValorIPI` é a propriedade do objeto, não uma variável local** (a local se chama `ValorIPI_ICMS`). No bloco do ICMS-ST (MVA e CTM) o código faz `ValorIPI := ...` e `ValorIPI := 0` (quando a regra não soma o IPI na base do ST). Isso **sobrescreve o `valor_ipi` do item**, e o total líquido e a base de PIS/COFINS passam a usar o novo valor. O `base_ipi` fica como estava. Em itens com ST e regra que não soma IPI na base, `valor_ipi` pode sair 0 com base > 0. *Confirmar com o corpus.*
2. **Lei 400 do IPI por valor** (linha 802) soma `(quantidade + fator)` onde o caso sem Lei 400 multiplica. Provável erro de digitação; reproduzir e registrar para a fase de correção.
3. **`cfopID`, `transacaoID` e `pessoaDestino` nunca recebem valor** (declaradas em 461-466 e passadas a `RegraCofins` em 671 e 677-678). Em Delphi, variáveis locais não são zeradas, então regras de PIS/COFINS por CFOP, por transação ('E') ou por tipo de pessoa (física/jurídica, `PESSOA_DEST`) dependem de lixo de pilha. O Node usa **0 / vazio** (só casam regras com '*' nesses critérios). Validar no corpus.
4. **`ValorIncidenciaPIS` e `ValorIncidenciaCOFINS` nunca são inicializadas** e são acumuladas com `+=` (`ValorBaseIncidenciaCofinspis` é zerada, essas não). No 1º item costumam valer 0; nos seguintes podem carregar o valor do item anterior. Testar documentos com vários itens e índice de incidência ≠ 0; o Node usa 0 em cada item e documenta a divergência se aparecer.
5. **`base_difal` sai sempre 0** e o valor do DIFAL **não é arredondado**.
6. **O serviço ignora variantes que as telas usam.** *Confirmado no corpus de `dke` (4 de 55 itens de saída sem ST/IPI por valor divergem no ICMS):* o desktop **não soma o frete** na base quando `SOMA_FRETE_BASE_ICMS = 'N'` e **não subtrai o desconto** quando `SUBTRAIR_DESCONTO_BASE_ICMS = 'N'`; o serviço sempre soma o frete e sempre subtrai o desconto. (IPI e a soma do IPI na base de consumidor final do regime normal batem em todos os casos.) Lista completa do que o serviço ignora: `SOMA_FRETE_BASE_ICMS`, `SUBTRAIR_DESCONTO_BASE_ICMS`, `SOMAR_OUTRAS_DESPESAS_BASE_ICMS` (da NF), `BASE_CALCULO_ALIQUOTA_DIFAL` ('DUPLA'), `BASE_CALCULO_ALIQUOTA_ICMSST`, `SOMAR_FCP_BASE_CALCULO_ICMSST`, `SOMA_FRETE_BASE_ICMS`, `SOMA_PIS/COFINS/II_BASE_ICMS`, `USAR_DESONERACAO`, `CALCULO_IMPORTACAO_*`, e o `BASE_ALIQUOTA` e `SOMAR_TOTAL_NOTA` do FCP. As funções `getValorDIFALBaseDupla` e `getValorICMSSTBaseDupla*` (1512-1669) **não** são chamadas pelo serviço. O resultado do serviço (e do Node hoje) pode diferir do que a NF do desktop calcula nesses casos. O Node reproduz o serviço; as telas são a próxima camada de paridade.
7. **Código morto e atribuição inútil:** `BASE_SUBTR` é calculado em 941-948 e sobrescrito em 950; `valorSeguro` não é usado; `SomarFreteBaseICMS` recebe a si mesma (651).
8. **A transação só chega ao `RegraCFOP`.** ICMS, IPI, COFINS e FCP recebem `0` e 'V' fixos (isso corrige a frase do Anexo B.3 que dizia que o código da transação não chega a nenhuma regra).
9. **Tipos numéricos:** o cálculo mistura `Double`, `Currency` (4 casas fixas) e `Extended` (80 bits); os campos de base e valor do item são `Currency`. `RoundDec` (`Funcoes.pas:2278`) trunca na 3ª casa e arredonda meia-casa para cima. Com `decimal.js` (decimal exato) o resultado coincide, exceto onde o ruído binário do `Extended` muda o 3º dígito (casos isolados de 1 centavo). O corpus dirá se é preciso emular o ponto flutuante nas contas intermediárias.
