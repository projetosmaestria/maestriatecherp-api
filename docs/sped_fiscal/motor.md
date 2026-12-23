# SPED Fiscal: motor na API (etapa 2)

Levantamento do gerador do desktop registro a registro em `levantamento_gerador_desktop.md` (fluxo, registros com as
linhas do `.pas`, regras por UF, 32 defeitos e lacunas). Decisões aprovadas em 12/12/2026, todas como recomendadas.

## Decisões

1. **Escopo**: blocos 0, B, C (C100, C101, C110, C113, C120, C170, C176 básico, C190, C191, C195, C197, C500, C590, C591),
   D (D100, D190, D500, D590), E (E100–E116, E200–E250, E300–E316, E500–E520), H, 1 (1001, 1010, 1700, 1710,
   1900–1926) e 9. G, K, 1400, 1601, C180–C186 e os ajustes especiais de SC (TTD 478), RS (importação/antecipação) e
   PR (1.603) ficam para a etapa 4.
2. **Leiaute por versão em tabela** (`sped_leiaute`): registro, ordem, campo, tipo, tamanho, decimais,
   obrigatoriedade, versão inicial e final. A versão é escolhida pela **data inicial do período** (vigência), não pelo
   ano.
3. **Em memória, sem efeitos colaterais**: o motor lê o espelho fiscal e os cadastros; não grava `spdf*`,
   `mvto_produtos_espelho`, `reg205`, `inventarios`, `k200` nem `GEROU_SPED`.
4. **Geração guardada** em `sped_geracao` (empresa, período, finalidade, perfil, versão, opções, usuário, data,
   arquivo fora da pasta pública, SHA-256, totais por registro, situação). O `cad_sped` do desktop não é alterado.
5. **Teste dourado**: TXT de jul–set/2026 (filiais 1 e 2 da engepad) pedidos ao cliente/contador, comparados registro a
   registro com normalização; enquanto não chegam, as `spdf*` de jul–set/2026 servem de referência intermediária
   (C100, C170, C190, 0150). O arquivo da web é validado no PVA.
6. **Defeitos do desktop corrigidos no motor** (itens 1–23 do levantamento), com a lista de divergências aceitas
   (registro, campo e motivo) no teste dourado.
7. **Validação prévia** com bloqueios e avisos: período não sincronizado no espelho, participante sem cidade IBGE ou
   documento, CFOP × entrada/saída, CST × regime, nota sem itens, total da nota × soma dos C190, chave inválida,
   inutilização fora do período, unidade C170 × 0200 × 0220, produto sem NCM, modelo 01 que seria omitido, CT-e sem
   participante.
8. **Ajustes por UF numa tabela** (código do ajuste, registro de destino, base, percentual, CFOP, vigência) — a tabela
   entra na etapa 4 com os casos de SC, RS e PR.
9. **Obrigações a recolher** (E116, E250, E316, 1926): código de receita e regra de vencimento (dia do mês seguinte)
   por empresa, nos parâmetros da empresa.
10. **Finalidade "Substituto"** só quando já existe a original do período; as duas ficam guardadas.
11. `sped_fiscal_creditos` e `sped_ajuste_beneficio` continuam como regras, aplicadas em memória; tela de cadastro no
    SAX Web (etapa 3).
12. **IBS/CBS no VL_DOC** conforme o leiaute 021, coberto por notas de 2027 no demo.
13. **Geração em segundo plano** com aviso no sino; arquivo guardado sem prazo; uma geração por empresa e período de
    cada vez.
14. **Nova "Original" bloqueada** quando o período já tem uma transmitida; o histórico não é apagado.
15. **Bloco H**: H010 dos itens do inventário na unidade do 0200; H020 só para MOT_INV 02–05; inventário de 31/12 na
    EFD de fevereiro com DT_INV 31/12.

## Partes

| Parte | Conteúdo |
|---|---|
| 2a | Tabelas `sped_leiaute` (020 e 021) e `sped_geracao`; escritor (formatação, contagem, bloco 9); bloco 0 e B |
| 2b | Blocos C e D |
| 2c | Blocos E, H e 1; validação prévia; parâmetros das obrigações; geração em segundo plano; teste dourado |

Pontos a conferir no Guia Prático 3.2.x antes de codificar cada parte: códigos de ajuste do E110/1900, E200 da UF do
informante, E310/E316 (DIFAL/FCP origem × destino), obrigatoriedade do C191 e do 1601 em 2027.

## Parte 2a (12/12/2026)

Arquivos: `services/sped_fiscal/` (`leiaute.js`, `leiaute/registros.json`, `formatar.js`, `escritor.js`,
`referencias.js`, `bloco0.js`, `motor.js`, `geracao.js`), `scripts/sped_leiaute_sql.js`,
`scripts_banco/script_sped_leiaute.sql` (gerado) e `scripts_banco/script_sped_geracao.sql`; testes em
`test/sped_fiscal/`. Nada tem rota ainda: a tela, a gravação em `sped_geracao` e o arquivo em disco entram na 2c.

### Leiaute

- **Semente**: `services/sped_fiscal/leiaute/registros.json` (93 registros do escopo da decisão 1, 703 campos; 110 e 820 com o bloco G, o C112, o C191, o bloco K, o 1100, o 1105 e o 1400), extraída
  do texto do **Guia Prático 3.2.4** (30/07/2026), com correções manuais onde o PDF quebra nomes ou tabelas, e
  conferida campo a campo com a ordem do **ACBrSPEDFiscal** (SVN trunk2, rev. 49725: mesma ordem em todos os
  registros, só nomes internos diferentes). O script SQL é gerado dela (`node scripts/sped_leiaute_sql.js`;
  `--conferir` falha se o SQL estiver defasado, e um teste confere o mesmo). O motor lê o leiaute do banco
  (`leiaute.carregar`/`doPeriodo`); a semente serve aos testes e a `conferirBanco()`.
- **Versão pela data inicial**: `sped_leiaute_versao` com 020 (01/01/2026 a 31/12/2026) e 021 (desde 01/01/2027).
- **Diferenças 020 × 021 no escopo** (Guia 3.2.4, subseção 16, e NT 2026.001; ACBr `COD_VER >= vlVersao120`): campo
  novo `IND_BENEFICIO` (N, 1) no **C197** (campo 09, OC), **E111** (05, O), **E220** (05, O) e **1921** (05, O).
  Fora do escopo, o 021 também inclui o campo no C597, D197 e D737. Os demais atributos foram considerados iguais nas
  duas versões, porque o Guia só lista inclusões [suposição: nenhuma alteração de tamanho/obrigatoriedade sem
  menção]. Campo de outra versão (ex.: `IND_BENEFICIO` num arquivo 020) é ignorado pelo escritor.
- **Divergência Guia × NT**: E312 `IND_PROC` — Guia N 001*, NT C 001*; mantido o Guia.

### Escritor

`|REG|campo|...|`, Latin-1 e CRLF; texto sem `|`, sem caracteres de controle e sem espaços nas pontas; números com
vírgula e as casas do leiaute (negativo é erro); datas ddmmaaaa; tamanho exato (asterisco) ou máximo (C sem tamanho
= 255); obrigatórios por entrada/saída (IND_OPER do registro ou do pai); hierarquia pelo registro pai. Gera sozinho
x001 (IND_MOV, ou IND_DAD no B001: 0 com dados, 1 sem), x990 (o 0990 conta o 0000), os blocos que ninguém preencheu e
o bloco 9 (9900 de todos os registros, inclusive 9900, 9990 e 9999; 9990 conta 9001 + 9900 + 9990 + 9999). Os erros
voltam numa lista (linha, registro, campo), sem interromper.

### Bloco 0 e B

Referências: o bloco 0 leva só o que os demais blocos citam. `referencias.Referencias` é a interface dos blocos C e D
(2b): `participante('C123')`, `item('P10', 'UN')`, `natureza(5)`, `informacaoComplementar`, `observacao`. Na 2a,
`coletarDoEspelho()` lê do espelho do período com as regras do desktop (`GerarArquivosNoBanco`): exclui modelo fora do
SPED, NFC-e de entrada, 06/28/29/21/22 de saída, modelo 01 sem a opção de notas de serviço (vira motivo no resumo:
defeito 20), nota sem CFOP, 1.405/2.405, 1.933/2.933 fora do 55, 1.353/2.353 no 55 e nota própria não transmitida
(SITUACAO_NFE N); participantes das notas exceto canceladas/denegadas e modelo 65; itens só das notas com C170 (entradas
de terceiros, sem as avulsas — série 890–899 lida da chave, como o desktop — e sem entrada própria no modelo 55, salvo
participante do exterior); unidade do item = a do cadastro pelo `ITEM_UNID` (a `UNIDADE` gravada no espelho é a do
XML do fornecedor).

| Registro | Regra (diferenças em relação ao desktop em negrito) |
|---|---|
| 0000 | Versão pela data inicial; perfil da opção ou `empresas.SPED_PERFIL_EMPRESA`; IND_ATIV 0 só com a opção de apuração do IPI |
| 0002 | Só com IND_ATIV 0; classificação da opção (padrão 00, com aviso) |
| 0005, 0100 | `empresas` (contador nas colunas `*_CON`, que a opção `contador` pode substituir); telefone com DDD, até 11 algarismos; CRC só letras e números [suposição: o PVA aceita o CRC sem pontuação] |
| 0150 | `cad_clie`/`cad_forn`; **CNPJ alfanumérico mantido** (só número recebe zeros à esquerda), DV conferido com aviso; IE "ISENTO"/0 vazia; exterior sem CNPJ/CPF/IE/município; SUFRAMA com 9 algarismos; país padrão 1058 |
| 0175 | Não gerado: não há histórico confiável das alterações do participante (lacuna; o PVA não exige) |
| 0190 | Unidades do 0200 e do 0220, com a descrição de `cad_unid` |
| 0200 | **UNID_INV = unidade base** (fator 1, mesma regra do estoque); TIPO_ITEM pelo mapa do desktop (`cad_prod.TIPO`); **COD_BARRA = GTIN válido da unidade base** (o desktop mandava o número do fabricante); **ALIQ_ICMS vazio** (defeito 16: 0, ou 17 no RS); CEST do produto ou, **só se o NCM tiver um CEST**, o de `cad_cest`; serviço com TIPO_ITEM 09, unidade UN [suposição: o desktop usa UND/UNID] e COD_LST da lista do serviço |
| 0205 | `sped_efd.reg205` do item com fim antes do fim do período e (fim no período ou ainda não informado), sem sobreposição; **não grava `ID_SPED`** (decisão 3) |
| 0220 | **Unidades usadas nos documentos diferentes da UNID_INV**, FAT_CONV = fator da unidade ÷ fator da base, **COD_BARRA = GTIN válido da unidade** (defeito 16: "GTIN-13" literal) |
| 0400 | Transações (NATUREZA) das notas com C170 |
| 0450, 0460 | Textos citados pelos blocos C e D (2b) |
| 0300, 0305 | Etapa 4 (bloco G) |
| 0500, 0600 | Parte 2c (conta do inventário no H010; defeito 16 do NIVEL do 0500) |
| B001/B990 | IND_DAD 1 (empresas fora do DF); empresa do DF fica como lacuna |

Defeito 22 (participantes de C113, E113 e C176 fora do 0150): resolvido pela interface — todo registro que cita um
participante chama `ref.participante()` antes de o bloco 0 ser montado.

### Conferência com o desktop (engepad, só leitura, 12/12/2026)

Arquivo parcial (`motor.gerarParcial`) comparado com `spdf0150` e com os itens distintos de `spdfc170` (que formam o
0200 do desktop):

| Filial / mês | 0150 web × desktop | 0200 web × itens do C170 |
|---|---|---|
| 1 / jul | 181 × 181 | 334 × 334 |
| 1 / ago | 170 × 170 | 494 × 494 |
| 1 / set | 185 × 185 | 481 × 481 |
| 2 / jul | 5 × 5 | 3 × 3 |
| 2 / ago | 6 × 6 | 3 × 3 |

Os mesmos códigos nos dois lados. Diferenças de conteúdo no 0150: F726 (IE, endereço) e F2972/F2976 (endereço vazio no
desktop), porque a `spdf0150` é a foto do dia da geração e o cadastro mudou depois [suposição: não há data de
alteração para confirmar]. Filial 2 em set/2026 não foi comparada: as notas do `spdfc100` não estão no espelho.

## Parte 2b (12/12/2026)

Arquivos novos: `services/sped_fiscal/espelho.js` (leitura do período, só SELECT), `blocoC.js` e `blocoD.js` (montagem em
memória); `motor.js` passa a gerar 0, B, C, D, os blocos E, G, H, K e 1 vazios e o 9, montando C e D antes do bloco 0
(o coletor de referências recebe participantes, itens com a unidade do documento, naturezas, 0450 e 0460). A leitura
direta do espelho da parte 2a (`referencias.coletarDoEspelho`) saiu. Testes em `test/sped_fiscal/blocos_cd.test.js`.

### Opções da geração (padrões em `blocoC.OPCOES_PADRAO`)

| Opção | Padrão | O que faz |
|---|---|---|
| `regimeST` | não | ICMS de 1.403/2.403 sem base e imposto (regime de ST do PR) |
| `gerarC176` | sim | C176 (e E111 no PR e em SC) da apuração fechada no SAX Web, com `ressarcimento_st_saxweb = 'S'` (`ressarcimento_st.md`); senão, C176 de `sped_efd.recuperacao_mvto`, preenchida pelo desktop |
| `gerarC101` | sim | C101 na saída interestadual (CFOP 6) para consumidor final não contribuinte com DIFAL/FCP |
| `gerarC120` | não | C120 por DI/DUIMP (`di_fatur`) nas entradas com CFOP 3 |
| `documentosReferenciados` | não | C110 (0450 `DOCREF`) + C113 das notas de `fatur_refer` (o desktop só gerava em SC/RS) |
| `notasServico` | não | modelo 01 e CFOP 1.933/2.933 fora do 55 (sem a opção, ficam fora e contam no resumo) |
| `creditoPresumido` | não | C195 (0460 `CREDPR`) + C197 do crédito presumido gravado no item (código de 10 caracteres) |
| `denegadas` | não | C100 com código 04 só em período anterior a 2023 |
| `informarPisCofins` | sim | PIS/COFINS no C100/C170/C120/C500/D500 (quem entrega a EFD-Contribuições pode desligar) |
| `apuracaoIpi` | não | contribuinte do IPI: IPI creditado, CST_IPI e IND_APUR no C170 |
| `perfil`, `finalidade`, `clasEstabInd`, `contador` | — | bloco 0, como na 2a |

Não há opção para canceladas e inutilizadas: canceladas próprias são sempre escrituradas (Guia, exceção 1) e
inutilizadas nunca (código 05 descontinuado desde jan/2023 e informação dispensada desde 01/12/2021).

### Regras aplicadas

- **Notas do período**: as mesmas exclusões da 2a (`motivoExclusao`) + situação: cancelada própria → C100/C500/D100 só
  com os campos de identificação (sem participante e sem filhos); cancelada de terceiros fora; denegada fora (salvo a
  opção antes de 2023); transação tipo L → COD_SIT 06; série 890–899 (da chave, nas entradas de terceiros) → 08.
  Modelos: C100 (01, 1B, 04, 55, 65), C500 (06, 28, 29, 66, 76), D100 (07, 08, 8B, 09, 10, 11, 26, 27, 57, 63, 67) e
  D500 (21, 22). Itens repetidos no espelho (mesma nota e item) entram uma vez.
- **C100**: SER da chave nas entradas de terceiros 55/57, senão a do cadastro; DT_E_S = DATA_SAIDA_ENTRADA (o desktop
  usava o fim do mês nas saídas de outro mês); IND_FRT C 0, F 1, T 2, R 3, D 4, S 9 (o desktop mandava R e D como 9);
  IND_PGTO como o desktop (forma 1 à vista, 0/vazia outros, senão prazo médio da forma > 0 a prazo); VL_MERC, VL_DESC,
  VL_FRT, VL_SEG e VL_OUT_DA dos itens calculados; VL_BC_ICMS, VL_ICMS, ST e IPI = soma do C190; VL_DOC = soma dos
  VL_OPR (+ serviços quando não vão para o C190); NFC-e sem COD_PART, ST, IPI, PIS e COFINS. Nota sem itens no espelho:
  um C190 com os valores do cabeçalho e aviso.
- **Créditos nas entradas** (em memória, sem `AlterarMvtoEspelho`): crédito = flag do item no espelho (`CREDITAR_*`)
  **e** a regra de `sped_fiscal_creditos` (filial, transação, série, CFOP; sem regra = credita ICMS, ST e IPI). Sem
  crédito de ICMS: base, alíquota e imposto 0. ST (com FCP-ST) e IPI sem crédito: para VL_OUT_DA quando a regra manda
  para outras despesas, senão somados ao VL_ITEM (Guia, informação adicional 3). IPI só é creditado com `apuracaoIpi`.
  `SPED_SOMAR_ICMSST_AOPRODUTO` (regime normal, lucro real/presumido) soma a ST creditável ao item; `regimeST` zera o
  ICMS de 1.403/2.403; monofásico (x02, x15, x53, x61) como o desktop, antes da regra de crédito.
- **Saídas**: CST x30/x40/x41/x50/x60 sem base, alíquota e ICMS; ST só em x10/x30/x70.
- **C170**: entradas (menos própria do 55 sem participante do exterior, importação própria, avulsas, 65); nas saídas
  só os itens com C176. Unidade do documento = sigla da unidade do item (`ITEM_UNID`) e quantidade = QUANTIDADE ÷
  FATOR_QTDE (o espelho grava a quantidade na unidade base); o 0220 sai do bloco 0 com o fator do cadastro. Sem a
  unidade no cadastro: a do XML na quantidade gravada, com aviso. NUM_ITEM = item da nota; COD_ENQ vazio; CST_IPI só com
  `apuracaoIpi` (vazio do espelho = 49 na entrada, 99 na saída); PIS/COFINS com CST > 0.
- **CST do ICMS**: o espelho guarda 3 ou 4 caracteres; 4 = origem + CSOSN, convertido para origem + CST (101, 102,
  103, 300, 400, 900 → 90; 201, 202, 203, 500 → 60) [suposição: conversão usual; o Guia manda informar CST nas
  entradas de optantes do Simples]; 2 algarismos ganham o zero da origem; vazio = 090 com aviso.
- **C190**: por CST, CFOP e alíquota; VL_OPR = item + frete + seguro + outras + ST + FCP-ST + IPI − desconto, com os
  valores do documento (a regra de crédito não muda o VL_OPR); VL_RED_BC = base cheia − base do ICMS nos CST x20/x70,
  0 nos demais (defeito 1).
- **FCP (C191, 22/12/2026)**: nos documentos do C100, o FCP próprio soma no VL_ICMS e o FCP-ST no VL_ICMS_ST do C190 (Guia,
  campos 07 e 09) e, para os totais fecharem, do C170 e do C100. O C191 vem depois de cada C190 com FCP (modelos 55 e
  65), com os dois valores separados e só nos CST que o Guia aceita; é informativo e não conta no bloco E. Sem crédito
  do ICMS, o FCP também sai zerado. Nas notas próprias `VALOR_FCP` pode ser o FCP do destino ou de ST (o desktop só
  separa ao montar o XML): `fcpProprio()` segue as regras do XML e deixa fora a venda interestadual a consumidor final
  não contribuinte (vai no C101), CSOSN menos o 900, empresas de SC, AC, AP, CE e PA e o item com ST (com aviso). C590
  e bloco D não somam o FCP (o texto do Guia não pede). O FCP das saídas entra no E110 e no E210, e um aviso
  lembra do estorno (E111/E220) quando a UF o recolhe à parte.
- **C101** com a checagem de consumidor final e não contribuinte (defeito 18). **C110/C113** com o participante no
  coletor (defeito 22). **C120** com PIS/COFINS dos itens da DI (o desktop repetia os da nota em cada DI); COD_DOC_IMP 2
  quando o número tem "BR" (DUIMP) [suposição], senão 0. **C176** com COD_RESP_RET 1, COD_MOT_RES 1 (CFOP 6) ou 9, sem
  CHAVE_NFE_RET, e o participante da última entrada no coletor (defeito 19 e 22). **C195/C197** só com código de ajuste
  de 10 caracteres; IND_BENEFICIO (021) de `sped_ajuste_beneficio`, 0 sem cadastro ou sem a tabela.
- **C500/C590/C591**: só entradas (saídas 06/28/29 ficam fora, como no desktop); itens de produto, de serviço (CST do
  cabeçalho e crédito pela regra da nota; o desktop usava o ISS como ICMS) ou o cabeçalho; VL_FORN = VL_DOC + VL_DESC
  (VL_DOC = VL_FORN + VL_DA + VL_SERV_NT + VL_TERC − VL_DESC); 66: SER e CHV_DOCE da chave, FIN_DOCE 1; C591 só no 66,
  FCP próprio (CST x00 e x20) e de ST (x10) separados (defeito 3); COD_SIT real (defeito 17).
- **D100/D190**: notas de transporte do espelho com D190 dos itens ou do cabeçalho (CST de TRAT_TRIBUT, alíquota =
  ICMS ÷ base, regra de crédito da nota), SUB vazio, TP_CTE 0; CT-e emitidos (`cad_cte_espelho`) com o CST real
  (COD_CST), SUB vazio, TP_CTE do CT-e, municípios de início e fim, IND_FRT da modalidade e VL_RED_BC com redução
  (defeito 17); cancelado próprio só com a identificação, sem o laço do desktop (defeito 2). **D500/D590**: entradas 21/22,
  analítico dos itens ou do cabeçalho (sem dados na base de testes: conferido só nos testes). **D101** não está no
  leiaute carregado nem na decisão 1: etapa 4.
- **2027 (leiaute 021)**: VL_DOC do C100, C500, D100 e D500 soma IBS + CBS da nota (`mvto_produtos_ibscbs`,
  `mvto_servico_ibscbs`, `cte_ibscbs`: estadual + municipal + CBS); VL_OPR nunca leva IBS/CBS/IS. Em 2026 nada muda.
  O Imposto Seletivo ainda não tem coluna no banco.

### Divergências aceitas frente ao desktop

| Registro / campo | Web | Desktop | Motivo |
|---|---|---|---|
| C190/C590 VL_RED_BC | base cheia − base (x20/x70), 0 nos demais | VL_OPR quando não há redução | defeito 1; Guia |
| C170/C190 ALIQ_ICMS na entrada sem crédito | 0 | alíquota da nota | Guia: alíquota só com direito ao crédito; muda a chave do C190 |
| C170/C190 CST com CSOSN | origem + CST (ex.: 0101 → 090) | CSOSN sem a origem (101) ou 4 algarismos (1102) | CST_ICMS é N3 e o Guia pede CST nas entradas |
| C170/C190 CST vazio no espelho | 090 + aviso | vazio | campo obrigatório |
| C170/C190 VL_ICMS de x61 (monofásico) sem crédito | 0 | ICMS monofásico | regra de crédito vale para todo ICMS |
| C170 VL_ITEM / C190 VL_OPR com ST ou IPI sem crédito | ST/IPI no VL_ITEM (ou VL_OUT_DA) e no VL_OPR | valor perdido quando o flag do item é N | Guia, informação adicional 3 |
| C170 VL_ITEM | TOTAL do item (vProd) | ROUND(unitário × quantidade) | centavos; vale o valor da nota |
| C170 UNID/QTD | unidade do documento (0220) | unidade base | defeito 32; Guia |
| C100 canceladas próprias | sempre | só com a opção | Guia, exceção 1 (o desktop de set/2026 da filial 1 foi gerado sem) |
| C100 denegadas/inutilizadas | fora (exceto opção antes de 2023) | com a opção | códigos 04/05 descontinuados |
| C100 IND_FRT R/D, DT_E_S | 3/4, data de saída real | 9, fim do mês | Guia |
| C590 CST de conta lançada como serviço | CST do cabeçalho (TRAT_TRIBUT) | 090 | o cabeçalho tem a tributação da conta |
| C100/C170/C190 VL_ICMS e VL_ICMS_ST com FCP; C191 | FCP somado e C191 | sem o FCP e sem C191 | Guia, C190 campos 07 e 09 |
| C176, C591, C101, C120, D190 do CT-e, D100 SUB | ver regras | defeitos 3, 17, 18, 19 | Guia |

### Conferência com o desktop (engepad, só leitura, 12/12/2026)

`motor.gerarParcial` comparado nota a nota com `spdfc100`/`spdfc170`/`spdfc190` (C100, C500 e D100 pelo código da
nota; C170 pelo item; C190/C590/D190 por CST, CFOP e alíquota). Contagens web × desktop:

| Filial / mês | Documentos (C100+C500+D100) | C170 | C190 | C590 | D190 | 0150 | 0200 | 0220 |
|---|---|---|---|---|---|---|---|---|
| 1 / jul | 411 × 411 | 435 × 435 | 366 × 374 | 1 × 1 | 66 × 66 | 181 | 334 | 0 |
| 1 / ago | 399 × 399 | 691 × 691 | 386 × 393 | 3 × 3 | 57 × 57 | 170 | 494 | 5 |
| 1 / set | 403 (+2 canceladas) × 403 | 605 × 605 | 378 × 382 | 3 × 3 | 66 × 66 | 185 | 481 | 11 |
| 2 / jul | 9 × 9 | 3 × 3 | 6 × 6 | 0 | 3 × 3 | 5 | 3 | 0 |
| 2 / ago | 14 × 14 | 3 × 3 | 8 × 8 | 1 × 1 | 5 × 5 | 6 | 3 | 0 |

Diferenças de valor, todas explicadas pelas divergências aceitas: VL_RED_BC (189/212/194 C190 por mês na filial 1);
CST/CFOP/alíquota sem par (177/174/184: alíquota 0 nas entradas sem crédito, que junta grupos, e CSOSN convertido);
VL_ICMS de x61 monofásico (16/12/15 notas); UNID/QTD na unidade do documento (15/9+5/29+13 itens); VL_DOC (6/4/1:
canceladas sem valores, centavos de vProd × unitário × quantidade, ST perdida no desktop); C590 CST 000 × 090. D190
igual em todos os meses. Filial 2 em set/2026 continua fora: as notas não estão no espelho (período não sincronizado).
O VL_DOC web bate com o TOTAL_NF do espelho em todas as notas (sem aviso); o `TOTAL_NF` do `spdfc100` difere em ~40
notas por mês (nos exemplos conferidos, a diferença é o valor do IPI somado de novo). Arquivo parcial de set/2026 da filial 1: 2.287 linhas,
1 erro de validação (0150 F2979 sem endereço no cadastro) e 45 avisos (39 itens sem CST, 5 sobreposições no 0205, 1
endereço).

### Dúvidas do Guia

- C500 COD_CONS: o Guia lista os valores válidos para 06/28/29 sem dizer se é obrigatório na entrada; vem do
  parâmetro da empresa, e sem ele sai vazio (`bloco_1.md`).
- C176 do cálculo do desktop, COD_RESP_RET/COD_MOT_RES: o motivo real depende da operação (venda interestadual, Simples, perda...); a regra
  por CFOP é provisória.
- C170 de NF-e própria de saída com C176: saem só os itens com C176 [suposição: o Guia diz que o C170 é apresentado
  nesse caso, sem dizer se todos os itens].
- NF-e conjugada (serviço ISS no 55): os serviços entram no VL_DOC mas não no C190, como no desktop; o PVA pode avisar
  VL_DOC × soma do C190.
- ALIQ_ICMS do C170/C190 com FCP: o Guia não diz se ela inclui o percentual do FCP; segue a alíquota do ICMS da nota.
- C191: a obrigatoriedade é definida por cada UF; o arquivo leva sempre que há FCP. VL_FCP_RET fica vazio (o SAX não
  guarda o FCP retido antes).
- C110 obrigatório para documentos 08 não eletrônicos (exceção 4): sem texto padrão no banco; não gerado.

## Parte 2c (12/12/2026)

Arquivos: `services/sped_fiscal/` (`blocoE.js`, `blocoH.js`, `bloco1.js`, `validacao.js`, `execucao.js`; `motor.js`
reescrito com o arquivo inteiro; `geracao.js` com a trava, a transmissão e a listagem; `bloco0.js` com o 0500;
`blocoC.js` com a UF do participante e o IPI por CST para o bloco E; `espelho.js` sem a base `sped_efd`),
`controllers/contabil/sped_fiscal.js`, `routes/contabil/sped_fiscal.js`, `scripts/sped_dourado.js`,
`docs/sped_fiscal/divergencias_aceitas.json`, `scripts_banco/script_sped_obrigacoes.sql` e os parâmetros em
`utils/parametros_catalogo.js` (assunto "Contábil: SPED Fiscal"). Testes: `test/sped_fiscal/blocos_eh1.test.js`,
`geracao.test.js` e `dourado.test.js`.

### Rotas (`/contabil_sped_fiscal`, permissão 383.01 em todas)

| Rota | O que faz |
|---|---|
| `GET /opcoes?filial=&ano=&mes=` | Empresas liberadas, mês sugerido (o anterior), versão do leiaute, contador, parâmetros, inventários encerrados, finalidades possíveis e gerações do período |
| `POST /validar` | `{ filial, ano, mes, finalidade, opcoes }` → `{ bloqueios, avisos, pode_gerar, resumo }` (monta o arquivo em memória, nada grava) |
| `POST /gerar` | 202 `{ id, id_original }`; 409 com outra geração em andamento, com original já transmitida ou substituto sem original |
| `GET /` | Gerações (`filial`, `ano`, `mes`, `situacao`, paginação), só das empresas liberadas |
| `GET /:id` | Uma geração com os totais por registro, a apuração, os saldos e os avisos (ou os bloqueios, na E) |
| `GET /:id/arquivo` | TXT em ISO-8859-1 com `X-Sha256`; 409 se não concluída, 410 se o arquivo sumiu do disco |
| `PUT /:id/transmitida` | `{ data, recibo }`: marca como transmitida (só a partir de C), com auditoria |

Empresa não liberada ao usuário (Liberação de filial) responde 404; período inválido, 422. Sem 383.01, 403 com o
caminho "Aba Contábil e Escrita > Escrita Fiscal > Sped Fiscal/Pis e Cofins > 383 - Sped Fiscal e Sped Pis/Cofins >
Marcar Acessar (383.01)". Auditoria em `sped_geracao` (I na geração, A na transmissão).

### Geração em segundo plano (decisões 4, 10, 13 e 14)

`execucao.iniciar` abre a geração em `sped_geracao` dentro de uma transação com `SELECT ... FOR UPDATE` no período
(situação P) e responde 202; o processamento roda em `setImmediate` no contexto da empresa. Ele lê os saldos do mês
anterior (geração C/T: saldo credor do ICMS, da ST por UF, do DIFAL/FCP por UF e do IPI), valida e:

- com bloqueios: situação E, com `{ mensagem, bloqueios, avisos }` guardado, e o sino avisa "não gerado";
- sem bloqueios: grava o TXT em Latin-1 em `SPED_ARQUIVOS_PASTA` (ou `uploads/sped_fiscal`, fora da pasta pública) em
  `<prefixo>/<filial>/SPED_FISCAL_<CNPJ>_<AAAAMM>_<ORIGINAL|SUBSTITUTO>_<id>.txt`, guarda SHA-256, linhas, totais por
  registro, apuração, saldos para o mês seguinte e avisos, situação C, e o sino avisa com o link da tela.

Uma P com mais de 2 horas (processo que caiu) vira E na próxima tentativa. Original nova é recusada (409) quando o
período já tem uma transmitida; substituto exige a original (C ou T) e guarda o vínculo (`ID_ORIGINAL`). O download
confere que o caminho guardado fica dentro da pasta base.

### Parâmetros novos (por empresa)

Em `empresas` (colunas do desktop, já existentes): código de receita do ICMS próprio (`SPED_E116`), da ST
(`SPED_E250`), do DIFAL (`SPED_E316_DIFAL`), do FCP (`SPED_E316_FCP`), da apuração em separado (`SPED_REG1926`) e o
perfil (`SPED_PERFIL_EMPRESA`). Em `empresa_parametros` (script `script_sped_obrigacoes.sql`): dia de vencimento do ICMS
próprio, da ST e do DIFAL/FCP (`sped_dia_venc_*`, 0 = dia 10 com aviso), código da obrigação do E116
(`sped_cod_or_e116`, padrão 000) e a conta contábil do inventário (`sped_conta_inventario`). Todos aparecem em
Empresas > Parâmetros da empresa > Regras das telas > "Contábil: SPED Fiscal".

### Regras aplicadas

- **E110/E111/E116** (Guia 3.2.4): débitos = CFOP 5/6/7 sem 5.605 + 1.605; créditos = CFOP 1/2/3 sem 1.605 + 5.605;
  documentos extemporâneos (COD_SIT 01/07/10) fora; ajustes do C197 pelos 3º e 4º caracteres e do E111 pelo 4º;
  VL_TOT_DED e DEB_ESP separados; saldo credor anterior da opção ou da geração do mês anterior; E116 com o código da
  obrigação do parâmetro (DEB_ESP sai num E116 com COD_OR 090), código de receita obrigatório (bloqueio) e vencimento
  no dia do parâmetro no mês seguinte.
- **E200–E250**: uma UF por participante com ST, devoluções (1.410/1.411/1.414/1.415/1.660–1.662 e 2.xxx),
  ressarcimento 1.603/2.603 sem somar duas vezes, retenção nas saídas, E220 e C197 de ST; E250 com 002 na UF própria e
  999 nas demais.
- **E300–E316**: por UF de destino do C101 (DIFAL e FCP do destino nos campos certos) e pela UF própria com
  VL_ICMS_UF_REM; fórmulas do E310 do Guia (2017+); E311 só com códigos de 3º caractere 2 (DIFAL) ou 3 (FCP); E316 000
  (DIFAL) e 006 (FCP).
- **E500–E530**: só com a opção "Apuração do IPI": E510 por CFOP e CST do IPI, E520 com saldo anterior, E530 com
  IND_AJ 0/1 e código de 3 algarismos.
- **H**: inventário encerrado escolhido nas opções; fevereiro sem inventário sai com H005 de 31/12 e VL_INV 0; MOT 01 só
  até o 2º mês seguinte à data do inventário; H020 só nos motivos 02–05; COD_CTA obrigatório nos perfis A e B.
  Produtos com ST: segundo H005 com o motivo 06, da véspera do período, e H030 (ver `adrc_st.md`).
- **1**: 1010 coerente com os registros gerados; 1700/1710 só para documentos em formulário informados; 1900–1926 só com
  apuração em separado de fato (C197 com 4º caractere 3–8), transferências de débitos/créditos nos campos certos.
- **0500**: plano de contas das contas usadas (inventário), COD_CTA = código contábil, natureza pelo tipo da conta.

### Validação prévia: bloqueios × avisos

Bloqueiam: período não sincronizado no espelho (notas ou CT-e do faturamento fora do espelho), chave de acesso
inválida ou ausente, CFOP de saída na entrada (e o contrário), CST fora da tabela, CT-e sem participante, participante sem documento/cidade/endereço, código de
ajuste inválido, obrigação sem código de receita, inventário inexistente, não encerrado, depois do período ou fora do
prazo do MOT 01, conta do inventário faltando, **nota sem CFOP no cabeçalho** (ficaria fora do arquivo) e qualquer
erro do escritor. Avisam: CST vazio (usado 090), CSOSN × regime, nota sem itens, total da nota × soma dos C190, nota
própria não transmitida (fica de fora), modelo 01 fora sem a opção, vencimento sem parâmetro, nota de exportação sem a declaração (1100) e
os demais avisos dos blocos. As mensagens saem agrupadas (registro, grupo do cadastro, quantidade e até 30 exemplos).

### Teste dourado (decisão 5)

`scripts/sped_dourado.js` compara um TXT de referência com o do motor (ou com outro TXT), registro a registro, casando
pela chave de cada registro com o pai (ex.: C190 = nota + CST + CFOP + alíquota), com texto sem acentos e em
maiúsculas, números com tolerância de 0,005 e inteiros sem zeros à esquerda; os x990/9990/9999 ficam fora (o 9900
confere as contagens). As divergências aceitas ficam em `docs/sped_fiscal/divergencias_aceitas.json` (registro, campo,
tipo e motivo). Sai com código 1 quando sobra divergência não aceita.

Os TXT reais **não entram no repositório** (dados de cliente): ficam em `dados/sped_dourado/<prefixo>/<filial>_<AAAAMM>.txt`
(pasta no `.gitignore`). Uso:

```
node scripts/sped_dourado.js --referencia dados/sped_dourado/engepad/1_202609.txt --filial 1 --ano 2026 --mes 9
node scripts/sped_dourado.js --referencia <ref.txt> --gerado <web.txt> --json --todas
```

(o primeiro gera pelo motor com o banco do `.env`, `MULTI_EMPRESA=N` e o `DB_PREFIX` da empresa, só leitura). Os TXT de
jul–set/2026 das filiais 1 e 2 da engepad ainda não chegaram: pedir ao cliente/contador e rodar antes do merge.

### Conferência do E110 com a Apuração do ICMS (engepad, só leitura, 12/12/2026)

Motor (`motor.gerar`, leiaute 020) × `services/contabil/apuracao_fiscal.js` (`lancamentosIcms`, espelho fiscal):

| Filial / mês | Débitos apuração | E110 débitos | Créditos apuração | E110 créditos | Diferença nos créditos |
|---|---|---|---|---|---|
| 1 / jul | 882,62 | 882,62 | 49.550,51 | 0,00 | 46.972,02 (itens sem crédito) + 2.578,49 (CT-e 1.352 sem crédito) |
| 1 / ago | 0,00 | 0,00 | 78.946,46 | 7,53 | 65.976,85 (itens sem crédito) + 12.962,08 (CT-e sem crédito) |
| 1 / set | 0,00 | 0,00 | 110.212,30 | 0,00 | 92.442,53 (itens sem crédito) + 17.769,77 (CT-e sem crédito); 325,50 de um CT-e sem CFOP fora dos dois |
| 2 / jul | 0,00 | 0,00 | 0,00 | 0,00 | — |
| 2 / ago | 0,00 | 0,00 | 395,40 | 395,40 | — (CT-e 1.352 sem regra: credita) |
| 2 / set | 0,00 | 0,00 | 0,00 | 0,00 | — (período não sincronizado) |

Os débitos batem em todos os meses. Toda a diferença nos créditos é a regra de crédito: a Apuração do ICMS soma o ICMS
destacado nas entradas, enquanto o SPED só leva o imposto com direito ao crédito (Guia; decisão 11). Na engepad, as 86
regras de `sped_fiscal_creditos` da filial 1 (e 6 da filial 2) têm "Creditar ICMS" = N e os itens do espelho também
(empresa de serviços/construção que não credita), por isso o E110 fica sem créditos. Os 7,53 de ago são o único item
com crédito e sem regra (credita, como no desktop). O CT-e de set sem CFOP agora **bloqueia** a geração (antes ficava de
fora sem aviso, como no desktop). Erros do escritor no período (dados): 0150 sem endereço (set) e 3 em jul.

### Teste no ambiente demo (12/12/2026)

Scripts `script_sped_leiaute.sql`, `script_sped_geracao.sql` e `script_sped_obrigacoes.sql` aplicados no demo; API na
porta 3041. Empresa 1, 11/2026: a primeira validação bloqueou (cidade do IBGE da empresa e CPF/cidade do contador
vazios, notas sem CFOP no cabeçalho, 4 clientes sem CNPJ) e avisou 261 notas como modelo 01 — dados do demo
(`series.MOD_SINTEGRA` no padrão 01, `SITUACAO_NFE` N nas notas autorizadas), acertados no banco demo. Depois:
validação sem bloqueios (5 grupos de avisos), geração 202 → C em menos de 1 s, 633 linhas (230 C100, 257 C190, E110
com débitos 8.064,38, créditos 3.626,07 e 4.438,31 a recolher, E116 1015 com vencimento 10/12/2026), 0 erros, 9900
com 32 linhas conferindo as contagens de todos os registros, 9999 = 633, x990 de todos os blocos certos, CRLF e
ISO-8859-1, SHA-256 do download igual ao guardado. Transmitida → nova original 409 → substituto 202 (COD_FIN 1, vínculo
com a original); sino e auditoria gravados. `demo/gerar_dados.js` ainda não gera esses dados fiscais (pendência).

### Divergências novas frente ao desktop

| Registro | Web | Desktop | Motivo |
|---|---|---|---|
| E110 | débitos/créditos dos C190/C590/D190/D590 do próprio arquivo, regras do Guia | `spdfc190` com regras próprias | o E110 fecha com o arquivo |
| E116 | COD_OR do parâmetro, DEB_ESP em 090, vencimento do parâmetro | 000 fixo, vencimento da tela | Guia |
| E250 | 002 (UF própria) / 999 | 999 | [suposição] |
| E300/E310 | FCP do destino no campo do destino | FCP próprio no lugar do FCP do destino | defeito |
| E316 | 000 DIFAL / 006 FCP | 000 | [suposição] |
| E510 | valor contábil em todos os CST | só nos tributados | defeito 11 |
| H020 | só MOT 02–05, CST da última operação | sempre, CST 000 | defeitos 17 e 18 |
| H005 de fevereiro | DT_INV 31/12 | último dia de fevereiro | Guia |
| 1010 IND_FORM | S só com 1700 | S com inutilização no PR | defeito 22 |
| 1700 | só documentos em formulário informados | séries de NF-e | defeito 21 |
| 1900–1926 | só com C197 de 4º caractere 3–8; transferências nos campos certos | sempre que há C197; trocadas | defeitos 12 e 13 |
| C100 sem CFOP | bloqueia | fica de fora sem aviso | arquivo incompleto |

### Dúvidas do Guia

- E250 COD_OR 002 (ICMS-ST pelas entradas) na UF própria e 999 nas demais, e E316 006 para o FCP: o Guia não fixa o
  código por situação; o contador confirma.
- E200 da UF de substituto sem movimento: o Guia manda apresentar quando há inscrição de substituto; o SAX não guarda o
  0015, por isso a opção `ufsSubstituto` na geração.
- H020 BC_ICMS: o Guia diz "valor unitário da base", sem dizer se é o custo; usado o custo unitário.
- 1926 COD_OR: usado 000 por padrão (opção `codigoObrigacao`).
- C101 só nas saídas: os créditos do E310 (entradas com DIFAL a favor da UF) ficam 0.

## Pendências (etapas 3 e 4)

- Etapa 3: tela "Gerar SPED Fiscal" no padrão (rotas prontas), cadastro web de `sped_fiscal_creditos` e
  `sped_ajuste_beneficio` (decisão 11), C176 com a recuperação calculada na API (hoje lê `sped_efd.recuperacao_mvto`
  gravada pelo desktop; sem a base, o C176 não sai), dados fiscais do demo no `gerar_dados.js`.
- Teste dourado com os TXT reais da engepad (jul–set/2026) e validação do arquivo no PVA.
- Etapa 4: ajustes por UF (PR 1.603/PR020211 — sem ele o ressarcimento de ST do PR não entra no E110 —, SC TTD 478,
  RS), C101 de entrada, notas de crédito/débito de 2027 (COD_SIT 09/10). O bloco K está em `bloco_k.md`; 1100, 1400 e
  energia, em `bloco_1.md`; 1250, C180–C186 e D101 ficaram fora (decisão 12). As regras de SC (TTD 478) estão em `regras_uf.md`. O bloco G (CIAP) está em
  `ciap.md`; o 1601 saiu do escopo em 22/12/2026.
