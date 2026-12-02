# Motor de comissões sobre o faturamento — levantamento (etapa 0)

Data: 02/12/2026. Continuação do [`levantamento.md`](levantamento.md) e das [`decisoes.md`](decisoes.md) do gerenciador
(etapa 4 daquele plano: "motor na API, gerador e detalhe por item").

## 0. Decisões aprovadas em 02/12/2026 (todas como recomendadas)

| # | Assunto | Decisão |
|---|---|---|
| 1 | Escopo | Só o gerador sobre o **faturamento** (`GeradorComissao.pas`). O gerador sobre pedido (`GeradorComisOrca.pas`, `COMIS_ORC = S`) fica para uma etapa própria. |
| 2 | Referência | `TComissaoUtils.gerarComissao` (`_Shared/uComissaoUtils.pas`) é a referência; as diferenças da cópia `GeraComissaoNF` (`VENDAS/FuncoesVendas.pas`) ficam registradas (seção 3). |
| 3 | Defeitos | Corrigir na web os defeitos do desktop (seção 5), registrando cada um; o desktop é ajustado no mínimo indispensável para os dois gerarem o mesmo valor. |
| 4 | Simular | "Simular" (prévia atual × novo, sem gravar) antes de gerar. |
| 5 | Seleção | Gerar as notas selecionadas na grid ou, sem seleção, todas as filtradas. |
| 6 | Vendedor | Com vendedor informado, recalcula só as linhas dele (como o código faz; ver 2.2). |
| 7 | Menu | Vendas > Comissões > "Gerador de comissões" e ação "Recalcular" no gerenciador. |
| 8 | Teste dourado | Em cópias de bases, rodando o desktop e a API sobre as mesmas notas (bases revistas em N1, seção 6.3: a engepad não tem regras). |

## 1. Onde fica no desktop

- Tela: `VENDAS/GeradorComissao.pas` (457 linhas), `TForm_GeradorComissao`, permissão **344.01** (Faturamento > Comissões >
  344 - Gerador de comissões; o grupo já está em `permissoes_grupos()`).
- Motor: `TComissaoUtils.gerarComissao` (`_Shared/uComissaoUtils.pas` 266–2235) + `TComissao`
  (`_Shared/uComisVende.pas`: `RegraComissaoNew` 565, `ValorBaseCalculo` 973, `FuncaoRentabProdutoNew` 930,
  `CodigoClienteParaGerarCredito` 53).
- Apoio: `TContasReceberUtils.getContasReceberDoFaturamento` / `getSomaValorParaComissao`
  (`FINANCEIRO/uContasReceberUtils.pas` 98/240), `TContaReceber.getValorParaComissao`
  (`FINANCEIRO/entidade/uContaReceber.pas` 859), `TCreditoClienteUtils` (`_Shared/objetos/uCreditoClienteUtils.pas`).
- Há **duas cópias** do motor, chamadas em momentos diferentes (ver seção 3):
  - **B** `GeraComissaoNF` (`VENDAS/FuncoesVendas.pas` 15901–17570) grava a comissão **no faturamento**: manual
    (`VENDAS/NF.pas` 35090, depois do commit da nota), faturar pedidos (`_Shared/uFaturamentoUtils.pas` 5852 e a
    `Faturar` antiga em `FuncoesVendas.pas` 8629) e venda rápida/PDV (`VendaRapida.pas` 4182, `VendaRapidaV2.pas` 4400).
  - **A** `TComissaoUtils.gerarComissao` **recalcula**: o Gerador (`GeradorComissao.pas` 362, único com vendedor), a
    baixa parcial do recebimento (`_Shared/BAIXAR_RECEBER.pas` 4996), o estorno de baixa (`FINANCEIRO/RECEBER.pas` 6770,
    `FINANCEIRO/u_consultaReceber.pas` 3892) e o retorno bancário/agrupamento (`FINANCEIRO/ImprimeDuplicatas.pas` 8611).
  - `NF.pas` ainda grava `comis_ger`/`comis_pgto` direto da grade em `NotaEntPerm` (25537–25552) e `NotaRest`
    (27891–27908); `u_consultaReceber.pas` `Cancelamento1Click` (2252) monta a lista de notas mas não chama o motor.
  - Consequência: a nota nasce com o valor de B e, numa baixa parcial, estorno ou no Gerador, passa ao valor de A.

## 2. O que o motor faz (cópia de referência)

### 2.1 Tela

Filtros: vendedor (opcional) e período pela `DATA_SAIDA_ENTRADA` (padrão: do 1º dia do mês até hoje; ao sair da data
inicial, a final vira o fim daquele mês). Lista as notas cuja transação gera comissão
(`(T.REFERENCIAR <> 'S' AND T.COMISSAO = 'S') OR (T.REFERENCIAR = 'S' AND <transação da nota devolvida>.COMISSAO = 'S')`),
**inclusive canceladas**; com vendedor, só as notas em que ele está em `vend_nf`. Colunas: filial, número, série,
cliente, total da nota, produtos, serviços, descontos, base e valor do ICMS, IPI e o crédito/débito do cliente gerado por
regra (`cred_clie.NOTA_ID`). "Gerar" pede confirmação ("Excluir e recriar as comissões relativas a N faturamentos?"),
mostra o progresso nota a nota e, no fim, lista as notas canceladas/denegadas com comissão já paga.

### 2.2 Por nota (laço principal, 1197–2213)

1. **Pula** a nota com comissão paga (`isComissaoNotaFiscalPaga`: alguma `comis_pgto` com `COMIS_PAGA <> 0`); se ela
   estiver cancelada ou denegada, entra na mensagem final.
2. Apaga `comis_pgto` com `COMIS_PAGA = 0` da nota (e só do vendedor, se informado). `comis_ger` das notas da lista já foi
   apagada **antes do laço** (1115–1124), inclusive das que serão puladas (defeito D1).
3. Nota cancelada (`CANCELADA = 'S'`) ou denegada (`SITUACAO_NFE = 'D'`): para aqui (fica sem comissão).
4. Carrega a empresa (`ZCAD_FILIAL`), os produtos (`mvto_produtos` TIPO "F"), os serviços (`mvto_servicos`), os
   vendedores (`vend_nf` + `cad_vend`: `COMISSIONADO` atual, `TIPO` — "I" = indicação; `GROUP BY VENDEDOR`) e as
   parcelas (`ct_receb` da nota, `AGRUP_ORIGEM` zero/nulo, `DATA_LANCAMENTO >= emissão`), e calcula o prazo médio.
5. **Itens** (`ComissaoAutoFat`, 358–835): para produtos (P) e serviços (S), para cada vendedor (só o informado, se
   houver), cada item e **cada parcela** da nota, escolhe a regra e grava em `comis_nf` (temporária por usuário):
   - quantidade de comissionados (`QTDE_COMIS`, `COMISSIONADO <> 'N'`); nenhum → nada; indicação só vale com 2+;
   - item com `STATUS` C/G/D (cortesia/garantia/repasse) sem a marca da transação, ou R → percentual 0;
   - regra: `RegraComissaoNew` com venda compartilhada `C` quando há 2+ comissionados; sem regra "C", tenta de novo
     com `G`;
   - base: `ValorBaseCalculo(BASE_COMIS, valor do item, custos, juros) × INCIDENCIA da regra / 100`; o valor do item é
     bruto ou líquido do desconto conforme `COMISSAO_VALOR_BRUTO_ITEM`; menos o ICMS se a regra
     `DESCONTAR_ICMS_BASE_CALCULO` (D5); zerada se a transação não gera comissão; dividida pelos comissionados se a regra
     tem `BASE_COMPART = 'D'`;
   - **rateio pela parcela**: com 2+ parcelas, base × (valor da parcela / soma das parcelas), em que o valor da parcela é
     o `VALOR_PAGO` se baixa parcial, senão o `VALOR` (`getValorParaComissao`);
   - comissão = base × % ; se a regra `GERAR_CREDITO = 'S'`, o valor vai para `CREDITO` e a comissão fica 0.
   Devolução de produtos com "considerar origem" e com crédito gerado na nota devolvida: os produtos **não** são
   calculados. `ComissaoAutoDevol`, `RentabVenda` e `AVista` existem mas não são chamadas (código morto).
6. **Por vendedor** (1351–2206), se comissionado:
   - copia `comis_nf` para `comis_ger` (VEND = código do vendedor; em `comis_nf` é o SEQ), somando base/comissão de
     produtos e serviços só das linhas com comissão > 0; linha com crédito soma em `fTotalCredito` (D6);
   - se houve crédito: **não grava `comis_pgto`** desse vendedor (D7);
   - **F (por nota)**: uma `comis_pgto` com `COD_REC = 0`, cadastro e vencimento = data de saída, negativa se a
     transação é de entrada (`ENT_SAI = 'E'`); liberação: AF liberada na data de saída; AP/AC liberada só se todas as
     parcelas foram pagas (AC: e os cheques conciliados, ou repassados com `LIBERAR_COMIS_REPASSE`); senão, bloqueada;
   - **P (por parcela)**, nota que não referencia outra: para cada parcela com comissão deste vendedor em `comis_ger`,
     uma `comis_pgto` com a soma da `comis_ger` da parcela (vencimento da parcela; negativa se a transação é de
     devolução `TIPO = 'D'`); com baixa parcial, divide entre as parcelas parciais na proporção do valor; liberação AF na
     saída, AP/AC na data do pagamento se a parcela tem valor pago (AC: cheques; cheque substituído por outro título
     pago libera na data desse título); sem parcelas → uma linha como em F, sempre liberada;
   - **P**, nota que referencia outra (devolução): com "considerar origem", espelha as parcelas da nota devolvida
     (negativas, na proporção da base de cada uma, liberada se a original estava); sem, uma linha negativa com `COD_REC = 0`
     liberada. Usa `vend_nf.BASE_*/COMIS_*` **lidos antes** do recálculo (D8).
   - **Crédito/débito ao cliente** (1997–2187): o "cliente" é o `cad_vend.CLIENTE_ID` do vendedor (parceiro/indicador),
     não o cliente da nota. Crédito: apaga `cred_clie` "C" da nota para esse cliente, lança de novo e soma o saldo em
     `cad_clie.CREDITO` (D9). Devolução: débito proporcional ao crédito da nota devolvida (rateado pelo total das notas).
   - grava em `vend_nf` as bases e comissões somadas e o `COMISSIONADO` atual.
7. Log "(RE)GRAVAÇÃO DAS COMISSÕES DO FATURAMENTO" e limpeza de `comis_nf` do usuário.

### 2.3 Faixa de valores (`COMISSAO_POR_FAIXA_DE_VALOR = S`)

O laço inteiro roda **duas vezes**. Na segunda, antes de recalcular, soma a `BASE` de `comis_pgto` do mês (pelo campo de
`PERIODO_COMISSAO_FAIXA_VALORES`: cadastro, liberação, pagamento ou vencimento) de cada nota/parcela e passa esse total a
`RegraComissaoNew`, que troca o % da regra (se ela tem `COMISSAO_POR_FAIXA_DE_VALOR = 'S'`) pelo da primeira faixa com
`VALOR_ATE >= total`. Sem vendedor informado, o total é de **todos** os vendedores do mês (D10).

### 2.4 Seleção da regra (`RegraComissaoNew`)

Lê o cliente (UF × UF da empresa → estadual/interestadual/internacional, pessoa, consumidor final, atividade, primeira
subregião/região) e o produto (grupo, subgrupo, marca, classificação fiscal, tipo) ou o serviço (grupo) e busca em
`regras_comis` com: rentabilidade (valor/% da margem do item, sinais =, >=, <=, >, <), desconto (valor/% da nota ou do
item, por `TIPOVALORCALCULODESCONTO`), ICMS (valor/% da nota), prazo médio; as 11 dimensões (Geral/Condicional/
Específica; tipo de recebimento só em P); `VENDA_COMPART` e `INDICACAO`. Ordena pela especificidade (produto, serviço,
tabela, vendedor, pagamento, série, transação, empresa, centro, cliente) e pelas condições, `LIMIT 10`, e usa a
primeira (sem desempate final — D11). Resultado: % da regra, ou pela LBV (`TIPO_PERC = 'V'`: % × margem do item /
margem de referência `LBV_BASE` ou do preço de tabela), limitado ao % da regra com `LIMIT_COMIS`; `BASE_COMPART`,
`INCIDENCIA`, `GERAR_CREDITO`, `DESCONTAR_ICMS_BASE_CALCULO`. Sem regra: 0 % e `BASE_COMPART = 'D'`.

Bases (`BASE_COMIS`): C custo médio × qtde; U último custo × qtde; V valor do item; VJ valor sem juros; RC/RCJ valor
(sem juros) − custo médio; RU/RUJ valor (sem juros) − último custo. Juros = `cad_clie.PERC_ACRESC` +
`cad_fpgt.ACRESCIMO` da forma de pagamento.

## 3. Diferenças entre as duas cópias

A = `gerarComissao` (recálculo); B = `GeraComissaoNF` (faturamento). A é a mais nova e completa (apaga antes, respeita
comissão paga, trata denegada, faixa de valores, grava `COD_REGRA`, respeita cortesia/garantia/repasse, um só cursor de
parcelas, rateia o débito ao cliente). **O mesmo faturamento dá valores diferentes conforme a cópia.**

| Bloco | A | B | Efeito no valor |
|---|---|---|---|
| Seleção | qualquer nota da lista; transação conferida só por `CalculaComissao` | não cancelada e transação (ou a da nota de origem, na devolução) com `COMISSAO = 'S'` | devolução de venda sem comissão: A gera comissão negativa, B não |
| Paga / denegada | pula paga (`DATA_PGTO`); cancelada/denegada fica sem comissão | não trata (primeira gravação) | — |
| Apaga antes | `comis_nf`, `comis_ger` da lista, `comis_pgto` não paga, `cred_clie` ao relançar | nada | B rodando duas vezes duplica tudo |
| Status do produto | C/G/D zeram só sem a marca da transação; R zera | C/G/D zeram sempre; **R comissiona** | diferente |
| Status do serviço | mesma regra dos produtos | **sem teste** | B comissiona cortesia/garantia/repasse/R em serviços |
| Base bruta | sem arredondar | `RoundDec(…, 2)` | centavos |
| Regra | igual + total do período (faixa) | sem faixa | diferente com faixa |
| Devolução com "considerar origem" | `ComissaoAutoFat`: recalcula pelas regras atuais | `ComissaoAutoDevol`: proporcional ao `comis_ger` da origem (sem `SUM`: só a 1ª linha) | diferente |
| `comis_ger` | vendedor com `COMISSIONADO <> 'N'` | só `= 'S'`; erro mostra mensagem e continua | vendedor inexistente em `cad_vend` |
| `comis_pgto` F | igual, com `ON DUPLICATE KEY` | igual | igual |
| `comis_pgto` P | um cursor (`ct_receb` × `comis_ger`) | dois cursores em paralelo (por parcela e por código), filtro pela data de saída | B desalinha valores com parcela sem `comis_ger`; nota com saída depois do lançamento das parcelas vira linha única liberada |
| Baixa parcial | rateia entre as parcelas parciais | só a fatia da parcela principal | B perde a comissão das filhas |
| Liberação | AF/AP/AC (+ cheque substituído) | igual, sem cheque substituído | na prática só AF libera em B (roda antes das baixas) |
| Devolução que referencia, P | negativa, `LIBERADO` da origem | **sem sinal negativo**, sempre liberada | diferente |
| Crédito ao cliente | apaga e relança (data de saída); débito na devolução, rateado | não apaga, data de hoje; **nunca lança débito** | diferente |
| Transação | nenhuma | nenhuma (fora da transação da nota) | estado parcial em falha |

Defeitos só de B (não reproduzir): linha de crédito de serviço com o `ITEM` do produto (16346), sem `COD_REGRA`,
`fTotalCreditoDevolucao` sem inicializar (15917), queries globais compartilhadas com o chamador.

Com vendedor informado, A recalcula **só esse vendedor** (deletes 1121–1134, laços 484/672/1356, faixa 1047), mas
`QTDE_COMIS` conta todos os comissionados da nota (a divisão da compartilhada continua certa); se qualquer vendedor da
nota tiver comissão paga, a nota inteira é pulada.

## 4. Banco de dados

Medido em 02/12/2026, só leitura, nas bases engepad e demo (local) e eletran2015, zangraf_xkey, belka2018, dp,
chavencoumu e estefani (241). A mega não tem as tabelas de comissão; a estefani não tem comissão. Scripts e números
brutos ficaram no scratchpad da sessão (`comissoes_banco/`).

### 4.1 Estrutura

| Tabela | Chave e vínculos | Problemas |
|---|---|---|
| `principal.comis_ger` (item × parcela) | PK `CODIGO`; índices simples em COD_NF, VEND, ITEM, CHAVE, CONTA_RECEBER_ID; sem FK | UNIQUE `INDEX_COMISGER` inclui `CODIGO` e `BASE` (não impede nada); `CONTA_RECEBER_ID` nulo em 150 mil (eletran) e 148 mil (zangraf); sem (COD_NF, VEND); `TIPO` só P/S na prática |
| `principal.comis_pgto` (nota ou parcela) | PK `CODIGO`; índices em datas, COD_NF, VEND, COD_REC; (VEND, DATA_*) só na engepad; FKs diferentes por base (eletran: VEND e COD_NF; zangraf: COD_NF; demais: nenhuma) | UNIQUE `(COD_NF, VEND, COD_REC, cartao_mvtos_id)` furado (`cartao_mvtos_id` nulo em 100%); `CONTA_RECEBER_ID` não é gravado pelo desktop (o vínculo é `COD_REC`) e tem tipo diferente por base; dp com `int unsigned` |
| `principal.comis_nf` (temporária) | `VEND` = `vend_nf.SEQ` | UNIQUE em umas bases e não em outras; 13 sobras na chavencoumu |
| `principal.vend_nf` | UNIQUE (COD_NF, VENDEDOR); FK COD_NF em todas | — |
| `principal.regras_comis` / `itens_regra_comis` | PK; itens com UNIQUE (TIPO, COD_ITEM, AUX, REGRA) e FK | **não há ativo/inativo** na regra; itens sem órfãos |
| `principal.faixa_valores_regra_comissao` | FK CASCADE para a regra | sem UNIQUE (regra, valor até) |
| `financeiro.cred_clie` | — | **sem índice em NOTA_ID** (o motor busca e apaga por NOTA_ID + CLIENTE) |
| `financeiro.contas_comis` | UNIQUE com colunas que aceitam nulo | 417 mil de 867 mil na eletran apontam para título a pagar que não existe (fora do gerador) |
| `principal.cad_nf` | índices em TRANSACAO, CANCELADA, SITUACAO_NFE, datas | cancelamento às vezes só em `SITUACAO_NFE = 'C'` com `CANCELADA = 'N'`; datas de emissão impossíveis (ano 2502, 8202...) |
| `principal.transacoes` | — | colunas de cortesia/garantia/repasse diferentes entre bases (sem e com sufixo `_PROD/_SERV`); nenhuma marcada |

### 4.2 Parâmetros por base

| Parâmetro | engepad | eletran | zangraf | belka | dp | chavencoumu |
|---|---|---|---|---|---|---|
| `TIPO_PGTO_COMIS` | P | **F** | P | P | **F** | P |
| `LIBER_COMIS` | AP | AF | AP | **AC** (+ repasse) | AF | AP |
| `BASE_COMIS` | V | V | V | V | V | V |
| `BASE_COMPART` | R | R | D | R | D | R |
| `COMISSAO_POR_FAIXA_DE_VALOR` | N | N | N | N | **S** | N |
| `COMIS_ORC` | S | N | N | N | N | S |

`COMISSAO_VALOR_BRUTO_ITEM` = N e `LIMIT_COMIS` = S em todas; `PERIODO_COMISSAO_FAIXA_VALORES` = DATA_LANCAMENTO em todas.

### 4.3 Regras e uso real

- Regras: engepad 0, eletran 10, zangraf 14, belka 2, dp 2, chavencoumu 0, demo 3.
- **Em uso:** os dois modos (P e F), AF/AP/AC + repasse, faixa (dp: 1 regra, 7 faixas), rentabilidade (zangraf: 5),
  venda compartilhada (eletran 2; chavencoumu chega a 6 vendedores por nota), devoluções negativas (eletran 6.381, dp
  12.506, belka 1.269 linhas), dimensões específicas de vendedor, transação, tabela, produto, região, série, empresa.
- **Sem uso em nenhuma base:** pagamento, tipo de recebimento, centro de custo, gerar crédito (nenhum `cred_clie` de
  comissão), descontar ICMS, LBV, ICMS, prazo, desconto, cortesia/garantia/repasse, incidência ≠ 100.
- Volume: até ~6 mil `comis_pgto` e ~40 mil `comis_ger` por mês (dp); até 75 itens e 47 parcelas por nota.
- O dp paga comissão fora do SAX (nada pago); a chavencoumu gera tudo com valor zero (sem regra).

### 4.4 Inconsistências

- Repetidas: `comis_pgto` eletran 1.634 grupos (2017–2019, muitos com parte paga); `comis_ger` eletran 513, belka 80
  grupos. Não dá para apagar automaticamente.
- Órfãos (todos não pagos): `comis_pgto.COD_REC` sem parcela (eletran 14, belka 23, dp 20); `comis_ger.CONTA_RECEBER_ID`
  sem parcela (até 232); `comis_ger.COD_NF` sem nota (eletran 466); vendedor fora do `vend_nf` da nota (eletran 1.369).
- Comissão não paga de nota cancelada: eletran 28 (R$ 250), belka 2, dp 8.
- Notas comissionáveis dos últimos 12 meses **sem nenhuma `comis_pgto`**: eletran 8.605 de 53.197 (parte é nota para
  fornecedor, vendedor não comissionado ou total zero; ~900 de cliente desde 09/2026 a confirmar), dp 2.256,
  zangraf 1.503.

### 4.5 Recomendações de banco (script na etapa 1, depois de aprovado)

1. Índices: `comis_pgto (COD_NF, VEND)`, `(VEND, DATA_CADASTRO)`, `(VEND, VENCIMENTO)` onde faltam (já no
   `script_comissoes.sql` da etapa do gerenciador — conferir se foi aplicado nas bases); `comis_ger (COD_NF, VEND)`;
   `cred_clie (NOTA_ID, CLIENTE)`.
2. Unicidade **na API** (o motor trava a nota e apaga antes de inserir); UNIQUE no banco só depois de tratar as
   repetições antigas com o cliente.
3. Não usar `comis_nf` (cálculo em memória).
4. Órfãos: seguir a regra (vínculo vira NULL) só em `comis_ger.CONTA_RECEBER_ID` (já aceita nulo);
   `comis_pgto.COD_REC` fica como está (o desktop espera 0) — decidir.

## 5. Defeitos encontrados no desktop

| # | Onde | Defeito | Efeito | Proposta na web |
|---|---|---|---|---|
| D1 | uComissaoUtils 1115 × 1203 | `DELETE FROM comis_ger` da lista inteira antes de pular as notas com comissão paga | itens dessas notas somem (o gerenciador perde o detalhe por item) | não mexer em nada da nota pulada |
| D2 | 452–466 × 619 | produtos não conferem `COMISSIONADO <> 'N'` do vendedor (serviços conferem) | só trabalho inútil em `comis_nf` (a cópia para `comis_ger` já filtra o comissionado); sem efeito no valor | conferir uma vez |
| D3 | 507–514, 634–638 | item sem comissão (cortesia/garantia/repasse/R) mantém regra, crédito, base compartilhada e incidência do item anterior | `COD_REGRA`/crédito/base do item anterior vazam para este; com crédito no anterior, o item vira crédito 0 | zerar a cada item |
| D4 | 465–478 | devolução sem nota devolvida carregada mantém as parcelas da nota anterior | base rateada e `CONTA_RECEBER_ID` de outra nota | parcelas sempre da nota certa |
| D5 | 591–592, 776–777 | "descontar ICMS" tira o ICMS **da nota inteira** da base de **cada item** (e de cada parcela) | base subestimada, pode ficar negativa | proporcional ao item (ICMS do item) — decidir |
| D6 | 1376–1400 | linha de crédito zera `COMIS_PROD`/`BASE_PROD` acumulados (em serviços zera os de produto) | totais do vendedor perdem itens anteriores | somar separadamente |
| D7 | 1428–1431 | basta um item com crédito para o vendedor não ter nenhuma `comis_pgto` | comissão dos demais itens não é paga | gravar a comissão dos itens sem crédito — decidir |
| D8 | 1923–1960 | devolução que referencia (P) usa `vend_nf` gravado no cálculo anterior | 1ª geração da devolução sai zerada; recálculos usam valores velhos | usar os valores recém-calculados |
| D9 | 2106–2150 | recálculo apaga o `cred_clie` anterior mas soma o novo ao saldo sem desfazer o antigo | **saldo de crédito do cliente cresce a cada recálculo** | reverter o anterior (`credito.reverter`) e lançar o novo, ou recalcular o saldo (`credito.recalcular`) |
| D10 | 1036–1043 | faixa de valores sem vendedor soma a base de todos os vendedores | % de faixa errado | sempre por vendedor |
| D11 | uComisVende 788 | regras empatadas sem desempate (`LIMIT 10`, pega a 1ª) | resultado pode variar entre execuções | desempate pelo código |
| D12 | 1584–1650 | despesas (`COBRANCA_FRETE`, `TRANS_TOTAL_NF`) e o % da parcela são calculados mas **não usados**: a base da parcela é a soma de `comis_ger` | o parâmetro `COBRANCA_FRETE` não age na comissão (o catálogo diz que age) | corrigir a explicação no catálogo |
| D13 | uContasReceberUtils 98 × 1281 | itens são rateados por **todas** as parcelas da nota; `comis_pgto` só pelas sem agrupamento e lançadas após a emissão | comissão de parcela fora do filtro some | mesmo conjunto de parcelas nos dois |
| D14 | 1438 × 1600 | sinal negativo: F pela transação de entrada (`ENT_SAI`), P pela de devolução (`TIPO`) | mesma nota com sinal diferente conforme o parâmetro | um critério só — decidir |
| D17 | 1056/1207 × 1132 | "paga" testada por `DATA_PGTO`, mas o delete é por `COMIS_PAGA = 0`; o `ON DUPLICATE KEY UPDATE` só reescreve a chave | linha com valor pago e sem data não é apagada e o valor novo é descartado em silêncio | "paga" = data **ou** valor (como o gerenciador, decisão 3.2 de lá) |
| D18 | 1082, 1036–1043 | faixa: lê `BASE` numa consulta que não tem esse campo; subconsulta do período pode voltar mais de uma linha | erro em runtime em casos raros | reescrever a soma do período |
| D19 | 1453 + 2048 | crédito por regra para vendedor sem `CLIENTE_ID`: a linha vira crédito, o vendedor fica sem `comis_pgto` e o crédito não é lançado | comissão perdida | sem cliente para crédito, tratar como comissão — decidir |
| D20 | 2096–2150 | regra que deixou de gerar crédito: o `cred_clie` antigo não é apagado | crédito indevido permanece | apagar/reverter sempre no recálculo |
| D15 | geral | nada em transação; `comis_nf` por usuário (duas sessões do mesmo usuário colidem) | falha no meio deixa a nota sem comissão | transação por nota, cálculo em memória |

## 6. Proposta de implementação (etapas seguintes)

### 6.1 Etapas

1. **Motor na API** (`services/vendas/comissao_motor/`), funções puras + leitura/gravação separadas:
   `regra.js` (seleção e prioridade, regras em cache por execução, desempate pelo código), `base.js` (`BASE_COMIS`,
   rentabilidade, LBV, incidência, compartilhada), `parcelas.js` (conjunto único de parcelas, rateio, baixa parcial,
   F/P), `liberacao.js` (AF/AP/AC/repasse/cheque substituído, junto de `baixa/comissao.js`), `devolucao.js`,
   `faixa.js` (soma do período por vendedor), `credito.js` (sobre `baixa/credito.js`: reverter o anterior e lançar).
   `gerarNota(t, nota, { vendedor, simular })` numa transação por nota, com `FOR UPDATE` na nota; devolve atual × novo.
   Testes unitários por regra, a partir dos casos das seções 2 e 5.
2. **Teste dourado**: cópias locais (dump) das bases com o desktop gerando pela cópia A e a API gerando sobre as mesmas
   notas; comparação de `comis_ger`, `comis_pgto`, `vend_nf` e `cred_clie`; cada diferença precisa estar na lista de
   defeitos corrigidos (seção 5) ou é erro do motor.
3. **Rotas e tela**: `GET /comissao_gerador` (notas, filtros, filiais liberadas), `POST /comissao_gerador/simular`,
   `POST /comissao_gerador/gerar` (segundo plano + sino acima de ~1.000 notas), permissão 344.01, auditoria; tela
   Vendas > Comissões > Gerador de comissões (seleção, prévia da diferença, puladas com motivo, exportação);
   "Recalcular" e detalhe por item no gerenciador; catálogo de parâmetros (`COBRANCA_FRETE` corrigido — D12; os de
   cálculo passam a valer também na web).
4. **Entrega**: demo com regras fictícias (faixa, rentabilidade, compartilhada, devolução), testes de tela, wiki,
   artefato, PRs.

### 6.2 Ordem por uso real

Primeiro o que as bases usam (P e F, AF/AP/AC + repasse, compartilhada R/D, devolução, faixa, rentabilidade e as
dimensões em uso); depois o que nenhuma base usa (crédito ao cliente, descontar ICMS, LBV, ICMS, prazo, desconto,
cortesia/garantia/repasse), com teste unitário mas sem caso real no teste dourado.

### 6.3 Decisões novas (aprovadas como recomendadas em 02/12/2026)

| # | Assunto | Recomendação |
|---|---|---|
| N1 | Base do teste dourado (decisão 8) | A engepad não serve (0 regras, tudo zerado). Usar **cópias locais** da zangraf (P + rentabilidade), eletran (F + compartilhada), belka (P + AC + repasse) e dp (F + faixa); a demo para os prints. Nada é gravado no 241. |
| N2 | Desktop no faturamento usa a cópia B | Ajustar o desktop para chamar a cópia A (corrigida) também no faturamento, eliminando a diferença B × A; enquanto isso, a web corrige pelo Gerador. |
| N3 | D5 descontar ICMS | ICMS proporcional ao item (nenhuma base usa hoje). |
| N4 | D7/D19 crédito ao cliente | Gravar a comissão dos itens sem crédito; vendedor sem `CLIENTE_ID` → comissão normal (nenhuma base usa hoje). |
| N5 | D14 sinal da devolução | Negativa pela transação de devolução (`TIPO = 'D'`) nos dois modos. |
| N6 | Bases sem regra | Não gravar `comis_pgto` com valor zero (o desktop grava; a chavencoumu tem 54 mil linhas zeradas). |
| N7 | Repetidas e órfãos antigos | Não mexer nas antigas; o motor só garante que não cria repetidas; relatório por base para o cliente decidir. |
| N8 | Nota cancelada | Cancelada = `CANCELADA = 'S'` **ou** `SITUACAO_NFE` C/D. |
| N9 | Datas impossíveis | Nota com data de emissão/saída inválida é pulada com motivo. |

## 7. Etapa 1 — motor na API (02/12/2026)

### 7.1 Arquivos

| Arquivo | O que faz |
|---|---|
| `services/vendas/comissao_motor/regras.js` | Funções puras: seleção da regra (o `WHERE` e o `ORDER BY` de `RegraComissaoNew` em memória, com a ordem dos ENUMs e o desempate pelo código — D11), percentual (LBV, teto, faixa), base (`BASE_COMIS` + incidência) e rentabilidade do item. |
| `services/vendas/comissao_motor/calculo.js` | Função pura `calcularNota(nota, opções)`: itens por vendedor × item × parcela, totais, comissões para pagamento (por faturamento e por parcela), liberação (AF/AP/AC/repasse/cheque substituído), devolução (sinal, espelho das parcelas da origem), crédito/débito ao cliente. |
| `services/vendas/comissao_motor/dados.js` | Leitura: parâmetros, regras (uma vez por execução), nota completa, parcelas no conjunto único (D13), cheques, comissões gravadas, créditos por regra de comissão, base do período (faixa), lista de notas do gerador (empresas liberadas). |
| `services/vendas/comissao_motor/index.js` | `gerar({ notas, vendedor, simular, req, aoProgresso })`: duas passadas quando há faixa de valores; uma transação por nota com `SELECT … FOR UPDATE` na nota; situação da nota; limpar e gravar (`comis_ger`, `comis_pgto`, `vend_nf`; o `cred_clie` da regra de comissão sai e entra pelo serviço de crédito da baixa: `credito.excluirDaNota`, com o saldo revertido, e `credito.lancar`); crédito já usado numa baixa deixa a nota "bloqueada" (409) sem parar o lote; atual × novo por vendedor; log de usuário (`comis_pgto`, "Comissões do faturamento") e log do desktop "(RE)GRAVAÇÃO DAS COMISSÕES DO FATURAMENTO … (SAX Web)". |
| `test/vendas/comissao_motor.test.js` | 22 testes sem banco (regras, percentual, base, cálculo, defeitos corrigidos, situação). |
| `scripts_banco/script_comissoes_motor.sql` | Índices `comis_ger(COD_NF, VEND)` e `cred_clie(NOTA_ID, CLIENTE)`; aplicado no demo. |

### 7.2 Conferência no demo local

- Simulação das 3.085 notas comissionáveis sem erro; das 16 notas com comissão gravada: 11 recalculadas, 4 puladas por
  comissão paga e 1 sem comissão (transação de origem não comissiona), em 0,4 s.
- Gravação de 4 notas (por parcela com AP, nota sem parcelas, venda compartilhada, vendedor não comissionado): linhas
  conferidas em `comis_pgto`, `comis_ger` e `vend_nf`; a simulação seguinte deu diferença zero (recálculo idempotente).
- As diferenças em relação ao que estava gravado no demo vêm dos dados fictícios (gerados pela API, não pelo desktop);
  a comparação que vale é o teste dourado (etapa 2).

### 7.3 Decisões tomadas na implementação (sem consulta)

| # | Assunto | O que ficou |
|---|---|---|
| D21 | Itens com comissão zero | Não entram em `comis_ger` e as somas por parcela usam só os itens com comissão > 0 (o desktop gravava os zerados e, por parcela, somava a base deles; por faturamento já não somava). Mantém F e P coerentes e segue a N6. |
| D22 | Crédito da nota de origem | Na devolução, "a origem gerou crédito" (que pula os produtos) e o débito proporcional consideram só os créditos lançados por regra de comissão (histórico "Regra Comissão"); o desktop usava qualquer `cred_clie` com o `NOTA_ID` da origem (há milhares por outros motivos). Ao regravar, só esses créditos são revertidos e apagados. |
| D23 | Comissão paga com vendedor informado | Pula a nota só se o vendedor recalculado tem comissão paga (o desktop pulava a nota inteira se qualquer vendedor tivesse). |
| D24 | Cheque substituído (AC) | A liberação pelo cheque substituído por título pago vale em todas as parcelas (o desktop só olhava na baixa parcial). |
| D25 | Dados do cliente na regra | Região, UF, pessoa, consumidor final e atividade só quando a nota é de cliente (`CLI_FOR = 'C'`); o desktop lia `cad_clie` pelo código mesmo em nota de fornecedor. |
| D26 | Nota cancelada ou sem comissão | Além de apagar as comissões não pagas, reverte o crédito ao cliente por regra de comissão da nota; `vend_nf` não muda (como o desktop). |
| D27 | Regra de origem | A transação que decide se a nota comissiona segue a seleção do faturamento (cópia B): na devolução que referencia, vale a transação da nota de origem. |

### 7.4 Pendências (etapas seguintes)

- Etapa 2 — teste dourado: ver a seção 8 (parte a feita; parte b, com o Gerador do desktop, pendente).
- Etapa 3 — rotas (`GET /comissao_gerador`, `POST /simular`, `POST /gerar` em segundo plano acima de ~1.000 notas,
  permissão 344.01), tela, "Recalcular" no gerenciador, texto dos parâmetros (`COBRANCA_FRETE` — D12).
- Versão do desktop do script de índices e registro na `versao_script_sax` (aguarda número e autorização).
- N2: ajustar o faturamento do desktop para usar a cópia A (corrigida).

## 8. Etapa 2 — teste dourado (02/12/2026)

### 8.1 Como foi feito

O Gerador do desktop só roda no Windows; a comparação foi dividida em duas partes:

- **(a) Feita:** motor × o que o desktop **gravou**. Recorte de cada base copiado do servidor de testes (só leitura) para o
  MySQL local (bases `gd<base>_*`): notas dos últimos ~3 meses com comissão, notas de origem das devoluções e tudo o que o
  motor lê (parâmetros, regras, faixas, transações, itens, vendedores, parcelas, cheques, créditos, `comis_pgto` do período
  para a faixa). Uma foto de `comis_ger`, `comis_pgto`, `vend_nf`, `cred_clie` e `cad_clie` (`*_desktop`) foi tirada antes;
  o motor **gravou** na cópia e cada nota foi comparada item a item, parcela a parcela e crédito a crédito.
- **(b) Pendente:** rodar o Gerador do desktop numa cópia dessas bases (Windows) sobre as mesmas notas e comparar com o motor.
  A parte (a) mistura a cópia B (faturamento) e o que mudou depois (regras alteradas, parcelas pagas); a (b) isola a cópia A.

### 8.2 Resultado

| Base | Janela | Notas | Pagas (puladas) | Regeradas | Iguais | Diferentes | Comissão gravada → motor | Tempo |
|---|---|---|---|---|---|---|---|---|
| belka (P, AC, repasse) | 01/09–13/11 | 1.066 | 167 | 899 | 134 | 765 | 130.083,35 → 130.410,04 | 7 s |
| zangraf (P, AP, rentabilidade) | 01/09–09/11 | 2.248 | 92 | 2.156 | 453 | 1.703 | 34.945,02 → 34.945,02 | 15 s |
| eletran (F, compartilhada) | 01/09–23/11 | 9.003 | 7.189 | 1.814 | 1.790 | 24 | 175.662,71 → 175.562,47 | 57 s |
| dp (F, faixa) | 01/10–01/12 | 6.572 | 0 | 6.572 | 442 | 6.130 | 29.857,12 → 33.051,99 | 64 s |

Todas as diferenças têm explicação (nenhuma restou sem causa):

| Causa | belka | zangraf | eletran | dp | Quem está certo |
|---|---|---|---|---|---|
| Linhas zeradas que o desktop grava (N6/D21) | 713 | 1.681 | 4 | 5.522 | motor (decisão) |
| Arredondamento (base até R$ 0,10, comissão até R$ 0,02 por linha) | 29 | 22 | 18 | 20 | — |
| Faixa: o faturamento (cópia B) grava sempre a 1ª faixa (3%); o motor aplica a faixa do total do mês do vendedor (5,5% com R$ 407 mil em outubro) | — | — | — | 330 (+R$ 10.998) | motor = Gerador do desktop |
| Nota sem vendedor (`vend_nf` vazia, comissão gravada no faturamento) | — | — | — | 247 (−R$ 7.600) | motor = cópia A (ver 8.3) |
| Devolução que referencia: cópia B proporcional à 1ª linha da origem | 6 | — | 2 | 11 | motor (D29) |
| Regra alterada depois do faturamento (vendedor entrou ou saiu da regra) | 7 | — | — | — | motor = Gerador hoje |
| Parcelas pagas depois da gravação (o desktop não regravou a liberação) | 7 | — | — | — | motor |
| Desktop incoerente: `comis_pgto` ≠ o próprio `comis_ger`; o motor bate com os itens do desktop | 3 | — | — | — | motor |

### 8.3 Correções e decisões que saíram do teste

| # | Assunto | O que ficou |
|---|---|---|
| D28 | Transação que referencia sem ser devolução | Corrigido no motor: só a devolução que referencia (`TIPO = 'D'`) herda a comissão da origem (como `CalculaComissao` da cópia A). Antes, "Simples faturamento" (eletran, `REFERENCIAR = S`, `COMISSAO = N`) recebia a comissão da venda de origem — a mesma venda seria paga duas vezes (11 notas na janela). |
| D29 | Regra da devolução que referencia | A regra é procurada com a transação (e a empresa) da **venda de origem**. A cópia A usa a da devolução: com regra específica por transação (belka: regras só das transações 1 e 46), recalcular a devolução pelo Gerador ou pela baixa parcial **zera o estorno** e o vendedor fica com a comissão da mercadoria devolvida. Com a D29 o estorno fica a R$ 5,52 do que a cópia B gravou (antes, R$ 1.674,77). |
| — | Faixa de valores na dp | **A decidir com o cliente:** hoje o vendedor recebe 3% fixo (1ª faixa) porque o desktop fatura sem faixa; qualquer recálculo (Gerador do desktop ou do SAX Web) passa para a faixa do mês (ex.: vendedor 91 em outubro, R$ 21,4 mil × R$ 11,9 mil gravados). |
| — | Notas da dp sem vendedor | **Dados a investigar:** 1.747 notas desde outubro (séries NE, EE, ML) têm comissão gravada e nenhuma linha em `vend_nf`; as duas cópias do desktop leem o vendedor só de `vend_nf`, então o Gerador do desktop também apagaria essas comissões. Recalcular essas notas só depois de entender a origem (integração, exclusão de `vend_nf`). |

Testes do motor: 24 (2 novos para D28 e D29). Roteiros da comparação (cópia, motor, classificação) ficaram no scratchpad
da sessão; para repetir: copiar o recorte (só leitura no servidor de testes), fotografar as tabelas, rodar `gerar` e
comparar por nota/vendedor/item, parcela e crédito.
