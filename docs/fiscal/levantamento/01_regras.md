# Levantamento 01 — Funções de regra de impostos do desktop

Fonte: `newsax/Forms And Units/_Shared/uFuncoesRegrasImpostos.pas` (1696 linhas) e `newsax/Forms And Units/_Shared/entidade/uRegraIBSCBS.pas` (ramo develop, lidos em 10/11/2026). Referências de linha no formato `uFuncoesRegrasImpostos.pas:264`.
Decisões que mudam o comportamento: `00_decisoes.md`. Onde uma decisão altera o desktop, a seção traz **No Node:**.

> **Conferência de colunas**: o Docker Desktop (`mysql56`) estava desligado durante o levantamento (sem socket em `~/.docker/run/docker.sock`), então o `SHOW CREATE TABLE` **não foi executado**. As colunas foram conferidas no fonte do desktop (telas de cadastro `.pas`/`.dfm` e entidades que gravam as tabelas) e nos models da API. Antes de codificar, rodar os `SHOW CREATE TABLE` listados no fim deste arquivo.

## Convenções comuns a todas as regras

- **Banco**: `CAD.PUBLICO` = `${DB_PREFIX}_publico` (regras de ICMS, IPI/II, ISSQN, COFINS/PIS/CSLL, Contrib. Prev., FCP, CFOP e seus itens, `cad_prod`, `cad_serv`, `cli_ativ`, `regras_ativ`); `CAD.PRINCIPAL` = `${DB_PREFIX}_principal` (`transacoes`, `for_prod`, `aliquota_simples_nacional`, `aliquota_icms_fixa`, `uf_destino_difal_base_dupla`, `parametros`, todas as tabelas de IBS/CBS).
- **"*" = indiferente**: cada condição do cabeçalho é `COLUNA In ("*", :valor)`; a ordenação `COLUNA Desc` põe o valor específico antes do `*` (letras e dígitos > `*` em ASCII). Por isso a ordem `Desc` funciona como "mais específica primeiro".
- **Aplicação**: `APLIC_*` = `G` (geral), `E` (específica: código na tabela de itens), `C` (condicional: grupo/subgrupo/marca/classificação/fornecedor/tipos de produto no próprio cabeçalho). As prioridades (`PRIOR_*`) vêm de `CASE` e a ordem é **ascendente**: menor número = mais forte.
- **Condicional (C)**: `GRUPO In (0, :grupo) And SUBGRUPO In (0, :subgrupo) And MARCA In (0, :marca) And CLASS_FISCAL In (0, :classe) And SubStr(TIPO_PROD, :tipo+1, 1) = "S"` — `0` é indiferente; `TIPO_PROD` são 10 posições S/N, `cad_prod.TIPO` (0–9) aponta a posição.
- **Produto**: todas as funções de produto leem `cad_prod` (PUBLICO) `Where CODIGO = :produto` com `GRUPO, SUBGRUPO, MARCA, CLASS_FISCAL, TIPO, ORIGEM` (+ `CEST`, `PPB` em ICMS/IBS). Produto inexistente → tudo 0/'' (sem erro).
- **SUFRAMA**: booleano convertido em `'S'/'N'`.
- **Sem regra**: cada função devolve `0` (ou `''` no CFOP) e preenche valores padrão (listados por função).
- **Tipos Delphi**: as alíquotas saem em `Currency` (ponto fixo, 4 casas). Atribuir um `Double` a `Currency` arredonda para 4 casas **ao par** (modo padrão da FPU, *banker's rounding*). Nas funções de base dupla as variáveis intermediárias são `Currency`, então **cada passo** é arredondado a 4 casas.
- **`.AsString[1]`** em campos `CHAR(1)` (`TIPO_TRIBUT_IPI`, `FRETE_BASE`, `APLIC_MVA`, `RETER_VALOR`, `TOTALIZA_EM_CSLL`, `CREDITAR_*`): com o campo vazio o desktop lê lixo (sem verificação de faixa). **No Node:** usar padrão explícito quando vazio (o mesmo da linha "sem regra").

---

## 1. getUltimaAliquotaICMS — `uFuncoesRegrasImpostos.pas:110`

- Entrada: `AFilial`. Saída: `Currency` (alíquota do Simples Nacional do mês).
- SQL (PRINCIPAL), `:114-117`:
  ```sql
  select ALIQUOTA from aliquota_simples_nacional
  where FILIAL = :filial ORDER BY ANO DESC, MES DESC limit 1
  ```
- Sem registro → `0`.
- Usada só pela RegraICMS_New quando a regra é de emitente do Simples (`REGIME_EMIT = 'S'`) e `USAR_REGRA_MESAL = 1` (`:470-479`); com `FILIAL = 0` na regra, usa a filial do pedido.
- Defeito: não filtra pela data de emissão — um mês futuro já cadastrado vale hoje. **No Node:** `WHERE FILIAL = ? AND (ANO*100+MES) <= ano_mes_da_emissao ORDER BY ANO DESC, MES DESC LIMIT 1` (avisar a equipe do desktop).

---

## 2. RegraIPIeII_New — `uFuncoesRegrasImpostos.pas:125`

**Entrada**: `Origem`, `Destino` (UFs; `EX` = exterior), `RegimeOrig`, `RegimeDest`, `EntSai` (E/S), `TipoTrans`, `TipoEmprOrig`, `ConsumFinalDest`, `TipoEmprDest`, `SUFROrig`, `SUFRDest`, `LocalDest`, `Produto`, `pCodTransacao`, `AEmpresaID` (padrão 0).
**Saída (var)**: `vCredIPI`, `CST_IPI`, `TipoTributIPI`, `AliqValIPI` (Double), `FreteBaseIPI`, `SubtrairDescontoBaseIPI`, `JustIPI`, `TEC` (alíquota do II), `classeEnquadramentoLegal`, `enquadramentoLegal`, `IIIncideTotalProdutos`; resultado = `CODIGO` da regra.

Produto: `cad_prod` (PUBLICO) `GRUPO, SUBGRUPO, ORIGEM, MARCA, CLASS_FISCAL, TIPO` (`:139-151`).

SQL (PUBLICO, `:153-194`):
```sql
Select *,
 (Case APLIC_LOCAL When "E" Then 1 Else 2 End) As PRIOR_LOCAL,
 (Case APLIC_TRANS When "E" Then 1 When "C" Then 2 When "G" Then 3 Else 4 End) As PRIOR_TRANS,
 (Case APLIC_PROD  When "E" Then 1 When "C" Then 2 When "G" Then 3 Else 4 End) As PRIOR_PROD,
 (Case SUBAPLIC_PROD When "P" Then 1 When "C" Then 2 When "G" Then 3 When "S" Then 4 Else 5 End) As SUBPRIOR_PROD
From regras_ipi_ii
Where ENT_SAI = :ENTSAI
 And DOMINIO In ("*", :DOMIN)              -- 'I' se Origem ou Destino = 'EX', senão 'N'
 AND FILIAL IN (0, :empresa)
 And TIPO_TRANS In ("*", :TRANS)  And REGIME_EMIT In ("*", :EMPE)
 And SUFR_EMIT In ("*", :SUEMIT)  And ATIV_EMIT In ("*", :ATEMIT)
 And REGIME_DEST In ("*", :EMPD)  And CONSUM_FINAL In ("*", :CONS)
 And SUFR_DEST In ("*", :SUDEST)  And ATIV_DEST In ("*", :ATDEST)
 And CODIGO In (Select REGRA_IPI_II_ID from itens_regra_ipi_ii_uf where UF in ("*", :UF_DESTINO))  -- UF = Destino (sem UF efetiva)
 And ((APLIC_LOCAL = "G") Or (APLIC_LOCAL = "E" And CODIGO In (Select REGRA From itens_regra_ipi_ii Where TIPO = "L" And COD_ITEM = :LOC)))
 And ((APLIC_TRANS = "G") OR (APLIC_TRANS = "N" AND :CODTRANS = 0)
      Or (APLIC_TRANS = "E" And CODIGO In (Select REGRA From itens_regra_ipi_ii Where TIPO = "T" And COD_ITEM = :CODTRANS)))
 And ((APLIC_PROD = "G")
   Or (APLIC_PROD = "C" And (GRUPO In (0,:GRUP)) And (SUBGRUPO In (0,:SUBG)) And (MARCA In (0,:MARC))
        And (CLASS_FISCAL In (0,:CLAS)) And (ORIGEM_CST In (-1,:ORIGEM)) And (SubStr(TIPO_PROD,:TIP,1) = "S"))
   Or (APLIC_PROD = "E" And (
        (SUBAPLIC_PROD = "P" And CODIGO In (Select REGRA From itens_regra_ipi_ii Where COD_ITEM = :PROD and TIPO = "P"))
     Or (SUBAPLIC_PROD = "C" And CODIGO In (Select REGRA From itens_regra_ipi_ii Where COD_ITEM = :CLAS and TIPO = "P"))
     Or (SUBAPLIC_PROD = "O" And CODIGO In (Select REGRA From itens_regra_ipi_ii Where COD_ITEM = :ORIGEM and TIPO = "O"))
     Or (SUBAPLIC_PROD = "G" And CODIGO In (Select REGRA From itens_regra_ipi_ii Where COD_ITEM = :GRUP and TIPO = "P")))))
Order By PRIOR_TRANS, PRIOR_PROD, SUBPRIOR_PROD, PRIOR_LOCAL, DOMINIO Desc, TIPO_TRANS Desc,
 REGIME_EMIT Desc, SUFR_EMIT Desc, ATIV_EMIT Desc, REGIME_DEST Desc, CONSUM_FINAL Desc, SUFR_DEST Desc,
 ATIV_DEST Desc, GRUPO Desc, SUBGRUPO Desc, MARCA Desc, CLASS_FISCAL Desc, FILIAL Desc
Limit 1
```
Particularidades:
- Única regra que trata `APLIC_TRANS = "N"`: vale só quando o pedido não tem transação (`:CODTRANS = 0`).
- `DOMINIO`: aqui `I` = importação/exportação, `N` = nacional (o CFOP usa outra codificação, ver §9).
- A regra precisa ter ao menos uma linha em `itens_regra_ipi_ii_uf` (`*` ou a UF); regra sem UF nunca casa.
- Filtra `TIPO` nos itens (P, O, L, T) — único bloco correto nesse ponto. Itens de grupo/classe/produto ficam todos com `TIPO = "P"`; como cada regra tem um só `SUBAPLIC_PROD`, não há mistura.
- `ORIGEM_CST` (numérico, `-1` = indiferente) só na condicional e não entra no `ORDER BY`.

Campos lidos (`:221-237`): `CREDITAR_IPI` (vazio → 'S'), `CST_IPI`, `TIPO_TRIBUT_IPI`, `ALIQ_VAL_IPI`, `FRETE_BASE`, `SUBTRAI_DESCONTO_BASE_IPI`='S', `JUST_IPI`, `TEC`, `CLASSE_ENQ`, `ENQ_LEGAL`, `II_INCIDE_TOTAL_PRODUTOS`='S'.

Sem regra (`:241-253`): `vCredIPI='S'`, `CST_IPI=''`, `TipoTributIPI='A'`, `AliqValIPI=0`, `FreteBaseIPI='N'`, `SubtrairDesconto=False`, `JustIPI=''`, `TEC=0`, enquadramentos `''`, `IIIncideTotalProdutos=True`, resultado 0.

**No Node:** decisão 12 reconfirmada ("N" = não se aplica, como o desktop): manter `APLIC_TRANS = 'N'` só quando a operação não tem transação. Manter o restante.

---

## 3. RegraICMS_New — `uFuncoesRegrasImpostos.pas:264`

**Entrada**: `UFOrig`, `UFDest`, `RegimeOrig`, `TipoEmprOrig`, `TipoEmprDest`, `ContribDest`, `ConsumFinalDest` (S/N), `TipoTrans`, `SUFROrig`, `SUFRDest`, `LocalDest`, `Produto`, `pCodTransacao` (código da transação, `transacoes.CODIGO`), `RegimeDest`, `AFilialID`, `AClienteID`, `AIndicadorPresenca` (padrão −1; **índice do combo do desktop**, `1` = presencial), `AModalidadeFrete` (padrão −1; índice, `5` = sem frete).
**Saída (var)**: `vCredIcms`, `vCredIcmsSt`, `CST` (origem + tratamento), `IndECF`, `AliqICMS`, `RecICMS`, `IncidICMS`, `DiferICMS`, `JustICMS`, `AliqSubst`, `IncidSubst`, `MargemSubst`, `AliqSubtr`, `IncidSubtr`, `PautaSubst`, `AplicMVA`, `JustSubst`, `AliquotaDIFAL`, `CalcularAliquotaDIFAL`, `BaseCalculoAliquotaDIFAL` ('UNICA'/'DUPLA'), `BaseCalculoAliquotaICMSST` ('UNICA','DUPLA_1'..'DUPLA_4'), `SomarFCPBaseCalculoICMSST`, `IncidenciaDIFAL`, `somarPISBaseICMS`, `somarCOFINSBaseICMS`, `somarIIBaseICMS`, `utilizarCalculoImportacaoBaseICMS`, `utilizarCalculoImportacaoTotalNFIgualBaseICMS`, `somarFreteBaseICMS`, `usarDesoneracao`; resultado = `CODIGO`.

Produto (`:295-309`): `GRUPO, SUBGRUPO, MARCA, CLASS_FISCAL, CEST, TIPO, ORIGEM, PPB`; `CST` começa com `ORIGEM`.

**UF efetiva** (`:311-315`): se `ConsumFinalDest = 'S'` e presença `= 1` (presencial) e frete `= 5` (sem frete) → `UFDestino := UFOrig`; senão `UFDest`. Usada só no filtro de UF (`:UFD`). **No Node:** a presença e o frete chegam com os códigos da NF-e (decisão), converter: presencial = `indPres 1`, sem frete = `modFrete 9`.

SQL (PUBLICO, `:317-396`):
```sql
Select *,
 (Case APLIC_LOCAL When "E" Then 1 Else 2 End) As PRIOR_LOCAL,
 (Case APLIC_PROD  When "E" Then 1 When "C" Then 2 When "G" Then 3 Else 4 End) As PRIOR_PROD,
 (Case SUBAPLIC_PROD When "P" Then 1 When "C" Then 2 When "G" Then 3 When "S" Then 4 Else 5 End) As SUBPRIOR_PROD,
 (Case APLIC_TRANS When "E" Then 1 When "C" Then 2 When "G" Then 3 Else 4 End) As PRIOR_TRANS,
 (Case APLIC_ATIVIDADE When "E" Then 1 Else 2 End) As PRIOR_ATIVIDADE
From regras_icms as ri
Where ((ORIGEM_CST = "*") or (ORIGEM_CST like :CST))      -- :CST = '%<origem>;%'  (ORIGEM_CST gravado como "0;1;2;")
 And TIPO_TRANS In ("*", :TRANS)
 And ((FILIAL = 0) OR (FILIAL = :filial))
 AND (
  (INVERTER_DESTINATARIO_EMITENTE = "N"
    And UF_EMIT In ("*", :UFE) And REGIME_EMIT In ("*", :REG) And SUFR_EMIT In ("*", :SUEMIT) And ATIV_EMIT In ("*", :ATEMIT)
    And CONTRIB In ("*", :CONTR) And CONSUM_FINAL In ("*", :CONS) And REGIME_DEST In ("*", :REGDEST)
    And SUFR_DEST In ("*", :SUDEST) And ATIV_DEST In ("*", :ATDEST)
    And CODIGO In (Select REGRA from itens_regra_icms_uf where UF_DEST in ("*", :UFD)))
  or
  (INVERTER_DESTINATARIO_EMITENTE = "S"          -- papéis trocados; CONSUM_FINAL não é filtrado (linha comentada :357)
    And UF_EMIT In ("*", :UFD) And REGIME_EMIT In ("*", :REGDEST) And SUFR_EMIT In ("*", :SUDEST) And ATIV_EMIT In ("*", :ATDEST)
    And CONTRIB In ("*", :CONTR)
    And REGIME_DEST In ("*", :REG) And SUFR_DEST In ("*", :SUEMIT) And ATIV_DEST In ("*", :ATEMIT)
    And CODIGO In (Select REGRA from itens_regra_icms_uf where UF_DEST in ("*", :UFE))))
 And ((APLIC_LOCAL = "G") Or (APLIC_LOCAL = "E" And CODIGO In (Select REGRA From itens_regra_icms Where TIPO = "L" And COD_ITEM = :LOC)))
 And ((APLIC_TRANS = "G") Or (APLIC_TRANS = "E" And CODIGO In (Select REGRA From itens_regra_icms Where TIPO = "T" And COD_ITEM = :CODTRANS)))
 And ((APLIC_PROD = "G")
   Or (APLIC_PROD = "C" And (GRUPO In (0,:GRUP)) And (SUBGRUPO In (0,:SUBG)) And (MARCA In (0,:MARC))
        And (CLASS_FISCAL In (0,:CLAS)) And (SubStr(TIPO_PROD,:TIP,1) = "S"))
   Or (APLIC_PROD = "E" And (
        (SUBAPLIC_PROD = "P" And CODIGO In (Select REGRA From itens_regra_icms Where COD_ITEM = :PROD))
     Or (SUBAPLIC_PROD = "C" And CODIGO In (Select REGRA From itens_regra_icms Where COD_ITEM = :CLAS))
     Or (SUBAPLIC_PROD = "N" And CODIGO In (Select REGRA From itens_regra_icms Where COD_ITEM = :CEST))   -- N = CEST
     Or (SUBAPLIC_PROD = "G" And CODIGO In (Select REGRA From itens_regra_icms Where COD_ITEM = :GRUP)))))
 AND ((ri.APLIC_ATIVIDADE = "G") or
      ((ri.APLIC_ATIVIDADE = "E") and (ri.CODIGO in (
         select distinct REGRA from regras_ativ ra
         where CNAE in (select distinct ATIVIDADE from cli_ativ ca where CLIENTE = :CLIENTE)))))
Order By PRIOR_TRANS, PRIOR_PROD, SUBPRIOR_PROD, PRIOR_LOCAL, PRIOR_ATIVIDADE, TIPO_TRANS Desc,
 UF_EMIT Desc, REGIME_EMIT Desc, SUFR_EMIT Desc, ATIV_EMIT Desc,
 UF_DEST Desc, REGIME_DEST Desc, ORIGEM_CST Desc, CONSUM_FINAL Desc, CONTRIB Desc, SUFR_DEST Desc, ATIV_DEST Desc,
 GRUPO Desc, SUBGRUPO Desc, MARCA Desc, CLASS_FISCAL Desc, FILIAL Desc
Limit 1
```
Particularidades:
- **CNAE do cliente**: `cli_ativ` (PUBLICO; `CLIENTE`, `ATIVIDADE`) × `regras_ativ` (PUBLICO; `REGRA`, `CNAE`). Só a regra de ICMS e a de IBS/CBS usam o CNAE.
- **UF**: o filtro usa `itens_regra_icms_uf (REGRA, UF_DEST, COD_ITEM)`; o `UF_DEST` do cabeçalho (`*` quando há mais de uma UF marcada, `CadRegraICMS.pas:1505-1508`) só ordena.
- **Itens** (`itens_regra_icms`: `TIPO, REGRA, COD_ITEM, PAUTA_SUBST, FILIAL`): o cadastro grava `"T"` (transação, com `FILIAL`), `"L"` (localidade) e **`"P"` para produto, grupo, classificação e CEST** (`CadRegraICMS.pas:2025-2086`). O filtro de produto **não filtra `TIPO`** — um código de transação ou localidade igual ao do produto casa a regra. O item de transação tem `FILIAL`, também não filtrada.
- `:CEST` vai como texto e `COD_ITEM` é numérico (comparação numérica; zeros à esquerda caem nos dois lados).
- `APLIC_TRANS`/`APLIC_PROD` `"C"` e `"N"` aparecem nos `CASE`, mas o filtro só aceita `G`/`E` (e `C` no produto) — uma regra com `N` nunca casa.
- Rótulos do cadastro contradizem o `CASE`: a tela diz "GERAL ... (Prior. 1)" e "ESPECÍFICA ... (Prior. 2)" para transação (`CadRegraICMS.dfm`, `cmbAplicTrans`), mas o SQL dá prioridade 1 à específica. Vale o SQL.

Campos lidos (`:425-479`): `CREDITAR_ICMS`/`CREDITAR_ICMSST` (vazio → 'S'), `CST := ORIGEM + TRAT_TRIBUT`, `IND_ALIQ_ECF`, `REC_ICMS`, `INCID_ICMS`, `DIFER`, `JUST_ICMS`, `ALIQ_SUBST`, `INCID_SUBST`, `MARG_SUBST`, `APLIC_MVA`, `ALIQ_SUBTR`, `INCID_SUBTR`, `JUST_SUBST`, `ALIQUOTA_DIFAL`, `CALCULAR_ALIQUOTA_DIFAL`='S', `BASE_CALCULO_ALIQUOTA_DIFAL`, `INCIDENCIA_DIFAL`, `SOMA_PIS_BASE_ICMS`, `SOMA_COFINS_BASE_ICMS`, `SOMA_II_BASE_ICMS`, `CALCULO_IMPORTACAO_BASE_ICMS`, `CALCULO_IMPORTACAO_TOTAL_NF`, `SOMA_FRETE_BASE_ICMS`, `USAR_DESONERACAO`, `BASE_CALCULO_ALIQUOTA_ICMSST`, `SOMAR_FCP_BASE_CALCULO_ICMSST`.
- **PPB**: `CAD.EncSubst('»A0', PPB, 'E', JustICMS/JustSubst)` (`:442`, `:467`; `DADOS.pas:19847`) troca a marca `»A0[NN]` do texto da justificativa pelo `cad_prod.PPB` alinhado em `NN` posições (sem largura: remove 8 caracteres e insere o PPB).
- **Simples mensal** (`:470-479`): `REGIME_EMIT = 'S'` **na regra** (não `*`) e `USAR_REGRA_MESAL = 1` → `AliqICMS := getUltimaAliquotaICMS(FILIAL da regra, ou AFilialID se 0)`; senão `ALIQ_ICMS`.
- **Pauta** (`:481-496`): só se `AliqSubst > 0` e `APLIC_PROD='E'` e `SUBAPLIC_PROD='P'`: `Select PAUTA_SUBST From itens_regra_icms Where REGRA = :codigo And COD_ITEM = :produto` (sem `TIPO`, sem `ORDER BY`: pode ler a linha "T"/"L" com pauta 0).

Sem regra (`:502-531`): créditos 'S', `CST=''` (perde a origem), `IndECF=''`, `AliqICMS/IncidICMS/DiferICMS=0`, ST zerado, `AplicMVA='A'`, `PautaSubst=0`, DIFAL 0 / `False`, `IncidenciaDIFAL=100`, somas PIS/COFINS/II `False`, cálculo importação `False`, `somarFreteBaseICMS=True`, `usarDesoneracao=False`, `BaseCalculoAliquotaICMSST='UNICA'`, `SomarFCP='N'`, resultado 0. **`RecICMS` não é zerado** (mantém o valor herdado do item anterior).

**Parâmetro `parametros.CALCULO_DIFAL_INTERESTADUAL = 'FIXO'`** (`ZCAD_PARACALCULO_DIFAL_INTERESTADUAL`, `:534-554`), executado com ou sem regra:
- se `ConsumFinalDest = 'S'` e `UFOrig <> UFDest` (UF **informada**, não a efetiva) e (presença ≠ 1 ou frete ≠ 5):
  `AliquotaDIFAL := aliquota_icms_fixa(UF_ORIGEM = UFDest, UF_DESTINO = UFDest)` (PRINCIPAL; `DADOS.pas:20621` — é a alíquota interna do destino), `CalcularAliquotaDIFAL := True`, `IncidenciaDIFAL := 100`, `BaseCalculoAliquotaDIFAL := 'DUPLA'` se a UF está em `uf_destino_difal_base_dupla` (PRINCIPAL), senão `'UNICA'`.
- Não olha se o destinatário é contribuinte.

**No Node:**
- Decisão 6: `FIXO` vale igual a `REGRA` (não sobrescrever com `aliquota_icms_fixa`/`uf_destino_difal_base_dupla`); `ZERO` = base e alíquotas informadas e valor 0. O DIFAL só existe com a regra de ICMS pedindo "calcular DIFAL" e destinatário não contribuinte.
- Decisão 11: filtrar `TIPO = 'P'` nos itens de produto/grupo/classe/CEST (e na pauta: `TIPO = 'P'`), e `FILIAL IN (0, filial)` no item de transação.
- Decisão 12: `APLIC_TRANS`, `APLIC_LOCAL`, `APLIC_PROD`, `APLIC_ATIVIDADE` = `'N'` valem como `'G'` (no filtro e na prioridade).
- Sem regra: zerar também `RecICMS`; manter `CST` = origem + `''` só se o chamador precisar (o desktop zera; documentar para a gravação).

---

## 4. RegraISSQN — `uFuncoesRegrasImpostos.pas:564`

**Entrada**: `Filial`, `UFOrig`, `UFDest`, `RegimeOrig`, `TipoEmprOrig`, `TipoEmprDest`, `ContribDest`, `ConsumFinalDest`, `TipoTrans`, `SUFROrig`, `SUFRDest`, `Servico`, `ACodigoIBGEDestino`.
**Saída**: `AliqISSQN`, `ReterISSQN`, `RespRetenISS`, `ItemListaServico`, `TributacaoMunicipio`, `SitISSLondrina`; resultado = `CODIGO`.

SQL (PUBLICO, `:576-605`):
```sql
Select *,
 (Case APLIC_SERV When "E" Then 1 When "G" Then 2 End) As PRIOR_SERV,         -- sem Else → NULL
 (Case SUBAPLIC_SERV When "S" Then 1 When "G" Then 2 End) As SUBPRIOR_SERV    -- sem Else → NULL ("F" fica NULL)
From regras_issqn
Where TIPO_TRANS In ("*", :TRANS) And UF_EMIT In ("*", :UFE) And REGIME_EMIT In ("*", :REG)
 And SUFR_EMIT In ("*", :SUEMIT) And ATIV_EMIT In ("*", :ATEMIT) And UF_DEST In ("*", :UFD)
 And CONTRIB In ("*", :CONTR) And CONSUM_FINAL In ("*", :CONS) And SUFR_DEST In ("*", :SUDEST) And ATIV_DEST In ("*", :ATDEST)
 And ((APLIC_SERV = "G")
   Or (APLIC_SERV = "E" And CODIGO In (Select REGRA From itens_regra_issqn Where TIPO = "S" And COD_ITEM = :SERV))
   Or (APLIC_SERV = "E" And CODIGO In (Select REGRA From itens_regra_issqn Where TIPO = "F" And COD_ITEM = :FILIAL)))
 And ((APLICACAO_CIDADE = "GERAL")
   Or (APLICACAO_CIDADE = "ESPECIFICA" And CODIGO In (Select REGRA_ISSQN_ID From cidades_regra_issqn Where CODIGO_IBGE = :CODIGO_IBGE_DESTINO)))
Order By PRIOR_SERV, SUBPRIOR_SERV, TIPO_TRANS Desc, UF_EMIT Desc, REGIME_EMIT Desc, SUFR_EMIT Desc, ATIV_EMIT Desc,
 UF_DEST Desc, CONSUM_FINAL Desc, CONTRIB Desc, SUFR_DEST Desc, ATIV_DEST Desc, APLICACAO_CIDADE Desc
Limit 1
```
Particularidades:
- Itens gravados pelo cadastro com `TIPO` `"S"` (serviço), `"F"` (filial) e `"G"` (grupo de serviços) (`CadRegraISSQN.pas:607-626`). **O filtro não tem o ramo `"G"`**: regra específica por grupo de serviços nunca casa.
- `SUBAPLIC_SERV = "F"` (filial) dá `SUBPRIOR_SERV = NULL`, que no MySQL ordena **antes** de 1: a regra por filial vence a regra por serviço.
- `APLICACAO_CIDADE Desc` põe `GERAL` antes de `ESPECIFICA` ("G" > "E"): entre regras empatadas, a geral vence a da cidade.
- Sem filtro de empresa no cabeçalho; sem UF efetiva.

Sem regra (`:635-641`): `0`, `ReterISSQN='N'`, `RespRetenISS='P'`, item 0, tributação 0, `SitISSLondrina='TP'`.

**No Node:** acrescentar o ramo `TIPO = 'G' AND COD_ITEM = cad_serv.GRUPO` (com `SUBAPLIC_SERV = 'G'`) e amarrar cada ramo ao `SUBAPLIC_SERV` (`S`→serviço, `F`→filial, `G`→grupo); dar `Else` nos `CASE` (`S`=1, `G`=2, `F`=3); cidade específica antes da geral (`APLICACAO_CIDADE = 'ESPECIFICA'` primeiro). Listar para a equipe do desktop. `'N'` = não se aplica (decisão 12 reconfirmada: como o desktop) (decisão 12).

---

## 5. RegraCofins (PIS, COFINS e CSLL) — `uFuncoesRegrasImpostos.pas:652`

**Entrada**: `Origem`, `Destino`, `RegimeOrig`, `RegimeDest`, `TipoEmprOrig`, `TipoEmprDest`, `PessoaDest` (F/J), `ConsumFinalDest`, `TipoTrans`, `Padroniz` ('S' = item padronizado), `ProdServ` ('P'/'S'), `CodProdServ`, `CodCFOP` (ID do CFOP), `pCodTransacao`, `SUFRDest`, `AUFDestino`.
**Saída**: `rSomaFreteBase`, `rReterValor`, `rCst_Cofins`, `rCst_Pis`, `AliqCofins`, `AliqPIS`, `AliqCSLL`, `JustCofins`, `JustPisPasep`, `JustCSLL`, `IncidenciaPIS`, `IncidenciaCOFINS`, `IncidenciaIPIPIS/COFINS`, `IncidenciaIIPIS/COFINS`, `IncidenciaOutrasDespesasPIS/COFINS`, `somarPISTotalNF`, `somarCOFINSTotalNF`, `subtrairICMSSTBaseCofins`, `subtrairICMSSTBasePIS`, `vTOTALIZA_EM_CSLL`; resultado = `CODIGO`.

Produto/serviço (`:681-709`, só se `Padroniz <> 'S'`): `cad_prod` (`GRUPO, SUBGRUPO, MARCA, CLASS_FISCAL, TIPO`) ou `cad_serv` (`GRUPO`).

SQL base (PUBLICO, `:711-729`):
```sql
Select *,
 (Case APLIC_PROD When "E" Then 1 When "C" Then 2 When "G" Then 3 Else 4 End) As PRIOR_PROD,
 (Case SUBAPLIC_PROD When "P" Then 1 When "C" Then 2 When "G" Then 3 Else 4 End) As SUBPRIOR_PROD,
 (Case APLIC_SERV When "E" Then 1 When "G" Then 2 Else 3 End) As PRIOR_SERV,
 (Case SUBAPLIC_SERV When "S" Then 1 Else 2 End) As SUBPRIOR_SERV,
 (Case APLIC_TRANS When "E" Then 1 When "C" Then 2 When "G" Then 3 Else 4 End) As PRIOR_TRANS
From regras_cofins
Where TIPO_TRANS In ("*", :TRANS)
 And ORIGEM In ("*", :ORG)          -- 'BR' ou 'EX'
 And REGIME_EMIT In ("*", :EMP) And ATIV_EMIT In ("*", :ATEMIT)
 And DESTINO In ("*", :DEST)        -- 'BR' ou 'EX'
 And PESSOA_DEST In ("*", :PES) And CONSUM_FINAL In ("*", :CONS) And SUFR_DEST In ("*", :SUDEST)
 And ATIV_DEST In ("*", :ATDEST) And REGIME_TRIBUT In ("*", :REGDEST)
 And CODIGO In (Select REGRA_COFINS_ID from itens_regra_cofins_uf where UF in ("*", :UF_DESTINO))
```
Acréscimos:
- `Padroniz = 'S'` (`:733-734`): `And ((APLIC_PROD = "G") Or (APLIC_PROD = "E" And SUBAPLIC_PROD = "Z" And CODIGO In (Select REGRA From itens_regra_cofins Where PROD_SERV = "P" And COD_ITEM = :PRODSERV)))` — **sem CFOP nem transação**.
- Produto (`:740-751`): condicional com `FORNECEDOR = 0 Or FORNECEDOR In (Select FORNECEDOR From <PRINCIPAL>.for_prod Where PRODUTO = :PRODSERV)`; específica `P`/`C`/`G` em `itens_regra_cofins` com `PROD_SERV = "P"`.
- Serviço (`:755-757`): `APLIC_SERV G` ou `E` com `SUBAPLIC_SERV S` (`PROD_SERV="S"`, `COD_ITEM=:PRODSERV`) ou `G` (`COD_ITEM=:GRUP`).
- Produto e serviço (`:759-760`): `And ((APLIC_CFOP = "G") Or (APLIC_CFOP = "E" And CODIGO In (... PROD_SERV = "C" And COD_ITEM = :CFOP)))` e `And ((APLIC_TRANS = "G") Or (APLIC_TRANS = "E" And CODIGO In (... PROD_SERV = "T" And COD_ITEM = :CODTRANS)))`.

Ordem (`:763-768`): `PRIOR_TRANS, PRIOR_PROD, PRIOR_SERV, SUBPRIOR_PROD, SUBPRIOR_SERV, TIPO_TRANS Desc, ORIGEM Desc, REGIME_EMIT Desc, ATIV_EMIT Desc, DESTINO Desc, PESSOA_DEST Desc, CONSUM_FINAL Desc, ATIV_DEST Desc, GRUPO Desc, SUBGRUPO Desc, MARCA Desc, CLASS_FISCAL Desc, FORNECEDOR Desc Limit 1`.

Particularidades:
- Aqui a tabela de itens usa `PROD_SERV` como tipo (P, S, C=CFOP, T=transação) e filtra corretamente.
- No caminho de produto não há condição sobre `APLIC_SERV` e no de serviço não há sobre `APLIC_PROD`: uma regra "específica de serviço" (`APLIC_PROD='G'`, `APLIC_SERV='E'`) vale para qualquer produto, e vice-versa. A prioridade `PRIOR_SERV`/`PRIOR_PROD` da outra família ainda pesa na ordem.
- `SUFR_DEST`, `REGIME_TRIBUT` e o UF não entram no `ORDER BY` (empate entre `*` e específico fica indefinido).
- Regra sem linha em `itens_regra_cofins_uf` nunca casa.
- `AliqCSLL` só para serviço (`:822-825`).
- `CST` vazio/nulo → `'99'`.

Sem regra (`:869-890`): alíquotas 0, CSTs `'99'`, `rReterValor='N'`, `vTOTALIZA_EM_CSLL='N'`, `rSomaFreteBase='N'`, incidências 0, incidências IPI/II/outras `True`, somas `False`, subtrair ICMS-ST `False`.

**No Node:** no caminho de produto ignorar a prioridade de serviço (e o inverso no serviço) — decidir com o fiscal; padrão proposto: filtrar pela família do item e ordenar só pela prioridade dela. `'N'` = não se aplica (decisão 12 reconfirmada: como o desktop). Acrescentar `SUFR_DEST Desc, REGIME_TRIBUT Desc` ao fim da ordem para desempate determinístico.

---

## 6. RegraContribPrev — `uFuncoesRegrasImpostos.pas:902`

**Entrada**: `Origem`, `Destino`, `RegimeOrig`, `TipoEmprOrig`, `TipoEmprDest`, `PessoaDest`, `ConsumFinalDest`, `TipoTrans`, `Padroniz`, `ProdServ`, `CodProdServ`, `CodCnae`, `pDataEmissao`. **Saída**: `Aliquota`; resultado = `CODIGO`.

SQL (PUBLICO, `:945-999`): mesmas colunas de cabeçalho da COFINS menos `SUFR_DEST`/`REGIME_TRIBUT`/UF, tabela `regras_contribprev`, itens `itens_regra_contribprev` com `TIPO` (`P`, `S`, `C` = CNAE):
- `PRIOR_PROD`, `SUBPRIOR_PROD`, `PRIOR_SERV`, `SUBPRIOR_SERV` como na COFINS e `PRIOR_CNAE` (`E`=1, `C`=2, senão 3) — **calculado e não usado** no `ORDER BY`.
- Padronizado: `APLIC_PROD G` ou `E/Z` (`TIPO="P"`). Produto: condicional com fornecedor (`for_prod` no PRINCIPAL) e específicos `P/C/G` (`TIPO="P"`). Serviço: `S/G` (`TIPO="S"`). Fora do padronizado: `And ((APLIC_CNAE = "G") Or (APLIC_CNAE = "E" And CODIGO In (... TIPO = "C" And COD_ITEM = :CNAE)))`.
- Ordem: `PRIOR_PROD, PRIOR_SERV, SUBPRIOR_PROD, SUBPRIOR_SERV, TIPO_TRANS Desc, ORIGEM Desc, REGIME_EMIT Desc, ATIV_EMIT Desc, DESTINO Desc, PESSOA_DEST Desc, CONSUM_FINAL Desc, ATIV_DEST Desc, GRUPO Desc, SUBGRUPO Desc, MARCA Desc, CLASS_FISCAL Desc, FORNECEDOR Desc Limit 1`.

Vigência (`:1036-1047`): **depois** do `LIMIT 1`: se `DATA_INICIO <= emissão <= DATA_TERMINO` → `Aliquota := FieldByName('ALIQUOTA')`; senão 0.

Defeitos:
- A coluna é **`ALIQ_CONT`** (`CadRegraContribPrev.pas:1453,1470`; `RegrasContribPrev.dfm:386,800`); `FieldByName('ALIQUOTA')` dispara "campo não encontrado" e a função sobe `RegraContribPrev: ...` sempre que acha uma regra vigente.
- Vigência aplicada à única regra escolhida: se a mais prioritária está vencida, retorna 0 mesmo havendo outra vigente. `DATA_TERMINO` nula → `0` (30/12/1899) → nunca vigente.
- No caminho padronizado o SQL não tem `:GRUP` nem `:CNAE`, mas o código atribui os dois (`:1020`, `:1029`) — no Zeos `ParamByName` de parâmetro inexistente gera exceção.

Sem regra: 0.

**No Node:** ler `ALIQ_CONT`; vigência no `WHERE` (`:emissao BETWEEN DATA_INICIO AND COALESCE(DATA_TERMINO,'9999-12-31')`) antes do `LIMIT 1`; usar `PRIOR_CNAE` depois de `SUBPRIOR_SERV`; `'N'` = não se aplica (decisão 12 reconfirmada: como o desktop).

---

## 7. RegraFCP — `uFuncoesRegrasImpostos.pas:1063`

**Entrada**: `UFDest`, `TipoTrans`, `Produto`, `AContribuinteDestinatario`, `AConsumidorFinalDestinatario`, `AAtividadeEmpresa`. **Saída**: `Aliquota`, `ABaseAliquota` (`'BASE_ICMS'` ou `'BASE_ICMSST_DIFAL'`), `ASomarTotalNota`; resultado = `CODIGO`.

SQL (PUBLICO, `:1092-1114`):
```sql
Select *,
 (Case APLIC_PROD When "E" Then 1 When "C" Then 2 When "G" Then 3 Else 4 End) As PRIOR_PROD,
 (Case SUBAPLIC_PROD When "P" Then 1 When "C" Then 2 When "G" Then 3 When "S" Then 4 Else 5 End) As SUBPRIOR_PROD
From regras_fcp
Where TIPO_TRANS In ("*", :TRANS) And UF_DEST In ("*", :UFD)
 AND CONTRIBUINTE In ("*", :CONTRIBUINTE) AND CONSUMIDOR_FINAL In ("*", :CONSUMIDOR_FINAL)
 AND ATIVIDADE_EMPRESA in ("*", :ATIVIDADE_EMPRESA)
 And ((APLIC_PROD = "G")
   Or (APLIC_PROD = "C" And (GRUPO In (0,:GRUP)) And (SUBGRUPO In (0,:SUBG)) And (MARCA In (0,:MARC))
        And (CLASS_FISCAL In (0,:CLAS)) And (SubStr(TIPO_PROD,:TIP,1) = "S"))
   Or (APLIC_PROD = "E" And (
        (SUBAPLIC_PROD = "P" And CODIGO In (Select REGRA From itens_regra_fcp Where COD_ITEM = :PROD))
     Or (SUBAPLIC_PROD = "C" And CODIGO In (Select REGRA From itens_regra_fcp Where COD_ITEM = :CLAS))
     Or (SUBAPLIC_PROD = "G" And CODIGO In (Select REGRA From itens_regra_fcp Where COD_ITEM = :GRUP)))))
Order By PRIOR_PROD, SUBPRIOR_PROD, TIPO_TRANS Desc, UF_DEST Desc, GRUPO Desc, SUBGRUPO Desc, MARCA Desc,
 CLASS_FISCAL Desc, CONSUMIDOR_FINAL Desc, CONTRIBUINTE Desc
Limit 1
```
Particularidades: `UF_DEST` direto no cabeçalho (sem tabela de UFs, sem UF efetiva); sem filtro de filial; itens gravados com `TIPO='P'` (a API já faz assim em `services/geral/regra_fcp.js:203`) e o filtro não olha `TIPO`; `ATIVIDADE_EMPRESA` fora do `ORDER BY`.
Sem regra: 0, `'BASE_ICMS'`, `False`.

**No Node:** `TIPO = 'P'` nos itens (decisão 11); `'N'` = não se aplica (decisão 12 reconfirmada: como o desktop); acrescentar `ATIVIDADE_EMPRESA Desc` ao fim da ordem. A UF passada pelo chamador deve ser a mesma usada no DIFAL (decisão 6: "FCP do destino").

---

## 8. RegraCFOP — `uFuncoesRegrasImpostos.pas:1153`

**Entrada**: `Origem`, `Destino`, `SubstTribut` (o item tem ST), `TipoEmprOrig`, `TipoEmprDest`, `ContribDest`, `ProdServ` ('P', 'S' ou outro), `CodProdServ`, `Filial`, `Transacao` (`transacoes.CODIGO`), `SUFRDest`, `AConsumidorFinal` (padrão 'X'), `AIndicadorPresenca`, `AModalidadeFrete`. **Saída**: texto do CFOP no formato `"5.102"`.

1. Transação (PRINCIPAL, `:1171-1182`): `Select ENT_SAI, Concat_WS(",", CFOP01, ..., CFOP08) As CFOPS From transacoes Where FILIAL = :filial And CODIGO = :transacao` — a transação lista os **códigos de regra de CFOP** candidatas.
2. UF efetiva (`:1185-1188`), igual à do ICMS.
3. SQL (PUBLICO, `:1231-1282`):
```sql
Select CFOP,
 (Case APLIC_PROD When "E" Then 1 When "C" Then 2 When "G" Then 3 Else 4 End) As PRIOR_PROD,
 (Case SUBAPLIC_PROD When "P" Then 1 When "C" Then 2 Else 3 End) As SUBPRIOR_PROD,
 (Case APLIC_SERV When "E" Then 1 When "G" Then 2 Else 3 End) As PRIOR_SERV,
 (Case SUBAPLIC_SERV When "S" Then 1 Else 2 End) As SUBPRIOR_SERV
From regras_cfop
Where ENT_SAI = :ENTSAI And CODIGO In (<CFOPS>)
 And SUBST_TRIBUT in ("*", :ST) And DOMINIO In ("*", :DOMIN)
 And ATIV_EMIT In ("*", :ATEMIT) And ATIV_DEST In ("*", :ATDEST) And SUFR_DEST In ("*", :SUDEST) And CONTRIB In ("*", :CONT)
 -- produto: G / C (com fornecedor via <PRINCIPAL>.for_prod) / E com itens_regra_cfop PROD_SERV="P" (P, C, G)
 -- serviço: APLIC_SERV G / E com PROD_SERV="S" (S, G)
 -- outro ProdServ: And APLIC_PROD = "N" And APLIC_SERV = "N"
 And ATIVO = "S"
Order By PRIOR_PROD, PRIOR_SERV, SUBPRIOR_PROD, SUBPRIOR_SERV, ENT_SAI Desc, SUBST_TRIBUT Desc, DOMINIO Desc,
 ATIV_EMIT Desc, CONTRIB Desc, ATIV_DEST Desc, GRUPO Desc, SUBGRUPO Desc, MARCA Desc, CLASS_FISCAL Desc, FORNECEDOR Desc, CFOP
Limit 1
```
- `DOMINIO` aqui: `'N'` se Origem ou UF efetiva = `EX`, `'I'` se diferentes, `'E'` se iguais (codificação diferente da do IPI).
- Resultado (`:1317-1337`): `'.' + regras_cfop.CFOP` precedido de `1/2/3` (entrada: estadual/interestadual/exterior) ou `5/6/7` (saída).
- Aqui `APLIC_* = 'N'` significa "nem produto nem serviço" (itens sem cadastro).
- Sem regra: `''`.

Defeitos: transação inexistente → `ENT_SAI` vazio (`AsString[1]` lê lixo) e `CFOPS = ''` → `CODIGO In ()` erro de sintaxe; um `CFOP0x` vazio em texto gera `,,`; `SUFR_DEST` fora do `ORDER BY`.

**No Node:** montar a lista só com códigos > 0; lista vazia → sem CFOP (não consultar); transação inexistente → sem CFOP (a transação já é validada no cabeçalho, que responde 422). Aqui o `'N'` **não** é geral (é a aplicação "sem produto/serviço"; decisão 12 vale para os campos de aplicação das regras de imposto — confirmar se se estende ao CFOP; proposta: não estender).

---

## 9. RegraICMS_Devolucao — `uFuncoesRegrasImpostos.pas:1352`

Mesmas entradas/saídas da RegraICMS_New, **sem** créditos, filial, cliente, presença/frete, DIFAL e opções de base.

SQL (PUBLICO, `:1385-1422`): `regras_icms` com `TIPO_TRANS In (:TRANS)` (**sem `*`**: só regras do tipo de transação exato, "específico devolução"), `UF_EMIT`, `REGIME_EMIT`, `SUFR_EMIT`, `ATIV_EMIT`, **`UF_DEST In ("*", :UFD)` no cabeçalho** (não usa `itens_regra_icms_uf`), `ORIGEM_CST like :CST`, `CONTRIB`, `CONSUM_FINAL`, `SUFR_DEST`, `ATIV_DEST`, local/transação/produto como na RegraICMS_New (sem CEST, sem CNAE, sem `INVERTER`, sem `FILIAL`, sem `REGIME_DEST`). Ordem: `PRIOR_PROD, SUBPRIOR_PROD, PRIOR_LOCAL, TIPO_TRANS Desc, UF_EMIT Desc, REGIME_EMIT Desc, SUFR_EMIT Desc, ATIV_EMIT Desc, UF_DEST Desc, ORIGEM_CST Desc, CONSUM_FINAL Desc, CONTRIB Desc, SUFR_DEST Desc, ATIV_DEST Desc, GRUPO Desc, SUBGRUPO Desc, MARCA Desc, CLASS_FISCAL Desc Limit 1` (sem `PRIOR_TRANS`).

Defeitos: `:CST` recebe só a origem (`'0'`, `:1430`) e `ORIGEM_CST` é gravado como `"0;1;"` → `like '0'` nunca casa; só casam regras com `ORIGEM_CST = "*"`. `UF_DEST` do cabeçalho é `*` quando a regra tem várias UFs → a regra vale para qualquer UF. Sem `Simples mensal` (usa `ALIQ_ICMS`). Sem regra não zera `RecICMS`. O `query` não é liberado (sem `try/finally`, vazamento). Itens sem `TIPO`.

**No Node:** não ter função separada: usar a busca do ICMS com o tipo de transação de devolução e `TIPO_TRANS = :tipo` exato, `ORIGEM_CST LIKE '%<origem>;%'`, UFs por `itens_regra_icms_uf`, `TIPO = 'P'` nos itens, `'N'` = não se aplica (decisão 12 reconfirmada: como o desktop). Registrar a lista para a equipe do desktop.

---

## 10. Base dupla — `uFuncoesRegrasImpostos.pas:1512-1693`

Entradas em `Double`, intermediários em `Currency` (4 casas, ao par). `AliqEst` = alíquota interna do destino (`ALIQ_SUBST` no ST), `AliqInter` = ICMS do item (`ALIQ_ICMS`), `FCP` = alíquota do FCP.

| Função | Linha | Fórmula |
|---|---|---|
| `getValorDIFALBaseDupla(B, est, inter)` | 1512 | `vInter = B·inter`; `B2 = (B − vInter)/(1 − est)`; **DIFAL = B2·est − vInter** |
| `getValorBaseCalculoICMSSTBaseDupla` (Dupla 1) | 1532 | `B2 = (B − B·inter)/(1 − (est+FCP))` |
| `getValorICMSSTBaseDupla` (Dupla 1) | 1548 | `B2·est − B·inter` (B2 com FCP no divisor) |
| `getValorBaseCalculoICMSSTBaseDupla2` | 1569 | igual à Dupla 1 |
| `getValorICMSSTBaseDupla2` | 1585 | `B2·(est − inter)` |
| `getValorBaseCalculoICMSSTBaseDupla3` | 1603 | `B/(1 − (est+FCP))` (sem tirar o interestadual) |
| `getValorICMSSTBaseDupla3` | 1615 | `B3·(est − inter)` |
| `getValorBaseCalculoICMSSTBaseDupla4` | 1627 | `B` |
| `getValorICMSSTBaseDupla4` | 1636 | `B·(est − inter)` |
| `...BaseDuplaPorFora` (base e valor) | 1646, 1669 | `B/(1 − (est + FCP se ASomarAliquotaFCP))` e `·(est − inter)` — **sem uso** no fonte (git grep) |

Uso real (`UTributos.pas:1251-1278` e `1349-1365`, `BASE_CALCULO_ALIQUOTA_ICMSST` da regra de ICMS):
- `DUPLA_1`: funções 1 com `FCP = ALIQ_FCP` se `SOMAR_FCP_BASE_CALCULO_ICMSST = 'S'`, senão 0.
- `DUPLA_2`: funções 2 **sempre com `ALIQ_FCP`** (ignora a opção de somar FCP).
- `DUPLA_3`: valor com `ALIQ_FCP`, base com o FCP condicionado — base e valor com divisores diferentes.
- `DUPLA_4`: chama as funções **da Dupla 1 com FCP 0**; as funções 4 nunca são usadas.
- Depois: valor ≤ 0 → base 0.
- `getValorDIFALBaseDupla` é usada por `NF.pas:37928`, `FuncoesVendas.pas:19841`, `CadOrcamentos.pas:39748`, `NFe.pas:10235/10259/11187`.

**No Node:**
- DIFAL (decisão 6): `(valor − ICMS interestadual)/(1 − interna)` sem FCP; DIFAL = interno − interestadual, nunca negativo, arredondado uma vez a 2 casas no fim do item; intermediários em precisão cheia (sem os arredondamentos a 4 casas do `Currency`).
- ST: implementar Dupla 1–4 conforme a fórmula **nominal** de cada uma (Dupla 4 = `B·(est − inter)`, base `B`); o FCP no divisor segue `SOMAR_FCP_BASE_CALCULO_ICMSST` nas três (Dupla 2 e 3 passam a respeitar a opção, base e valor com o mesmo divisor). Como muda valores do desktop, vai na lista para a equipe e para o fiscal; até a confirmação, manter um teste dourado com o valor do desktop ao lado.
- Arredondamento: precisão cheia nos passos, `round half-up` a 2 casas só no valor final (base e imposto). Diferença esperada para o desktop: até R$ 0,01 por item em casos de empate na 4ª casa.

---

## 11. IBS/CBS — `uRegraIBSCBS.pas`

Tabelas (PRINCIPAL): `regra_ibscbs` (cabeçalho), `itens_regra_ibscbs` (`REGRA_IBSCBS_ID, TIPO, ITEM_ID, PAUTA_SUBST, EMPRESA_ID`, `uItemRegraIBSCBS.pas:102-107`), `itens_regra_ibscbs_uf` (`REGRA_IBSCBS_ID, ITEM_ID, UF_DEST`, `uItemUFRegraIBSCBS.pas:63-66`), `atividades_regra_ibscbs` (`REGRA_IBSCBS_ID, CNAE_ID, CTM`), `regra_ibscbs_cte_uf_origem/destino` (`REGRA_IBSCBS_ID, UF`). `cli_ativ` no PUBLICO.

Itens gravados pelo cadastro (`uFrmCadastroRegraIBSCBS.pas:3687-3792`): `TIPO` = `T` (transação, `ITEM_ID` = `transacoes.ID`), `L` (localidade), `G`/`C`/`P`/`N` (= `SUBAPLICACAO_PRODUTO`: grupo, classificação, produto, CEST) e `S`/`I`/`B` (serviço, item da lista de serviço, NBS). UFs: `*` ou uma linha por UF marcada (`:3825-3846`). O cabeçalho também tem `UF_DESTINATARIO` (combo de uma UF, `:3488`).

### 11.1 Create(AID) — `uRegraIBSCBS.pas:279`
`select * from regra_ibscbs where ID = :id` e copia os campos (`:287-340`): situação/classificação tributária (e as "regulares"), alíquotas `ALIQUOTA_IBS_ESTADUAL`, `ALIQUOTA_IBS_MUNICIPAL`, `ALIQUOTA_CBS`, reduções `REDUCAO_ALIQUOTA_*`, efetivas `ALIQUOTA_EFETIVA_*`, diferimentos `DIFERIMENTO_*`, devoluções `DEVOLUCAO_*`='S', `*_REGULAR`, `DOCUMENTO_FISCAL`. ID inexistente → todos os campos vazios/0/False (dataset vazio), **sem** os padrões do `Create()` (`:221-277`, que usa IBS 0,1 / CBS 0,9).

### 11.2 CreateBuscaRegra (produto) — `uRegraIBSCBS.pas:346`
Entradas: `AUFOrigem`, `AUFDestino`, `ARegimeOrigem`, `ATipoEmpresaOrigem`, `ATipoEmpresaDestino`, `AContribuinteDestino`, `AConsumidorFinalDestino`, `ARegimeDestino`, `ATipoTransacao`, `ASUFRAMAOrigem/Destino`, `ALocalidadeDestino`, `AProdutoID`, `ATransacaoID` (**`transacoes.ID`**), `AEmpresaID`, `AClienteID`, presença, frete. UF efetiva igual à do ICMS (`:386-389`).

SQL (PRINCIPAL, `:391-472`) — espelho da RegraICMS_New com os nomes longos:
```sql
Select ID, PRIOR_LOCAL, PRIOR_PROD, SUBPRIOR_PROD, PRIOR_TRANS, PRIOR_ATIVIDADE   -- mesmos CASE do ICMS
From regra_ibscbs as ri
WHERE ri.DOCUMENTO_FISCAL = "NFE"
 AND ((ORIGEM_CST = "*") or (ORIGEM_CST like :CST))   -- '%<origem>;%'
 And TIPO_TRANSACAO In ("*", :TRANS)
 And ((EMPRESA_ID = 0) OR (EMPRESA_ID = :empresa))
 AND ( (INVERTER_DESTINATARIO_EMITENTE = "N" And UF_EMITENTE In ("*",:UFE) And REGIME_EMITENTE In ("*",:REG)
        And SUFRAMA_EMITENTE In ("*",:SUEMIT) And ATIVIDADE_EMITENTE In ("*",:ATEMIT) And CONTRIBUINTE In ("*",:CONTR)
        And CONSUMIDOR_FINAL In ("*",:CONS) And REGIME_DESTINATARIO In ("*",:REGDEST) And SUFRAMA_DESTINATARIO In ("*",:SUDEST)
        And ATIVIDADE_DESTINATARIO In ("*",:ATDEST)
        And ID In (Select REGRA_IBSCBS_ID from itens_regra_ibscbs_uf where UF_DESTINATARIO in ("*", :UFD)))
    or (INVERTER_DESTINATARIO_EMITENTE = "S" ... papéis trocados, sem CONSUMIDOR_FINAL ...
        And ID In (Select REGRA_IBSCBS_ID from itens_regra_ibscbs_uf where UF_DESTINATARIO in ("*", :UFE))) )
 And ((APLICACAO_LOCAL = "G") Or (APLICACAO_LOCAL = "E" And ID In (Select REGRA_IBSCBS_ID From itens_regra_ibscbs Where TIPO = "L" And ITEM_ID = :LOC)))
 And ((APLICACAO_TRANSACAO = "G") Or (APLICACAO_TRANSACAO = "E" And ID In (... TIPO = "T" And ITEM_ID = :CODTRANS)))
 And ((APLICACAO_PRODUTO = "G")
   Or (APLICACAO_PRODUTO = "C" And GRUPO_ID In (0,:GRUP) And SUBGRUPO_ID In (0,:SUBG) And MARCA_ID In (0,:MARC)
        And CLASSIFICACAO_FISCAL_ID In (0,:CLAS) And SubStr(TIPO_PRODUTO,:TIP,1) = "S")
   Or (APLICACAO_PRODUTO = "E" And ((SUBAPLICACAO_PRODUTO = "P" And ID In (... ITEM_ID = :PROD))
     Or (SUBAPLICACAO_PRODUTO = "C" And ID In (... ITEM_ID = :CLAS))
     Or (SUBAPLICACAO_PRODUTO = "N" And ID In (... ITEM_ID = :CEST))
     Or (SUBAPLICACAO_PRODUTO = "G" And ID In (... ITEM_ID = :GRUP)))))
 AND ((ri.APLICACAO_ATIVIDADE = "G") or ((ri.APLICACAO_ATIVIDADE = "E") and (ri.ID in (
        select distinct REGRA_IBSCBS_ID from atividades_regra_ibscbs ra
        where CNAE_ID in (select distinct ATIVIDADE from <PUBLICO>.cli_ativ ca where CLIENTE = :CLIENTE)))))
Order By PRIOR_TRANS, PRIOR_PROD, SUBPRIOR_PROD, PRIOR_LOCAL, PRIOR_ATIVIDADE, TIPO_TRANSACAO Desc,
 UF_EMITENTE Desc, REGIME_EMITENTE Desc, SUFRAMA_EMITENTE Desc, ATIVIDADE_EMITENTE Desc,
 UF_DESTINATARIO Desc, REGIME_DESTINATARIO Desc, ORIGEM_CST Desc, CONSUMIDOR_FINAL Desc, CONTRIBUINTE Desc,
 SUFRAMA_DESTINATARIO Desc, ATIVIDADE_DESTINATARIO Desc, GRUPO_ID Desc, SUBGRUPO_ID Desc, MARCA_ID Desc,
 CLASSIFICACAO_FISCAL_ID Desc, EMPRESA_ID Desc
Limit 1
```
Resultado: `Self.Create(ID)` (`:498`). Sem regra → `Create(0)` → objeto todo zerado (ID 0, alíquotas 0, `DocumentoFiscal = ''`).

**Defeito da UF (o mais grave)**: `itens_regra_ibscbs_uf` não tem `UF_DESTINATARIO` (a coluna é `UF_DEST`). O MySQL não dá erro: dentro da subconsulta o nome é resolvido na consulta de fora (`ri.UF_DESTINATARIO`, coluna do cabeçalho). Na prática a condição vira "a regra tem alguma linha de UF **e** o `UF_DESTINATARIO` do cabeçalho é `*` ou a UF". A lista de UFs marcada é ignorada e regra sem nenhuma linha de UF nunca casa. No ramo invertido acontece o mesmo com a UF do emitente.

Outros: itens sem filtro de `TIPO` (transação, localidade, serviço e produto disputam o mesmo `ITEM_ID`); `:CEST` texto contra `ITEM_ID` inteiro; `APLICACAO_*='N'` não casa; `queryPauta` declarado e não usado (pauta não existe no IBS/CBS); variável `PPB` lida e não usada.

**No Node:** UF por `itens_regra_ibscbs_uf.UF_DEST IN ('*', uf)`, e regra **sem** linhas de UF vale para todas (decisão 9) — `(NOT EXISTS (linhas da regra) OR EXISTS (UF_DEST IN ('*', uf)))`; ordenar por "tem a UF específica" antes de `*`. Filtrar `TIPO` em cada ramo (`T`, `L`, e `TIPO = SUBAPLICACAO_PRODUTO` nos de produto) (decisão 11). `'N'` = não se aplica (decisão 12 reconfirmada: como o desktop) (decisão 12). Sem regra → objeto com zeros explícitos e `regra_id = 0`.

### 11.3 CreateBuscaRegraServico — `uRegraIBSCBS.pas:541`
Igual à de produto, sem produto/origem/CST/CEST e **sem UF efetiva** (`UFDestino := AUFDestino`, `:565`). Bloco de serviço (`:623-626`):
```sql
And ((APLICACAO_SERVICO = "G")
  Or (SUBAPLICACAO_SERVICO = "S" And ID In (Select REGRA_IBSCBS_ID From itens_regra_ibscbs Where ITEM_ID = :SERV))
  Or (SUBAPLICACAO_SERVICO = "I" And ID In (... Where ITEM_ID = :SERV))
  Or (SUBAPLICACAO_SERVICO = "B" And ID In (... Where ITEM_ID = :SERV)))
```
Prioridades: `PRIOR_SERV` (`E`=1, `C`=2, `G`=3), `SUBPRIOR_SERV` (`"s"`=1, `I`=2, `B`=3 — o `"s"` minúsculo só funciona pela collation sem distinção de caixa). Ordem: `PRIOR_TRANS, PRIOR_SERV, SUBPRIOR_SERV, PRIOR_LOCAL, PRIOR_ATIVIDADE, ...` (resto igual ao de produto, inclusive colunas de produto/ORIGEM_CST).

Defeitos: os ramos `I` (item da lista de serviço) e `B` (NBS) comparam com o **código do serviço**, não com o item da lista nem com o NBS do serviço; não exige `APLICACAO_SERVICO = 'E'` nos ramos específicos; não filtra `TIPO`; não olha `APLICACAO_PRODUTO` — uma regra específica de produto (`APLICACAO_PRODUTO='E'`, `APLICACAO_SERVICO='G'`) casa para qualquer serviço; mesmo defeito de UF do §11.2.

**No Node** (decisão 10, "buscar pelo serviço"): `APLICACAO_SERVICO = 'G' OR (APLICACAO_SERVICO = 'E' AND ((SUBAPLICACAO_SERVICO='S' AND item TIPO 'S' = serviço) OR ('I' AND item TIPO 'I' = cad_serv.<item da lista>) OR ('B' AND item TIPO 'B' = cad_serv.<NBS>)))`, e exigir `APLICACAO_PRODUTO IN ('G','N')` para não trazer regra de produto. Usar a UF efetiva só se o fiscal confirmar (serviço: local da prestação). Conferir em `cad_serv` os nomes das colunas do item da lista e do NBS.

### 11.4 CreateBuscaRegraCTe — `uRegraIBSCBS.pas:508`
`select ID from regra_ibscbs where (EMPRESA_ID = 0 OR EMPRESA_ID = :empresa) AND DOCUMENTO_FISCAL = "CTE" And ID In (origem = :uf_origem) And ID In (destino = :uf_destino) And CONTRIBUINTE In ("*", :contribuinte) order by EMPRESA_ID desc` (sem `LIMIT`, lê a primeira). Fora do escopo do pedido (CT-e), registrado para referência.

---

## Defeitos e o que fazer no Node

| # | Onde | Defeito no desktop | No Node |
|---|---|---|---|
| 1 | RegraContribPrev `:1040` | Lê `ALIQUOTA`; a coluna é `ALIQ_CONT` → exceção sempre que acha regra vigente | Ler `ALIQ_CONT` |
| 2 | RegraContribPrev `:1036` | Vigência conferida **depois** do `LIMIT 1`; `DATA_TERMINO` nula nunca vigente | Vigência no `WHERE`, término nulo = sem fim |
| 3 | RegraContribPrev `:951`, `:994` | `PRIOR_CNAE` calculado e não ordenado; parâmetros `GRUP`/`CNAE` atribuídos sem existir no SQL do padronizado | Ordenar por `PRIOR_CNAE`; montar parâmetros conforme o SQL |
| 4 | IBS/CBS `uRegraIBSCBS.pas:422,438,596,612` | Filtra `UF_DESTINATARIO` em `itens_regra_ibscbs_uf` (coluna real `UF_DEST`); o MySQL resolve para o cabeçalho → lista de UFs ignorada, regra sem UF nunca casa | `UF_DEST IN ('*', uf)`; regra sem UF vale para todas (decisão 9) |
| 5 | ICMS `:380-383`, Devolução `:1415-1417`, FCP `:1109-1111`, IBS/CBS `:456-459`, `:624-626`, pauta `:486`, `:1473` | Itens de produto sem filtro de `TIPO`: código de transação/localidade/serviço casa como produto | Filtrar `TIPO` (decisão 11) |
| 6 | ICMS `:371` | Item de transação tem `FILIAL`, não filtrada (código de transação é por filial) | `FILIAL IN (0, filial)` |
| 7 | ICMS, FCP, COFINS, Contrib., ISS, IBS/CBS | `APLIC_* = 'N'` não casa em nenhum filtro (só o IPI trata, e só sem transação) | `'N'` = `'G'` (decisão 12); no CFOP `'N'` mantém o sentido "sem produto/serviço" |
| 8 | ISSQN `:592-594` | Ramo de grupo de serviços (`TIPO "G"`) ausente → regra por grupo nunca casa; `CASE` sem `Else` (filial = NULL ordena primeiro); cidade geral antes da específica | Acrescentar o ramo, amarrar ao `SUBAPLIC_SERV`, prioridades explícitas, cidade específica primeiro |
| 9 | ICMS Devolução `:1430` | `ORIGEM_CST like '0'` sem `%...;%` → só regras `*` casam; UF pelo cabeçalho; sem `TIPO_TRANS = '*'` | Mesma busca do ICMS com o tipo de devolução |
| 10 | ICMS `:502-531`, Devolução `:1489-1504` | Sem regra não zera `RecICMS` (herda do item anterior) | Zerar tudo |
| 11 | ICMS `:534-554` | `FIXO` sobrescreve DIFAL com `aliquota_icms_fixa` mesmo sem regra, sem olhar contribuinte, com a UF informada | `FIXO` = `REGRA` (decisão 6) |
| 12 | CFOP `:1173`, `:1239` | `CODIGO In ()` quando a transação não tem CFOPs (ou não existe); `,,` com valor vazio; `ENT_SAI` lixo | Lista só com códigos > 0; vazia → sem CFOP; transação inexistente → 422 |
| 13 | COFINS `:740-757` | Família oposta não filtrada (regra só de serviço vale para produto e vice-versa); desempate sem `SUFR_DEST`/`REGIME_TRIBUT` | Filtrar pela família do item; completar a ordem |
| 14 | IBS/CBS serviço `:623-626` | `I`/`B` comparam com o código do serviço; não exige `APLICACAO_SERVICO='E'`; ignora `APLICACAO_PRODUTO` | Buscar pelo serviço, item da lista e NBS (decisão 10) |
| 15 | `getUltimaAliquotaICMS` `:114` | Pega o último mês cadastrado, mesmo futuro | Mês ≤ emissão |
| 16 | Base dupla `UTributos.pas:1263-1275` | Dupla 2 ignora "somar FCP"; Dupla 3 usa divisores diferentes na base e no valor; Dupla 4 chama a Dupla 1 com FCP 0; funções 4 e `PorFora` sem uso | Fórmula nominal de cada uma, FCP conforme a opção, mesmo divisor (confirmar com o fiscal; teste dourado com o valor do desktop) |
| 17 | Todas (`Currency`) | Alíquotas e intermediários da base dupla arredondados a 4 casas ao par em cada passo | Precisão cheia; arredondar só o valor final a 2 casas (decisão 6 para o DIFAL) |
| 18 | ICMS/IPI/COFINS `AsString[1]` | Campo `CHAR(1)` vazio → caractere lixo | Padrão explícito quando vazio |
| 19 | ICMS `:357` e IBS/CBS `:433` | No ramo `INVERTER = 'S'` o consumidor final não é filtrado | Manter (intencional no desktop?) — confirmar com a equipe |
| 20 | Cadastro ICMS (`CadRegraICMS.dfm`) | Tela mostra "Geral (Prior. 1)/Específica (Prior. 2)" para transação, o SQL faz o contrário | Seguir o SQL (específica primeiro); avisar a equipe |
| 21 | ICMS Devolução `:1385` | `query` sem `try/finally` (vazamento) | — (só desktop) |
| 22 | IPI, FCP, ISSQN, COFINS | UF de destino sem a regra da UF efetiva (consumidor final presencial sem frete) — só ICMS, CFOP e IBS/CBS de produto aplicam | Aplicar a mesma UF efetiva em todas as buscas de produto (proposta; confirmar com o fiscal) |

### Conferências pendentes no banco (rodar com o MySQL ligado)
```sh
for t in regras_icms itens_regra_icms itens_regra_icms_uf regras_ipi_ii itens_regra_ipi_ii itens_regra_ipi_ii_uf \
         regras_issqn itens_regra_issqn cidades_regra_issqn regras_cofins itens_regra_cofins itens_regra_cofins_uf \
         regras_contribprev itens_regra_contribprev regras_fcp itens_regra_fcp regras_cfop itens_regra_cfop \
         regras_ativ cli_ativ cad_prod cad_serv; do
  docker exec mysql56 sh -c "MYSQL_PWD=\$MYSQL_ROOT_PASSWORD mysql -uroot -e 'SHOW CREATE TABLE engepad_publico.$t\G'"; done
for t in regra_ibscbs itens_regra_ibscbs itens_regra_ibscbs_uf atividades_regra_ibscbs aliquota_simples_nacional \
         aliquota_icms_fixa uf_destino_difal_base_dupla transacoes for_prod parametros; do
  docker exec mysql56 sh -c "MYSQL_PWD=\$MYSQL_ROOT_PASSWORD mysql -uroot -e 'SHOW CREATE TABLE engepad_principal.$t\G'"; done
```
E medir: regras com `APLIC_*='N'`; regras de IBS/CBS sem linha em `itens_regra_ibscbs_uf` e com `UF_DESTINATARIO <> '*'`; regras de ISS com `SUBAPLIC_SERV='G'`; transações sem `CFOP01..08`; regras de Contrib. Prev. com `DATA_TERMINO` nula; tipo de `COD_ITEM`/`ITEM_ID` (inteiro × CEST).

### Conferência no banco (engepad, 10/11/2026, feita depois com o MySQL ligado)
- Todas as tabelas citadas existem. `regras_fcp` existe nos **dois** bancos (`engepad_publico` e `engepad_principal`), ambas vazias na engepad: conferir no fonte qual delas a `RegraFCP` lê (conexão da query) antes de codificar.
- `itens_regra_ibscbs_uf`: colunas `REGRA_IBSCBS_ID`, `ITEM_ID`, `ID`, `UF_DEST` (padrão `'*'`) — confirma o defeito do `UF_DESTINATARIO`. Das 3 regras de IBS/CBS, 1 não tem linha de UF.
- Valores "N" nos campos de aplicação: `regras_cfop.APLIC_SERV` 255 de 262, `regras_cfop.APLIC_PROD` 1; `regras_cofins.APLIC_SERV` 5 de 13; `regra_ibscbs.APLICACAO_PRODUTO` 1 de 3; nenhum em ICMS, IPI/II e ISS.
- **Significado do "N" nas telas do desktop** (CadRegraCofins.dfm, CadRegraCFOP.dfm): "NÃO APLICÁVEL: DESCONSIDERADA NA TRIBUTAÇÃO DE PRODUTOS/SERVIÇOS" — distinto de "GERAL: APLICÁVEL A TODAS..." e de "ESPECÍFICA". Ou seja, o "N" quer dizer que a regra **não vale** naquela dimensão; o desktop, ao não casar o "N", está coerente com o rótulo. A decisão 12 ("N" = geral) inverteria isso (ex.: as 255 regras de CFOP passariam a valer para serviços) — **reconfirmar com o usuário antes de codificar.**
- `regras_issqn.SUBAPLIC_SERV`: 1 regra, valor `S` (nenhuma com `G`). Transações: 88, todas com ao menos um CFOP. `regras_contribprev`: vazia na engepad.
- TIPO dos itens: `itens_regra_icms` só `T` (40); `itens_regra_ipi_ii` `P`=3, `T`=24; `itens_regra_ibscbs` `T`=10, `I`=1; `itens_regra_fcp` vazia; `itens_regra_cofins` não tem coluna `TIPO` (o tipo é por outra coluna — ver a seção do COFINS).

## Conferência da regra de ICMS no Node

Feita em 10/11/2026 na engepad local (só leitura), com `services/fiscal/tributacao/regras/icms.js`: notas de produto próprias autorizadas (receita do `05_cabecalho_gravacao_testes.md` §3.2, sem exigir `mvto_tributos`), até 2 itens `TIPO = 'F'` por nota; cabeçalho por `contexto.carregarCabecalho` (empresa = `cad_nf.FILIAL`, cliente/fornecedor da nota, transação = `cad_nf.TRANSACAO`, consumidor final = `PARA_CONSUMO`, presença e frete convertidos para os códigos da NF-e); `buscarDevolucao` quando `usaRegraDevolucao(ctx)`, senão `buscar`; data = `DATA_EMISSAO`. Comparado com `mvto_produtos.REGRA_ICMS`, `CST` e `ALIQ_ICMS`.

| Amostra | Itens | Regra automática gravada (`REGRA_ICMS > 0`) | Mesma regra | Mesma regra, CST e alíquota | Sem regra gravada (`REGRA_ICMS = 0`) |
|---|---|---|---|---|---|
| 1 — 260 notas sorteadas (03/2022 a 10/2026) | 379 | 171 | 8 | 8 | 208: Node também sem regra em 180; regra 6 em 28 |
| 2 — 200 notas depois da última alteração de regra (07/05/2025 a 10/2026) | 299 | 12 | 12 | 3 (alíquota igual nos 12) | 287: Node também sem regra em 261; regra 6 em 26 |

Por que diferem:
- **Cadastro mudou depois da nota** (162 dos 163 itens com regra diferente na amostra 1, todos explicados pela data): a regra 2 passou a ser só da empresa 3 em 06/05/2025 (`DATA_REGRA`) — os 112 itens com regra 2 são de notas de 08/2022 a 03/05/2025; a regra 1 foi alterada em 19/06/2024 (itens de transação) — os 50 itens com regra 1 nas transações 34 e 12 são de notas até 12/12/2023; a regra 4 é de 19/10/2022 — os 7 itens da transação 18 gravados sem regra (Node: regra 4) são de notas de 05/2022 a 03/10/2022. A tabela `log_alteracao` não tem nada das regras de ICMS (alterações feitas no desktop), então a prova é o `DATA_REGRA`.
- **Itens copiados de outra nota** (1 item): devolução de compra (nota 31947, `NF_DEVOLVIDA` 31943) gravada com a regra 11 da compra original — o desktop só refaz a regra quando ela é automática; o Node aplica a regra do cadastro (decisão "regra do item: sempre a do cadastro").
- **CST editado na tela com a regra automática mantida** (9 itens da amostra 2): regra 6 (tratamento 51) ou 1 (50) gravada com CST 041. Alíquota igual (0).
- **Regra 0 com CST digitado/copiado** (488 itens nas duas amostras): o desktop não recalcula o item que já chega com CST e sem regra (`NF.pas` l. 6909: só refaz se a regra > 0 ou o CST está vazio). Na transação 13 (retorno de comodato, empresa 1) o CST vem da nota de origem (041, 090, 0400, 241...) e o Node escolhe a regra 6 (051 diferimento, específica da transação 13) — 54 itens. Nas transações 34, 12, 20, 21, 31, 58, 67 (simples remessa e afins) **não há regra que case** e o CST (041/050/090) foi digitado: no SAX Web, sem regra forçada, esses itens sairiam sem CST.
- Nenhuma divergência veio das correções (TIPO dos itens, FILIAL do item de transação, mês do Simples, devolução): a engepad só tem itens "T", nenhuma regra com `USAR_REGRA_MESAL = 1` e nenhuma regra de tipo "D". Exemplo de efeito possível da correção da FILIAL: a regra 6 tem o item de transação 17 da empresa 2, mas o código 13 da empresa 2 (aquisição de serviços) não casa mais com ela, como casaria no desktop.

Cobertura que falta (engepad): nenhuma nota com ICMS tributado escolhido por regra (todas as alíquotas da conferência são 0; as regras 7 e 10, de 12 %, são da empresa 3, sem notas na amostra), nenhuma com ST, DIFAL, pauta, Simples mensal, CNAE ou "inverter". Conferir no ambiente demo (decisão de testes).

Para decisão:
1. Operações sem regra no cadastro (simples remessa, remessa e retorno para industrialização etc.) hoje dependem do CST digitado: cadastrar regras para essas transações na engepad (e nos clientes) ou o SAX Web aceitar o CST informado quando não há regra?
2. Itens copiados da nota de origem (devolução e retorno): manter a regra/CST da nota referenciada, como o desktop, ou sempre a do cadastro (como está no Node)?

## Conferência das regras de IPI, FCP e CFOP no Node (engepad, 10/11/2026)

Código: `services/fiscal/tributacao/regras/{ipi,fcp,cfop}.js` (ordem do desktop em `regras/ordenacao.js`); testes sem banco em `test/fiscal/regras_ipi_fcp_cfop.test.js`.
Amostra: 313 itens de 110 notas de produto próprias autorizadas (receita do levantamento 05, seção 3.2), em rodízio por tipo de transação — outras saídas 117, outras entradas 67, vendas 56, devoluções de compra 28, compras 18, importações (EX) 24, outras com EX 3. Cabeçalho por `contexto.carregarCabecalho` (presença e frete da nota convertidos para os códigos da NF-e); ST do item = `VALOR_SUBST > 0` ou CST 60/500. Comparado com `mvto_produtos` (`REGRA_IPI`, `CST_IPI`, `ALIQ_VAL_IPI`, `REGRA_FCP`, `CFOP`).

| Regra | Igual ao gravado | Diferente | Observação |
|---|---|---|---|
| IPI (regra + CST + alíquota) | 202 (65 %) | 111 | regra igual em 237 (76 %); nenhuma diferença é de ordem/prioridade (ver abaixo) |
| FCP | 313 (100 %) | 0 | a engepad não tem regra de FCP (`publico.regras_fcp` vazia): só confirma o "sem regra"; testar no demo |
| CFOP | 257 (82 %) | 56 | todas as diferenças são CFOP de outra regra **da mesma transação** (escolha do usuário na tela) |

**Diferenças do IPI (111), por causa:**
- 36 — devolução / nota referenciada: devolução de compra (transação 3, 28 itens) e outras entradas da filial 2 com `NF_DEVOLVIDA` (transação 64, 8): o desktop **copia a regra e o CST do item da nota original** (35 itens com a mesma regra 9 da nota devolvida); o Node buscou a regra pelo cadastro (nenhuma regra de saída casa → 0). **Decisão necessária**: na devolução, usar a regra/CST/alíquota do item da nota original (como o desktop) em vez da busca.
- 22 — regra 0 gravada com CST/alíquota digitados (importação, transação 45, IPI 9,75 %; compras, transação 8, 3,25 %/6,5 %): imposto editado na tela; o Node escolhe a regra do cadastro (decisão "regra sempre a do cadastro"). Divergência esperada.
- 21 — mesma regra (9), CST diferente (gravado 00/49/53, hoje 02): a regra 9 foi alterada em 01/07/2025 (cadastro atual × da época) ou CST editado. Divergência esperada.
- 18 — outras entradas (transações 32, 39, 43, 46) com regra 0 e CST vazio no gravado; o Node acha a regra 14 (entrada geral da filial 1, CST 49). Notas de 2024/2025 em sua maioria (a regra 14 é de 07/2025); o CST vazio indica IPI não calculado na época. A confirmar com uma nota nova dessas transações.
- 12 — regra 1 com CST 03 gravada em outras entradas (transações 39 e 52); hoje a regra 1 é de saída com CST 53 → cadastro mudou. Divergência esperada.
- 2 — outras saídas (transação 13): gravado regra 0/14, Node regra 2; CST igual (99).

**Diferenças do CFOP (56):** transações de compra/entrada/devolução com várias regras candidatas (ex.: transação 8 = 101, 118, 128, 406, 407, 551, 556, 930; transação 39 = 909, 913, 916, 949). Pela ordem do desktop vence a mais específica e, no empate, o menor CFOP (o Node escolhe 1.118 na transação 8 porque a regra 7 tem ST "N"; 1.949 na 39 porque a regra 114 também vale para serviços — `APLIC_SERV` 'G' vem antes do 'N' na ordem do desktop). O gravado (1.551, 3.101, 3.556, 1.909...) é sempre uma das regras da própria transação: o usuário trocou o CFOP na tela. Nenhuma diferença de montagem (1º dígito por sentido e UF) nem de UF efetiva. CFOP vazio: 0.

**Diferenças do desktop aplicadas (sem efeito na amostra):** item de transação da regra de IPI filtrado por `FILIAL IN (0, empresa)`; FCP com `TIPO = 'P'` nos itens (decisão 11) e `ATIVIDADE_EMPRESA` no fim da ordem; CFOP com `SUFR_DEST` no fim da ordem, transação inexistente ou sem CFOP → CFOP vazio sem erro; desempate final pelo código da regra (no desktop fica a cargo do MySQL). Mantido como o desktop: IPI com a UF do destinatário (sem UF efetiva) e `APLIC_TRANS = 'N'` só sem transação; CFOP com a UF efetiva e "N" em `APLIC_PROD`/`APLIC_SERV` = não se aplica (decisão 12); a busca do FCP só quando o item tem ICMS ou ST fica com o chamador.

## Conferência da regra de IBS/CBS no Node

`services/fiscal/tributacao/regras/ibscbs.js` (`buscar(ctx, { produto } | { servico })`) × `mvto_produtos_ibscbs` / `mvto_servico_ibscbs` da engepad (10/11/2026, só leitura; cabeçalho por `contexto.carregarCabecalho` com a presença e o frete convertidos da nota; cadastro de hoje).

Estrutura conferida (`SHOW CREATE TABLE`): `itens_regra_ibscbs.TIPO` é `enum('C','L','P','T','U','F','S','I','B')` — **sem `G` (grupo) nem `N` (CEST)**, que o cadastro grava (`uFrmCadastroRegraIBSCBS.pas:3716-3775`): sem modo estrito o MySQL guarda `''`. O Node aceita `G`/`N` ou `''` nesses ramos (a regra só tem uma subaplicação). `APLICACAO_SERVICO` é `enum('N','G','C')`: o modo da lista de serviços é `C` ("condicional"), não `E`; `SUBAPLICACAO_SERVICO` nunca é gravado pela tela (fica `S`) — o tipo vem de cada item (`S` serviço = `cad_serv.CODIGO`, `I` = `lista_servicos.CODIGO`, `B` = `lista_servicos_nbs.ID`). O CEST do item é o número do CEST (`StrToInt`), não `cad_cest.CODIGO`. `cad_serv` tem `CODIGO_LISTA_SERVICO` (vazio nos 77 serviços da engepad) e **não tem NBS**: o NBS só existe no cabeçalho (`cad_nf/cad_orca.ITEM_SERVICO_NBS`). Regras: 1 (bonificação, transações 20/70, `REGIME_EMITENTE = 'S'`, sem linha de UF), 4 (remessas, 8 transações, UF `*`) e 5 (prestação de serviços, `APLICACAO_PRODUTO = 'N'`, serviço geral, UF `*`).

**Produtos** (659 notas próprias autorizadas, 2.399 itens):

| Gravado → Node | Itens | Explicação |
|---|---|---|
| igual (0 → 0: 155; 4 → 4: 643) | 798 | — |
| 0 → 4 (transações 22, 48, 66, 76, 117) | 1.564 | Todas emitidas até 28/07/2026; a partir do recadastro da regra 4 (28/07/2026) o desktop passou a gravar 4. Coerente com o defeito da UF (decisão 9): enquanto a regra não tinha linha em `itens_regra_ibscbs_uf` o desktop não a encontrava; no Node a regra sem UF vale para todas. |
| 5 → 0 (transações 95, 125, 126) e 5 → 4 (66) | 37 | Notas até 07/08/2026; a regra 5 foi recadastrada em 01/09/2026 com `APLICACAO_PRODUTO = 'N'` (não se aplica a produtos, decisão 12) — notas posteriores do desktop também gravam 0. Na 66, a transação específica da regra 4 tem prioridade. Cadastro mudou, não é defeito. |
| (dentro dos 0 → 0) transação 70, regra 1 | 1 | A regra 1 exige emitente do Simples (`REGIME_EMITENTE = 'S'`); as empresas são regime normal. |

Alíquotas, CST e classificação da regra 4 (410 / 410999 / 0) iguais nos 643 itens com a mesma regra.

**Serviços** (1.978 notas com `mvto_servico_ibscbs`, quase todas NFS-e com `SITUACAO_NFE = 'N'`; 2.215 itens com serviço existente):

| Gravado → Node | Itens | Explicação |
|---|---|---|
| 5 → 5 com as mesmas alíquotas (0 / 0,10 / 0,90) | 87 | Notas desde 01/09/2026. |
| 5 → 5 com IBS estadual 0,10 e municipal 0 gravados | 130 | Notas até 13/05/2026: as alíquotas da regra foram trocadas no recadastro de 01/09/2026 (hoje estadual 0 e municipal 0,10). Cadastro mudou. |
| 0 → 5 na transação 77 (venda de produtos e serviços, NF-e conjugada) | 507 | O desktop só calcula o IBS/CBS de serviço na NFS-e e grava 0 na nota conjugada (D24); decisão 10: o Node calcula em qualquer documento. |
| 0 → 5 nas transações 6/16 e 0 → 4 na 119 | 18 | Notas de janeiro e março de 2026 (antes do primeiro uso da regra pelo desktop, 26/01/2026): regra ainda sem linha de UF ou cadastro diferente. |
| 0 → 0 (compras e outras entradas: transações 21, 129, 84, 69...) | 1.473 | Nenhuma regra de IBS/CBS para compra. |

Itens de serviço: a conferência passou o item da lista do cabeçalho (`cad_nf.ITEM_SERVICO`) e o NBS (`ITEM_SERVICO_NBS`), como fará o chamador enquanto o cadastro do serviço não tiver esses campos; nenhuma regra da engepad usa a lista de serviços (a regra 5 é geral; o item `I 174` dela não é lido).

**Decisões pendentes**:
1. NBS e item da lista "do próprio serviço" (decisão 10): `cad_serv` não tem NBS e o `CODIGO_LISTA_SERVICO` está vazio. Hoje o Node usa o do cadastro e, sem ele, o do cabeçalho do documento (item da lista e NBS). Criar as colunas no cadastro do serviço (desktop + web) ou manter o do cabeçalho?
2. `ENUM` de `itens_regra_ibscbs.TIPO` sem `G` e `N`: script para incluir os dois valores e corrigir os `''` gravados (equipe do desktop; o Node já aceita os dois jeitos).
3. Ramo invertido sem filtro de consumidor final (defeito 19 / D23): mantido como o desktop até a equipe confirmar.
4. Serviço com regra de produto: o Node não aplica a serviço regra com `APLICACAO_PRODUTO` `E` ou `C`; a `G` vale para produto e serviço (como as regras 1 e 4).
5. Atividade (CNAE): o Node usa os CNAEs do cliente em qualquer sentido; o desktop só na saída (e com o código do fornecedor na devolução de compra).

## Conferência das regras de PIS/COFINS, ISS e contribuição previdenciária no Node

Engepad local (10/11/2026, só leitura), `regras/cofins.js`, `regras/issqn.js` e `regras/contribuicao_previdenciaria.js` com o cabeçalho de `contexto.carregarCabecalho` (presença e frete da nota convertidos para os códigos da NF-e; consumidor final = `cad_nf.PARA_CONSUMO`). Itens de produto de notas próprias autorizadas (filtro da seção 3.2 do levantamento 05, amostra `ORDER BY RAND(7)`); regra de CFOP do item = a regra da lista da transação (`CFOP01..08`) com o mesmo CFOP e `ENT_SAI` (todas as notas tiveram uma só). Comparados: `REGRA_COFINS`, `ALIQ_PIS`, `ALIQ_COFINS`, `CST_PIS`, `CST_COFINS` (e `ALIQ_CSLL`, `REGRA_ISS`, `ALIQ_ISS` nos serviços).

| Amostra | Itens | Iguais | Diferentes |
|---|---|---|---|
| Produtos (300) | 300 | 287 (95,7 %) | 13 |
| Produtos (3.000) | 3.000 | 2.731 (91,0 %) | 269 |
| Serviços (todos os de notas autorizadas) | 59 | 31 | 28 |

Diferenças de produto (3.000), todas explicadas pelo cadastro ou pela tela, nenhuma pela busca:
- **Gravado sem regra (`REGRA_COFINS = 0`) com o CST digitado ou copiado** (99, 49, 08, 07, 70, 98, 04…) — cerca de 180, nas transações 34, 13, 60 e 12 (as de 13 e 60 são retornos que referenciam outra nota): o desktop copia a regra da nota referenciada (`regraCofinsDevolucao`, NF.pas ~7005) ou o usuário trocou o CST. O Node escolhe a regra do cadastro (4 = CST 99) — decisão "sempre a regra do cadastro"; a cópia da nota referenciada fica para o cálculo da devolução.
- **Devoluções de venda (transação 3)** gravadas com as regras 12, 9 e 19 da nota original — 28; o Node não acha regra para a transação 3 (nenhuma regra lista essa transação). Mesmo caso acima.
- **Regras que não existem mais** (5, 7, 9) ou **alíquotas da regra alteradas** (regra 10 gravada com 0,65/3,00; hoje 1,65/7,60) — cerca de 50: cadastro mudou depois da nota.
- O restante (cerca de 10): regra 4 gravada com CST 98 (trocado à mão) e notas de entrada/retorno com a regra da nota referenciada.

Serviços: 16 COFINS gravados com regra 0 e CST 99, mas com as alíquotas da regra 10 (1,65/7,60) — o Node devolve a regra 10 com CST 01 (o valor mínimo de retenção da regra é 0, então não é o D5; provável gravação por outra rotina — conferir com a equipe do desktop); 11 ISS gravados com regra 0, 3 % e retido "S" (responsável trocado à mão na tela, D9) — o Node devolve a regra 1 sem retenção; 1 ISS de nota de entrada (O/E) gravado com a regra 1 (o desktop passa sempre "V", D11) — o Node usa o tipo real e não acha regra (a regra 1 é só de venda).

Contribuição previdenciária: `regras_contribprev` vazia na engepad e a função não é chamada por nenhuma tela do desktop — só os testes sem banco. Padronizados: nenhum item de nota com `PADRONIZADO > 0` na engepad (caminho só nos testes).

Achados para a equipe do desktop / decisões:
- **Item de transação da regra de COFINS sem filial**: `itens_regra_cofins` (`PROD_SERV = 'T'`) tem `FILIAL`, que o desktop não filtra. Na engepad, **245 itens** da filial 1, transação 12 (entrada de bem em comodato, O/E — notas de terceiros) receberam a regra 4 ("Outras saídas", CST 99) pelo item da transação 12 da **filial 2** (simples remessa). O Node filtra `FILIAL IN (0, filial)`; nenhum item da amostra de notas próprias muda.
- **Padronizado**: o Node aplica os filtros de CFOP e de transação também ao item padronizado (o desktop não aplicava, e uma regra específica de uma transação valia para todas) — confirmar com o fiscal.
- **Ordem só pela família do item**: no produto o Node ignora `PRIOR_SERV`/`SUBPRIOR_SERV` (e o inverso no serviço); nenhuma diferença na amostra. "N" em `APLIC_*` continua "não se aplica" (decisão 12).
- **ISS**: `APLICACAO_CIDADE` é `ENUM('GERAL','ESPECIFICA')`, e o MySQL ordena ENUM pela posição — o `Desc` do desktop já punha a cidade específica antes da geral (o item 8 da tabela de defeitos está errado nesse ponto). Regime de serviço da empresa vazio: o Node usa o regime da empresa (`REGIME_EMIT` não aceita "*" e o desktop não achava regra). Sem regras de ISS por grupo nem por filial na engepad (1 regra, geral).
- A lista de UFs da regra de COFINS continua obrigatória (regra sem linha em `itens_regra_cofins_uf` não vale, como no desktop; as 13 regras têm "*"). UF efetiva (item 22) não aplicada: confirmar com o fiscal.
