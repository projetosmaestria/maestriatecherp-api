# SPED Fiscal (EFD ICMS/IPI) — Etapa 2: levantamento do gerador do desktop

Data: 12/12/2026. Fonte: `newsax-sped-2027/Forms And Units/CONTABIL/GerarSpedFiscal.pas` (10.822 linhas), `GerarSpedFiscal.dfm`, `USped.pas` (1.384 linhas); banco local `engepad_*` (só SELECT/SHOW). Números de linha referem-se ao `GerarSpedFiscal.pas` salvo indicação "USped l.".

Convenções: **[fato]** conferido no código/banco; **[suposição]** inferência a confirmar; **[conferir Guia]** ponto a validar no Guia Prático 3.2.x / leiaute 021. Achados já listados no README da etapa 0 (`api-sped-2027/docs/sped_fiscal/README.md`) são citados como "README e0 #n" e não são repetidos.

---

## 1. Fluxo geral da geração

### 1.1 Tela e opções (`.dfm`)

| Grupo | Controles | Efeito |
|---|---|---|
| Empresa / período | empresa, `dtPeriodo` (mês/ano) | `dtPeriodoChange` (l.10124) escolhe o leiaute **pelo ano**: 2008→001 … 2026→020, 2027→021; ano fora da lista fica com o último item |
| Cabeçalho | `cmbFinalidade` (Original/Substituto), `cmbPerfilEmpresa` (A/B/C), `cmbVersaoLayout`, `editVersao` (3 primeiros caracteres) | 0000 COD_VER/COD_FIN/IND_PERFIL; IND_ATIV = industrial se `cbxApuracaoIPI`, senão "outros" |
| Contador | nome, CPF, CRC, CNPJ, CEP, endereço, município (pré-carregados de `empresas.*_CON` por `TContador.DadosContadorEmpresa`, USped l.1271) | 0100; nome/CPF/CRC/CEP/município obrigatórios |
| Inventário | `cbxGerarInventario`, `cmbMotivoInv` (01–05), `edtInventario`, `edtCodCtaInventario`, `dtDataEncerramentoInventario` | Bloco H; inventário com SITUACAO 'E' obrigatório |
| ICMS | `cbxCreditoIcmsAnterior` + `edtValorCreditoICMSanterior`, `cbxRegimeST`, `cbxRegC176` (só com RegimeST), `cbxRegC101`, `cbxRegC120`, `cbxGerarCreditoPresumido` ("Gerar Registro C197") + `dtVencObrigacao` + `edtCodRecObrigacao` | E110 saldo anterior, C176, C101/E300, C120, C195/C197/1900 |
| IPI | `cbxApuracaoIPI` + `edtSaldoCreditoIPIAnterior` | 0002, E500–E520 |
| Documentos | `cbxEscriturarCanceladas`, `cbxDenegadas`, `cbxInutilizadas` (+ `cmbCodigoDispositivoAutorizado` 00–05, `edtNumeroAutorizacao`), `cbxNotaServico` (CFOP 1933/2933 e modelo 01) | C100 COD_SIT 02/04/05; 1700/1710 |
| Bloco K | `cbxGerarBlocoK`, `rdgBlocoK200` (Movimento/Inventário), `cbxK230` | Bloco K |
| Bloco G | `cbxGerarBlocoG` + parcelas do CIAP | Bloco G, 0300/0305/0500/0600 |
| Outros | `cbxLucroReal`, `cbxLucroPresumido`, `cbxSPED_SOMAR_ICMSST_AOPRODUTO`, `edRegimeTributario`, `cbxVerItens` | regras de soma do ST; checagem de itens |
| Sem efeito | `cbxReg1400` (desabilitado), `cbxReg1100` (1100 comentado), `cbxGerarNotaComplemento` (não lido) | — |

### 1.2 Sequência (`btnGerarSpedFiscalClick`, l.9233–9669)

1. **Validações iniciais**: empresa e versão; inventário + conta contábil quando há inventário (SITUACAO 'E'); opção do K200 com Bloco K; dados do contador; parcelas do CIAP com Bloco G; código de arrecadação com crédito presumido em SC; **bloqueia inclusão se já existe `cad_sped` da filial/ano/mês**.
2. **Grava `principal.cad_sped`** (antes do "Confirma a geração?"): todas as opções (REGIME_SUBSTITUICAO_TRIBUTARIA, GERAR_C176, GERAR_C101, GERAR_C120, GERAR_1100, GERAR_INVENTARIO, GERAR_BLOCO_K, GERAR_K230, OPCAO_BLOCO_K, GERAR_BLOCO_G, GERAR_CANCELADAS, GERAR_INUTILIZADAS, GERAR_DENEGADAS, GERAR_APURACAO_IPI, VALOR_CREDITO_IPI_ANTERIOR, GERAR_NOTAS_SERVICO, GERAR_CREDITO_PRESUMIDO, DATA_VENCIMETO_OBRIGACAO, CODIGO_REC_OBRIGACAO, ID_INVENTARIO, ID_CONTA_CONTABIL, TIPO_ARQUIVO 'F') e VALOR_ICMS_PROPRIO (soma de cad_nf/mvto_produtos/mvto_tributos **originais**, CFOP 6.403 e CST 010). **Não grava** finalidade, perfil, versão, usuário que gerou o arquivo nem o arquivo/hash (não há coluna para isso).
3. Seleciona a empresa só se há nota no período em `cad_nf_espelho` com `series.GERAR = 'S'`.
4. `LimparArquivos_Fiscal` (USped l.519): apaga do mês spdfc100/170/176/190/195/197, spdf0150, spdc0190, spdf0460, spdfd100/110.
5. Opcional: `VerificarItensInconsistentes` (l.10687).
6. `GerarArquivosNoBanco` (l.5496–8317): monta as tabelas intermediárias `${DB_PREFIX}_sped_efd.spdf*` (seção 2.1).
7. Nome: `<conexão>SpedFiscal<mmyyyy>_<filial 3 dígitos>.txt` em pasta local da estação.
8. `CarregarIndBeneficio` (l.10213) → `Bloco_0` (l.730) → `Bloco_B` (l.5133) → `Bloco_C` (l.1555) → `Bloco_D` (l.2645) → `Bloco_E` (l.3208) → `Bloco_G` (l.4349, opcional) → `Bloco_H` (l.4507; em fevereiro `Bloco_H_mes02`, l.4650) → `Bloco_K` (l.4668, opcional) → `Bloco_1` (l.4857) → `Bloco_9` (l.5128) → `SaveFileTXT` (ACBrSpedFiscal; 9900/990/9999 automáticos).

### 1.3 Origem dos dados

- **Espelho fiscal** (etapa 1): `cad_nf_espelho`, `mvto_produtos_espelho`, `mvto_tributos_espelho`, `mvto_servicos_espelho`, `cad_cte_espelho`, `cte_composicao_servico_espelho`.
- **Ainda nos originais** (fora do espelho): VALOR_ICMS_PROPRIO do cad_sped; C176/recuperação de ST (`GerarRecuperacaoICMScomST` l.8787, `GerarArquivoC176` l.5288: `recuperacao_mvto` + cad_nf + mvto_produtos); E110 do PR (1.603 em cad_nf × mvto_produtos_espelho); E113 do PR; G130 (cad_nf); K230/K235 (`banco_producao.producoes`, mvto_produtos TIPO 'PU'); K280 (mvto_produtos TIPO 'I'); inventário (`inventarios`/`itens_inventario`).
- **Cadastros**: empresas, cad_clie, cad_forn, cad_prod, unid_prod, cad_unid, class_fiscal, cad_cest, cad_serv, tipos_serv, transacoes, series, cad_fpgt, plano_financeiro, num_inut_serie, fatur_refer, di_fatur, cad_nf3e.
- **Regras**: `sped_fiscal_creditos` (FILIAL, ID_TRANSACAO, ID_SERIE, CFOP → CREDITAR_ICMS/ICMSST/IPI/ICMSST_OUTRAS_DESPESAS/IPI_OUTRAS_DESPESAS; sem cadastro S/S/S/N/N); `sped_ajuste_beneficio` (IND_BENEFICIO dos C197/1900; sem cadastro "0"); parâmetros da empresa SPED_PERFIL_EMPRESA, SPED_SOMAR_ICMSST_AOPRODUTO, SPED_TRANSPORTADORA, SPED_E116, SPED_E250, SPED_E316_FCP, SPED_E316_DIFAL, SPED_REG1926, REGIME_TRIBUT, LUCRO.

### 1.4 Efeitos colaterais da geração [fato]

| Onde | O quê | Linha |
|---|---|---|
| `spdf*` do mês | apagadas e recriadas | USped l.519 |
| `mvto_produtos_espelho` | valores alterados por `AlterarMvtoEspelho` ao aplicar `sped_fiscal_creditos` | C170, l.6072–6600 |
| `spdfc100.GEROU_SPED` | 'S' | C100 l.1593 |
| `spdfc176.VALIDADO_SPED` | marcado | C176 l.2252 |
| `reg205.ID_SPED` | gravado | 0205 l.1216 |
| `mvto_ciap` | `AtualizarCIAP` (l.680), `AtualizarUtimoSpedCIAP` (l.712) | Bloco G |
| `k200` / `inventarios` / `itens_inventario` | `GerarBlocoK` (l.8381) grava k200; opção Movimento pode criar inventário | Bloco K |
| `cad_sped` | inserção antes da confirmação | l.~9300 |

### 1.5 Situação na base de testes (engepad) [fato]

- `cad_sped`: 147 registros TIPO 'F'; jul–set/2026 = IDs 431–436 (filiais 1 e 2). Quase tudo 'N', GERAR_CANCELADAS 'S'; filial 1 set/2026 com GERAR_C101 'S' e CANCELADAS 'N'; VALOR_ICMS_PROPRIO/RECUPERAR 0.
- `empresas` (filiais 1 e 2): UF PR, perfil A, REGIME_TRIBUT N, LUCRO R, SOMAR_ICMSST N, TRANSPORTADORA N, códigos SPED_* nulos.
- `spdfc100` jul–set/2026: jul 411+9, ago 399+14, set 403+19 (filial 1 + 2). Composição: 06 entrada terceiros N 10; 55 entrada própria A 4; 55 entrada terceiros A 789; 55 saída própria A 241; 55 saída própria C 8; 57 entrada terceiros A 203.
- `spdfc190`: jul 450, ago 467, set 470. `spdfc170`: jul 438, ago 694, set 608. Sem duplicação entre meses no spdfc190 (jul–set/2026). `spdfd100` vazio; `spdfc195/197` e `spdf0460` sem linhas em 2026; `spdf0150` set/2026 = 194.
- Blocos G e K nunca usados nesta base.
- **Não existe o TXT gerado no banco**: as `spdf*` guardam só o estado intermediário da última geração de cada mês.

---

## 2. Registro a registro

### 2.1 Tabelas intermediárias (GerarArquivosNoBanco, l.5496–8317)

**spdfc100** (C100/C500/D100 de nota) — consulta `sSqlC100` (USped l.12): cad_nf_espelho + series (CODIGO e FILIAL) + transacoes; DATA_SAIDA_ENTRADA no período, SITUACAO_NFE <> 'R', S.GERAR = 'S', ERRO_GRAV <> 'S', NUMERO_NF > 0. VALOR_ICMS/BASE_ICMS trocados por ISSQN quando ICMS = 0; FRETE vazio sem valor vira 'S'.
- Pula (com aviso no memo): CFOP 1.405/2.405; NFC-e de entrada; modelos 06/28/29/21/22 de saída; 1933/2933 fora do 55 sem `cbxNotaServico`; 1353/2353 no 55; própria 55/57 não transmitida; CFOP vazio; CT-e 57 com emitente/remetente/destinatário zerado.
- **Pula em silêncio todo modelo 01 sem `cbxNotaServico`** (l.5612–5617, comentário "VIBRAND").
- Série de entrada de terceiros 55/57 = posições 23–25 da chave.
- Aplica `sped_fiscal_creditos`; SPED_SOMAR_ICMSST_AOPRODUTO (regime N + Lucro Real/Presumido) soma o ST ao produto; SPED_TRANSPORTADORA usa ICMS monofásico.
- Inutilizadas (l.5840): um spdfc100 por número, CODIGO = I+I, COD_PART 'C000', modelo 55 fixo, data = fim do mês; faixas de `VerificarInutilizadas` (l.10621).

**spdfd100/spdfd110** (CT-e emitido, l.5879–6070): `sSqlD100` (USped l.37) em cad_cte_espelho; COD_PART "C"+tomador.

**spdfc170** (l.6072–6600): `sSqlC170_Prod`/`sSqlC170_Serv` (USped l.61/92); unidade = unid_prod fator 1; serviços CST "99", unidade "UNID". Não gera para entrada 55 própria com CFOP 3xxx; saída 55 própria só com C176 + ST (não devolução); avulsas e séries 890–899 sem C170. Ajusta CST na saída (zera ICMS para 30/40/41/50/60; ST só para 10/30/70); `cbxRegimeST` zera ICMS de 1.403/2.403; monofásico (x02/x15/x53/x61); CST_IPI padrão 99 (saída)/49 (entrada); CST_PIS/COFINS 2 dígitos; inventário grava pseudo-linhas para alimentar o 0200.

**spdfc176**: `GerarRecuperacaoICMScomST` (l.8787) + `GerarArquivoC176` (l.5288) — recuperacao_mvto + originais; COD_RESP_RET '2', COD_MOT_RES '1', COD_DA '0'. "Considerações finais" (l.~8180) apaga spdfc170 de saída própria sem C176.

**spdfc190** (l.6715): complemento (TIPO 'L') e adjudicação ('O'+1.603) = um C190 com o 1º CST; demais agrupados por CST/CFOP/ALIQ a partir do spdfc170. VL_OPR = itens + frete + seguro + outras + ST + IPI − desconto; FCP-ST só em 6.401/6.403; VL_ICMS_UF_DEST só para consumidor final não contribuinte. Serviços (`sSqlC190_Serv`, USped l.200): CST 090 e VL_ICMS = VALOR_ISS. IPI (`sSqlC190_IPI`, l.161) alimenta o E510. Modelos 06/28/29/66 (l.7600), 07–57 (l.7745), 21/22 (l.7850) reinserem spdfc190.

**spdf0460, spdfc195, spdfc197** (l.7067–7590): créditos presumidos/ajustes por UF (seção 3).

**spdf0150** (l.7966): participantes de spdfc100/spdfd100 do mês (exceto D, C, I, R e modelo 65); `sSql_Forn`/`sSql_Clie` (USped l.234/250), IE do cliente de `cad_clie.RG`.

### 2.2 Bloco 0

| Reg. | Gera? | Origem | Regras / observações | Linhas |
|---|---|---|---|---|
| 0000 | Sim | empresas (NOME, CNPJ, UF, IE, COD_MUN, IM=CMC, SUFRAMA); tela | COD_FIN da tela; IND_PERFIL da tela (padrão SPED_PERFIL_EMPRESA); IND_ATIV por `cbxApuracaoIPI` | 875 |
| 0001 | Sim | — | | |
| 0002 | Só com IPI | fixo | CLAS_ESTAB_IND '00' fixo | 925 |
| 0005 | Sim | empresas (fantasia, endereço, contato) | | 910 |
| 0015 | **Não** | — | substituto tributário em outra UF não suportado | |
| 0100 | Sim | tela (pré-carga empresas.*_CON) | | 934 |
| 0150 | Sim | spdf0150 + participantes do CIAP | CPF/CNPJ por `DocumentoSped` (l.420); IE '0' → vazio; SUFRAMA 9 dígitos; EX sem documento | 990 |
| 0175 | **Não** | — | alterações de participante | |
| 0190 | Sim | unidades acumuladas em memória | | 1278 |
| 0200 | Sim | `Script0200`: itens spdfc170 (exceto avulsas) ∪ k200 ∪ inventário ∪ K230/K235 ∪ mvto_ciap ∪ spdfc197; cad_prod + unid_prod (PADR_ENT) + class_fiscal + cad_unid; serviços cad_serv/tipos_serv | TIPO_ITEM mapeado de cad_prod.TIPO 0–11 (l.1159); **ALIQ_ICMS sempre 0, forçada a 17 no RS**; COD_GEN = 2 dígitos do NCM; CEST do produto ou cad_cest pelo NCM | 1143/1201 |
| 0205 | Sim | reg205 | um só registro; filtro DT_FIM < fim do mês; COD_ANT_ITEM comentado; grava ID_SPED | 1216 |
| 0206/0210/0221 | **Não** | — | | |
| 0220 | Sim | unid_prod do produto | **COD_BARRA literal 'GTIN-13'**; pode repetir a unidade do próprio item | 1245 |
| 0300/0305 | Só com Bloco G | mvto_ciap/prod_ciap | VIDA_UTIL 0 | 1309/1321 |
| 0400 | Sim | transacoes ligadas ao spdfc170 | | 1360 |
| 0450/0460 | Sim (se houver) | spdf0460 | | 1389/1407 |
| 0500 | Com inventário ou CIAP | plano_financeiro | COD_CTA = código; **COD_NAT/NIVEL inconsistentes: NIVEL = código do superior**; IND_CTA pelo tamanho do código | 1476 |
| 0600 | Só com CIAP | centro de custo | | 1525 |

### 2.3 Bloco B

Só B001 com IND_MOV = 1 (sem dados) e B990 (l.5133). Correto para fora do DF.

### 2.4 Bloco C

| Reg. | Gera? | Origem | Regras / observações | Linhas |
|---|---|---|---|---|
| C100 | Sim | spdfc100 | modelos 1A/01/1B/04/55/65/66; COD_SIT: D=04, C=02, I=05, série 890–899=08, TIPO 'L'=06, senão 00 (extemporâneos 01/07 não existem); exceções 1 e 3 tratadas; VL_DOC = Σ VL_OPR do C190; VL_DESC/VL_MERC do C170 com fallback no cabeçalho; IND_PGTO por cad_fpgt.PRAZO_MEDIO; IND_FRT T=2, F=1, C=0, senão 9; PIS/COFINS do cabeçalho; DT_E_S de saída = fim do mês se o mês difere da emissão; marca GEROU_SPED | 1593 |
| C101 | Com `cbxRegC101` | Σ spdfc190 outras UFs | saída 55 CFOP 6xxx; **checagem de consumidor final é descartada** (consulta sobrescrita) | 1856 |
| C105 | **Não** | | | |
| C110 | Só com crédito presumido | spdf0460 | SC devolução COD_INF "1"; RS importação "GNRE"; sem TXT_COMPL | 1912 |
| C111 | **Não** | | | |
| C112 | RS importação | cdsImportacao (GNRE) | | 1930 |
| C113 | SC devolução | fatur_refer | participante pode não estar no 0150 | 1965 |
| C114–C116 | **Não** | | | |
| C120 | Com `cbxRegC120` | di_fatur | COD_DOC_IMP 0 fixo; PIS/COFINS da nota inteira em cada DI | 2006 |
| C130 | **Não** (comentado) | | | |
| C140/C141, C160, C165 | **Não** | | | |
| C170 | Sim | spdfc170 | pula saída 55 própria sem C176, entrada 55 própria (exceto EX) e avulsas; COD_ENQ e COD_CTA vazios; IND_MOV 0; IPI zerado em 1933/1353 de terceiros | 2161/2223 |
| C171–C175, C177–C186 | **Não** | | inclui C180/C181/C185/C186 (ressarcimento de ST de alguns estados) | |
| C176 | Com `cbxRegC176` | spdfc176 | COD_MOT_RES comentado (vazio); VL_UNIT_RES_FCP_ST 0; marca VALIDADO_SPED | 2252 |
| C190 | Sim | spdfc190 agrupado (exceto D/C) | **VL_RED_BC = VL_OPR quando não há redução** (l.2375–2376); COD_OBS vazio | 2355 |
| C191 | **Não** | | FCP do C190 não detalhado | |
| C195/C197 | Só com crédito presumido | spdfc195/spdfc197 | IND_BENEFICIO de sped_ajuste_beneficio; VL_OUTROS 0; COD_ITEM "P"+código | 2405/2423 |
| C300–C495 | **Não** | | | |
| C500 | Sim | spdfc100 modelos 06/28/66 (66 via cad_nf3e) | COD_SIT sempre 00; IND_OPER sempre entrada | 2486 |
| C510, C595/C597 | **Não** | | | |
| C590 | Sim | spdfc190 sem agrupar | | 2558 |
| C591 | Sim | spdfc190 | **VL_FCP_OP = VL_FCP_ST = VL_FCP_UF_DEST** | 2603 |
| C600–C790, C800–C890 | **Não** | | | |

### 2.5 Bloco D

| Reg. | Gera? | Origem | Regras / observações | Linhas |
|---|---|---|---|---|
| D100 (nota) | Sim | spdfc100 modelos 07–57 | SER 'C' nas canceladas; SUB = série (indevido); VL_SERV = TOTAL_NF; **`Next` dentro do `if` (D/C): laço infinito com canceladas** | 2696/~2870 |
| D190 (nota) | Sim | spdfc190 | ALIQ_ICMS 0; CST sem formatação | 2882 |
| D100 (CT-e emitido) | Sim | spdfd100 | TP_CT-e '0' fixo; COFINS_DEST recebe TOTAL_PRESTACAO na carga | 3051 |
| D190 (CT-e emitido) | Sim | spdfd110 | **CST '000' fixo** | ~3165 |
| D500/D590 | Sim | spdfc100 21/22 + spdfc190 | COD_SIT 00, IND_OPER entrada, SUB = série | 2933/2976 |
| D101, D110 (comentado), D120–D180, D195/D197, D300–D420, D510, D530, D595/D597, D600–D760 | **Não** | | | |

### 2.6 Bloco E

| Reg. | Gera? | Origem | Regras / observações | Linhas |
|---|---|---|---|---|
| E100 | Sim | período | | 3208 |
| E110 | Sim | spdfc190 + spdfd100 + spdfc197 + tela | Débitos: CFOP 5/6/7/1.605 (exceto 5.605) + complementos sem tributos + spdfd100, por **UNION (não UNION ALL)**; Créditos: entradas **sem filtro de situação**; ajustes pelos caracteres 3/4 do código do spdfc197 [conferir Guia: lista de 4º caractere]; RS: AJ_DEBITOS = antecipação + importação e **AJ_CREDITOS = 2× importação**; PR: AJ_DEBITOS = Σ 1.603 de cad_nf × mvto_produtos_espelho (multiplica por itens); saldo credor anterior digitado | 3208–3550 |
| E111 | Por UF | cad_sped / spdfc195 / antecipacao_icms | PR020211 (VALOR_ICMS_PROPRIO + RECUPERAR) **não entra em VL_TOT_AJ_CREDITOS**; RS000009, RS020102, RS020020 (mesmo valor), RS001503 | 3553–3740 |
| E112 | **Não** | | | |
| E113 | Por UF | PR: cad_nf 1.603; RS: spdfc195/antecipacao | participantes não garantidos no 0150 | ~3745 |
| E115 | **Não** | | informações adicionais exigidas por várias UFs | |
| E116 | Sim (quando há ICMS a recolher) | SPED_E116 ou tela | COD_OR '000'; **DT_VCTO = último dia do mês** | 3820 |
| E200/E210 | UFs com ST | spdfc190 | devolução, ressarcimento (1.603/2.603), outros créditos (exclui 1.603 **mas não 2.603**: duplica), retenção [conferir Guia: E200 da própria UF] | 3850–4000 |
| E220/E230/E240 | **Não** | | | |
| E250 | Com ST a recolher | SPED_E250 | COD_OR '002'; vencimento fim do mês | ~4045 |
| E300/E310/E316 | Só com `cbxRegC101` | spdfc190 | só UF de destino; **FCP usado é o FCP próprio gravado como UF_DEST**; COD_REC padrão '100137'/'100102' (SPED_E316_FCP/DIFAL); vencimento fim do mês [conferir Guia: semântica E310] | 4232–4310 |
| E311–E313 | **Não** | | | |
| E500/E510/E520 | Com IPI | sSqlC190_IPI | **E510 VL_CONT_IPI só quando CST 50**; E520 VL_OD/VL_OC 0; saldo anterior digitado | 4093–4160 |
| E530/E531 | **Não** | | | |

### 2.7 Bloco G (CIAP) — opcional, nunca usado na engepad

G001, G110 (índice de participação, `ApurarIndiceParticipacaoCIAP` l.457), G125 (cdsCiap), G130 (cad_nf original ou prod_ciap), G140 (l.4362–4500). **G126 não gerado** (SOM_ICMS_OC 0). Grava mvto_ciap.

### 2.8 Bloco H

H001, H005, H010 (itens_inventario × CUSTO_DIGIT; unidade PADR_ENT; COD_CTA = conta da tela, vazio no perfil C), H020 (l.4530–4640). **H020 gerado sempre** (deveria ser só MOT_INV 02–05); CST pela última saída ou '000'. **H030 não gerado.** `Bloco_H_mes02` (l.4650): H005 com VL_INV 0 e DT_INV no fim de fevereiro [conferir Guia: inventário de 31/12 informado em fevereiro].

### 2.9 Bloco K — opcional, nunca usado na engepad

K001, K010 (completo com K230, senão restrito), K100, K200 (tabela k200: anterior + final), K230/K235 (`banco_producao.producoes` situação E + mvto_produtos TIPO PU), K280 (mvto_produtos TIPO 'I', produtos TIPO 1/7/8) (l.4708–4850). **Janeiro usa mês 01 do ano anterior em vez de 12.** Não gera K210/K215, K220, K250/K255, K260/K265, K270–K275, K290–K302.

### 2.10 Bloco 1

| Reg. | Gera? | Regras | Linhas |
|---|---|---|---|
| 1001 | Sim | | 4865 |
| 1010 | Sim | todos 'N'; IND_FORM 'S' em PR quando há inutilizadas; IND_VA 'N' | ~4880 |
| 1100/1105, 1250/1255 | **Não** (comentados) | | |
| 1200, 1300–1391, 1500–1510, 1600, 1601, 1800, 1960–1980, 1400 | **Não** | | |
| 1700/1710 | Com `cbxInutilizadas` | dispositivo e autorização da tela; **1710 percorre todas as inutilizadas sem filtrar a série do 1700** | ~4960 |
| 1900/1910/1920/1926 | **Sempre que spdfc197 tem linhas** | IND_APUR_ICMS '4'; **campos do 1920 trocados** (VL_TOT_TRANSF_DEBITOS_OA recebe créditos); 1926 COD_OR '000', vencimento/código da tela ou SPED_REG1926 | ~5000–5110 |
| 1921–1925 | **Não** | | |

### 2.11 Bloco 9

9001, 9900, 9990, 9999 pelo ACBr.

### 2.12 Contagem

- **Gerados (tipos distintos, com aberturas/encerramentos): 90** — 0: 18; B: 2; C: 16; D: 6; E: 16; G: 6; H: 5; K: 8; 1: 9; 9: 4. Sem G e K (nunca usados): 76.
- **Sempre/normalmente presentes no arquivo de um cliente como a engepad (PR, perfil A, sem IPI/CIAP/K)**: 0000, 0001, 0005, 0100, 0150, 0190, 0200, 0220, 0400, 0990, B001/B990, C001, C100, C170, C190, C500, C590, C990, D001, D100, D190, D990, E001, E100, E110, E116, E990, G001/G990 sem dados, H001/H990 (com H005/H010 quando inventário), K001/K990, 1001, 1010, 1990, 9001, 9900, 9990, 9999.
- **Não gerados relevantes (leiaute 021)**: 0015, 0175, 0206, 0210, 0221; C105, C111, C114–C116, C130, C140/C141, C160/C165, C171–C186 (exceto C176), C191, C300–C495, C510, C595/C597, C600–C890; D101, D110, D120–D180, D195/D197, D300–D420, D510, D530, D595/D597, D600–D760; E112, E115, E220–E240, E311–E313, E530/E531; G126; H030; K210–K302 (exceto K230/K235/K280); 1100–1105, 1200–1210, 1250/1255, 1300–1391, 1400, 1500–1510, 1600, 1601, 1800, 1921–1925, 1960–1980. São ~45 grupos.

---

## 3. Particularidades por UF e ajustes de apuração

Tudo está **fixo no código**, sem tabela de configuração (exceto o IND_BENEFICIO e os COD_REC de E116/E250/E316/1926).

| UF | Situação | Registros | Códigos fixos | Linhas |
|---|---|---|---|---|
| SC | TTD 478, CFOP 6.108 autorizado: crédito presumido = 75% / 71,43% / 83,33% do ICMS para alíq. 4 / 7 / 12 | C195, C197, 0460, 1900–1926 | SC10000066, SC24000001, SC54000001; DESCR "SC850048"; 0460 "1"/"2" | 7067–~7300 |
| SC | Devolução de entrada própria (2.202) | C110, C113, C197, 0450/0460 | SC50000002, SC54000002; 0450 "1", 0460 "4" | ~7300–7400 |
| SC | crédito presumido exige código de arrecadação | 1926 | tela | validação l.~9260 |
| RS | Importação (UF EX) | C110, C112, C197 por item, E111, E113 | RS99993008; 0450 "GNRE", 0460 "10" | ~7400–7500 |
| RS | Antecipação (`antecipacao_icms`) | C197, E111, E113 | RS99993006, recalculado a 17% para itens 4% ou 0%; 0460 "02" | ~7500–7590 |
| RS | E111 diversos | E111 | RS000009, RS020102, RS020020, RS001503 | 3553–3740 |
| RS | 0200 ALIQ_ICMS forçada a 17 | 0200 | — | 1201 |
| PR | Ressarcimento/adjudicação ST (1.603) | E110 (AJ_DEBITOS), E111 PR020211, E113 | PR020211; valores de cad_sped | 3553–3740 |
| PR | IND_FORM 'S' com inutilizadas | 1010 | — | ~4880 |
| PR | `ApurarST_PARANA` (l.544) | — | **não é chamada** | 544 |
| Todas | E116 (SPED_E116), E250 (SPED_E250), E316 (SPED_E316_FCP/DIFAL), 1926 (SPED_REG1926) | | defaults '100137', '100102' | 3820, 4045, 4310, ~5100 |
| Todas | Transportadora (SPED_TRANSPORTADORA) e soma do ST ao produto (SPED_SOMAR_ICMSST_AOPRODUTO) | C100/C170/C190 | — | 5496–6600 |

Ausências: nenhum tratamento de E115 (informações adicionais de PR/SP/RJ etc.) [conferir Guia/tabelas 5.2 das UFs]; nenhuma regra de C180–C186 (ressarcimento ST de RS/SC/PR desde 2023) [suposição: algumas UFs exigem]; nenhum benefício de MG, SP, GO etc.

---

## 4. Defeitos, riscos e lacunas (fora os do README e0)

Os itens do README da etapa 0 (leiaute 021, IBS/CBS no VL_DOC — achado 7, e demais) continuam valendo e não são repetidos.

### 4.1 Defeitos que alteram o arquivo (afetam o teste dourado)

1. **C190 VL_RED_BC = VL_OPR** quando não há redução (l.2375–2376). Deveria ser 0 ou o valor não tributado pela redução. Aparece em quase todo C190.
2. **D100 de nota: `Next` dentro do `if` de canceladas** (l.~2870): laço infinito quando há CT-e de entrada cancelado.
3. **C591**: FCP_OP e FCP_ST iguais ao FCP_UF_DEST (l.2603).
4. **E110 com UNION**: dois valores iguais em débito somam uma vez só.
5. **E110 créditos sem filtro de situação**: entradas canceladas/denegadas podem creditar [suposição: depende do spdfc190 dessas notas].
6. ~~E110 RS: AJ_CREDITOS = 2× importação.~~ Está certo (conferido em 22/12/2026): soma o crédito RS020102 e o pagamento no mês RS020020; ver `bloco_k_uf.md`.
7. **E110 PR: soma do 1.603 multiplicada pelo número de itens** (join cad_nf × mvto_produtos_espelho) e fora do espelho.
8. **E111 PR020211 não refletido em VL_TOT_AJ_CREDITOS** → E110 inconsistente (erro no PVA).
9. **E210: 2.603 duplicado** em ressarcimento e outros créditos.
10. **E300/E316: FCP próprio usado como FCP da UF de destino.**
11. **E510 VL_CONT_IPI só com CST 50.**
12. **1920 com campos trocados; 1921 ausente** enquanto 1920 tem ajuste.
13. **1900–1926 gerados sempre que há spdfc197**, mesmo quando o C197 não é de apuração em separado.
14. **H020 sempre gerado** (deveria só MOT_INV 02–05). Fevereiro com DT_INV errada.
15. **K: janeiro lê o mês 01 do ano anterior.**
16. **0200 ALIQ_ICMS 0** (e 17 fixo no RS); **0220 COD_BARRA 'GTIN-13' literal**; **0500 NIVEL = código do superior**.
17. **D190 do CT-e com CST '000' fixo**; **D100 SUB = série**; **C500/D500 COD_SIT 00 e IND_OPER entrada fixos** (cancelado/saída ficam errados).
18. **C101 ignora a checagem de consumidor final** (consulta sobrescrita).
19. **C176 COD_MOT_RES vazio** (campo obrigatório) e participante fora do 0150.
20. **Modelo 01 omitido em silêncio** sem `cbxNotaServico` (l.5612–5617).
21. **1710 sem filtro de série**; inutilizadas com CODIGO I+I podem colidir com CODIGO real em spdfc100; faixa de inutilização sem filtro de data (l.10621).
22. **Participantes de C113, E113 e C176 sem garantia no 0150** (erro de referência no PVA).
23. **E116/E250/E316 DT_VCTO = fim do mês de referência** (o vencimento real é no mês seguinte).

### 4.2 Defeitos de processo (não mudam o TXT diretamente)

24. Carga de CT-e: `COFINS_DEST` recebe TOTAL_PRESTACAO.
25. C590/D190/D590: consultas de spdfc100 sem ANO/MES (l.7600/7745/7850) — sem duplicação observada em jul–set/2026, mas o risco existe.
26. "VALOR_ICMS_RECUPERAR" (l.8112) lê cad_sped sem filial e usa um `ZQuery1` reaproveitado.
27. `VerificarItensInconsistentes` usa `Format` numa SQL com `:params` [suposição: falha ou ignora filtros].
28. Joins de `series` sem FILIAL em `sSqlC170_*` e `sSqlC190_Prod`.
29. C170 de inutilizadas: `Next` sem `Continue` e precedência AND/OR errada (l.6136–6143).
30. Efeitos colaterais (seção 1.4): a geração altera o espelho (`AlterarMvtoEspelho`), cad_sped é gravado antes da confirmação e não guarda o arquivo, a finalidade nem a versão.
31. Versão pelo ano, não pela data de vigência; arquivo só na estação local.
32. Unidade: C170 usa a unidade de fator 1, o 0200 usa PADR_ENT → risco de divergência C170 × 0200 × 0220.

### 4.3 Lacunas frente ao Guia 3.2.x / leiaute 021

- Registros obrigatórios em casos comuns e não gerados: C191 (FCP por C190, [conferir Guia: vigência]), E115 (por UF), 0175, 1601 (pagamentos por instituição — obrigatório para quem recebe cartão/PIX), 1400 (IPM, obrigatório em várias UFs), C180–C186 (ressarcimento de ST), D101 (DIFAL de CT-e), C800/C850 (CF-e SAT, SP/CE), D700–D760 (NFCom), G126.
- Escrituração extemporânea (COD_SIT 01/07) inexistente.
- Finalidade substituta não altera nada além do 0000 (não há controle de retificação).
- IBS/CBS e campos novos do leiaute 021: ver README e0.

---

## 5. Decisões propostas

1. **Escopo da etapa 2.** *Recomendação*: motor web com blocos 0, B, C (C100/C101/C110/C113/C120/C170/C176 básico/C190/C195/C197/C500/C590/C591), D (D100/D190/D500/D590), E (E100–E116, E200–E250, E300–E316, E500–E520), H, 1 (1001/1010/1700/1710/1900–1926) e 9; deixar G, K, 1400, 1601, C180–C186 e ajustes especiais por UF (SC TTD 478, RS importação/antecipação, PR 1.603) para a etapa 4. *Alternativa*: paridade total com o desktop já na etapa 2 (mais longa, cobre clientes de SC/RS desde o início).
2. **Leiaute por versão em tabela.** *Recomendação*: tabela na API (registro, ordem, campo, tipo, tamanho, decimais, obrigatoriedade, versão inicial/final, regra de formatação), carregada por script e conferida contra o leiaute oficial; versão escolhida pela **data inicial do período** (vigência), não pelo ano. *Alternativa*: leiaute em arquivo JSON versionado no repositório da API (sem tabela).
3. **Sem tabelas `spdf*` e sem efeitos colaterais.** *Recomendação*: o motor lê o espelho e calcula em memória (ou em tabelas próprias de execução com ID da geração); não grava `spdf*`, `mvto_produtos_espelho`, `reg205`, `inventarios` nem `GEROU_SPED`. *Alternativa*: continuar gravando `spdf*` para o desktop conviver (exige isolar por TIPO/execução e aceitar os efeitos).
4. **Guardar a geração.** *Recomendação*: tabela nova `sped_geracao` (filial, período, finalidade, perfil, versão, opções em JSON, usuário, data, arquivo em disco fora da pasta pública, hash SHA-256, totais por registro, situação) e `cad_sped` ampliado só no que o desktop precisa ler. *Alternativa*: ampliar `cad_sped` com essas colunas.
5. **Teste dourado.** *Recomendação*: pedir ao cliente/contador os TXT de jul–set/2026 das filiais 1 e 2 (de preferência os transmitidos, com recibo do PVA); comparar registro a registro com normalização (ordem dos 0150/0200, arredondamentos); usar `spdfc100/170/190/0150` de jul–set/2026 como referência intermediária; validar o arquivo da web no PVA. *Alternativa*: rodar o desktop numa cópia da base (engepad) para gerar os TXT de referência.
6. **Defeitos do desktop.** *Recomendação*: corrigir no motor web os itens 1–23 da seção 4.1 e manter no teste dourado uma lista de divergências aceitas (registro/campo/motivo). *Alternativa*: reproduzir os defeitos para bater 100% com o desktop e corrigir depois, em etapa própria.
7. **Validação prévia (relatório antes de gerar).** *Recomendação*: bloqueantes e avisos — período não sincronizado no espelho (decisão 15 da etapa 1), participante sem cidade IBGE/documento/IE válida, CFOP incompatível com entrada/saída, CST × regime, nota sem itens, total da nota × Σ C190, chave inválida ou série divergente, inutilizações fora do período, unidade C170 × 0200 × 0220, produto sem NCM, modelo 01 que seria omitido, CT-e sem participantes. *Alternativa*: só avisos (sem bloquear).
8. **Regras por UF parametrizadas.** *Recomendação*: tabela de ajustes por UF (código de ajuste, registro de destino C197/E111/E220/1921, base de cálculo, percentual por alíquota, CFOP, vigência), alimentada com os casos de SC/RS/PR que o desktop tem fixos. *Alternativa*: portar os códigos fixos para a API como estão e parametrizar depois.
9. **Obrigações a recolher (E116/E250/E316/1926).** *Recomendação*: código de receita, código da obrigação e regra de vencimento (dia do mês seguinte) por empresa e por obrigação, nos parâmetros da empresa (catálogo `parametros_catalogo.js`). *Alternativa*: informar na tela a cada geração, como hoje.
10. **Finalidade e retificação.** *Recomendação*: permitir "Substituto" só quando já existe geração original do período, guardando as duas versões. *Alternativa*: finalidade livre, como no desktop.
11. **`sped_fiscal_creditos` e `sped_ajuste_beneficio`.** *Recomendação*: manter como regras, aplicadas em memória (sem `AlterarMvtoEspelho`) e com tela de cadastro no SAX Web. *Alternativa*: substituir por regras na transação/CFOP.
12. **IBS/CBS no VL_DOC** (README e0 achado 7). *Recomendação*: seguir a nota técnica do leiaute 021 (VL_DOC sem IBS/CBS enquanto não houver campo próprio) e cobrir no teste com notas de 2027 do demo. *Alternativa*: aguardar o primeiro arquivo real de 2027.
13. **Execução.** *Recomendação*: geração em segundo plano com notificação no sino (padrão `Notificacoes`/`ArquivosGerados`, mas com guarda permanente do arquivo, não 2 dias), uma geração por filial/período por vez. *Alternativa*: geração síncrona com limite de tempo.
14. **Bloqueio de período.** *Recomendação*: impedir nova geração "Original" quando já existe uma transmitida, sem apagar o histórico (o desktop bloqueia só pela existência de `cad_sped`). *Alternativa*: manter a regra do desktop.
15. **Inventário (Bloco H) e fevereiro.** *Recomendação*: H010 a partir de `itens_inventario` com unidade do 0200, H020 só para MOT_INV 02–05, inventário de 31/12 informado na EFD de fevereiro com DT_INV 31/12. *Alternativa*: reproduzir o desktop.

---

Pontos a conferir no Guia Prático antes de codificar: lista de caracteres dos códigos de ajuste do E110/1900; E200 da UF do informante; semântica do E310/E316 (DIFAL/FCP origem × destino); obrigatoriedade do C191 e do 1601 em 2027.
