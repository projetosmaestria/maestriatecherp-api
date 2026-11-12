# Fase 0 do plano de impostos: resultado (09/11/2026)

Complementa `plano_calculo_impostos.md` e `plano_calculo_impostos_anexo_d.md`. Tudo foi feito **somente com leitura** (código do desktop e `SELECT` no servidor de teste 192.168.100.241). Nenhum arquivo do Delphi foi alterado e nenhum dado foi gravado em banco.

## 1. O que foi entregue

| Item | Onde |
|---|---|
| Contrato de entrada e saída do serviço a implementar | Anexo A do plano |
| Resolvedores de regra (ICMS, IPI/II, COFINS/PIS, FCP, CFOP, ISS) | Anexos B e D (D.7) |
| Algoritmo completo do cálculo por item e armadilhas | `plano_calculo_impostos_anexo_d.md` |
| Clientes do servidor de teste com regras e documentos, regime das filiais | Anexo C e C.1 |
| Campos da transação que controlam o cálculo (`TRIBUT` = "Aplicar tributos") | Seção 7.1 do plano |
| Extrator do corpus de testes | `scripts/impostos_extrair_corpus.js` |
| Corpus de casos reais (5 clientes, ~820 itens) | `test/impostos/golden/c01..c05.json` (mapa alias-cliente fora do repositório) |

## 2. Como o corpus foi montado

- Cada caso é um item real de nota já gravado pelo desktop: entrada (`mvto_produtos`: valores e regra aplicada na época), valores esperados (`mvto_tributos`), e o contexto (empresa, destinatário, transação, nota).
- 17 cenários fiscais por tipo de documento (saída `S`, entrada `E`, outros `X`), 6 itens mais recentes de cada cenário, em 5 clientes: `dke`, `belka2018`, `atinos`, `kine2016`, `chavencomga` (normal e Simples; sem SUFRAMA).
- Sem nome, CNPJ/CPF nem código de cliente ou de produto nos arquivos versionados.
- Os valores esperados vêm da **tela de NF/faturamento do desktop**, em 2 casas. O serviço `/sax/imposto` devolve até 4 casas e, como o Delphi não pode ser executado aqui, **não há gabarito do próprio serviço**. Isso limita o que o corpus prova (ver seção 4).

## 3. Primeira prova das fórmulas do Anexo D (protótipo descartável, ponto flutuante)

Casos de saída (`S`) sem ST, sem IPI por valor, sem Lei 400 e sem os flags de frete/desconto que o serviço ignora; 597 de 824 itens entraram (184 têm ST, 36 usam flags ignorados pelo serviço, 6 são Lei 400 e 1 é IPI por valor):

| Campo (saída) | Iguais | Diferentes | Aderência |
|---|---|---|---|
| IPI base | 304 | 6 | 98,1% |
| IPI valor | 300 | 10 | 96,8% |
| ICMS base | 276 | 34 | 89,0% |
| ICMS valor | 288 | 22 | 92,9% |
| PIS/COFINS base | 254 | 56 | 81,9% |
| PIS valor | 286 | 24 | 92,3% |
| COFINS valor | 286 | 24 | 92,3% |
| FCP base e valor | 22 | 2 | 91,7% |
| DIFAL valor | 50 | 6 | 89,3% (ver 3.1) |

As fórmulas do Anexo D foram lidas corretamente: a maior parte dos casos bate ao centavo mesmo com aritmética de ponto flutuante. As diferenças têm causas identificadas abaixo.

### 3.1 Causas das diferenças (saída)

1. **Artefatos da prova:** o DIFAL gravado tem 4 casas (`835,7936`), o que confirma que ele **não é arredondado** (D.8, item 5); a diferença de centavo em IPI (`61,91` x `61,90`) vem do ponto flutuante e deve desaparecer com `decimal.js`.
2. **Flags da regra de ICMS que a tela usa e o serviço ignora** (D.8, item 6): `SOMA_FRETE_BASE_ICMS` e `SUBTRAIR_DESCONTO_BASE_ICMS` (confirmados em `dke`), `SOMAR_OUTRAS_DESPESAS_BASE_ICMS` da nota, e a base do FCP (`BASE_ALIQUOTA`: o desktop usa 396,95 onde o serviço usa Bruto − Desconto = 362,05).
3. **IPI na base do ICMS fora do consumidor final do cadastro:** em `c02:157129` o desktop soma o IPI (66,65) à base do ICMS com `consumidor_final = falso` no cadastro do cliente. O serviço só soma para consumidor final do regime normal. Hipótese: a tela usa o "para consumo" marcado **na nota** (`PARA_CONSUMO`), não o cadastro. **Confirmada em parte:** com `nf_para_consumo` a aderência do ICMS sobe de 89,0% para 90,3% (base) e de 92,9% para 94,2% (valor); nota e cadastro divergem em 27 das 404 saídas do corpus. O motor Node deve receber esse indicador da nota (o serviço atual usa o cadastro do cliente; ver D.0 do Anexo D). Restam ~39 diferenças de base do ICMS em saídas sem ST: 15 são "o desktop não somou o frete", 11 são IPI somado por um lado e não pelo outro, as demais são de 1 centavo ou ainda sem causa.

   **Frete na base do ICMS (ainda em aberto):** entre os itens com `SOMA_FRETE_BASE_ICMS = 'S'` e frete > 0, o desktop soma o frete em 40 e **não soma em 13**; isso não depende da modalidade do frete (C, F, S e D têm os dois comportamentos). A causa não está nos flags do item; deve estar em opção da nota ou da transação. Vira investigação da Fase 2, com o corpus.
4. **Base de PIS/COFINS:** o desktop usa a base cheia (`Bruto − Desc`, menos o ICMS quando o índice é 1) onde o serviço usa a **base do ICMS** (`c01:13321`, base reduzida: 315,74 no desktop x 177,75 pelo serviço lido; `c01:5629`, IPI na base do ICMS: 1.048,66 x 1.457,77). São diferenças entre tela e serviço, **desde que a leitura do código do serviço esteja certa**; o corpus não consegue arbitrar (ver seção 4).
5. **`BASE_IPI` gravada zerada** com valor de IPI positivo (`c02:150087`, `149788`, `118588`): o desktop nem sempre persiste a base. Tratar `base_ipi` como campo não confiável quando `valor_ipi > 0` e a base gravada é 0.
6. **Um caso sem causa identificada** (`c01:5629`, PIS/COFINS com índice 0 e IPI integrado): ver item 4.

### 3.2 Documentos de entrada (`E`)

Aderência baixa (ICMS 68%, PIS/COFINS 49-60%): era esperado. Nota de entrada importada de XML traz os valores do **fornecedor**; só as transações com `VALIDAR_REGRAS_*_XML_ENTRADA` recalculam pelas regras. O corpus de entrada precisa ser filtrado por essas transações (e por origem não-XML) antes de servir de gabarito.

## 4. Limite do corpus e o que falta para fechar a paridade

- **ST (184 itens), IPI por valor, Lei 400 e os casos de flags** ainda não foram provados; é trabalho da Fase 2, com o motor real.
- Onde tela e serviço divergem (seção 3.1, itens 2 a 4), o corpus mostra o que a **tela** calculou, não o que o **serviço** calcula. O Node vai reproduzir o serviço **como lido no código**. Duas formas de confirmar essa leitura sem executar o Delphi:
  1. exportar de um cliente em produção uma amostra de `xlog.log` com `ACAO = '1'` e `HISTORICO LIKE 'API DE IMPOSTOS%'` (cada linha traz a requisição e a resposta do serviço): são pares reais entrada/saída do próprio serviço (um conjunto pequeno, de 30 a 50 linhas com ST, IPI e itens de diferimento, já resolve);
  2. aceitar a divergência e comparar o Node apenas com a tela (o que torna a web mais fiel à NF, mas muda o resultado atual).
- Itens suspeitos já levantados (IPI zerado pelo ST, variáveis não inicializadas, `base_difal` sempre 0) continuam a validar na Fase 2.

## 5. Pendências da Fase 0

- ~~Regerar o corpus com `nf_para_consumo`~~ (feito; ver 3.1, item 3).
- ~~Filtrar o corpus de entrada pelas transações que recalculam~~ (feito; Anexo E, E.3). Cobertura de entrada fraca: só `atinos` tem volume (279 itens); falta achar outros clientes com a validação ligada.
- ~~Revisão de banco das tabelas de regra~~ (feita; Anexo E, E.1): sem impacto no desktop; 99,5% dos itens de IPI/II de `dp` são órfãos; 14 grupos de regras de ICMS com condições idênticas e sem desempate no Delphi.
- ~~Rotinas auxiliares~~ (especificadas; Anexo E, E.2): `EncSubst`, alíquota interestadual fixa, UFs com DIFAL de base dupla, `parametros.CALCULO_DIFAL_INTERESTADUAL`, `aliquota_simples_nacional`.
- Ainda por ler: `RegraContribPrev` e `RegraICMS_Devolucao` (retenções e devolução, para as fases seguintes).
- Decisão sua: a seção 4 (amostra do log de produção ou comparar só com a tela).
