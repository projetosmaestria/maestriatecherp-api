# 06 — Devolução/retorno com a nota de origem, importação completa e permuta (etapa 4)

Feito em 11/11/2026 a partir do fonte do SAX desktop (newsax, ramo develop: `VENDAS/NF.pas`, `_Shared/UTributos.pas`,
`_Shared/uFuncoesRegrasImpostos.pas`) e da base engepad local (só SELECT). Implementação em
`services/fiscal/tributacao/` (`calculo/devolucao.js`, `devolucao.js`, `calculo/importacao.js`, `calculo/permuta.js`,
`permuta.js`, integração em `produtos.js`); testes em `test/fiscal/calculo_devolucao_importacao.test.js`.

## 1. Devolução e retorno com a nota de origem (decisão 2 da etapa 1)

### 1.1 Como o desktop faz

- **Carga da nota de origem** (transação com `REFERENCIAR = 'S'` — devolução `D` ou "outras" de retorno, ex. 13, 32, 52;
  NF.pas l. 22357-22720): para cada item de `mvto_produtos` (TIPO 'F', não cancelado) da nota `NF_DEVOLVIDA` a tela copia:
  - IPI: `REGRA_IPI`, `CST_IPI` **invertido** (1º dígito 0-4 → +50; 5-9 → −50: entrada ↔ saída), `TIPO_TRIBUT_IPI`,
    `ALIQ_VAL_IPI`, `FRETE_IPI`, `SUBTRAI_DESCONTO_BASE_IPI`, `IPI_DEVOLVIDO`, enquadramento; TEC = 0.
  - ICMS: `REGRA_ICMS`, `CST`, `IND_ALIQ_ECF`, `ALIQ_ICMS`, `REC_ICMS`, `INCI_ICMS`, `DIFER`, ST (`ALIQ_SUBST`,
    `INCID_SUBST`, `MARG_SUBST`, `APLIC_MVA`, `PAUTA_SUBST`, `ALIQ_SUBTR`, `INCID_SUBTR`), justificativas, DIFAL
    (`ALIQUOTA_DIFAL`, `CALCULAR_ALIQUOTA_DIFAL`, `BASE_CALCULO_ALIQUOTA_DIFAL`, `INCIDENCIA_DIFAL`), base dupla da ST,
    monofásico; as flags da base (somar PIS/COFINS/II/frete, subtrair desconto, cálculo de importação) vêm da regra pelo
    código (`TRegraICMS.Create(REGRA_ICMS)`, cadastro atual). Defeito: `DESONERACAO_PROD := DIFER` (l. 22417).
  - PIS/COFINS: `REGRA_COFINS`, `CST_PIS/COFINS` (sem inverter), alíquotas, incidências (`INCIDENCIA_*` com `= 'S'`),
    `FRETE_COFINS`, `RETER_VALOR`, somar no total, subtrair a ST.
  - FCP: só se `ALIQ_ICMS > 0` — `REGRA_FCP`, `ALIQ_FCP`, `BASE_ALIQUOTA` e `SOMAR_TOTAL_NOTA` de `regras_fcp`.
  - Quantidade e unitário na unidade de venda (`QUANTIDADE ÷ FATOR_QTDE`, `VALOR_UNITARIO × FATOR_QTDE`); desconto do item;
    `QTDEORIG_PROD` = quantidade de origem. Frete só com `SOMAR_FRETE_DEVOLUCAO` (o frete **inteiro** da nota de origem,
    l. 22909); seguro e outras não são copiados.
  - CFOP: **buscado de novo** (`CFOPFatur`). IBS/CBS: **buscado de novo** (`calcularIBSCBS` não lê a nota de origem).
- **Valores**: não são copiados. `TotalizaProd` e a gravação (`UTributos.NewRecalcular_Tributos`) recalculam bases e
  valores com as alíquotas copiadas sobre a quantidade devolvida. Devolução por percentual (`CurrencyEdit95`,
  l. 21485-21510): quantidade = origem × %, desconto proporcional à quantidade.
- **Regime diferente** (`bRecalcDevolucao` = saída, devolução e `REGIME_ORIG <> REGIME_DEST`, l. 22858): o ICMS vem de
  `RegraICMS_Devolucao`; sem regra, ICMS zerado e CST vazio (l. 6966). Na carga, os totais do cabeçalho são copiados de
  `cad_nf` da origem (`RecalcTributos` comentado, l. 22892).
- **Recálculo posterior**: `RecalcTributos` refaz as regras "automáticas" (regra > 0 ou CST vazio) quando roda — troca do
  parceiro (`DadosFornecedor`/`DadosCliente`, l. 15541 e 17476), edição de item fora da devolução `D` (l. 46872) e
  `RECALCULA_TRIBUTOS_REFERENCIADO = 'S'`. Para PIS/COFINS, com `AItemDevolucao` na devolução `D`, relê o item de origem
  pela nota e pelo **produto** (l. 7005-7066). Por isso as notas gravadas misturam cópia e busca (ver §5).
- **Saldo**: `edtQtdeProdKeyPress` (l. 42230-42263) soma `QUANTIDADE ÷ FATOR_QTDE` das notas não canceladas com
  `NF_DEVOLVIDA` = origem, por produto, e barra a quantidade acima da referenciada (o já devolvido em `AsInteger`).

### 1.2 Contrato e cálculo no Node

```js
await calcularProdutos(ctx, [
	{ produto: 123, quantidade: 5, origem: { nota: 32811, item: 1 } },   // item da nota de origem
	{ produto: 456, origem: { nota: 32811 } },                           // sem item: 1º item do produto com saldo; sem quantidade: o saldo
], { transaction, devolucao: { notaOrigem: 32811, ignorarNota: 0, despesasDaOrigem: false } });
```

- `origem: { nota (cad_nf.CODIGO), item? (mvto_produtos.ITEM), movimento? (mvto_produtos.CODIGO) }`, ou `nota_origem`/
  `item_origem` no item, ou `opcoes.devolucao.notaOrigem` para todos. A nota de origem precisa ser da mesma empresa e
  não cancelada.
- Regras copiadas de todos os impostos (`calculo/devolucao.regrasDaOrigem`), CFOP buscado, valores recalculados com as
  alíquotas copiadas (`calculo/item.js`); desconto proporcional à quantidade quando não informado; unitário da origem
  quando não informado; frete/seguro/outras proporcionais só com `despesasDaOrigem`.
- Regime diferente (`regras/icms.usaRegraDevolucao`): ICMS da regra de devolução (com a origem da mercadoria copiada);
  sem regra, fica o copiado e o aviso "sem regra de ICMS de devolução…; confira o CST".
- Item de origem sem CST de ICMS: ICMS pela busca de regras (a "regra automática" do desktop).
- Saldo por item de origem: já devolvido (outras notas com `NF_DEVOLVIDA` ou `CODIGO_NF_REFERENCIADA` = origem, por
  produto e grade) distribuído pela ordem dos itens; itens anteriores da mesma chamada também consomem. Quantidade acima
  do saldo: aviso, cálculo feito.
- Item de origem não achado (ou de outro produto): aviso e busca de regras (decisão 3).
- Saída do item: `devolucao { nota, item, movimento, quantidadeOrigem, devolvida, saldo, regimeDiferente, icmsBuscado,
  ipiDevolvido, tributosOrigemProporcionais }` (`mvto_tributos` da origem × quantidade devolvida ÷ quantidade de origem,
  para conferência).

### 1.3 Diferenças do desktop (lista para a equipe do desktop)

1. Flags da base do ICMS lidas do item de origem (como gravadas), não da regra de hoje; coluna nula = padrão.
2. Desoneração desligada na cópia (o desktop gravava o diferimento na desoneração).
3. PIS/COFINS "IPI/II/outras não incidem": vazio = incide também na cópia (decisão 1 da etapa 2).
4. FCP copiado com ICMS ou ST > 0 (a carga olhava só o ICMS).
5. Saldo por item de origem, com quantidade fracionária (o desktop: por produto e truncado).
6. Regime diferente sem regra de devolução: mantém o ICMS copiado com aviso (o desktop zerava e deixava o CST vazio).
7. IBS/CBS copiado de `mvto_produtos_ibscbs` (decisão 2: todos os impostos); sem o registro, busca.
8. Regra de IPI da devolução sem origem: sentido da operação original (como o desktop) **com o CST convertido** para o
   sentido da nota (o `RecalcTributos` gravava, ex., o CST 49 de entrada numa devolução de compra).

## 2. Devolução sem a nota de origem (decisão 3)

Conferido: `regras/icms.buscarDevolucao` usa a mesma busca da venda (`buscarComum`) com `TIPO_TRANS` exato — empresa,
CNAE, regime, UFs pela lista, inverter, CEST e DIFAL valem; desoneração desligada; é usada quando
`usaRegraDevolucao(ctx)` (saída de devolução entre regimes diferentes), como o desktop. Ajustes desta etapa:

- **Ordem de prioridade** da regra de devolução = a da venda (transação específica e CNAE contam); o
  `RegraICMS_Devolucao` do desktop (uFRI l. 1418) não tinha essas prioridades.
- **Regra de IPI/II**: sentido `'E'` na entrada que não é devolução e na saída de devolução; `'S'` na saída normal e na
  entrada de devolução (NF.pas l. 6846). Antes o Node usava o `ENT_SAI` da transação. O CST da regra é convertido para o
  sentido da nota (diferença 8 acima).
- As demais regras (CFOP, PIS/COFINS, FCP, IBS/CBS) já seguiam a operação: CFOP pelo `ENT_SAI` real da transação (como
  `CFOPFatur`), PIS/COFINS e FCP com o tipo `D` e o cabeçalho invertido de `contexto.montarCabecalho`.

## 3. Importação completa

### 3.1 Como o desktop faz

- **II**: `UTributos` l. 856-937 — com `II_INCIDE_TOTAL_PRODUTOS = 'S'` o II está "por dentro" do valor
  (`L × TEC ÷ (TEC + 100)`); senão `L × TEC ÷ 100` e o II entra na base do IPI. (Já no Node desde a etapa 2.)
- **Reajuste pela TEC** (`RecalcTributos` l. 6851-6876): TEC da regra ≠ TEC da célula → base do II = L − II antigo;
  total = base + II novo (+ desconto no implícito); unitário = total ÷ quantidade. Tributos desligados: tira o II.
- **Aduaneiras e IOF**: `DESP_ADUAN`/`DESP_IOF` são sempre zerados (l. 14149, 16822, 20644, 20888) e só rateados
  (l. 18140-18207); a dica da coluna diz "já incluso em Outras despesas acessórias". **Não há Siscomex** no desktop;
  o **AFRMM** é só informativo na DI (`di_fatur.VALOR_AFRMM` → `vAFRMM`). No XML: `vDespAdu = DESP_ADUAN`, `vIOF = IOF`
  do item (0 na prática). Na engepad as 11 notas de importação têm aduaneiras e IOF zerados e as despesas em
  "outras" (9 notas, R$ 154,23 a R$ 169.679,19).
- **Base "por dentro"** (`CALCULO_IMPORTACAO_BASE_ICMS`): base ÷ (1 − alíquota). Com `CALCULO_IMPORTACAO_TOTAL_NF`
  (no 1º item) o total da nota = base do ICMS (TotalizaNF l. 19451).

### 3.2 No Node (`calculo/importacao.js`)

- `tecInformada` no item: reajuste pela TEC da regra (só com o II no total dos produtos); saída `importacao.reajusteTec`.
- Aduaneiras, IOF, Siscomex e AFRMM: no cabeçalho (`cabecalho.importacao`, rateados pelo líquido, sobra no último) ou
  no item (`despesasImportacao`); saem no item (`importacao`) e nos totais (`totais.importacao`), **fora das bases e do
  total** (questão fiscal 13). Opção `despesasImportacaoNaBaseIcms` (desligada): `true` = as quatro na base do ICMS antes
  do "por dentro"; lista = só as escolhidas.
- "Total da nota = base do ICMS" por item marcado (com base > 0).

## 4. Permuta / troca (TotalizaTroc)

Desktop: levantamento 05, seção 2 (11 defeitos). No Node (`permuta.js` + `calculo/permuta.js`):
`calcularPermuta(ctxVenda, { venda, entrada }, { transacaoPermuta, cabecalhoVenda, cabecalhoEntrada,
totalEntradaComoDesconto, inss, irrf })` calcula a entrada (origem = cliente, destino = empresa, transação de permuta com
o próprio ID, consumidor final 'N', despesas próprias) com o mesmo cálculo de item das entradas; total da entrada =
total da nota da entrada − PIS/COFINS retidos (se ≤ total) − INSS − IRRF; com `TOTAL_ENTRADA_DESCONTO_PERMUTA` o total
da entrada (limitado ao líquido da venda) vira desconto rateado nos itens da venda (truncado, sobra no último); crédito =
entrada − venda (ou entrada − desconto aplicado). A engepad não tem transação de permuta (nenhuma `TIPO = 'P'`):
coberto só pelos testes sem banco.

## 5. Conferência da etapa 4

Engepad local, 11/11/2026, só leitura (script de conferência fora do repositório). Notas não canceladas com
`mvto_tributos`: **363 notas / 494 itens** com `NF_DEVOLVIDA > 0` (transações 1/13 retorno de comodato 323 itens, 1/3
devolução de compra 104, 1/60 retorno de remessa 26, 1/32 14, 1/52 11, 2/64 8, 1/39 5, 1/49, 1/21 e 1/18 1 cada) e **9
notas / 25 itens** de importação (entrada com UF EX: transações 8, 45 e 33). Sem devolução de venda referenciada (a única
transação de devolução de venda, 1/51, tem 1 nota sem origem) e sem permuta.

Modos: **foto** (regras gravadas no próprio item: isola o cálculo), **origem** (regras copiadas pelo Node do item da nota
`NF_DEVOLVIDA`/`CODIGO_NF_REFERENCIADA`, ligado pelo produto, com quantidade, unitário e desconto da nota) e **busca**
(sem a origem, decisão 3).

| Campo (iguais / 494) | Origem (cópia) | Busca |
|---|---|---|
| CST ICMS | 347 | 0 |
| Alíquota ICMS | 465 | 447 |
| CST IPI | 389 | 217 |
| CST PIS | 454 | 332 |
| Alíquota PIS | 462 | 430 |
| Valor ICMS | 463 | 447 |
| Valor IPI | 484 | 476 |
| Valor PIS / COFINS | 449 / 454 | 430 / 430 |

- **Item de origem achado**: 492 de 494 (2 itens de produto que não está na nota de origem → busca, com aviso).
- **Cópia mantida pelo desktop** (CST e alíquotas de ICMS, IPI e PIS iguais aos do item de origem): 288 itens; valores
  iguais em **284**. As 4 diferenças: 2 devoluções de compra de set.–out./2025 com "somar IPI na base do ICMS na
  devolução" marcado em que a gravação não somou o IPI (a de nov./2025, nota 27934, somou — mudança de versão; o Node
  soma, como o UTributos atual); 1 com outras despesas R$ 45,00 e "frete na base do PIS" fora da base gravada (regra da
  etapa 2); 1 retorno de comodato com PIS CST 08 e alíquota 0 em que o Node deixa a base (gravado 0; ponto para revisar
  na etapa 2).
- **Alterado depois** (206 itens): o desktop recalculou a regra (`RecalcTributos`) ou o usuário digitou. Valores iguais
  em 163; na devolução de compra (transação 3, 89 itens) só 40, porque o desktop refez PIS/COFINS (regra 0, CST 99) ou
  a regra de devolução de regime diferente zerou o ICMS e o usuário digitou CST/alíquota.
- **Foto**: IPI e ST 100 %; ICMS 484/494 e PIS 486/494 — as 10 diferenças de ICMS são as do IPI na base citadas acima
  e 1 retorno (1/18) com base gravada e alíquota 0 (o Node zera a base sem ICMS, defeito 11 da etapa 2).
- **Saldo**: 7 itens acima do saldo (notas devolvidas mais de uma vez pelo mesmo produto) — o desktop barrava na tela
  só por produto e truncando.
- **Busca**: CST de ICMS nunca igual — a engepad não tem regra de ICMS para as transações 3, 32, 52, 64 (aviso "sem
  regra"; decisão 1 da etapa 1) e a 13 cai na regra geral 6 (CST 051). CST de IPI: com a conversão do CST, a regra de
  compra dá 99 (de 49); com o sentido antigo do Node (`S`) eram 37 iguais a mais na transação 3, por coincidência com
  regras de saída — ver ponto para decisão 3.
- **Importação (foto)**: 30008 (TEC 20 %, II fora do total, "por dentro" e "total = base") bate item a item e no total
  (R$ 5.778,38 × 5.778,37 gravado: 1 centavo de soma das bases); 23010 e 21092 ("por dentro" sem "total = base") batem;
  25124 (CST 550, incidência 0, as duas marcas) gravou o total normal — o Node também (só troca o total com base > 0).
  31752 (9 itens) e 30009 (5) têm IPI/II gravados diferentes da regra de hoje (II de 16 % por fora com
  `II_INCIDE_TOTAL_PRODUTOS = 'S'`; base do IPI 12,6 % maior): tributos digitados/importados, não referência.

## 6. Pontos para decisão (com a recomendação)

1. **Frete, seguro e outras na devolução**: o desktop copia o frete inteiro da nota de origem só com
   `transacoes.SOMAR_FRETE_DEVOLUCAO = 'S'` e nunca seguro/outras; o Node não copia (padrão) ou copia proporcional à
   quantidade (`devolucao.despesasDaOrigem`). Recomendação: proporcional, ligado pelo `SOMAR_FRETE_DEVOLUCAO` da
   transação na etapa 5.
2. **Regime diferente sem regra de ICMS de devolução**: o Node mantém o ICMS copiado e avisa; o desktop zerava o ICMS e
   deixava o CST vazio. A engepad não tem nenhuma regra com `TIPO_TRANS = 'D'`. Recomendação: manter a cópia com o aviso
   e cadastrar as regras de devolução.
3. **Regra de IPI na devolução sem a nota de origem**: sentido da operação original (como o desktop) com o CST convertido
   para o sentido da nota (implementado) × o `ENT_SAI` da transação (como o Node fazia). Recomendação: o implementado.
4. **IBS/CBS na devolução com a origem**: copiado do item de origem (decisão 2, implementado) × buscado de novo (desktop).
   Recomendação: copiado.
5. **CST de PIS/COFINS copiado sem converter** (como o desktop): numa devolução de compra (saída) fica o CST de entrada
   (ex.: 50). Recomendação: levar ao fiscal; até lá, como o desktop.
6. **Valores da devolução parcial**: recalculados com as alíquotas copiadas (como o desktop e a gravação) — os tributos de
   origem proporcionais saem só para conferência. Recomendação: manter.
7. **Saldo devolvível**: o Node avisa e calcula. Recomendação: o endpoint avisa e a gravação (etapa 5) bloqueia acima do
   saldo.
8. **Questão fiscal 13 — aduaneiras, IOF, Siscomex e AFRMM nas bases**: hoje fora (opção `despesasImportacaoNaBaseIcms`
   desligada); no desktop o usuário as lança em "outras despesas" com "somar outras na base do ICMS". Recomendação: o
   fiscal confirmar a inclusão de aduaneiras, Siscomex e AFRMM na base do ICMS da importação (LC 87/96, art. 13, V) e
   decidir o IOF; ligar a opção por empresa.
9. **"Total da nota = base do ICMS"**: por item e só com base > 0 (implementado) × trocar o total inteiro pelo 1º item
   (desktop). Recomendação: o implementado.
10. **Permuta — total da entrada e crédito**: total da entrada pela fórmula completa da nota (inclui FCP-ST, ICMS
    recolhido, desoneração e PIS/COFINS "somar no total") e, com o total como desconto, crédito só do que não coube no
    desconto (implementado) × fórmula parcial e crédito sobre a venda já descontada (desktop). Recomendação: o
    implementado.
11. **PIS/COFINS com alíquota 0 e CST sem base (04-09)**: o Node deixa a base (1 item na conferência); a NF-e não tem
    base nesses CST. Recomendação: zerar a base nesses CST (ajuste da etapa 2).
