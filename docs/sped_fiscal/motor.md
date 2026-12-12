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

## Pendências para as partes 2b e 2c

- 2b: blocos C e D chamando o coletor de referências (substitui `coletarDoEspelho`); C170 na unidade do documento com
  o 0220 (o desktop usa sempre a unidade base); 0450/0460.
- 2c: E, H (0500/0600 junto) e 1; validação prévia (decisão 7, incluindo os avisos do bloco 0); gravação em
  `sped_geracao` e arquivo em disco; rota e tela; teste dourado com os TXT do cliente.
