# SPED Fiscal: motor na API (etapa 2)

Levantamento do gerador do desktop registro a registro em `levantamento_gerador_desktop.md` (fluxo, registros com as
linhas do `.pas`, regras por UF, 32 defeitos e lacunas). Decisões aprovadas em 12/12/2026, todas como recomendadas.

## Decisões

1. **Escopo**: blocos 0, B, C (C100, C101, C110, C113, C120, C170, C176 básico, C190, C195, C197, C500, C590, C591),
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

- **Semente**: `services/sped_fiscal/leiaute/registros.json` (93 registros do escopo da decisão 1, 703 campos), extraída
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
| `gerarC176` | sim | C176 a partir de `sped_efd.recuperacao_mvto` do mês (a tabela continua sendo preenchida pelo desktop) |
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
- **C101** com a checagem de consumidor final e não contribuinte (defeito 18). **C110/C113** com o participante no
  coletor (defeito 22). **C120** com PIS/COFINS dos itens da DI (o desktop repetia os da nota em cada DI); COD_DOC_IMP 2
  quando o número tem "BR" (DUIMP) [suposição], senão 0. **C176** com COD_RESP_RET 1, COD_MOT_RES 1 (CFOP 6) ou 9, sem
  CHAVE_NFE_RET, e o participante da última entrada no coletor (defeito 19 e 22). **C195/C197** só com código de ajuste
  de 10 caracteres; IND_BENEFICIO (021) de `sped_ajuste_beneficio`, 0 sem cadastro ou sem a tabela.
- **C500/C590/C591**: só entradas (saídas 06/28/29 ficam fora, como no desktop); itens de produto, de serviço (CST do
  cabeçalho e crédito pela regra da nota; o desktop usava o ISS como ICMS) ou o cabeçalho; VL_FORN = VL_DOC + VL_DESC
  (VL_DOC = VL_FORN + VL_DA + VL_SERV_NT + VL_TERC − VL_DESC); 66: SER e CHV_DOCE da chave, FIN_DOCE 1; C591 só no 66,
  FCP próprio e de ST separados (defeito 3); COD_SIT real (defeito 17).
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

- C500 COD_CONS: o Guia lista os valores válidos para 06/28/29 sem dizer se é obrigatório na entrada; o espelho não
  tem a classe de consumo, e o campo sai vazio (o desktop também deixava).
- C176 COD_RESP_RET/COD_MOT_RES: o motivo real depende da operação (venda interestadual, Simples, perda...); a regra
  por CFOP é provisória.
- C170 de NF-e própria de saída com C176: saem só os itens com C176 [suposição: o Guia diz que o C170 é apresentado
  nesse caso, sem dizer se todos os itens].
- NF-e conjugada (serviço ISS no 55): os serviços entram no VL_DOC mas não no C190, como no desktop; o PVA pode avisar
  VL_DOC × soma do C190.
- C110 obrigatório para documentos 08 não eletrônicos (exceção 4): sem texto padrão no banco; não gerado.

## Pendências para a parte 2c

- E, H (0500/0600 junto) e 1; validação prévia (decisão 7, com os avisos do bloco 0 e dos blocos C e D, inclusive
  período não sincronizado no espelho e CST vazio); gravação em `sped_geracao` e arquivo em disco; rota e tela; teste
  dourado com os TXT do cliente.
- Cadastro web de `sped_fiscal_creditos` e `sped_ajuste_beneficio` (decisão 11); C176 com a recuperação calculada na
  API (hoje lê a `recuperacao_mvto` gravada pelo desktop).
- Etapa 4: C191 (FCP), C180–C186, D101, ajustes por UF no C197, COD_CONS/TP_LIGACAO da conta de energia, notas de
  crédito/débito de 2027 (COD_SIT 09/10).
