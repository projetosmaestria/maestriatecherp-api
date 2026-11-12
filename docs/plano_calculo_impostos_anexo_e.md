# Anexo E do plano de impostos: revisão do banco e rotinas auxiliares (09/11/2026)

Complementa `plano_calculo_impostos.md` e os anexos A a D. Somente leitura: código do Delphi e `SELECT` no servidor de teste (192.168.100.241). Nada foi gravado em banco e nada do Delphi foi alterado.

## E.1 Revisão do banco (exigida pelo `api/CLAUDE.md` para tela nova ou refeita)

Cliente examinado: `dp` (o de mais regras: 140 de ICMS). Tabelas e banco conforme o desktop.

### E.1.1 Estrutura

| Banco | Tabela | Linhas (dp) | PK | Índices úteis ao resolvedor |
|---|---|---|---|---|
| publico | `regras_icms` | 140 | `CODIGO` | `TIPO_TRANS`, `SUBAPLIC_PROD`, `TIPO_PROD`, `DESCRICAO` |
| publico | `regras_ipi_ii` | 19 | `CODIGO` | `ENT_SAI`, `TIPO_TRANS`, `GRUPO`, `SUBGRUPO`, `SUBAPLIC_PROD`, `TIPO_PROD` |
| publico | `regras_cofins` | 4 | `CODIGO` | composto `APLIC_PROD, SUBAPLIC_PROD, GRUPO, SUBGRUPO, MARCA, CLASS_FISCAL, FORNECEDOR, TIPO_PROD` |
| publico | `regras_fcp` | 7 | `CODIGO` | nenhum |
| publico | `regras_cfop` | 263 | `CODIGO` | composto de produto, `ENT_SAI`, `(ENT_SAI, SUBST_TRIBUT, ATIV_EMIT, CONTRIB, ATIV_DEST)`, `CFOP` |
| publico | `regras_issqn` | 1 | `CODIGO` | `TIPO_TRANS`, `UF_EMIT`, `TRIBUTACAO_MUNICIPIO_ID` e outros |
| publico | `regras_contribprev` | 0 | `CODIGO` | composto de produto |
| publico | `regras_ativ` | 0 | `CODIGO` | nenhum |
| publico | `itens_regra_icms` | 3.522 | `CODIGO` | único `(REGRA, TIPO, COD_ITEM, FILIAL)` |
| publico | `itens_regra_icms_uf` | 248 | `CODIGO` | único `(REGRA, COD_ITEM)` |
| publico | `itens_regra_ipi_ii` | 20.567 | `CODIGO` | único `(REGRA, TIPO, COD_ITEM)` |
| publico | `itens_regra_ipi_ii_uf` | 19 | `ID` | único `(REGRA_IPI_II_ID, ITEM)` |
| publico | `itens_regra_cofins` / `_uf` | 301 / 4 | `CODIGO` / `ID` | únicos `(REGRA, PROD_SERV, COD_ITEM, FILIAL)` / `(REGRA_COFINS_ID, ITEM)` |
| publico | `itens_regra_fcp` | 8 | `CODIGO` | único `(REGRA, TIPO, COD_ITEM, FILIAL)` |
| publico | `itens_regra_cfop` | 58 | `CODIGO` | único `(REGRA, PROD_SERV, COD_ITEM)` |
| publico | `itens_regra_issqn` / `cidades_regra_issqn` | 0 / 0 | `CODIGO` / `ID` | único `(REGRA, TIPO, COD_ITEM)` / `REGRA_ISSQN_ID` |
| principal | `regra_ibscbs` | 1 | `ID` | `CLASSIFICACAO_TRIBUTARIA_ID`, `SITUACAO_TRIBUTARIA_ID` |
| principal | `itens_regra_ibscbs`, `_uf`, `atividades_regra_ibscbs` | 0 / 1 / 0 | `ID` | únicos `(REGRA_IBSCBS_ID, TIPO, ITEM_ID, EMPRESA_ID)` / `(REGRA_IBSCBS_ID, ITEM_ID)` |
| principal | `aliquota_icms_fixa` | 27 | `ID` | único `(UF_ORIGEM, UF_DESTINO)` |
| principal | `uf_destino_difal_base_dupla` | 0 | `ID` | único `UF` |
| principal | `aliquota_simples_nacional` | 0 | `ID_ALIQUOTA` | `FILIAL`, `ANO`, `MES`, `ALIQUOTA` |
| principal | `parametros` | 1 | `CODIGO` | (tabela de uma linha) |

Todas InnoDB. Todas as tabelas esperadas existem. As consultas de regra são pequenas (centenas de linhas) e as de itens têm índice único pelo critério de busca; o Node pode usá-las sem criar índice novo.

### E.1.2 Vínculos e integridade

- **Órfãos:** zero em todas as tabelas de itens, **exceto** `itens_regra_ipi_ii`: 20.471 dos 20.567 itens (99,5%) apontam para regras de IPI/II que não existem mais (limpeza de regras sem apagar os itens). Não afeta o resolvedor (ele só olha itens de regras existentes), mas pesa na tabela; a API **não deve apagar** esses itens (o desktop pode ter rotina própria).
- **Sem chaves estrangeiras:** a integridade é por convenção; o desktop grava `0` para "sem vínculo". Conforme o `api/CLAUDE.md`, não criar FK nesses campos.
- **Regras com as mesmas condições:** 14 grupos em `regras_icms` de `dp` têm condições idênticas. O `ORDER BY ... LIMIT 1` do Delphi **não tem desempate final**, então a escolha entre elas depende da ordem física do MySQL (na prática, a menor `CODIGO`). O Node usa a **mesma consulta e a mesma ordenação**; o teste com o corpus (regra escolhida x regra gravada no item) mostra se há divergência. Qualquer desempate adicional é decisão de correção (fica para depois, via SAX).
- **Valores reais dos campos de domínio** (`regras_icms`, `dp`): `TIPO_TRANS` `* C O V D` (o serviço sempre pergunta `V`); `REGIME_EMIT` `N S`; `CONTRIB` `* N S`; `APLIC_PROD` `G C E`; `SUBAPLIC_PROD` `C P`; `APLIC_TRANS` `G` (126) e `E` (14); `APLIC_LOCAL` só `G`; `CTM` `M` (132) e `C` (8); `USAR_REGRA_MESAL` nulo ou 0. **As 14 regras com `APLIC_TRANS = 'E'` nunca são escolhidas pelo serviço** (a transação chega como 0).

### E.1.3 Impacto no desktop

Nenhum: o Node só lê essas tabelas (sem alteração de estrutura, sem escrita). Backup não necessário. Quando o Node passar a gravar os impostos (`mvto_tributos`, `pro_orca`), isso segue as regras já existentes de gravação do `api/CLAUDE.md`.

## E.2 Rotinas auxiliares do Delphi (especificação para o Node)

### E.2.1 `EncSubst` (marcador de PPB nas justificativas)

Origem: `sax/_Shared/DADOS.pas:19847` (`TCAD.EncSubst`) e `Funcoes.pas:2236` (`Espacos`). Uso no ICMS: `CAD.EncSubst('»A0', PPB, 'E', JustICMS)` e o mesmo para `JustSubst` (a marca é o byte `0xBB` seguido de `A0`).

Comportamento a reproduzir (`encSubst(texto, subst)` com alinhamento 'E' e preenchimento ' '):

1. A marca `Enc` tem 3 caracteres (`»A0`). Se não houver ocorrência, o texto não muda.
2. Para cada ocorrência: lê até 3 caracteres depois do 4º (posição da marca + 4), mantém só os dígitos e converte em inteiro `T` (a forma esperada é `»A0[NN]`). Se não converter, `T = 0`.
3. `T ≤ 0`: `T := 8`; remove **8 caracteres** a partir da marca (se o próximo for `]`, remove também) e insere `subst` **sem preenchimento**.
4. `T > 0`: `subst` é alinhada à esquerda e completada com espaços até `T` caracteres e **cortada** em `T`; `T` passa a no mínimo 8. Se a marca completa `»A0[TT]` (com `TT` de 2 dígitos) existe no texto, troca todas as ocorrências por `subst[0..T]`; senão remove `T` caracteres a partir da marca (e um `]` seguinte) e insere `subst`.
5. Repete até não achar mais a marca.

Risco: `subst` (o PPB do produto) que contenha a própria marca geraria laço infinito no Delphi; no Node, limitar as repetições.

### E.2.2 Alíquota interestadual fixa (DIFAL "FIXO")

- Origem: `TCAD.BuscarAliquotaInterEstadual(UFOrigem, UFDestino)` em `DADOS.pas`: `SELECT ALIQUOTA FROM aliquota_icms_fixa WHERE UF_ORIGEM = :o AND UF_DESTINO = :d` (banco `principal`); retorna 0 se não achar.
- `RegraICMS_New` chama `BuscarAliquotaInterEstadual(UFDest, UFDest)`, ou seja, a **alíquota interna da UF de destino** (27 linhas `UF = UF`, p. ex. AC 19%, AM 20%, BA 20,5%). A linha original com `UFOrig` está comentada.
- Ativação: `parametros.CALCULO_DIFAL_INTERESTADUAL = 'FIXO'` (valores `REGRA` ou `FIXO`; no corpus `kine2016` é `FIXO` e os outros candidatos são `REGRA`). Atenção: o nome do campo no Delphi é `ZCAD_PARA` + `CALCULO_DIFAL_INTERESTADUAL` (consulta `select * from parametros`); no código aparece colado como `ZCAD_PARACALCULO_DIFAL_INTERESTADUAL`.
- Condição: consumidor final e UF de origem diferente da de destino, e não (presença = 1 e frete = 5). Resultado: alíquota DIFAL = a interna da UF de destino, `CalcularAliquotaDIFAL = verdadeiro`, `IncidenciaDIFAL = 100`, `BaseCalculoAliquotaDIFAL` = 'DUPLA' se a UF de destino estiver em `uf_destino_difal_base_dupla` (consulta `SELECT ID ... WHERE UF = :uf`), senão 'UNICA'. **Nota:** o serviço lê esse tipo de base mas **não o usa** no cálculo (D.8, item 6).

### E.2.3 Alíquota mensal do Simples Nacional

- Origem: `getUltimaAliquotaICMS(filial)` (`uFuncoesRegrasImpostos.pas:110`): `SELECT ALIQUOTA FROM aliquota_simples_nacional WHERE FILIAL = :f ORDER BY ANO DESC, MES DESC LIMIT 1` (banco `principal`; 0 se vazio).
- Usada só quando a regra de ICMS tem `REGIME_EMIT = 'S'` e `USAR_REGRA_MESAL = 1`, com a filial da regra se ela não for 0, senão a do documento. Em `dp` a tabela está vazia e nenhuma regra usa `USAR_REGRA_MESAL = 1`: ramo sem cobertura no corpus (caso sintético).

### E.2.4 Valor unitário do ICMS-ST da última entrada

Já descrito em D.5 (`getValorUnitarioICMSSTUltimaNotaEntrada`, `FuncoesVendas.pas:1503`): última nota de entrada do produto na filial; `VALOR_SUBST ÷ QUANTIDADE` de `mvto_tributos`/`mvto_produtos`.

## E.3 Corpus de entrada: filtro aplicado

Só entram itens de entrada de transações que **recalculam pelas regras** (`TRIBUT = 'S'` e algum de `VALIDAR_REGRAS_IPI_XML_ENTRADA`, `VALIDAR_REGRAS_ICMS_XML_ENTRADA`, `VALIDA_REGRA_PIS_COFINS_XML_ENT` igual a 'S'). Nos 5 clientes do corpus há 4 transações assim e só o `atinos` tem volume (279 itens); em `dke` 2 transações, `kine2016` 1 (sem itens), `belka2018` e `chavencomga` nenhuma. O extrator aceita `--entrada-todas` para trazer também as demais. Consequência: a cobertura de entrada no corpus é **fraca**; para validar entrada de verdade, falta incluir clientes que usem essa validação (procurar no restante da lista) ou criar casos sintéticos.

Observação: a NF do desktop também calcula entrada digitada à mão (marca "aplicar tributos" ligada pela transação, linhas 36236-36237 de `NF.pas`); não há como distinguir no banco, com segurança, uma entrada digitada de uma importada por XML. Fica como pergunta ao responsável pelo desktop.

## E.4 Ainda por ler

`RegraContribPrev` (902-1062) e `RegraICMS_Devolucao` (1352-1511), das retenções e da devolução, para as fases seguintes.
