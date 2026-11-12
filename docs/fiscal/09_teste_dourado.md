# 09 — Teste dourado do cálculo de impostos (dados fictícios no demo)

Decisão 9 da etapa 5 (`levantamento/00_decisoes.md`): conferir ST, DIFAL e FCP com notas fictícias no ambiente demo
antes de ligar o cálculo Node em cliente. A base de testes (engepad) não tem ICMS tributado, ST, DIFAL, FCP, CTM,
desoneração, monofásico nem Simples; por decisão do usuário (10/11/2026) esses casos são montados com dados FICTÍCIOS
nos bancos `demo_*` (MySQL local, container `mysql56`). Nenhum dado de cliente foi usado; nada foi gravado na engepad
nem em servidor remoto. Executado em 11/11/2026; refeito em 11/11/2026 com os pontos do fiscal aprovados nesse dia
(`levantamento/00_decisoes.md`, seção "Pontos do fiscal aprovados em 11/11/2026").

| Peça | Arquivo |
|---|---|
| Dados do teste (empresas, clientes, produtos, regras, nota de origem) | `demo/dados/fiscal_dourado.js` (também na lista `ETAPAS` de `demo/gerar_dados.js`; sozinho: `node demo/dados/fiscal_dourado.js [--limpar]`) |
| Cenários e resultado esperado (conta à mão) | `test/integracao/fiscal_dourado_cenarios.js` |
| Teste automatizado | `test/integracao/fiscal_dourado.dourado.js` + `jest.dourado.config.js` + `test/integracao/dourado_ambiente.js` |
| Como rodar | `npm run test:dourado` (recria os dados do teste no demo e roda); `DOURADO_SEM_RECRIAR=1 npm run test:dourado` usa os dados como estão |

O teste chama `calcular()` direto (só leitura) com a API apontada para `demo_*` no MySQL local (o `dourado_ambiente.js`
força `DB_HOST=127.0.0.1`, `DB_PORT=3307`, `DB_PREFIX=demo`, `MULTI_EMPRESA=N` antes de carregar o serviço e recusa outro
servidor) e, num cenário (S06), também o `POST /fiscal/impostos` da API carregada em processo (supertest, JWT do
supervisor fictício e o token de aplicação do demo), que precisa devolver o mesmo resultado. Não precisa da API 3030 no
ar e não mexe na API 3010. Fica fora do `npm test` e do `npm run test:integracao` (arquivo `.dourado.js`).

## 1. Dados fictícios (por SQL, códigos fixos)

As regras fiscais não têm endpoint de inclusão no SAX Web; por isso tudo vai por SQL (`u.inserir`, como as outras
etapas do gerador para o que não tem endpoint). Empresas, transações, clientes e produtos são cópias de registros do
próprio demo (filial 1, transação 1, cliente 2, produto 1) com os campos fiscais trocados. Ficam **inativos** para não
aparecerem nas listagens dos prints da wiki (o cálculo não confere a situação). A etapa apaga e recria só o que grava.

| Cadastro | Registros |
|---|---|
| Empresas | 11 Exemplo Comércio Paulista (SP, regime normal, desconto **explícito**); 12 Exemplo Simples Paulista (SP, **Simples**); 13 Exemplo Atacado Paulista (SP, regime normal, desconto **implícito**); `param_nfe` com `VENDA_ESTADUAL_OP_PRESENCIAL = N`; liberadas ao supervisor |
| Transações (em cada empresa) | 901 venda (V, saída, `TRIBUT = S`); 902 devolução de venda (D, entrada); 903 venda sem tributos (`TRIBUT = N`, inativa para não aparecer na lista de transações dos pedidos); sem CFOP (as transações do demo têm `TRIBUT = N`, não calculam tributos) |
| Clientes | 9001 revendedor SP (contribuinte); 9002 distribuidor MG (contribuinte); 9003 construtora MG (contribuinte, consumidor final — uso e consumo); 9004 pessoa física MG (não contribuinte); 9005 pessoa física RJ (não contribuinte); 9006 revendedor RJ (contribuinte); 9007 pessoa física SP (não contribuinte); 9008 revendedor SP com o CNAE 4744-0/99 (CTM) |
| Produtos (NCM do catálogo) | 9001 parafuso 7318.15.00; 9002 esmerilhadeira **origem 1** 8467.11.10; 9003 piso 6907.21.00; 9004 e 9005 tintas 3209.10.10 (CEST 24.001.00); 9006 tubo de PVC 3917.23.00; 9007 fonte 8504.40.10; 9008 diesel 2710.19.21; 9009 dobradiça 7318.15.00; 9010 massa corrida 3209.10.10; 9011 selador acrílico 3209.10.10 |
| Alíquota mensal do Simples (empresa 12) | outubro/2026 2,31 %; novembro/2026 2,56 %; dezembro/2026 9,99 % (mês futuro, não pode ser usado) |
| Nota de origem | `cad_nf` 99001 (empresa 11, venda 901, cliente 9001) com o item `mvto_produtos` 990001: 10 parafusos a R$ 100,00, ICMS 000 18 %, IPI 50 10 %, PIS/COFINS 01 1,65 %/7,6 % (incidência 1) e o IBS/CBS em `mvto_produtos_ibscbs` |

Regras (descrição "Teste dourado: …"; ICMS só para emitente de SP e por produto, UFs em `itens_regra_icms_uf`):

| Regra | Produto | UF destino | Configuração |
|---|---|---|---|
| ICMS p1Interna | 9001 | SP | CST 00, 18 %, regime normal |
| ICMS p1Interestadual | 9001 | MG, RJ | CST 00, 12 %; DIFAL 18 %, incidência 100, base **dupla** |
| ICMS p1Simples | 9001 | todas | emitente do Simples, CSOSN 101, alíquota mensal (`USAR_REGRA_MESAL = 1`) |
| ICMS p2Importado | 9002 | MG, RJ | origens 1;2;3;8; CST 00, **4 %**; DIFAL 18 %, base dupla |
| ICMS p3Reducao | 9003 | SP | CST 20, 18 %, incidência 70 % |
| ICMS p4StInterna | 9004 | SP | CST 10, 18 %; ST 18 %, MVA 40 %, ICMS a subtrair 18 % |
| ICMS p4StRj | 9004 | RJ | CST 10, 12 %; ST 20 %, MVA 40 %, subtrair 12 % |
| ICMS p5StReducao | 9005 | SP | CST 70, 18 % com incidência 70 %; ST 18 % com incidência 70 %, MVA 60 %, subtrair 18 % |
| ICMS p6Interna | 9006 | SP | CST 00, 18 % |
| ICMS p6StDuplaMg | 9006 | MG | contribuinte; CST 10, 12 %; ST 18 %, MVA 0, base **DUPLA_1** |
| ICMS p6DifalUnicaRj | 9006 | RJ | CST 00, 12 %; DIFAL 18 %, base **única** |
| ICMS p7Desoneracao | 9007 | SP | CST 40, 18 %, usar desoneração |
| ICMS p8Monofasico | 9008 | todas | CST 61, incidência 0, R$ 1,12 por unidade |
| ICMS p9Ctm | 9009 | SP | CST 10, 18 %; ST 18 %, **CTM** (`regras_ativ` CNAE 4744-0/99 = 5 %) |
| ICMS p10StComIpi | 9010 | SP | CST 10, 18 %; ST 18 %, MVA 40 %, subtrair 18 %, **IPI na base da ST** |
| ICMS p11StSemSubtracao | 9011 | SP | CST 10, 18 %; ST 18 %, MVA 40 %, **sem alíquota de subtração** |
| IPI | 9001 / 9010 | todas | saída, regime normal, CST 50, 10 % / 5 %, sem frete e sem subtrair o desconto |
| FCP (RJ) | 9001 / 9006 / 9004 | RJ | 2 %: base do ICMS / base ST-DIFAL / base ST-DIFAL somando no total |
| PIS/COFINS | 9001–9007, 9009–9011 | todas | regime normal, CST 01, 1,65 % / 7,6 %, ICMS fora da base (incidência 1), CFOP e transação gerais |
| PIS/COFINS | 9008 | todas | regime normal, CST 04 (monofásico), sem alíquota |
| PIS/COFINS | todos | todas | Simples, CST 49, sem alíquota |
| IBS/CBS | todos | todas | emitente de SP do regime normal, CST 000, cClassTrib 000001, IBS estadual 0,10 %, IBS municipal 0, CBS 0,90 % |

## 2. Cenários e conta à mão

Data de emissão 10/11/2026 em todos. Presença e frete com os códigos da NF-e (9 = outros, 2 = internet, 1 = presencial;
frete 0 = emitente, 9 = sem frete). Arredondamento de cada valor final em 2 casas, meio para cima.

### S01 — Venda interna (SP → SP) a contribuinte revendedor: ICMS 18 %, IPI 10 % fora da base do ICMS, PIS/COFINS sem o ICMS

Empresa 11, cliente 9001, transação 901, presença 9, frete 0; itens: 9001 × 10 a R$ 100.

- V = 10 × 100,00 = 1.000,00; IPI = 1.000,00 × 10 % = 100,00 (CST 50); revenda (não consumidor final) → IPI fora da base do ICMS
- ICMS = 1.000,00 × 18 % = 180,00
- PIS = (1.000,00 − 180,00) × 1,65 % = 820,00 × 1,65 % = 13,53; COFINS = 820,00 × 7,6 % = 62,32
- IBS/CBS: base = 1.000,00 − 0 − 180,00 = 820,00; IBS = 0,82; CBS = 7,38
- Total = 1.000,00 + 100,00 = 1.100,00

### S02 — Interestadual (SP → MG) a contribuinte para uso e consumo: IPI na base do ICMS 12 %, sem DIFAL na nota

Empresa 11, cliente 9003, transação 901, presença 9, frete 0; itens: 9001 × 10 a R$ 100.

- IPI = 100,00; consumidor final do regime normal → IPI entra na base do ICMS
- ICMS = (1.000,00 + 100,00) × 12 % = 1.100,00 × 12 % = 132,00
- DIFAL: destinatário contribuinte → não sai na NF-e (recolhido pelo destinatário)
- PIS = (1.000,00 − 132,00) × 1,65 % = 868,00 × 1,65 % = 14,322 → 14,32; COFINS = 868,00 × 7,6 % = 65,968 → 65,97
- IBS/CBS: base 868,00 → IBS 0,868 → 0,87; CBS 7,812 → 7,81
- Total = 1.100,00

### S03 — ST por MVA interna (SP): MVA 40 %, alíquota interna 18 %, ICMS próprio deduzido uma vez (decisão 1)

Empresa 11, cliente 9001, transação 901, presença 9, frete 0; itens: 9004 × 10 a R$ 50.

- V = 10 × 50,00 = 500,00; ICMS próprio = 500,00 × 18 % = 90,00
- Base ST = 500,00 × (1 + 40 %) = 700,00; ST = 700,00 × 18 % − 90,00 = 126,00 − 90,00 = 36,00
- PIS = (500,00 − 90,00) × 1,65 % = 410,00 × 1,65 % = 6,765 → 6,77; COFINS = 410,00 × 7,6 % = 31,16
- IBS/CBS: base 410,00 → 0,41 / 3,69
- Total = 500,00 + 36,00 = 536,00

### S04 — ST por MVA com redução de base (CST 70): ICMS próprio e ST com incidência de 70 %, MVA 60 %

Empresa 11, cliente 9001, transação 901, presença 9, frete 0; itens: 9005 × 10 a R$ 50.

- ICMS próprio: base = 500,00 × 70 % = 350,00; ICMS = 350,00 × 18 % = 63,00 (redução 30 %)
- Base ST = 500,00 × (1 + 60 %) × 70 % = 800,00 × 70 % = 560,00; ST = 560,00 × 18 % − 63,00 = 100,80 − 63,00 = 37,80
- PIS = (500,00 − 63,00) × 1,65 % = 437,00 × 1,65 % = 7,2105 → 7,21; COFINS = 437,00 × 7,6 % = 33,212 → 33,21
- IBS/CBS: base 437,00 → 0,437 → 0,44 / 3,933 → 3,93
- Total = 500,00 + 37,80 = 537,80

### S05 — ST com base dupla (DUPLA_1) SP → MG para uso e consumo de contribuinte (ST do diferencial)

Empresa 11, cliente 9003, transação 901, presença 9, frete 0; itens: 9006 × 10 a R$ 100.

- ICMS próprio = 1.000,00 × 12 % = 120,00
- Base dupla: (1.000,00 − 1.000,00 × 12 %) ÷ (1 − 18 %) = 880,00 ÷ 0,82 = 1.073,1707 → 1.073,17
- ST = 1.073,1707 × 18 % − 1.000,00 × 12 % = 193,1707 − 120,00 = 73,1707 → 73,17
- PIS = 880,00 × 1,65 % = 14,52; COFINS = 880,00 × 7,6 % = 66,88; IBS/CBS base 880,00 → 0,88 / 7,92
- Total = 1.000,00 + 73,17 = 1.073,17

### S06 — DIFAL a consumidor final não contribuinte (SP → MG), base dupla (LC 190/2022), IPI na base

Empresa 11, cliente 9004, transação 901, presença 2, frete 0; itens: 9001 × 10 a R$ 100.

- IPI = 100,00 na base (consumidor final); ICMS = 1.100,00 × 12 % = 132,00
- Base do DIFAL = (1.100,00 − 132,00) ÷ (1 − 18 %) = 968,00 ÷ 0,82 = 1.180,4878 → 1.180,49
- DIFAL = 1.180,4878 × 18 % − 132,00 = 212,4878 − 132,00 = 80,4878 → 80,49 (100 % para MG)
- Sem regra de FCP para MG → FCP do destino 0
- PIS = 868,00 × 1,65 % = 14,32; COFINS = 65,97; IBS/CBS base 868,00 → 0,87 / 7,81
- Total = 1.100,00 (o DIFAL não entra no total da nota)

### S07 — DIFAL a consumidor final não contribuinte (SP → RJ), base única, com FCP do destino 2 %

Empresa 11, cliente 9005, transação 901, presença 2, frete 0; itens: 9006 × 10 a R$ 100.

- ICMS = 1.000,00 × 12 % = 120,00
- Base única: DIFAL = 1.000,00 × (18 % − 12 %) = 60,00
- FCP do destino = 1.000,00 × 2 % = 20,00 (sem FCP próprio: vai para o grupo do destino)
- PIS = 880,00 × 1,65 % = 14,52; COFINS = 66,88; IBS/CBS 0,88 / 7,92
- Total = 1.000,00

### S08 — Produto importado (origem 1) SP → MG a não contribuinte: ICMS 4 % e DIFAL base dupla com 4 % (decisão 6)

Empresa 11, cliente 9004, transação 901, presença 2, frete 0; itens: 9002 × 10 a R$ 100.

- ICMS = 1.000,00 × 4 % = 40,00 (Resolução do Senado 13/2012, CST 100)
- Base do DIFAL = (1.000,00 − 40,00) ÷ 0,82 = 1.170,7317 → 1.170,73
- DIFAL = 1.170,7317 × 18 % − 40,00 = 210,7317 − 40,00 = 170,7317 → 170,73
- PIS = 960,00 × 1,65 % = 15,84; COFINS = 960,00 × 7,6 % = 72,96; IBS/CBS 0,96 / 8,64

### S09 — Modo ZERO do CALCULO_DIFAL_INTERESTADUAL (mesma nota do S07): base e alíquotas informadas, DIFAL 0

Empresa 11, cliente 9005, transação 901, presença 2, frete 0; itens: 9006 × 10 a R$ 100; opções {"parametros":{"calculoDifal":"ZERO"}}.

- Decisão 6: ZERO = base e alíquotas informadas, valor 0 → base 1.000,00, 18 % e 12 %, DIFAL 0,00
- FCP do destino: base 1.000,00 e alíquota 2 % informadas, valor 0,00 (ponto 3 do fiscal; antes: 20,00)

### S10 — RJ contribuinte revendedor: FCP-ST 2 % da tinta (somado no total); parafuso sem FCP próprio na interestadual (ponto 5)

Empresa 11, cliente 9006, transação 901, presença 9, frete 0; itens: 9004 × 10 a R$ 50; 9001 × 10 a R$ 100.

- Tinta: ICMS = 500,00 × 12 % = 60,00; base ST = 500,00 × 1,40 = 700,00; ST = 700,00 × 20 % − 60,00 = 80,00
- Tinta: FCP-ST = 700,00 × 2 % = 14,00 (regra manda somar no total); total do item = 500,00 + 80,00 + 14,00 = 594,00
- Tinta: PIS = 440,00 × 1,65 % = 7,26; COFINS = 440,00 × 7,6 % = 33,44
- Parafuso: IPI 100,00 fora da base; ICMS = 1.000,00 × 12 % = 120,00; FCP próprio 0,00: SP → RJ é interestadual (ponto 5
  do fiscal; antes: 1.000,00 × 2 % = 20,00)
- Parafuso: PIS = 880,00 × 1,65 % = 14,52; COFINS = 66,88; total do item = 1.100,00
- Total da nota = 594,00 + 1.100,00 = 1.694,00

### S11 — Simples Nacional (CSOSN 101) com crédito pela alíquota mensal de novembro (2,56 %)

Empresa 12, cliente 9001, transação 901, presença 9, frete 0; itens: 9001 × 10 a R$ 100.

- Regra do Simples com alíquota mensal: último mês até a emissão (10/11/2026) = novembro, 2,56 % (dezembro, 9,99 %, é futuro)
- Crédito = 1.000,00 × 2,56 % = 25,60; ICMS destacado 0 (base 0)
- IPI: regra só do regime normal → sem IPI; PIS/COFINS CST 49 sem alíquota → base 0,00 e valor 0,00 (ponto 9 do fiscal;
  antes: base 1.000,00)
- IBS/CBS: sem regra para o Simples → base calculada (1.000,00) e valores 0 (decisão 9 da etapa 3)
- Total = 1.000,00

### S12 — Desoneração (CST 40, regra com "usar desoneração", sem valor no cabeçalho): 18 % sobre a base calculada

Empresa 11, cliente 9001, transação 901, presença 9, frete 0; itens: 9007 × 10 a R$ 100.

- Decisão 3 da etapa 2: sem valor no cabeçalho → desonerado = base calculada × alíquota = 1.000,00 × 18 % = 180,00
- ICMS do item: base 0, valor 0; total = 1.000,00 − 180,00 = 820,00 (deduz o desonerado)
- PIS = 1.000,00 × 1,65 % = 16,50; COFINS = 76,00 (sem ICMS destacado); IBS/CBS base 1.000,00 → 1,00 / 9,00

### S13 — Frete no cabeçalho rateado, redução de base (CST 20) e PIS/COFINS sem o ICMS por item (decisão 4)

Empresa 11, cliente 9001, transação 901, presença 9, frete 0; itens: 9001 × 10 a R$ 100; 9003 × 5 a R$ 200; cabeçalho {"frete":100}.

- Rateio do frete pelo líquido (1.000,00 e 1.000,00): 50,00 e 50,00
- Parafuso: IPI = 1.000,00 × 10 % = 100,00 (frete fora da base do IPI); ICMS = (1.000,00 + 50,00) × 18 % = 189,00
- Parafuso: PIS = (1.000,00 − 189,00) × 1,65 % = 811,00 × 1,65 % = 13,3815 → 13,38; COFINS = 811,00 × 7,6 % = 61,636 → 61,64
- Parafuso: IBS/CBS base 811,00 → 0,811 → 0,81 / 7,299 → 7,30; total = 1.000,00 + 50,00 + 100,00 = 1.150,00
- Piso: ICMS: base = 1.050,00 × 70 % = 735,00; ICMS = 132,30
- Piso: PIS = (1.000,00 − 132,30) × 1,65 % = 867,70 × 1,65 % = 14,317 → 14,32; COFINS = 867,70 × 7,6 % = 65,945 → 65,95
- Piso: IBS/CBS base 867,70 → 0,8677 → 0,87 / 7,8093 → 7,81; total = 1.050,00
- Nota: base ICMS 1.785,00, ICMS 321,30, PIS 27,70, COFINS 127,59, total 2.200,00

### S14a — Desconto explícito (empresa 11): desconto fora da base do ICMS (regra), dentro da base do IPI

Empresa 11, cliente 9001, transação 901, presença 9, frete 0; itens: 9001 × 10 a R$ 100 (desconto 100).

- Explícito: IPI só tira o desconto com SUBTRAI_DESCONTO_BASE_IPI (N) → base 1.000,00, IPI 100,00
- ICMS: regra com SUBTRAI_DESCONTO_BASE_ICMS = S → base 900,00, ICMS 162,00
- PIS = (900,00 − 162,00) × 1,65 % = 738,00 × 1,65 % = 12,177 → 12,18; COFINS = 738,00 × 7,6 % = 56,088 → 56,09
- IBS/CBS base = 1.000,00 − 100,00 − 162,00 = 738,00 → 0,738 → 0,74 / 6,642 → 6,64
- Total = 1.000,00 − 100,00 + 100,00 = 1.000,00

### S14b — Desconto implícito (empresa 13): o desconto sai da base de todos os impostos

Empresa 13, cliente 9001, transação 901, presença 9, frete 0; itens: 9001 × 10 a R$ 100 (desconto 100).

- Implícito: IPI = 900,00 × 10 % = 90,00; ICMS = 900,00 × 18 % = 162,00
- PIS/COFINS e IBS/CBS iguais ao S14a (base 738,00)
- Total = 1.000,00 − 100,00 + 90,00 = 990,00

### S15 — Devolução de venda com a nota de origem fictícia 99001 (2 de 10 parafusos): regras copiadas do item de origem

Empresa 11, cliente 9001, transação 902, presença 9, frete 9; itens: 9001 × 2 (origem nota 99001 item 1).

- Quantidade 2, unitário da origem 100,00 → 200,00; desconto proporcional 0
- IPI copiado com o CST invertido (50 → 00): 200,00 × 10 % = 20,00, como IPI devolvido (vIPIDevol; ponto 17 do fiscal;
  antes em vIPI); vIPI 0,00
- ICMS copiado (CST 000, 18 %): 200,00 × 18 % = 36,00
- PIS = (200,00 − 36,00) × 1,65 % = 164,00 × 1,65 % = 2,706 → 2,71; COFINS = 164,00 × 7,6 % = 12,464 → 12,46
- IBS/CBS copiado do item de origem: base 164,00 → 0,164 → 0,16 / 1,476 → 1,48
- Saldo da origem: 10 − 0 = 10; total = 200,00 + 20,00 = 220,00

### S15b — Devolução acima do saldo (12 de 10): só aviso no cálculo (decisão 7 da etapa 4)

Empresa 11, cliente 9001, transação 902, presença 9, frete 9; itens: 9001 × 12 (origem nota 99001 item 1).

- 12 × 100,00 = 1.200,00; ICMS 216,00; IPI devolvido 120,00; aviso "maior que o saldo"

### S16 — Consumidor final não contribuinte em SP, presencial (NFC-e): IPI na base do ICMS

Empresa 11, cliente 9007, transação 901, presença 1, frete 9; itens: 9001 × 10 a R$ 100.

- ICMS = (1.000,00 + 100,00) × 18 % = 198,00
- PIS = (1.000,00 − 198,00) × 1,65 % = 802,00 × 1,65 % = 13,233 → 13,23; COFINS = 802,00 × 7,6 % = 60,952 → 60,95
- IBS/CBS base 802,00 → 0,80 / 7,218 → 7,22; total 1.100,00

### S17 — Não contribuinte de MG comprando presencialmente sem frete: operação interna (18 %), sem DIFAL

Empresa 11, cliente 9004, transação 901, presença 1, frete 9; itens: 9006 × 10 a R$ 100.

- Consumidor final + presencial (1) + sem frete (9) → UF de destino efetiva = SP (uFuncoesRegrasImpostos)
- ICMS = 1.000,00 × 18 % = 180,00 (regra interna do tubo); DIFAL não se aplica (mesma UF)
- PIS = 820,00 × 1,65 % = 13,53; COFINS = 62,32; IBS/CBS 0,82 / 7,38

### S18 — ST pela carga tributária média (CTM 5 % do CNAE do cliente)

Empresa 11, cliente 9008, transação 901, presença 9, frete 0; itens: 9009 × 10 a R$ 100.

- ICMS próprio = 1.000,00 × 18 % = 180,00
- CTM: valor da ST = 1.000,00 × 5 % = 50,00; base da ST = (180,00 + 50,00) ÷ 18 % = 1.277,7778 → 1.277,78
- PIS = 820,00 × 1,65 % = 13,53; COFINS = 62,32; total = 1.000,00 + 50,00 = 1.050,00

### S19 — ICMS monofásico cobrado anteriormente (CST 61): R$ 1,12 por litro (decisão 14), PIS/COFINS CST 04

Empresa 11, cliente 9001, transação 901, presença 9, frete 0; itens: 9008 × 100 a R$ 6.

- qBCMonoRet = 100 × 1 = 100; vICMSMonoRet = 100 × 1,12 = 112,00 (informativo, fora do total)
- ICMS próprio 0 (incidência 0); PIS/COFINS CST 04 → base e valor 0 (decisão 11 da etapa 4)
- IBS/CBS base 600,00 → 0,60 / 5,40; total 600,00

### S20 — Desconto do cabeçalho (R$ 10,00) rateado entre 3 itens iguais: truncado, sobra no último

Empresa 11, cliente 9001, transação 901, presença 9, frete 0; itens: 9001 × 1 a R$ 100; 9001 × 1 a R$ 100; 9001 × 1 a R$ 100; cabeçalho {"desconto":10}.

- Rateio truncado: 10,00 × 100 ÷ 300 = 3,333 → 3,33; 3,33; último = 10,00 − 6,66 = 3,34
- ICMS (desconto fora da base pela regra): 96,67 × 18 % = 17,4006 → 17,40; 17,40; 96,66 × 18 % = 17,3988 → 17,40
- IPI (explícito, sem subtrair): 100,00 × 10 % = 10,00 em cada item
- PIS: (96,67 − 17,40) × 1,65 % = 79,27 × 1,65 % = 1,3080 → 1,31; 1,31; (96,66 − 17,40) = 79,26 → 1,3078 → 1,31
- COFINS: 79,27 × 7,6 % = 6,0245 → 6,02; 6,02; 79,26 × 7,6 % = 6,0238 → 6,02
- Nota: desconto 10,00, ICMS 52,20, IPI 30,00, PIS 3,93, COFINS 18,06, total = 300,00 − 10,00 + 30,00 = 320,00

### S21 — ST por MVA com o IPI na base da ST (SOMAR_TOTAL_IPI_BASE_ICMSST), venda interna a revendedor

Empresa 11, cliente 9001, transação 901, presença 9, frete 0; itens: 9010 × 10 a R$ 100.

- IPI = 1.000,00 × 5 % = 50,00 (fora da base do ICMS próprio: revenda)
- ICMS próprio = 1.000,00 × 18 % = 180,00
- Base ST = (1.000,00 + 50,00) × 1,40 = 1.470,00; ST = 1.470,00 × 18 % − 180,00 = 264,60 − 180,00 = 84,60
- PIS = 820,00 × 1,65 % = 13,53; COFINS = 62,32; total = 1.000,00 + 50,00 + 84,60 = 1.134,60

### S22 — ST por MVA sem alíquota de subtração na regra: deduz o ICMS próprio (ponto 1 do fiscal)

Empresa 11, cliente 9001, transação 901, presença 9, frete 0; itens: 9011 × 10 a R$ 50.

- ICMS próprio = 500,00 × 18 % = 90,00; regra sem `ALIQ_SUBTR` → dedução = ICMS próprio (antes: nenhuma, ST 126,00)
- Base ST = 500,00 × 1,40 = 700,00; ST = 700,00 × 18 % − 90,00 = 36,00
- PIS = 410,00 × 1,65 % = 6,77; COFINS = 31,16; IBS/CBS 0,41 / 3,69; total 536,00

### S23a — DIFAL base dupla SP → RJ com FCP do destino 2 %, RJ fora do parâmetro: divisor sem o FCP

Empresa 11, cliente 9005, transação 901, presença 2, frete 0; itens: 9001 × 10 a R$ 100; parâmetro "UFs que somam o FCP
no divisor" vazio.

- IPI 100,00 na base (consumidor final); ICMS = 1.100,00 × 12 % = 132,00
- Base dupla = 968,00 ÷ 0,82 = 1.180,4878 → 1.180,49; DIFAL = 212,4878 − 132,00 = 80,49
- FCP do destino = 1.180,4878 × 2 % = 23,6098 → 23,61; total 1.100,00

### S23b — Mesma nota com o RJ no parâmetro (ponto 4 do fiscal): divisor 1 − (18 % + 2 %)

- Base dupla = (1.100,00 − 132,00) ÷ 0,80 = 1.210,00; DIFAL = 1.210,00 × 18 % − 132,00 = 217,80 − 132,00 = 85,80
- FCP do destino = 1.210,00 × 2 % = 24,20; total 1.100,00

### S24 — Transação que não calcula tributos (903): IBS/CBS pela regra (ponto 14 do fiscal)

Empresa 11, cliente 9001, transação 903, presença 9, frete 0; itens: 9001 × 10 a R$ 100.

- ICMS, IPI e PIS/COFINS 0 (aviso "A transação 903 não calcula tributos")
- IBS/CBS: base 1.000,00 − 0 − 0 = 1.000,00 → IBS 1,00 / CBS 9,00 (antes: zerados); total 1.000,00

## 3. Resultado

`npm run test:dourado` em 11/11/2026, depois dos pontos do fiscal: **27 de 27 cenários iguais ao esperado** e o
`POST /fiscal/impostos` igual ao `calcular()`. Em cada cenário foram conferidos os campos listados em
`fiscal_dourado_cenarios.js` (bases, alíquotas, valores, CST, total do item, totais da nota e avisos) — 442 conferências,
mais as do endpoint. Mudaram com os pontos do fiscal: S09 (3), S10 (5), S11 (9), S15 e S15b (17); novos: S22 (1), S23a
e S23b (4), S24 (14). Os pontos 10 e 16 (serviços e importação) não têm cenário no demo e ficam nos testes sem banco.

| Cenário | O que confere | Resultado |
|---|---|---|
| S01 | ICMS 18 %, IPI fora da base (revenda), PIS/COFINS sem o ICMS, IBS/CBS | igual |
| S02 | IPI na base do ICMS (contribuinte consumidor final), 12 %, sem DIFAL | igual |
| S03 | ST por MVA, ICMS próprio deduzido uma vez (decisão 1) | igual |
| S04 | ST e ICMS próprio com redução (CST 70) | igual |
| S05 | ST com base dupla DUPLA_1 (uso e consumo de contribuinte) | igual |
| S06 | DIFAL base dupla (LC 190/2022) com IPI na base | igual |
| S07 | DIFAL base única + FCP do destino 2 % | igual |
| S08 | origem 1: ICMS 4 % e DIFAL com 4 % pela origem (decisão 6) | igual |
| S09 | modo ZERO: base e alíquotas informadas, DIFAL 0 e FCP do destino 0 (ponto 3) | igual |
| S10 | FCP-ST somado no total; sem FCP próprio na interestadual (ponto 5) | igual |
| S11 | Simples CSOSN 101, crédito pela alíquota de novembro (não a de dezembro); CST 49 sem base (ponto 9) | igual |
| S12 | desoneração CST 40 sem valor no cabeçalho (decisão 3 da etapa 2), total deduzido | igual |
| S13 | frete do cabeçalho rateado, redução CST 20, PIS/COFINS sem o ICMS por item | igual |
| S14a / S14b | desconto explícito × implícito (IPI 100,00 × 90,00) | igual |
| S15 / S15b | devolução com a nota de origem (regras copiadas, CST do IPI invertido, IPI devolvido — ponto 17, IBS/CBS copiado) e aviso acima do saldo | igual |
| S16 | consumidor final presencial em SP, IPI na base | igual |
| S17 | não contribuinte de outra UF, presencial sem frete = operação interna | igual |
| S18 | ST pela CTM | igual |
| S19 | monofásico CST 61 em R$ por unidade, PIS/COFINS CST 04 sem base | igual |
| S20 | desconto do cabeçalho truncado com a sobra no último item | igual |
| S21 | IPI na base da ST | igual |
| S22 | ST sem alíquota de subtração deduz o ICMS próprio (ponto 1) | igual |
| S23a / S23b | DIFAL base dupla com FCP do destino, sem e com o FCP no divisor (ponto 4) | igual |
| S24 | transação sem tributos com IBS/CBS pela regra (ponto 14) | igual |
| Endpoint | `POST /fiscal/impostos` (S06) = `calcular()` | igual |

**Diferenças entre o Node e a conta à mão: nenhuma.** Nenhuma correção no código do cálculo foi necessária.

A conta à mão segue a regra cadastrada e as decisões aprovadas. Onde a regra cadastrada ou a decisão podem divergir da
legislação, o ponto vai para a seção 4 (o teste confere a mecânica; o fiscal confirma o enquadramento).

## 4. Pontos para decisão (dúvidas fiscais e de cadastro)

Decididos em 11/11/2026 ("como recomendado"; `levantamento/00_decisoes.md`): 1 (FCP próprio só na operação interna —
aplicado), 2 (FCP no divisor por UF de destino, parâmetro do sistema — aplicado), 3 (IPI devolvido por padrão —
aplicado), 4 (CST 49 sem base — aplicado), 5 (IBS/CBS no Simples — como está), 6 (ST sem alíquota de subtração deduz o
ICMS próprio — aplicado, cenário S22), 7 (FCP do destino zerado no modo ZERO — aplicado), 8 (CTM — conferir com caso
real). A tabela abaixo fica como registro.

| # | Ponto | Onde apareceu | Hoje | Recomendação |
|---|---|---|---|---|
| 1 | **FCP próprio em operação interestadual**: a regra de FCP (`regras_fcp`) não tem UF do emitente; uma regra "UF destino RJ, base do ICMS" vale também para a empresa de SP vendendo ao RJ (S10, item 2: FCP 20,00). O FCP próprio (vFCP) só é devido na operação interna do estado do fundo; na interestadual a contribuinte não há FCP do remetente | S10 | calcula o que a regra manda (como o desktop) | Levar ao fiscal; se confirmado, no Node aplicar o FCP próprio (base do ICMS, sem ST nem DIFAL) só quando origem = destino, e avisar a equipe do desktop. Até lá, cadastrar regra de FCP próprio só para a UF da própria empresa |
| 2 | **FCP no divisor da base dupla do DIFAL**: o Node usa (V − ICMS interestadual) ÷ (1 − alíquota interna), sem o FCP (decisão 6). Estados que adotam a alíquota interna com o FCP (ex.: RJ 18 % + 2 %) dividem por 1 − (alíquota + FCP) | S06/S07 (o RJ do teste está com base única) | sem FCP no divisor | Pendência já registrada da decisão 6; o fiscal confirma por UF de destino. Se mudar, é uma linha em `calculo/difal.js` (somar `aliquotaFcp` ao divisor), com opção por regra |
| 3 | **IPI na devolução de venda com a nota de origem**: o item de origem (venda) tem `IPI_DEVOLVIDO = N`, então a devolução sai com o IPI em vIPI (20,00) e não em vIPIDevol | S15 | copia o `IPI_DEVOLVIDO` da origem (como o desktop); o total da nota é o mesmo | O fiscal confirma se a devolução própria deve informar o IPI em `impostoDevol` (vIPIDevol); se sim, ligar `ipiDevolvido` por padrão na devolução com origem que tenha IPI (a entrada já aceita `ipi_devolvido`) |
| 4 | **PIS/COFINS CST 49 do Simples com base**: a regra do Simples com CST 49 e alíquota 0 sai com base 1.000,00 e valor 0 (só os CST 04 a 09 zeram a base — decisão 11 da etapa 4) | S11 | base calculada, valor 0 | O fiscal confirma se CST 49/99 sem alíquota deve ir com vBC 0; se sim, acrescentar a regra "alíquota 0 → base 0" (pequeno, em `calculo/pis_cofins.js`) |
| 5 | **IBS/CBS no Simples**: sem regra (o Simples não tem regra no teste) o item sai com base 1.000,00, CST vazio e valores 0 (decisão 9 da etapa 3) | S11 | base calculada, valores zerados | Confirmar com o fiscal o que o Simples informa em 2026 (grupo opcional); cadastrar a regra do Simples quando a empresa precisar emitir o grupo |
| 6 | **ST sem alíquota de subtração** (pendência 4 da etapa 2): regra de ST sem `ALIQ_SUBTR` não deduz o ICMS próprio, e a ST sai cheia | não testado de propósito (as regras do teste têm a alíquota de subtração) | como o desktop | Manter a pendência; o teste dourado ganha o cenário quando o fiscal decidir |
| 7 | **FCP do destino no modo ZERO** (pendência 6 da etapa 2) | S09 (FCP do destino 20,00 com DIFAL 0) | calculado | Manter até o fiscal decidir; o cenário S09 já confere o comportamento atual e muda junto |
| 8 | **CTM**: base da ST = (ICMS próprio + CTM) ÷ alíquota da ST; sem MVA nem incidência no teste (pendência 5 da etapa 2) | S18 | como o desktop | O fiscal confirma a fórmula com um caso real de CTM |

Observações de cadastro (não são erro do cálculo; valem para quem cadastrar regras pela web ou por script):

- `regras_cofins.APLIC_CFOP` e `APLIC_TRANS` têm padrão `N` na coluna: uma regra de PIS/COFINS gravada com o padrão
  **nunca casa** ("N" = não se aplica, decisão 12). A tela de regras precisa gravar `G` quando o usuário não escolhe.
- `regras_icms.REGIME_EMIT` não aceita `*` (só S, SE, N): é preciso uma regra por regime do emitente.
- Na regra de ICMS vale a lista de UFs de `itens_regra_icms_uf`; a coluna `UF_DEST` do cabeçalho da regra não é lida
  (como o desktop).
- O cálculo não confere se empresa, cliente ou produto estão ativos (os do teste estão inativos e calculam); quem barra
  é a tela/gravação do pedido.
- As transações do demo (geradas por `demo/dados/vendas.js`) têm `TRIBUT = N`: o pedido no demo não calcula impostos.
  Para prints de impostos no demo, usar as empresas/transações deste teste ou ligar `TRIBUT` numa transação do demo.

## 5. Como acrescentar um cenário

1. Se precisar de cadastro novo, acrescente em `demo/dados/fiscal_dourado.js` (código fixo, descrição da regra com
   "Teste dourado:", só para emitente de SP ou só para os produtos do teste, para não mexer nas outras telas do demo).
2. Acrescente o cenário em `test/integracao/fiscal_dourado_cenarios.js` com `entrada`, `conta` (a conta à mão, em
   texto) e `esperado` (caminhos com ponto sobre `produtos.itens[i]`, `produtos.totais`, `cabecalho`, `total`, `avisos`).
3. `npm run test:dourado` e atualize as seções 2 e 3 deste documento.
